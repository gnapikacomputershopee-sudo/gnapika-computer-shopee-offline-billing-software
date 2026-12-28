const {randomUUID}=require('node:crypto')

function installSharedFinance(db) {
  db.exec(`CREATE TABLE shared_finance_cache(device TEXT PRIMARY KEY,revision INTEGER NOT NULL,rows TEXT NOT NULL);
    CREATE TABLE shared_voucher_queue (
      request_id TEXT PRIMARY KEY,device TEXT NOT NULL,voucher_id TEXT NOT NULL,draft TEXT NOT NULL,
      accepted INTEGER,failed INTEGER NOT NULL DEFAULT 0, UNIQUE(device,voucher_id));
    CREATE INDEX shared_voucher_device ON shared_voucher_queue(device,failed,accepted);`)
}
function sharedFinance(db,source) {
  const cached=db.prepare('SELECT revision,rows FROM shared_finance_cache WHERE device=?')
  const drafts=db.prepare('SELECT * FROM shared_voucher_queue WHERE device=? ORDER BY rowid')
  const next=db.prepare('SELECT * FROM shared_voucher_queue WHERE device=? AND failed=0 AND accepted IS NULL ORDER BY rowid LIMIT 1')
  const accept=db.prepare('UPDATE shared_voucher_queue SET accepted=? WHERE request_id=?')
  const reject=db.prepare('UPDATE shared_voucher_queue SET failed=1 WHERE request_id=?')
  const write=db.prepare(`INSERT INTO shared_finance_cache VALUES (?,?,?) ON CONFLICT(device)
    DO UPDATE SET revision=excluded.revision,rows=excluded.rows`)
  const cleanup=db.prepare('DELETE FROM shared_voucher_queue WHERE device=? AND voucher_id=? AND accepted<=?')
  const insert=db.prepare(`INSERT INTO shared_voucher_queue(request_id,device,voucher_id,draft) VALUES(?,?,?,?)
    ON CONFLICT(device,voucher_id) DO UPDATE SET request_id=excluded.request_id,draft=excluded.draft,accepted=NULL,failed=0
    WHERE shared_voucher_queue.failed=1`)
  function data(device) {
    const snapshot=cached.get(device)
    return {revision:snapshot?.revision ?? -1,rows:JSON.parse(snapshot?.rows ?? '[]')}
  }
  function replace(device,revision,rows) {
    db.exec('BEGIN IMMEDIATE')
    try {
      write.run(device,revision,JSON.stringify(rows))
      for (const row of rows) if (row.kind==='voucher') cleanup.run(device,row.id,row.edit_version)
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
  function queue(device,draft,requestId) {
    if (draft.edit_version) {
      const current=data(device).rows.find(row=>row.kind==='voucher' && row.id===draft.id)
      if (current?.edit_version!==draft.edit_version) throw Error('Voucher has changed. Reopen the latest version.')
    }
    if (!insert.run(requestId || randomUUID(),device,draft.id,JSON.stringify(draft)).changes) {
      throw Error('This voucher already has a change waiting to sync.')
    }
    return draft.id
  }
  function vouchers(device) {
    if (!device) return []
    const rows=data(device).rows.filter(row=>row.kind==='voucher')
    const pending=new Map(drafts.all(device).map(row=>[row.voucher_id,row]))
    const entries=new Map(rows.map(row=>[row.id,{...row,pending:pending.has(row.id) && !pending.get(row.id).failed,
      conflict:!!pending.get(row.id)?.failed}]))
    for (const row of pending.values()) {
      if (row.failed && entries.has(row.voucher_id)) continue
      const draft=JSON.parse(row.draft)
      entries.set(draft.id,{...draft,type:draft.kind,pending:!row.failed,conflict:!!row.failed})
    }
    return [...entries.values()].sort((a,b)=>b.voucher_date.localeCompare(a.voucher_date))
  }
  function ledger(device) {
    if (!device) return []
    const pending=drafts.all(device).filter(row=>!row.failed).map(row=>JSON.parse(row.draft))
    const ids=new Set(pending.map(row=>row.id))
    return [...data(device).rows.filter(row=>row.kind==='posting' && !ids.has(row.id)),...pending.flatMap(row=>[
      {date:row.voucher_date,type:row.kind,reference:row.memo,account:row.debit_account,debit:Math.round(row.amount*100),credit:0},
      {date:row.voucher_date,type:row.kind,reference:row.memo,account:row.credit_account,debit:0,credit:Math.round(row.amount*100)},
    ])]
  }
  function stocks(device,products) {
    if (!device) return products
    const quantities=new Map(data(device).rows.filter(row=>row.kind==='stock').map(row=>[row.sku.toLowerCase(),row.other]))
    return products.map(row=>({...row,stock:Number((row.stock+(quantities.get(row.sku.toLowerCase()) ?? 0)).toFixed(3))}))
  }
  return {source,data,next,accept,reject,replace,queue,vouchers,ledger,stocks}
}

function syncSharedFinance(store,getDevice,isCurrent,request,changed,signal) {
  let state='Waiting for shared stock and accounts'
  let selected
  const status=()=>selected && isCurrent(selected) ? state : 'Waiting for shared stock and accounts'
  return {status,async run() {
    const device=getDevice()
    if (!device || signal.aborted) return
    const before=status()
    selected=device
    let updated=false
    async function call(rpc,params) {
      const response=await request(device.url+'/rest/v1/rpc/'+rpc,{
        method:'POST',redirect:'error',headers:{apikey:device.key,'Content-Type':'application/json'},
        body:JSON.stringify({p_device_id:device.device,p_token:device.token,...params}),
        signal:AbortSignal.any([signal,AbortSignal.timeout(10000)]),
      })
      const data=await response.json()
      if (signal.aborted || !isCurrent(device)) throw Error('Pairing changed.')
      if (!response.ok) {
        const error=Error('Shared accounting is waiting to reconnect.')
        error.code=data.code
        throw error
      }
      return data
    }
    try {
      for (let index=0;index<12;index++) {
        const row=store.next.get(device.device)
        if (!row) break
        try {
          const version=await call('save_desktop_voucher',{p_request:row.request_id,p_voucher:JSON.parse(row.draft)})
          if (!Number.isSafeInteger(version) || version<1) throw Error('Invalid voucher acknowledgement.')
          store.accept.run(version,row.request_id)
          updated=true
        } catch (error) {
          if (!['23505','22023','23514'].includes(error.code)) throw error
          store.reject.run(row.request_id)
          updated=true
        }
      }
      let revision=store.data(device.device).revision
      const rows=[]
      while (!signal.aborted) {
        const response=await call('pull_shared_finance',{p_source:store.source,p_revision:revision,p_offset:rows.length})
        if (response.unchanged) break
        if (response.restart) {
          state='Shared stock and accounts catching up'
          return
        }
        if (!Number.isSafeInteger(response.revision) || !Array.isArray(response.rows) || response.rows.length>300) {
          throw Error('Invalid shared stock and accounts snapshot.')
        }
        revision=response.revision
        rows.push(...response.rows)
        if (response.rows.length<300) {
          store.replace(device.device,revision,rows)
          updated=true
          break
        }
      }
      const conflicts=store.vouchers(device.device).filter(row=>row.conflict).length
      state=conflicts ? `Voucher changes need review (${conflicts})` : 'Shared stock and accounts up to date'
    } catch {
      if (!signal.aborted && isCurrent(device)) state='Shared stock and accounts waiting to reconnect'
    } finally {
      if (!signal.aborted && isCurrent(device) && (updated || state!==before)) changed()
    }
  }}
}
module.exports={installSharedFinance,sharedFinance,syncSharedFinance}
