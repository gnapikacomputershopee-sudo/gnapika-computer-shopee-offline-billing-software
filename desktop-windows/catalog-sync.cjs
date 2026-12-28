const { contactNumber } = require('./customers.cjs')

const fields={
  customers:['name','phone','altPhone','email','address','gstin','company','type','contact','notes',
    'creditLimit','creditDays','phoneKey','altPhoneKey','emailKey'],
  products:['sku','name','barcode','price','tax','hsn','brand','model','category','unit','description',
    'purchaseCost','warrantyProvider','warrantyMonths','warrantyTerms'],
}

const customerRecord=row=>{
  const phone=row.phone_number || '',altPhone=row.alt_phone_number || '',email=row.email || ''
  return {name:row.customer_name,phone,altPhone,email,address:row.address || '',gstin:row.gstin || '',
    company:row.desktop_company || '',type:row.customer_type || '',contact:row.primary_contact_person || '',
    notes:row.crm_notes || '',creditLimit:Math.round(Number(row.credit_limit || 0)*100),creditDays:Number(row.credit_period_days || 0),
    phoneKey:contactNumber(phone),altPhoneKey:contactNumber(altPhone),emailKey:email.toLowerCase()}
}

const productRecord=(row,prior)=>{
  const info=row.catalog_details || {}
  return {sku:row.sku,name:row.name,barcode:info.barcode || null,description:row.description || '',
    price:info.price ?? prior?.price ?? 0,tax:info.tax ?? prior?.tax ?? 1800,
    hsn:info.hsn || '',brand:info.brand || '',model:info.model || '',category:info.category || '',
    unit:info.unit || 'NOS',purchaseCost:info.purchaseCost ?? null,warrantyProvider:info.warrantyProvider || '',
    warrantyMonths:info.warrantyMonths || 0,warrantyTerms:info.warrantyTerms || ''}
}

function makeCatalogSync(db,transaction,source) {
  const pending=db.prepare(`SELECT c.kind,c.id,c.revision FROM desktop_catalog_changes c
    LEFT JOIN desktop_catalog_sent s ON s.device=? AND s.kind=c.kind AND s.id=c.id
    WHERE c.revision>coalesce(s.revision,0) ORDER BY c.revision,c.kind,c.id LIMIT 25`)
  const sent=db.prepare(`INSERT INTO desktop_catalog_sent VALUES (?,?,?,?,?)
    ON CONFLICT(device,kind,id) DO UPDATE SET revision=excluded.revision,conflict=excluded.conflict
    WHERE excluded.revision>=desktop_catalog_sent.revision`)
  const link=db.prepare(`INSERT INTO desktop_catalog_incoming VALUES (?,?,?,?)
    ON CONFLICT(device,kind,cloud_id) DO UPDATE SET id=excluded.id`)
  const mapped=db.prepare('SELECT id FROM desktop_catalog_incoming WHERE device=? AND kind=? AND cloud_id=?')
  const cloud=db.prepare('SELECT cloud_id FROM desktop_catalog_incoming WHERE device=? AND kind=? AND id=?')
  const cursor=db.prepare('SELECT revision FROM desktop_catalog_cursor WHERE device=?')
  const advance=db.prepare(`INSERT INTO desktop_catalog_cursor VALUES (?,?) ON CONFLICT(device) DO UPDATE SET revision=excluded.revision`)
  const suppress=db.prepare("UPDATE settings SET value=? WHERE key='catalog_applying'")
  const read=Object.fromEntries(Object.keys(fields).map(kind=>[kind,db.prepare('SELECT * FROM '+kind+' WHERE id=?')]))
  const upsert=Object.fromEntries(Object.entries(fields).map(([kind,columns])=>[kind,db.prepare(`INSERT INTO ${kind}(id,${columns.join(',')})
    VALUES (? ${',?'.repeat(columns.length)}) ON CONFLICT(id) DO UPDATE SET
    ${columns.map(key=>key+'=excluded.'+key).join(',')}`)]))
  const conflicts=db.prepare('SELECT count(*) AS count FROM desktop_catalog_sent WHERE device=? AND conflict=1')
  const inboundConflicts=db.prepare('SELECT count(*) AS count FROM desktop_catalog_conflicts WHERE device=?')
  const flag=db.prepare('INSERT OR IGNORE INTO desktop_catalog_conflicts VALUES (?,?,?)')
  const unflag=db.prepare('DELETE FROM desktop_catalog_conflicts WHERE device=? AND kind=? AND cloud_id=?')
  const productMatch=db.prepare(`SELECT * FROM products WHERE sku=? COLLATE NOCASE OR barcode=? COLLATE NOCASE LIMIT 2`)
  const customerMatch=db.prepare(`SELECT * FROM customers WHERE
    (phoneKey<>'' AND phoneKey IN (?1,?2)) OR (altPhoneKey<>'' AND altPhoneKey IN (?1,?2)) OR
    (emailKey<>'' AND emailKey=?3) LIMIT 2`)

  return {
    source,
    pending(device) {
      return pending.all(device).map(({kind,id,revision})=>{
        const row=read[kind].get(id)
        const keys=fields[kind].filter(key=>!key.endsWith('Key'))
        return {kind,id,revision,cloudId:cloud.get(device,kind,id)?.cloud_id,
          fields:Object.fromEntries(keys.map(key=>[key,row[key]]))}
      })
    },
    acknowledge(device,batch,answers) {
      if (!Array.isArray(answers) || answers.length!==batch.length) throw Error('Invalid catalog acknowledgement.')
      transaction(()=>answers.forEach((row,index)=>{
        const item=batch[index]
        if (row?.kind!==item.kind || row.id!==item.id || row.revision!==item.revision ||
            (row.conflict!==true && typeof row.cloudId!=='string')) throw Error('Invalid catalog acknowledgement.')
        sent.run(device,row.kind,row.id,row.revision,Number(row.conflict===true))
        if (!row.conflict) link.run(device,row.kind,row.cloudId,row.id)
      }))
    },
    after(device) { return cursor.get(device)?.revision ?? 0 },
    conflicts(device) { return conflicts.get(device).count+inboundConflicts.get(device).count },
    apply(device,rows) {
      if (!rows.length) return false
      let changed=false
      transaction(()=>{
        suppress.run('1')
        for (const {kind,id,revision,record} of rows) {
          const existing=mapped.get(device,kind,id)?.id
          const direct=read[kind].get(existing || id)
          const parsed=kind==='products' ? productRecord(record,direct) : customerRecord(record)
          const matches=kind==='products' ? productMatch.all(parsed.sku,parsed.barcode)
            : customerMatch.all(parsed.phoneKey,parsed.altPhoneKey,parsed.emailKey)
          const target=direct || (matches.length===1 && matches[0])
          if (matches.some(match=>match.id!==target?.id)) {
            flag.run(device,kind,id)
            continue
          }
          const localId=target?.id || id
          if (kind==='products' && target && record.catalog_details?.price==null) parsed.price=target.price
          if (kind==='products' && target && record.catalog_details?.tax==null) parsed.tax=target.tax
          const columns=fields[kind]
          if (!target || columns.some(key=>target[key]!==parsed[key])) {
            upsert[kind].run(localId,...columns.map(key=>parsed[key]))
            changed=true
          }
          link.run(device,kind,id,localId)
          unflag.run(device,kind,id)
        }
        advance.run(device,rows.at(-1).revision)
        suppress.run('0')
      })
      return changed
    },
  }
}

module.exports={makeCatalogSync,fields}
