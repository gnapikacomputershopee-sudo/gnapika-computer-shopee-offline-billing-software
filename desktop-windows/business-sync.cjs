const {existsSync}=require('node:fs')
const {localTables,recordGroup}=require(existsSync(__dirname+'/business-core/business-records.cjs')
  ? './business-core/business-records.cjs' : '../billing-software/packages/business-core/business-records.cjs')

function installBusinessJournal(db) {
  db.exec(`CREATE TABLE desktop_business_changes (
      kind TEXT NOT NULL,record_key TEXT NOT NULL,revision INTEGER NOT NULL,record TEXT,
      PRIMARY KEY(kind,record_key));
    CREATE INDEX desktop_business_revision ON desktop_business_changes(revision);
    CREATE TABLE desktop_business_cursor(device TEXT PRIMARY KEY,revision INTEGER NOT NULL);
    INSERT INTO settings VALUES('business_revision',0);`)

  for (const kind of localTables) {
    const columns=db.prepare('PRAGMA table_info('+kind+')').all()
    const keys=columns.filter(column=>column.pk).sort((a,b)=>a.pk-b.pk)
    const dataColumns=columns.filter(column=>!['phoneKey','altPhoneKey','emailKey'].includes(column.name))
    const key=prefix=>keys.length===1 ? `CAST(${prefix}${keys[0].name} AS TEXT)`
      : `json_array(${keys.map(column=>prefix+column.name).join(',')})`
    const record=prefix=>`json_object(${dataColumns.flatMap(column=>["'"+column.name+"'",prefix+column.name]).join(',')})`
    db.exec(`INSERT INTO desktop_business_changes SELECT '${kind}',${key('')},
      (SELECT CAST(value AS INTEGER) FROM settings WHERE key='business_revision')+row_number() OVER (ORDER BY rowid),
      ${record('')} FROM ${kind};
      UPDATE settings SET value=coalesce((SELECT max(revision) FROM desktop_business_changes),0) WHERE key='business_revision';`)
    for (const op of ['INSERT','UPDATE','DELETE']) {
      const prefix=op==='DELETE' ? 'OLD.' : 'NEW.'
      db.exec(`CREATE TRIGGER broadcast_${kind}_${op} AFTER ${op} ON ${kind}
        BEGIN
          UPDATE settings SET value=CAST(value AS INTEGER)+1 WHERE key='business_revision';
          INSERT INTO desktop_business_changes VALUES ('${kind}',${key(prefix)},
            (SELECT CAST(value AS INTEGER) FROM settings WHERE key='business_revision'),${op==='DELETE' ? 'NULL' : record(prefix)})
          ON CONFLICT(kind,record_key) DO UPDATE SET revision=excluded.revision,record=excluded.record;
        END;`)
    }
  }
}

function businessJournal(db,source) {
  const since=db.prepare('SELECT revision FROM desktop_business_cursor WHERE device=?')
  const read=db.prepare('SELECT * FROM desktop_business_changes WHERE revision>? ORDER BY revision LIMIT 30')
  const advance=db.prepare(`INSERT INTO desktop_business_cursor VALUES (?,?) ON CONFLICT(device)
    DO UPDATE SET revision=max(revision,excluded.revision)`)
  return {
    source,
    pending(device) {
      const rows=read.all(since.get(device)?.revision ?? 0)
      let bytes=0
      const batch=[]
      for (const row of rows) {
        const size=Buffer.byteLength(row.record || '')+300
        if (batch.length && bytes+size>2_000_000) break
        bytes+=size
        const record=JSON.parse(row.record)
        batch.push({...row,record,group:recordGroup(row.kind,record)})
      }
      return batch
    },
    ack(device,revision) { advance.run(device,revision) },
  }
}
module.exports={installBusinessJournal,businessJournal}

function businessMirror(db,journal,getDevice,isCurrent,changed,request,signal) {
  const {labels,groups,recordTitle,recordFields}=require(existsSync(__dirname+'/business-core/business-records.cjs')
    ? './business-core/business-records.cjs' : '../billing-software/packages/business-core/business-records.cjs')
  db.exec(`CREATE TABLE IF NOT EXISTS business_cursor(device TEXT PRIMARY KEY,revision INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS business_records (
      device TEXT, source TEXT, source_label TEXT,kind TEXT,record_key TEXT,record_group TEXT,
      revision INTEGER,updated_at TEXT,record TEXT,PRIMARY KEY(device,source,kind,record_key));
    CREATE INDEX IF NOT EXISTS recent_business_records ON business_records(device,revision DESC);`)
  const cursor=db.prepare('SELECT revision FROM business_cursor WHERE device=?')
  const advance=db.prepare('INSERT INTO business_cursor VALUES (?,?) ON CONFLICT(device) DO UPDATE SET revision=excluded.revision')
  const upsert=db.prepare(`INSERT INTO business_records VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(device,source,kind,record_key)
    DO UPDATE SET source_label=excluded.source_label,record_group=excluded.record_group,
      revision=excluded.revision,updated_at=excluded.updated_at,record=excluded.record`)
  const remove=db.prepare('DELETE FROM business_records WHERE device=? AND source=? AND kind=? AND record_key=?')
  const list=db.prepare(`SELECT source,source_label,kind,record_key,updated_at,record FROM business_records WHERE device=?1
    AND (?2='' OR record_group=?2) AND (?3='' OR instr(lower(record),?3)>0 OR instr(lower(source_label),?3)>0)
    ORDER BY revision DESC LIMIT 51 OFFSET ?4`)
  const detail=db.prepare('SELECT kind,source,source_label,record FROM business_records WHERE device=? AND source=? AND kind=? AND record_key=?')
  let state='Waiting to sync shop records'
  let stateDevice

  async function rpc(device,method,params) {
    return request(device.url+'/rest/v1/rpc/'+method,{
      method:'POST',redirect:'error',headers:{apikey:device.key,'Content-Type':'application/json'},
      signal:AbortSignal.any([signal,AbortSignal.timeout(10000)]),
      body:JSON.stringify({p_device_id:device.device,p_token:device.token,...params}),
    })
  }
  function apply(device,rows,last) {
    if (!Array.isArray(rows) || rows.length>40) throw Error('Invalid shop records batch.')
    db.exec('BEGIN')
    try {
      for (const row of rows) {
        if (!row || !Number.isSafeInteger(row.revision) || row.revision<=last ||
            typeof row.source!=='string' || typeof row.source_label!=='string' ||
            !Object.hasOwn(labels,row.kind) || !Object.hasOwn(groups,row.record_group) ||
            typeof row.record_key!=='string' || !Number.isFinite(Date.parse(row.updated_at)) ||
            (row.record!==null && (!row.record || typeof row.record!=='object' || Array.isArray(row.record)))) throw Error('Invalid shop record.')
        if (row.record===null) remove.run(device,row.source,row.kind,row.record_key)
        else upsert.run(device,row.source,row.source_label,row.kind,row.record_key,row.record_group,row.revision,row.updated_at,JSON.stringify(row.record))
        last=row.revision
      }
      if (rows.length) advance.run(device,last)
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
    return last
  }
  function status() {
    if (!getDevice()) return 'Pair this desktop to sync shop records'
    return stateDevice && isCurrent(stateDevice) ? state : 'Waiting to sync shop records'
  }
  return {
    status,
    async run() {
      const device=getDevice()
      if (!device || signal.aborted) return
      const starting=status()
      stateDevice=device
      let updated=false
      try {
        for (let count=0;count<4;count++) {
          const entries=journal.pending(device.device)
          if (!entries.length) break
          const response=await rpc(device,'push_business_records',{p_source_id:journal.source,p_entries:entries})
          if (!response.ok) {
            state=response.status===404 ? 'Shop record sync is unavailable on this project'
              : [401,403].includes(response.status) ? 'Pair again to sync shop records' : 'Shop records waiting to upload'
            return
          }
          const recorded=await response.json()
          if (signal.aborted || !isCurrent(device)) return
          if (recorded!==entries.length) throw Error('Invalid shop records acknowledgement.')
          journal.ack(device.device,entries.at(-1).revision)
        }
        let after=cursor.get(device.device)?.revision ?? 0
        for (let count=0;count<4;count++) {
          const response=await rpc(device,'pull_business_records',{p_after:after})
          if (!response.ok) {
            state=response.status===404 ? 'Shop record sync is unavailable on this project'
              : [401,403].includes(response.status) ? 'Pair again to sync shop records' : 'Shop records waiting to download'
            return
          }
          const rows=await response.json()
          if (signal.aborted || !isCurrent(device)) return
          const next=apply(device.device,rows,after)
          updated=updated || next!==after
          after=next
          if (rows.length<40) {
            state=journal.pending(device.device).length ? 'Sending shop records' : 'Shop records up to date'
            return
          }
        }
        state='Catching up shop records'
      } catch {
        if (!signal.aborted && isCurrent(device)) state='Shop records waiting to reconnect'
      } finally {
        if (!signal.aborted && isCurrent(device) && (updated || state!==starting)) changed()
      }
    },
    list(group,term,page) {
      const device=getDevice()
      const pageNumber=Number.isSafeInteger(page) ? Math.max(0,Math.min(100000,page)) : 0
      const search=typeof term==='string' ? term.trim().toLowerCase().slice(0,120) : ''
      const records=device ? list.all(device.device,Object.hasOwn(groups,group) ? group : '',search,pageNumber*50) : []
      return {status:status(),groups:Object.entries(groups).map(([key,[label]])=>[key,label]),next:records.length>50,
        records:records.slice(0,50).map(({record,...row})=>({...row,
          label:labels[row.kind],title:recordTitle(row.kind,JSON.parse(record)),
          source_label:row.source===journal.source ? 'This desktop' : row.source_label}))}
    },
    detail(source,kind,key) {
      const device=getDevice()
      if (!device || [source,kind,key].some(value=>typeof value!=='string' || value.length>240)) return
      const row=detail.get(device.device,source,kind,key)
      if (!row) return
      const record=JSON.parse(row.record)
      return {title:recordTitle(row.kind,record),source:row.source_label,fields:recordFields(row.kind,record,row.source!=='website')}
    },
  }
}

module.exports.businessMirror=businessMirror
