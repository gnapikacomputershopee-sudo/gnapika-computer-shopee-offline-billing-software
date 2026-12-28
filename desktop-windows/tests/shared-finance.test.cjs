const assert=require('node:assert/strict')
const {test}=require('node:test')
const {mkdtempSync,rmSync}=require('node:fs')
const {tmpdir}=require('node:os')
const {join}=require('node:path')
const {openStore}=require('../store.cjs')
const {syncSharedFinance}=require('../shared-finance.cjs')

test('offline stock and voucher edits reconcile with shared balances after restart',async ()=>{
  const folder=mkdtempSync(join(tmpdir(),'gnapika-shared-finance-'))
  const file=join(folder,'accounts.sqlite')
  const device={device:'paired-device',url:'https://test.supabase.co',key:'anon',token:'token'}
  const date='2026-12-28'
  let store=openStore(file)
  let online=false,version=0,revision=1,uploaded
  const remote=[
    {kind:'stock',sku:'SHARED-SKU',other:2},
    {kind:'posting',id:'website-expense',date,type:'Expense',reference:'Website courier',account:'EXPENSE',debit:420,credit:0},
    {kind:'posting',id:'website-expense',date,type:'Expense',reference:'Website courier',account:'CASH',debit:0,credit:420},
  ]
  const connect=()=>syncSharedFinance(store.sharedFinance,()=>device,()=>true,async (endpoint,options)=>{
    if (!online) throw Error('Offline')
    const body=JSON.parse(options.body)
    if (endpoint.endsWith('save_desktop_voucher')) {
      const draft=body.p_voucher
      assert.equal(draft.edit_version,version)
      uploaded=draft
      revision++
      return {ok:true,json:async()=>++version}
    }
    const rows=[...remote]
    if (uploaded) {
      rows.push({...uploaded,kind:'voucher',type:uploaded.kind,edit_version:version})
      rows.push({kind:'posting',id:uploaded.id,date,type:uploaded.kind,reference:uploaded.memo,account:uploaded.debit_account,debit:uploaded.amount*100,credit:0})
      rows.push({kind:'posting',id:uploaded.id,date,type:uploaded.kind,reference:uploaded.memo,account:uploaded.credit_account,debit:0,credit:uploaded.amount*100})
    }
    return {ok:true,json:async()=>body.p_revision===revision ? {revision,unchanged:true} : {revision,rows}}
  },()=>{},new AbortController().signal)
  let sync=connect()
  try {
    const product=store.product({name:'Shared item',sku:'SHARED-SKU',price:10000,tax:1800,openingStock:3,date})
    const voucher={date,kind:'Journal',memo:'Owner capital',debit:'CASH',credit:'CAPITAL',amount:1000}
    const id=store.voucher(voucher,device.device)
    await sync.run()
    assert.equal(version,0)
    assert.equal(store.ledger(date,date,undefined,device.device).totals.CASH.debit,1000)
    store.close()
    store=openStore(file)
    sync=connect()
    online=true
    await sync.run()
    assert.equal(store.sharedFinance.stocks(device.device,store.products())[0].stock,5)
    assert.equal(store.sharedFinance.vouchers(device.device)[0].pending,false)
    assert.equal(store.ledger(date,date,undefined,device.device).totals.CASH.debit,1000)
    assert.equal(store.ledger(date,date,undefined,device.device).totals.CASH.credit,420)
    assert.equal(store.expenses().length,0)
    store.addStock({productId:product.id,date,quantity:-2})
    assert.equal(store.sharedFinance.stocks(device.device,store.products())[0].stock,3)
    store.voucher({...voucher,id,version,amount:2700},device.device)
    assert.equal(store.ledger(date,date,undefined,device.device).totals.CASH.debit,2700)
    await sync.run()
    assert.equal(store.sharedFinance.vouchers(device.device)[0].edit_version,2)
    assert.equal(store.ledger(date,date,undefined,device.device).totals.CASH.debit,2700)
  } finally {
    store.close()
    rmSync(folder,{recursive:true,force:true})
  }
})
