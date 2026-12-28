const assert=require('node:assert/strict')
const {test}=require('node:test')
const {mkdtempSync,rmSync}=require('node:fs')
const {tmpdir}=require('node:os')
const {join}=require('node:path')
const {DatabaseSync}=require('node:sqlite')
const {openStore}=require('../store.cjs')
const {makeOnlineSync}=require('../online-sync.cjs')

test('shop records queue independently of backup and remain visible offline without posting remote entries',async ()=>{
  const folder=mkdtempSync(join(tmpdir(),'gnapika-shop-records-'))
  const filename=join(folder,'accounts.sqlite')
  const date='2026-12-28'
  let store=openStore(filename)
  const device={device:'catalog-device',url:'https://test.supabase.co',key:'key',token:'token'}
  let offline=true
  let revision=1
  let sent=[]
  const remote=[{source:'website',source_label:'Website',kind:'daily_expenses',record_key:'web-expense',
    record_group:'accounts',revision:1,updated_at:date+'T00:00:00Z',record:{reason:'Courier',cost:40}}]
  const request=async (url,options)=>{
    if (offline) throw Error('Offline')
    const method=url.split('/').at(-1)
    const body=JSON.parse(options.body)
    if (method==='push_business_records') {
      sent.push(...body.p_entries)
      for (const entry of body.p_entries) remote.push({...entry,source:body.p_source_id,source_label:'Desktop',
        record_group:entry.group,revision:++revision,updated_at:date+'T00:00:00Z'})
      return {ok:true,json:async()=>body.p_entries.length}
    }
    if (method==='pull_business_records') return {ok:true,json:async()=>remote.filter(row=>row.revision>body.p_after)}
    throw Error('Unexpected RPC '+method)
  }
  const connect=()=>makeOnlineSync(folder,()=>device,()=>{},request,{
    businessJournal:store.businessJournal,pendingSalesSync:()=>({sales:[]}),
  })
  let sync=connect()
  try {
    store.expense({date,category:'Transport',memo:'Offline vehicle expense',method:'Cash',amount:5960})
    await sync.run()
    assert.ok(store.businessJournal.pending(device.device).some(row=>row.kind==='expenses'))
    assert.equal(sent.length,0)
    sync.close()
    store.close()
    store=openStore(filename)
    sync=connect()
    offline=false
    await sync.run()
    assert.equal(store.businessJournal.pending(device.device).length,0)
    assert.ok(sent.some(row=>row.kind==='postings'))
    const previous=sent.length
    await sync.run()
    assert.equal(sent.length,previous)
    offline=true
    await sync.run()
    assert.equal(sync.business.list('accounts','courier',0).records[0].source_label,'Website')
    const detail=sync.business.detail('website','daily_expenses','web-expense')
    assert.deepEqual(detail.fields,[['Reason','Courier'],['Cost',40]])
    assert.ok(!store.expenses().some(row=>row.memo==='Courier'))
    const writer=new DatabaseSync(filename)
    const id=sent.find(row=>row.kind==='expenses').record_key
    writer.prepare('DELETE FROM expenses WHERE id=?').run(id)
    writer.close()
    offline=false
    await sync.run()
    assert.equal(sent.at(-1).record,null)
    assert.equal(sync.business.list('accounts','offline vehicle',0).records.some(row=>row.kind==='expenses'),false)
  } finally {
    sync.close()
    store.close()
    rmSync(folder,{recursive:true,force:true})
  }
})
