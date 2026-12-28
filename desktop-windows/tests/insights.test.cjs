const { test } = require('node:test')
const assert = require('node:assert/strict')
const { DatabaseSync } = require('node:sqlite')
const { mkdtempSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { openStore } = require('../store.cjs')

const today = '2026-12-26'
const yesterday = '2026-12-25'
const line = {description:'Repair labour',quantity:1,price:20000,discount:0,tax:0}

test('customer history keeps same-name accounts separate and finds legacy records by contact',()=>{
  const folder = mkdtempSync(join(tmpdir(),'gnapika-insights-'))
  const path = join(folder,'accounts.sqlite')
  const shop = openStore(path)
  try {
    const customer = shop.saveCustomer({name:'Sample Customer',phone:'98765 43210'})
    const other = shop.saveCustomer({name:customer.name,phone:'9000000001'})
    const job = shop.saveService({date:today,name:customer.name,customerId:customer.id,serviceType:'Repair',
      deviceType:'Laptop',serial:'DEVICE-01',status:'Received',amount:20000,details:'Charging issue'})
    const sale = shop.sell({date:today,customer:customer.name,customerId:customer.id,serviceId:job.id,
      method:'Cash',items:[line]})
    const otherSale = shop.sell({date:today,customer:other.name,customerId:other.id,method:'Cash',items:[line]})
    const db = new DatabaseSync(path)
    try {
      const insert = db.prepare('INSERT INTO invoices (id,number,date,customer,subtotal,tax,total,paid,details) VALUES (?,?,?,?,20000,0,20000,0,?)')
      insert.run('legacy','LEGACY-01',yesterday,customer.name,JSON.stringify({phone:'+91-98765-43210'}))
      insert.run('ambiguous','LEGACY-02',yesterday,customer.name,'{}')
      insert.run('conflict','LEGACY-03',yesterday,customer.name,JSON.stringify({phone:customer.phone,altPhone:other.phone}))
      db.prepare('INSERT INTO d_bills VALUES (?,?,?,?,?,?)')
        .run('old-d-bill','DB-OLD',yesterday,customer.name,20000,JSON.stringify({phone:'+91-98765-43210',lines:[]}))
      db.prepare("INSERT INTO directory VALUES (?,'repairs',?,?,?,?,'Delivered',0,?)")
        .run('old-job',customer.name,'09876543210','Older service record',yesterday,'REP-OLD')
    } finally { db.close() }

    const history = shop.customerHistory(customer.id)
    assert.equal(history.customer.id,customer.id)
    assert.deepEqual(history.invoices.map(item=>item.id),[sale.id,'legacy'])
    assert.deepEqual(history.dBills.map(item=>item.id),['old-d-bill'])
    assert.deepEqual(history.services.map(item=>[item.id,item.invoiceId]),[[job.id,sale.id],['old-job',null]])
    assert.equal(history.services[0].serial,'DEVICE-01')
    assert.deepEqual(shop.customerHistory(other.id).invoices.map(item=>item.id),[otherSale.id])
    assert.deepEqual(shop.customerHistory(other.id).dBills,[])
  } finally { shop.close(); rmSync(folder,{recursive:true,force:true}) }
})

test('dashboard totals use invoice dates for sales and receipt dates for collections',()=>{
  const shop = openStore(':memory:')
  try {
    const previous = shop.sell({date:yesterday,customer:'Walk-in',method:'Cash',paid:2000,items:[line]})
    shop.collect({id:previous.id,date:today,method:'UPI',amount:5000})
    const sale = shop.sell({date:today,customer:'Walk-in',method:'Cash',paid:3000,items:[line]})
    shop.expense({date:today,category:'Stationery',memo:'Paper',method:'Cash',amount:500})
    const oldRange = shop.dashboard(yesterday,yesterday,today)
    assert.equal(oldRange.sales.billed,20000)
    assert.equal(oldRange.sales.due,13000)
    assert.equal(oldRange.todayIncome,8000)
    assert.equal(oldRange.todaySales,20000)
    assert.equal(oldRange.todayExpenses,500)
    assert.deepEqual(oldRange.trend.map(item=>[item.bucket,item.inflow,item.outflow]),[[yesterday,2000,0]])

    const current = shop.dashboard(today,today,today)
    assert.deepEqual(current.recent.map(item=>item.id),[sale.id])
    assert.deepEqual(current.collections.map(item=>[item.account,item.amount]),[['BANK',5000],['CASH',3000]])
    const monthly = shop.dashboard('2026-10-01',today,today)
    assert.equal(monthly.period,'month')
    assert.deepEqual(monthly.trend.map(item=>[item.bucket,item.inflow,item.outflow]),[['2026-12',10000,500]])
    assert.throws(()=>shop.dashboard(today,yesterday,today),/end date/)
  } finally { shop.close() }
})

test('cash flow tracks payments on their posting dates and excludes cash-to-bank transfers',()=>{
  const shop=openStore(':memory:')
  try {
    const purchase=shop.savePurchase({date:yesterday,reference:'TEST-01',supplier:'Sample supplier',
      lines:[{sku:'TEST',name:'Mouse',quantity:2,unitCost:10000}],paid:5000,method:'Cash'})
    shop.payPurchase({id:purchase.id,date:today,amount:3000,method:'UPI'})
    shop.expense({date:today,category:'Courier',memo:'Delivery',method:'Cash',amount:700})
    shop.voucher({date:today,kind:'Receipt',memo:'Capital',debit:'BANK',credit:'CAPITAL',amount:8000})
    shop.voucher({date:today,kind:'Payment',memo:'Miscellaneous payment',debit:'CLEARING',credit:'CASH',amount:500})
    shop.voucher({date:today,kind:'Contra',memo:'Deposit',debit:'BANK',credit:'CASH',amount:2000})
    shop.voucher({date:today,kind:'Journal',memo:'Noncash entry',debit:'EXPENSE',credit:'AP',amount:950})
    const current=shop.dashboard(today,today,today)
    assert.deepEqual(current.flow,{inflow:8000,outflow:4200,supplierPayments:3000,expenses:700})
    assert.equal(current.todayOutflow,4200)
    assert.equal(current.purchaseTotals.billed,0)
    assert.equal(current.purchaseTotals.due,0)
    assert.equal(current.balances.supplierDue,12000)
    const entire=shop.dashboard(yesterday,today,today)
    assert.deepEqual({...entire.purchaseTotals},{billed:20000,due:12000})
    assert.deepEqual(entire.trend.map(item=>[item.bucket,item.inflow,item.outflow]),[[yesterday,0,5000],[today,8000,4200]])
  } finally { shop.close() }
})
