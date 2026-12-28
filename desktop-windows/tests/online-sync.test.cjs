const assert=require('node:assert/strict')
const {test}=require('node:test')
const {mkdtempSync,rmSync}=require('node:fs')
const {tmpdir}=require('node:os')
const {join}=require('node:path')
const {makeOnlineSync}=require('../online-sync.cjs')
const {openStore}=require('../store.cjs')

test('online records catch up after reconnect and preserve the committed cursor across restarts',async ()=>{
  const folder=mkdtempSync(join(tmpdir(),'gnapika-online-'))
  let pairing={device:'device-a',token:'token-a',key:'key',url:'https://test.supabase.co'}
  let responses=[]
  const cursors=[]
  const now='2026-12-28T09:00:00Z'
  function row(kind,revision,record) {
    return {kind,record_id:kind+'-id',revision,updated_at:now,record}
  }
  const fetcher=async (_url,request)=>{
    cursors.push(JSON.parse(request.body).p_after)
    const next=responses.shift()
    if (!next) throw new Error('Offline')
    return {ok:true,json:async ()=>next}
  }
  let sync=makeOnlineSync(folder,()=>pairing,()=>{},fetcher)
  try {
    await sync.run()
    assert.match(sync.list().status,/reconnect/)
    assert.equal(sync.status(),sync.list().status)
    responses.push([row('invoices',1,{id:'invoices-id',invoice_number:'ONLINE-1',balance_due:100})])
    await sync.run()
    assert.equal(sync.status(),'Up to date')
    assert.equal(sync.list('invoices','ONLINE-1').records.length,1)
    responses.push([row('payments',2,{id:'payments-id',amount:100}),row('unknown',3,null)])
    await sync.run()
    assert.equal(sync.list('payments').records.length,0)
    sync.close()
    sync=makeOnlineSync(folder,()=>pairing,()=>{},fetcher)
    responses.push([row('payments',2,{id:'payments-id',amount:100}),row('invoices',3,null)])
    await sync.run()
    assert.deepEqual(cursors,[0,0,1,1])
    assert.equal(sync.list('payments').records[0].record.amount,100)
    assert.equal(sync.list('invoices').records.length,0)
    pairing={...pairing,device:'device-b'}
    assert.equal(sync.list().records.length,0)
    assert.equal(sync.status(),'Waiting to sync')
  } finally { sync.close(); rmSync(folder,{recursive:true,force:true}) }
})
test('desktop bills and payments retry after reconnect and keep their acknowledged revision',async ()=>{
  const folder=mkdtempSync(join(tmpdir(),'gnapika-sale-sync-'))
  const file=join(folder,'accounts.sqlite')
  const date='2026-12-28'
  const pairing={device:'test-device',token:'token',key:'key',url:'https://test.supabase.co'}
  const uploads=[]
  let offline=true
  let shop=openStore(file)
  const connect=()=>makeOnlineSync(folder,()=>pairing,()=>{},async (url,request)=>{
    if (offline) throw new Error('Offline')
    if (url.endsWith('/pull_shop_records')) return {ok:true,json:async()=>[]}
    uploads.push(JSON.parse(request.body))
    return {ok:true,json:async()=>1}
  },{pendingSalesSync:shop.pendingSalesSync,acknowledgeSalesSync:shop.acknowledgeSalesSync})
  let sync=connect()
  try {
    const bill=shop.sell({date,customer:'Test buyer',paid:0,items:[
      {description:'Test service',quantity:1,price:10000,discount:0,tax:0},
    ]})
    await sync.run()
    assert.equal(uploads.length,0)
    assert.equal(shop.pendingSalesSync(pairing.device).sales.length,1)
    sync.close()
    shop.close()
    shop=openStore(file)
    sync=connect()
    offline=false
    await sync.run()
    assert.equal(uploads[0].p_sales[0].invoice.id,bill.id)
    await sync.run()
    assert.equal(uploads.length,1)
    shop.collect({id:bill.id,date,method:'Cash',amount:4000})
    await sync.run()
    assert.equal(uploads.length,2)
    assert.equal(uploads[1].p_source_id,uploads[0].p_source_id)
    assert.equal(uploads[1].p_sales[0].invoice.due,6000)
    assert.equal(uploads[1].p_sales[0].payments[0].amount,4000)
    assert.equal(shop.pendingSalesSync(pairing.device).sales.length,0)
  } finally {
    sync.close()
    shop.close()
    rmSync(folder,{recursive:true,force:true})
  }
})
