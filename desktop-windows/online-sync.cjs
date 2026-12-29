const {syncSharedFinance}=require('./shared-finance.cjs')
const {businessMirror}=require('./business-sync.cjs')
const { DatabaseSync } = require('node:sqlite')
const { join } = require('node:path')

const kinds = new Set(['invoices','payments','customers','products','suppliers','purchase_receipts',
  'service_jobs','quotations','staff_attendance','daily_expenses','account_vouchers','stock_transfers','desktop_bill_payments'])

function makeOnlineSync(folder,getDevice,changed,request=fetch,salesStore) {
  const db = new DatabaseSync(join(folder,'online-records.sqlite'))
  db.exec('PRAGMA journal_mode=WAL;'+
    'CREATE TABLE IF NOT EXISTS cursors(device TEXT PRIMARY KEY, revision INTEGER NOT NULL);'+
    'CREATE TABLE IF NOT EXISTS records(device TEXT, kind TEXT, id TEXT, revision INTEGER, updated_at TEXT, payload TEXT, PRIMARY KEY(device,kind,id));'+
    'CREATE INDEX IF NOT EXISTS recent_online_records ON records(device,revision DESC);')
  const cursor=db.prepare('SELECT revision FROM cursors WHERE device=?')
  const updateCursor=db.prepare('INSERT INTO cursors VALUES (?,?) ON CONFLICT(device) DO UPDATE SET revision=excluded.revision')
  const put=db.prepare('INSERT INTO records VALUES (?,?,?,?,?,?) ON CONFLICT(device,kind,id) DO UPDATE SET revision=excluded.revision,updated_at=excluded.updated_at,payload=excluded.payload')
  const remove=db.prepare('DELETE FROM records WHERE device=? AND kind=? AND id=?')
  const search=db.prepare("SELECT kind,id,updated_at,payload FROM records WHERE device=?1 AND (?2='' OR kind=?2) "+
    "AND (?3='' OR instr(lower(payload),?3)>0) ORDER BY revision DESC LIMIT 500")
  const invoiceRows=db.prepare(`SELECT sale.id,sale.payload,buyer.payload AS buyer FROM records sale
    LEFT JOIN records buyer ON buyer.device=sale.device AND buyer.kind='customers'
      AND buyer.id=json_extract(sale.payload,'$.customer_id')
    WHERE sale.device=? AND sale.kind='invoices'`)
  const invoiceDetail=db.prepare("SELECT payload FROM records WHERE device=? AND kind='invoices' AND id=?")
  const invoicePayments=db.prepare(`SELECT payload FROM records WHERE device=? AND kind='payments'
    AND json_extract(payload,'$.invoice_id')=? ORDER BY json_extract(payload,'$.payment_date') DESC`)
  const catalogRows=db.prepare(`SELECT kind,id,revision,payload FROM records WHERE device=? AND revision>?
    AND kind IN ('customers','products') ORDER BY revision LIMIT 100`)
  const catalog=salesStore?.catalogSync
  let running
  let closed=false
  let state='Waiting to sync'
  let stateDevice
  let uploadState='Waiting to send desktop bills'
  let uploadDevice
  let catalogState='Waiting to sync customers and products'
  const stop=new AbortController()

  function commit(device,rows,since) {
    if (!Array.isArray(rows) || rows.length>75) throw new Error('Invalid records batch.')
    let last=since
    const externalPayments=[]
    db.exec('BEGIN')
    try {
      for (const row of rows) {
        if (!row || !kinds.has(row.kind) || typeof row.record_id!=='string' ||
            !Number.isSafeInteger(row.revision) || row.revision<=last ||
            typeof row.updated_at!=='string' || !Number.isFinite(Date.parse(row.updated_at)) ||
            (row.record!==null && (!row.record || row.record.id!==row.record_id))) throw new Error('Invalid online record.')
        if (row.record===null) remove.run(device,row.kind,row.record_id)
        else {
          put.run(device,row.kind,row.record_id,row.revision,row.updated_at,JSON.stringify(row.record))
          if (row.kind==='desktop_bill_payments') externalPayments.push(row.record)
        }
        last=row.revision
      }
      if (last!==since) updateCursor.run(device,last)
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
    if (salesStore?.applyExternalBillPayment) {
      for (const payment of externalPayments) {
        try { salesStore.applyExternalBillPayment(payment) } catch { /* ignore malformed/unmatched external payments */ }
      }
    }
    return last
  }

  const sameDevice = device => {
    const active=getDevice()
    return active?.device===device.device && active?.token===device.token && active?.url===device.url
  }
  const business=salesStore?.businessJournal && businessMirror(db,salesStore.businessJournal,getDevice,sameDevice,changed,request,stop.signal)
  const finance=salesStore?.sharedFinance && syncSharedFinance(salesStore.sharedFinance,getDevice,sameDevice,request,changed,stop.signal)
  function status() {
    if (!getDevice()) return 'Pair this desktop to see online records'
    const inbound=stateDevice && sameDevice(stateDevice) ? state : 'Waiting to sync'
    if (!salesStore) return inbound
    const outbound=uploadDevice && sameDevice(uploadDevice) ? uploadState : 'Waiting to send desktop bills'
    return inbound+' · '+outbound+(catalog ? ' · '+catalogState : '')+(business ? ' · '+business.status() : '')+(finance ? ' · '+finance.status() : '')
  }
  async function pull() {
    const device=getDevice()
    if (!device || closed) return
    let since=cursor.get(device.device)?.revision ?? 0
    let updated=false
    const startingState=stateDevice && sameDevice(stateDevice) ? state : 'Waiting to sync'
    state=startingState
    stateDevice=device
    try {
      for (let batch=0;batch<6;batch++) {
        const response=await request(device.url+'/rest/v1/rpc/pull_shop_records',{
          method:'POST',redirect:'error',headers:{apikey:device.key,'Content-Type':'application/json'},
          signal:AbortSignal.any([stop.signal,AbortSignal.timeout(8000)]),
          body:JSON.stringify({p_device_id:device.device,p_token:device.token,p_after:since}),
        })
        if (closed || !sameDevice(device)) return
        if (!response.ok) {
          state=[401,403].includes(response.status) ? 'Pair this desktop again'
            : response.status===404 ? 'Online sync is unavailable on this project' : 'Waiting to reconnect'
          return
        }
        const rows=await response.json()
        if (closed || !sameDevice(device)) return
        const next=commit(device.device,rows,since)
        updated ||= next!==since
        since=next
        if (rows.length<75) { state='Up to date'; return }
      }
      state='Catching up'
    } catch {
      if (!closed && sameDevice(device)) state='Waiting to reconnect'
    } finally {
      if (!closed && sameDevice(device) && (updated || state!==startingState)) changed()
    }
  }

  async function push() {
    const device=getDevice()
    if (!salesStore || !device || closed) return
    const old=uploadDevice && sameDevice(uploadDevice) ? uploadState : ''
    uploadDevice=device
    try {
      for (let batch=0;batch<4;batch++) {
        const {source,sales}=salesStore.pendingSalesSync(device.device)
        if (!sales.length) { uploadState='Desktop bills up to date'; return }
        const response=await request(device.url+'/rest/v1/rpc/push_desktop_sales',{
          method:'POST',redirect:'error',headers:{apikey:device.key,'Content-Type':'application/json'},
          signal:AbortSignal.any([stop.signal,AbortSignal.timeout(8000)]),
          body:JSON.stringify({p_device_id:device.device,p_token:device.token,p_source_id:source,p_sales:sales}),
        })
        if (closed || !sameDevice(device)) return
        if (!response.ok) {
          uploadState=response.status===404 ? 'Desktop billing sync is unavailable on this project'
            : [401,403].includes(response.status) ? 'Pair again to send desktop bills' : 'Waiting to send desktop bills'
          return
        }
        const ack=await response.json()
        if (!Number.isInteger(ack) || ack<0 || ack>sales.length) throw new Error('Invalid sales acknowledgement.')
        if (closed || !sameDevice(device)) return
        salesStore.acknowledgeSalesSync(device.device,sales.at(-1).revision)
      }
      uploadState='Sending desktop bills'
    } catch {
      if (!closed && sameDevice(device)) uploadState='Waiting to send desktop bills'
    } finally {
      if (!closed && sameDevice(device) && uploadState!==old) changed()
    }
  }

  async function syncCatalog() {
    const device=getDevice()
    if (!catalog || !device || closed) return
    const old=catalogState
    let updated=false
    let sent=false
    try {
      for (let index=0;index<4;index++) {
        const batch=catalog.pending(device.device)
        if (!batch.length) break
        const response=await request(device.url+'/rest/v1/rpc/push_desktop_catalog',{
          method:'POST',redirect:'error',headers:{apikey:device.key,'Content-Type':'application/json'},
          signal:AbortSignal.any([stop.signal,AbortSignal.timeout(8000)]),
          body:JSON.stringify({p_device_id:device.device,p_token:device.token,p_source_id:catalog.source,p_entries:batch}),
        })
        if (closed || !sameDevice(device)) return
        if (!response.ok) {
          catalogState=response.status===404 ? 'Customer and product sync is unavailable on this project' : 'Customers and products waiting to sync'
          return
        }
        const answers=await response.json()
        if (closed || !sameDevice(device)) return
        catalog.acknowledge(device.device,batch,answers)
        sent=true
      }
      if (catalog.pending(device.device).length) {
        catalogState='Sending customers and products'
        return
      }
      // Read the canonical profiles after the next pull rather than applying pre-upload snapshots.
      if (sent || !sameDevice(stateDevice ?? {}) || state!=='Up to date') return
      for (let index=0;index<4;index++) {
        const rows=catalogRows.all(device.device,catalog.after(device.device))
        if (!rows.length) break
        updated=catalog.apply(device.device,rows.map(({payload,...row})=>({...row,record:JSON.parse(payload)}))) || updated
      }
      const conflicts=catalog.conflicts(device.device)
      catalogState=conflicts ? `Customer or product matches need review (${conflicts})` : 'Customers and products synced'
    } catch {
      if (!closed && sameDevice(device)) catalogState='Customers and products waiting to sync'
    } finally {
      if (!closed && sameDevice(device) && (catalogState!==old || updated)) changed()
    }
  }

  function run() {
    if (!running && !closed) running=Promise.all([pull().then(syncCatalog),push(),business?.run(),finance?.run()]).finally(()=>{ running=undefined })
    return running
  }

  const timer=setInterval(()=>void run(),8000)
  return {
    run,status,business,
    invoices() {
      const device=getDevice()
      if (!device) return []
      return invoiceRows.all(device.device).map(({id,payload,buyer})=>{
        const invoice=JSON.parse(payload)
        const customer=(buyer && JSON.parse(buyer)) || invoice.invoice_snapshot?.customer || {}
        return {id,website:true,number:invoice.invoice_number,date:invoice.invoice_date?.slice(0,10) || '',
          customer:customer.customer_name || 'Walk-in customer',phone:customer.phone_number,
          total:Math.round(Number(invoice.total_grand_amount)*100),due:Math.round(Number(invoice.balance_due)*100)}
      })
    },
    invoice(id) {
      const device=getDevice()
      if (!device || typeof id!=='string') return
      const saved=invoiceDetail.get(device.device,id)
      if (!saved) return
      const record=JSON.parse(saved.payload)
      const buyerRow=record.customer_id
        ? db.prepare("SELECT payload FROM records WHERE device=? AND kind='customers' AND id=?").get(device.device,record.customer_id)
        : undefined
      const customer=(buyerRow && JSON.parse(buyerRow.payload)) || record.invoice_snapshot?.customer || {}
      return {record,customer,payments:invoicePayments.all(device.device,id).map(row=>JSON.parse(row.payload))}
    },
    list(kind='',filter='') {
      const device=getDevice()
      if (!device) return {status:status(),records:[]}
      const term=typeof filter==='string' ? filter.trim().slice(0,120).toLowerCase() : ''
      const records=search.all(device.device,kinds.has(kind) ? kind : '',term).map(({payload,...item})=>({...item,record:JSON.parse(payload)}))
      return {status:status(),records}
    },
    close() { closed=true;clearInterval(timer);stop.abort();db.close() },
  }
}

module.exports={makeOnlineSync}
