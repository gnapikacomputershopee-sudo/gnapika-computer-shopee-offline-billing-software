const { test } = require('node:test')
const assert = require('node:assert/strict')
const { DatabaseSync } = require('node:sqlite')
const { randomUUID } = require('node:crypto')
const { mkdtempSync,rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { openStore } = require('../store.cjs')

const date = '2026-12-26'

test('purchase entry creates a named product on save and reuses its HSN on the next bill',()=>{
  const shop=openStore(':memory:')
  try {
    const draft={date,supplier:'Sample supplier',reference:'NEW-ITEM-1'}
    const newItem={name:'USB Dock',newProduct:true,quantity:2,unitCost:180000,cgst:900,sgst:900,
      serials:['DOCK-A','DOCK-B']}
    assert.throws(()=>shop.savePurchase({...draft,lines:[newItem]}),/Enter the HSN/)
    assert.equal(shop.products().length,0)
    const bill=shop.savePurchase({...draft,lines:[{...newItem,hsn:'84718000'}]})
    const [item]=shop.products()
    assert.match(item.sku,/^PUR-/)
    assert.equal(item.hsn,'84718000')
    assert.equal(item.stock,2)
    assert.deepEqual(bill.lines[0].serials,['DOCK-A','DOCK-B'])

    const next={...draft,reference:'NEW-ITEM-2'}
    const repeatPurchase=shop.savePurchase({...next,lines:[{productId:item.id,quantity:2,unitCost:175000,igst:1800,serials:['8906108619156','8906108619156']}]})
    assert.equal(repeatPurchase.lines[0].serials.length,2)
    assert.equal(shop.availableSerials(item.id).filter(s=>s.serial==='8906108619156').length,2)
    const existing=shop.savePurchase({...draft,reference:'NEW-ITEM-2B',lines:[{productId:item.id,quantity:1,unitCost:175000,igst:1800,serials:['DOCK-C']}]})
    assert.equal(existing.lines[0].hsn,item.hsn)
    const reused=shop.savePurchase({...draft,reference:'NEW-ITEM-3',lines:[{...newItem,name:'usb dock',
      quantity:1,hsn:item.hsn,serials:[]}]})
    assert.equal(reused.lines[0].productId,item.id)
    assert.equal(shop.products().length,1)
    assert.equal(shop.products()[0].stock,6)
    const another=shop.savePurchase({...draft,supplier:'Different supplier',lines:[
      {productId:item.id,quantity:1,unitCost:175000},
    ]})
    shop.payPurchase({id:existing.id,date,amount:50000,method:'UPI'})
    const history=shop.supplierHistory(bill.supplier_id)
    assert.equal(history.supplier.name,draft.supplier)
    assert.deepEqual(history.bills.map(entry=>entry.id),[reused.id,existing.id,repeatPurchase.id,bill.id])
    assert.equal(history.bills[1].due,existing.total-50000)
    assert.deepEqual(history.payments.map(entry=>[entry.billId,entry.amount]),[[existing.id,50000]])
    assert.deepEqual(shop.supplierHistory(another.supplier_id).bills.map(entry=>entry.id),[another.id])
    assert.equal(shop.purchaseBill(existing.id).payments[0].amount,50000)
    assert.deepEqual(shop.purchaseBill(bill.id).payments,[])
    assert.deepEqual(shop.purchaseBill(another.id).payments,[])
  } finally { shop.close() }
})

test('purchase, supplier payments, serial sale, stock movements and ledger are atomic',()=>{
  const folder = mkdtempSync(join(tmpdir(),'gnapika-purchase-'))
  const dbPath = join(folder,'desk.sqlite')
  const shop = openStore(dbPath)
  try {
    const purchase = {date,reference:'INV-001',supplier:'Sample Supplier',gstin:'37ABCDE1234F1Z5',
      phone:'8888888888',address:'Sample address',paid:5000,method:'UPI',lines:[
        {name:'Laptop',sku:'NB-001',hsn:'8471',quantity:2,unitCost:100000,cgst:900,sgst:900,serials:['NOTEBOOK-A','NOTEBOOK-B']},
        {name:'Mouse',sku:'MO-001',quantity:3,unitCost:10000,igst:1800,serials:[]},
      ]}
    const bill = shop.savePurchase(purchase)
    assert.equal(bill.subtotal,230000)
    assert.equal(bill.tax,41400)
    assert.equal(bill.due,266400)
    assert.equal(shop.suppliers()[0].gstin,purchase.gstin)
    assert.throws(()=>shop.savePurchase(purchase),/already saved/)
    assert.throws(()=>shop.savePurchase({...purchase,reference:'INV-002',lines:[purchase.lines[0],{...purchase.lines[1],sku:'ROLLBACK',serials:['ONLY-ONE']}]}),/one serial number per unit/)
    assert.equal(shop.products().length,2)
    assert.equal(shop.payPurchase({id:bill.id,date,amount:10000,method:'Cash'}).due,256400)
    assert.throws(()=>shop.payPurchase({id:bill.id,date,amount:256401,method:'Cash'}),/out of range/)
    assert.equal(shop.payPurchase({id:bill.id,date,amount:256400,method:'Bank transfer'}).due,0)
    const paidBill=shop.purchaseBill(bill.id)
    assert.equal(paidBill.paid,bill.total)
    assert.equal(paidBill.due,0)
    assert.deepEqual(paidBill.payments.map(({date:paymentDate,method,amount})=>[paymentDate,method,amount]),[
      [date,'UPI',5000],[date,'Cash',10000],[date,'Bank transfer',256400],
    ])
    const item = shop.stockSerial('notebook-a')
    assert.deepEqual(shop.availableSerials(item.id,'notebook').map(row=>row.serial),['NOTEBOOK-A','NOTEBOOK-B'])
    const line = {productId:item.id,serial:'',quantity:1,price:120000,discount:0,tax:1800}
    const sale = {date,customer:'Sample customer',method:'Cash',items:[line]}
    assert.throws(()=>shop.sell(sale),/Choose an available serial/)
    const saved = shop.sell({...sale,paid:1000,items:[{...line,serial:item.serial}]})
    assert.equal(saved.lines[0].serial,'NOTEBOOK-A')
    assert.equal(shop.stockSerial('NOTEBOOK-A'),undefined)
    assert.equal(shop.stockSerial('NOTEBOOK-A',true).sold,1)
    assert.deepEqual(shop.availableSerials(item.id).map(row=>row.serial),['NOTEBOOK-B'])
    assert.throws(()=>shop.sell({...sale,items:[{...line,serial:item.serial}]}),/already been sold/)
    assert.equal(shop.products().find(row=>row.id===item.id).stock,1)
    const paid = shop.collect({id:saved.id,date,amount:saved.due,method:'UPI'})
    assert.equal(paid.due,0)
    const ledger = shop.ledger(date,date).totals
    assert.equal(ledger.AP.debit,ledger.AP.credit)
    assert.equal(ledger.AR.debit,ledger.AR.credit)
    assert.equal(ledger.INPUT_GST.debit,41400)
    const read = new DatabaseSync(dbPath,{readOnly:true})
    try {
      assert.equal(read.prepare('SELECT sum(amount) AS total FROM payment_records WHERE purchase_id=?').get(bill.id).total,bill.total)
      assert.equal(read.prepare('SELECT sum(amount) AS total FROM payment_records WHERE invoice_id=?').get(saved.id).total,saved.total)
      assert.deepEqual(read.prepare('SELECT quantity FROM stock_movements ORDER BY rowid').all().map(row=>row.quantity),[2,3,-1])
    } finally { read.close() }
  } finally { shop.close();rmSync(folder,{recursive:true,force:true}) }
})

test('service intake saves customer details, records status history and links exactly one invoice',()=>{
  const shop = openStore(':memory:')
  try {
    const job = {date,name:'Service Test',phone:'9999999000',altPhone:'9999999001',email:'service@example.test',
      address:'Sample location',gstin:'',serviceType:'Hardware Repair',deviceType:'Laptop',brand:'Example',
      model:'A1',serial:'DEV001',accessories:'Charger',details:'Power issue',amount:20000}
    assert.throws(()=>shop.saveService({...job,status:'Delivered'}),/start as Received/)
    const created = shop.saveService({...job,status:'Received'})
    assert.equal(shop.customers(job.phone)[0].id,created.customerId)
    assert.equal(shop.service(created.id).accessories,'Charger')
    assert.throws(()=>shop.saveService({...job,id:created.id,status:'Delivered'}),/cannot move/)
    const completed = shop.saveService({...job,id:created.id,status:'Completed',customerId:created.customerId})
    const sale = {date,customer:completed.name,customerId:completed.customerId,serviceId:completed.id,method:'Cash',
      items:[{description:'Hardware repair',quantity:1,price:completed.amount,discount:0,tax:1800}]}
    const invoice = shop.sell(sale)
    assert.equal(shop.service(created.id).invoice_id,invoice.id)
    assert.throws(()=>shop.sell(sale),/already has an invoice/)
    assert.deepEqual(shop.service(created.id).nextStatuses,['Delivered'])
    assert.throws(()=>shop.setServiceStatus({id:created.id,status:'Waiting for Parts'}),/cannot move/)
    const delivered=shop.setServiceStatus({id:created.id,status:'Delivered',requestId:randomUUID()})
    assert.equal(delivered.invoice_id,invoice.id)
    assert.equal(delivered.serial,job.serial)
    assert.deepEqual(delivered.nextStatuses,[])
    assert.deepEqual(shop.serviceHistory(created.id).map(entry=>entry.status),['Delivered','Completed','Received'])
    assert.throws(()=>shop.saveService({...job,id:created.id,status:'In Progress'}),/cannot move/)
  } finally { shop.close() }
})

test('save requests and their sync events remain idempotent across restarts',()=>{
  const folder = mkdtempSync(join(tmpdir(),'gnapika-replay-'))
  const dbPath = join(folder,'desk.sqlite')
  const sale = {date,customer:'Replay Test',method:'Cash',paid:100,requestId:randomUUID(),
    items:[{description:'Service',quantity:1,price:1000,discount:0,tax:1800}]}
  let first
  try {
    const beforeRestart = openStore(dbPath)
    try {
      first = beforeRestart.sell(sale)
      assert.equal(beforeRestart.outboxPending(),1)
      assert.throws(()=>beforeRestart.sell({...sale,paid:101}),/already has a different/)
      assert.equal(beforeRestart.outboxPending(),1)
    } finally { beforeRestart.close() }
    const afterRestart = openStore(dbPath)
    try {
      const receipt = {date,id:first.id,method:'UPI',amount:50,requestId:randomUUID()}
      const collected = afterRestart.collect(receipt)
      assert.deepEqual(afterRestart.collect(receipt),collected)
      assert.deepEqual(afterRestart.sell({...sale,items:[{tax:1800,discount:0,price:1000,quantity:1,description:'Service'}]}),first)
      assert.equal(afterRestart.outboxPending(),2)
      assert.equal(afterRestart.invoice(first.id).paid,150)
      assert.equal(afterRestart.register().length,1)
      assert.throws(()=>afterRestart.sell({...sale,requestId:randomUUID(),paid:9999}),/out of range/)
      assert.equal(afterRestart.outboxPending(),2)
    } finally { afterRestart.close() }
    const read = new DatabaseSync(dbPath,{readOnly:true})
    try {
      const events = read.prepare('SELECT event_id,event_type,entity_id FROM sync_outbox ORDER BY sequence').all()
      assert.deepEqual(events.map(event=>event.event_type),['invoice.issued','invoice.payment_recorded'])
      assert.equal(new Set(events.map(event=>event.event_id)).size,2)
      assert.ok(events.every(event=>event.entity_id===first.id))
      assert.equal(read.prepare('SELECT count(*) AS count FROM payment_records').get().count,2)
    } finally { read.close() }
  } finally { rmSync(folder,{recursive:true,force:true}) }
})
