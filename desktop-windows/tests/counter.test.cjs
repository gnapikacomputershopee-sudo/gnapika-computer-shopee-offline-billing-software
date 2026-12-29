const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { test } = require('node:test')
const { openStore } = require('../store.cjs')

test('counter keeps bill references and applies the selected tax mode to amounts and postings',()=>{
  const shop = openStore(':memory:')
  try {
    const date = '2026-12-26'
    const bill = {date,customer:'Sample shop',billReference:'ORDER/24',method:'UPI',paid:10000,
      items:[{description:'Installation',quantity:1,price:49950,discount:0,tax:1800}]}
    assert.throws(()=>shop.sell({...bill,taxMode:'igst'}),/Place of supply/)
    assert.throws(()=>shop.sell({...bill,taxMode:'igst',supplyState:'Telangana',supplyCode:'x'}),/state code/i)
    assert.equal(shop.register().length,0)
    const local = shop.sell(bill)
    assert.equal(local.tax,8992)
    assert.equal(local.lines[0].cgst,4496)
    assert.equal(local.lines[0].sgst,4496)
    assert.equal(local.lines[0].igst,0)
    const integrated = shop.sell({...bill,taxMode:'igst',supplyState:'Telangana',supplyCode:'36'})
    assert.equal(integrated.tax,8991)
    assert.equal(integrated.lines[0].igst,8991)
    assert.equal(integrated.lines[0].cgst,0)
    assert.equal(integrated.lines[0].sgst,0)
    assert.equal(integrated.supplyState,'Telangana')
    assert.equal(integrated.due,48941)
    assert.equal(shop.invoice(integrated.id).supplyCode,'36')
    assert.equal(shop.register()[0].billReference,'ORDER/24')
    assert.equal(shop.ledger(date,date).totals.GST.credit,17983)
  } finally { shop.close() }
})

test('the counter creates missing stock items only when billed and carries negative quantities into receiving',()=>{
  const shop = openStore(':memory:')
  try {
    const date='2026-12-26'
    const draft={date,customer:'Walk-in customer',method:'Cash',items:[
      {description:'Keyboard',newProduct:true,quantity:2,price:49900,discount:0,tax:1800},
    ]}
    assert.throws(()=>shop.sell({...draft,paid:999999}),/Amount received/)
    assert.equal(shop.products().length,0)
    const requestId=randomUUID()
    const first=shop.sell({...draft,requestId})
    const product=shop.products()[0]
    assert.equal(first.lines[0].productId,product.id)
    assert.equal(first.lines[0].sku,product.sku)
    assert.equal(product.stock,-2)
    assert.deepEqual(shop.sell({...draft,requestId}),first)
    assert.equal(shop.products()[0].stock,-2)
    const existing=shop.sell({...draft,items:[{...draft.items[0],productId:product.id,quantity:1}]})
    assert.equal(existing.lines[0].productId,product.id)
    assert.equal(shop.products()[0].stock,-3)
    shop.savePurchase({date,reference:'PUR-NEG-001',supplier:'Sample supplier',
      lines:[{productId:product.id,quantity:5,unitCost:30000}]})
    assert.equal(shop.products()[0].stock,2)
    assert.equal(shop.products().length,1)
  } finally { shop.close() }
})

test('multi-unit rows can include several unique serials without consuming reserved stock',()=>{
  const shop=openStore(':memory:')
  try {
    const date='2026-12-26'
    const purchase=shop.savePurchase({date,reference:'SERIAL-TEST',supplier:'Sample supplier',
      lines:[{name:'Keyboard',sku:'KBD1',quantity:3,unitCost:30000,serials:['A1','B2','C3']}]})
    const productId=purchase.lines[0].productId
    const bill={date,customer:'Walk-in customer',method:'Cash'}
    const line={productId,quantity:2,price:49950,tax:1800,discount:0}
    assert.throws(()=>shop.sell({...bill,items:[{...line,serials:['A1','B2','C3']}]}),/at most one serial/)
    assert.throws(()=>shop.sell({...bill,items:[{...line,serials:['A1']}]}),/Choose an available serial/)
    assert.equal(shop.availableSerials(productId).length,3)
    const sale=shop.sell({...bill,items:[{...line,serials:['A1','B2']}]})
    assert.deepEqual(sale.lines[0].serials,['A1','B2'])
    assert.equal(sale.lines.length,1)
    assert.equal(shop.products()[0].stock,1)
    assert.deepEqual(shop.availableSerials(productId).map(item=>item.serial),['C3'])
    assert.throws(()=>shop.sell({...bill,items:[{...line,serials:['B2']}]}),/already been sold/)
  } finally { shop.close() }
})

test('opening and manual quantities update inventory without posting purchases',()=>{
  const shop = openStore(':memory:')
  try {
    const date = '2026-12-26'
    const draft = {sku:'MANUAL-01',name:'Mouse',price:20000,tax:0,openingStock:2,date,requestId:randomUUID()}
    const product = shop.product(draft)
    assert.equal(product.stock,2)
    assert.deepEqual(shop.product(draft),product)
    assert.throws(()=>shop.product({...draft,sku:'INVALID',requestId:randomUUID(),openingStock:-1}),/Opening quantity/)
    shop.sell({date,customer:'Walk-in customer',method:'Cash',
      items:[{productId:product.id,quantity:3,price:product.price,discount:0,tax:0}]})
    assert.equal(shop.products()[0].stock,-1)
    const adjustment = {productId:product.id,date,quantity:5,requestId:randomUUID()}
    const updated = shop.addStock(adjustment)
    assert.equal(updated.stock,4)
    assert.deepEqual(shop.addStock(adjustment),updated)
    assert.throws(()=>shop.addStock({...adjustment,quantity:6}),/different committed transaction/)
    assert.throws(()=>shop.addStock({...adjustment,requestId:randomUUID(),quantity:0}),/Quantity/)
    assert.equal(shop.products()[0].stock,4)
    assert.equal(shop.purchaseBills().length,0)
    assert.equal(shop.purchases().length,0)
    assert.equal(shop.ledger(date,date).totals.PURCHASES.debit,0)
    assert.equal(shop.ledger(date,date).totals.AP.credit,0)
  } finally { shop.close() }
})

test('D-Bills use a separate series and save without changing stock or regular sales',()=>{
  const shop=openStore(':memory:')
  try {
    const date='2026-12-26'
    const stocked=shop.savePurchase({date,supplier:'Sample supplier',reference:'SERIAL-1',lines:[
      {name:'Laptop',sku:'NB-1',quantity:1,unitCost:150000,serials:['NB-UNIT-1']},
    ]})
    const productId=stocked.lines[0].productId
    const before=shop.products()
    const ledger=shop.ledger(date,date)
    const revision=shop.revision()
    const customer=shop.saveCustomer({name:'Sample customer',phone:'9000000500'})
    const input={date,customer:customer.name,customerId:customer.id,reference:'TEST-DB',requestId:randomUUID(),items:[
      {description:'Laptop',productId,serial:'NB-UNIT-1',quantity:1,rate:200000},
      {description:'Unlisted adapter',newProduct:true,quantity:2,rate:2000,discount:1000},
    ]}
    const first=shop.saveDBill(input)
    assert.match(first.number,/^DB\/[^/]+\/00001$/)
    assert.equal(first.total,203000)
    assert.equal(first.customerId,customer.id)
    assert.equal(first.phone,customer.phone)
    assert.deepEqual(shop.saveDBill(input),first)
    const second=shop.saveDBill({...input,requestId:randomUUID()})
    assert.match(second.number,/\/00002$/)
    assert.match(shop.dBills()[0].itemNames,/Unlisted adapter/)
    assert.deepEqual(shop.dBill(first.id),first)
    assert.deepEqual(shop.products(),before)
    assert.equal(shop.availableSerials(productId).length,1)
    assert.deepEqual(shop.register(),[])
    assert.equal(shop.customers().length,1)
    assert.equal(shop.dBills()[0].customerId,customer.id)
    assert.deepEqual(shop.customerHistory(customer.id).dBills.map(bill=>bill.id),[second.id,first.id])
    assert.deepEqual(shop.ledger(date,date),ledger)
    assert.ok(shop.revision()>revision)
    const invoice=shop.sell({date,customer:'Walk-in customer',method:'Cash',
      items:[{productId,serial:'NB-UNIT-1',quantity:1,price:200000,discount:0,tax:0}]})
    assert.match(invoice.number,/^G.+\/00001$/)
  } finally { shop.close() }
})

test('product details and warranty are validated and the invoice preserves its warranty',()=>{
  const shop=openStore(':memory:')
  try {
    const date='2026-12-26'
    const details={sku:'WARRANTY-1',name:'Dock',barcode:'TEST-BAR',brand:'Sample',model:'X10',category:'Accessories',
      unit:'BOX',description:'Dual monitor model',hsn:'84718000',price:490000,purchaseCost:350000,tax:1800,
      warrantyProvider:'Manufacturer',warrantyMonths:12,warrantyTerms:'Bring the invoice and serial number.'}
    assert.throws(()=>shop.product({...details,hsn:'ABC'}),/HSN/)
    assert.throws(()=>shop.product({...details,warrantyMonths:0}),/Warranty months/)
    const product=shop.product({...details,openingStock:2,date})
    assert.equal(product.stock,2)
    assert.equal(product.purchaseCost,350000)
    const sale=shop.sell({date,customer:'Walk-in customer',method:'Cash',
      items:[{productId:product.id,quantity:1,price:product.price,tax:product.tax,discount:0}]})
    assert.equal(sale.lines[0].hsn,'84718000')
    assert.deepEqual(sale.lines[0].warranty,{provider:'Manufacturer',months:12,terms:details.warrantyTerms})
    shop.product({...details,id:product.id,warrantyProvider:'Shop',warrantyMonths:3})
    assert.deepEqual(shop.invoice(sale.id).lines[0].warranty,sale.lines[0].warranty)
    assert.equal(shop.products()[0].stock,1)
    assert.equal(shop.products()[0].warrantyMonths,3)
  } finally { shop.close() }
})

test('sell() merges duplicate product rows with different serials into one consolidated row',()=>{
  const shop=openStore(':memory:')
  try {
    const date='2026-12-26'
    const purchase=shop.savePurchase({date,reference:'MERGE-SERIAL-TEST',supplier:'Sample supplier',
      lines:[{name:'barcode scanner',sku:'SCAN-1',hsn:'84716060',quantity:2,unitCost:45000,serials:['ZAX0GA012357','8906108617534']}]})
    const productId=purchase.lines[0].productId
    const sale=shop.sell({date,customer:'Walk-in customer',method:'Cash',items:[
      {productId,quantity:1,price:60000,discount:0,tax:1800,serials:['ZAX0GA012357']},
      {productId,quantity:1,price:60000,discount:0,tax:1800,serials:['8906108617534']},
    ]})
    assert.equal(sale.lines.length,1)
    assert.equal(sale.lines[0].quantity,2)
    assert.deepEqual(sale.lines[0].serials,['ZAX0GA012357','8906108617534'])
    assert.equal(sale.lines[0].taxable,120000)
    assert.equal(sale.lines[0].cgst,10800)
    assert.equal(sale.lines[0].sgst,10800)
    assert.equal(sale.total,141600)
    assert.equal(shop.products()[0].stock,0)
    assert.equal(shop.availableSerials(productId).length,0)
  } finally { shop.close() }
})

test('sell() breaks down GST-inclusive rates into exact taxable, CGST, SGST, and total paise',()=>{
  const shop=openStore(':memory:')
  try {
    const date='2026-12-26'
    const exact=shop.sell({date,customer:'Walk-in customer',method:'Cash',priceMode:'inclusive',items:[
      {description:'Barcode scanner',quantity:1,price:70800,discount:0,tax:1800},
    ]})
    assert.equal(exact.priceMode,'inclusive')
    assert.equal(exact.lines[0].enteredPrice,70800)
    assert.equal(exact.lines[0].price,60000)
    assert.equal(exact.lines[0].taxable,60000)
    assert.equal(exact.lines[0].cgst,5400)
    assert.equal(exact.lines[0].sgst,5400)
    assert.equal(exact.subtotal,60000)
    assert.equal(exact.tax,10800)
    assert.equal(exact.total,70800)

    const odd=shop.sell({date,customer:'Walk-in customer',method:'Cash',priceMode:'inclusive',items:[
      {description:'Cable',quantity:1,price:10000,discount:0,tax:1800},
    ]})
    assert.equal(odd.lines[0].cgst,odd.lines[0].sgst)
    assert.equal(odd.lines[0].taxable + odd.lines[0].cgst + odd.lines[0].sgst,10000)
    assert.equal(odd.total,10000)
  } finally { shop.close() }
})

test('addStock() supports optional serial numbers for adding and removing stock',()=>{
  const shop=openStore(':memory:')
  try {
    const date='2026-12-26'
    const product=shop.product({sku:'ADJ-SER-1',name:'SSD',price:350000,tax:1800,openingStock:0,date})
    assert.throws(()=>shop.addStock({productId:product.id,date,quantity:2,serials:['ONLY-1'],requestId:randomUUID()}),/one serial number per unit/)
    const added=shop.addStock({productId:product.id,date,quantity:2,serials:['MAN-001','MAN-002'],requestId:randomUUID()})
    assert.equal(added.stock,2)
    assert.deepEqual(shop.availableSerials(product.id).map(s=>s.serial),['MAN-001','MAN-002'])
    assert.equal(shop.availableSerials(product.id)[0].reference,'Manual stock')
    const addedRepeat=shop.addStock({productId:product.id,date,quantity:2,serials:['8906108619156','8906108619156'],requestId:randomUUID()})
    assert.equal(addedRepeat.stock,4)
    assert.equal(shop.availableSerials(product.id).filter(s=>s.serial==='8906108619156').length,2)
    assert.throws(()=>shop.addStock({productId:product.id,date,quantity:-1,requestId:randomUUID()}),/serialised units/)
    const removedRepeat=shop.addStock({productId:product.id,date,quantity:-1,serials:['8906108619156'],requestId:randomUUID()})
    assert.equal(removedRepeat.stock,3)
    assert.equal(shop.availableSerials(product.id).filter(s=>s.serial==='8906108619156').length,1)
    const removed=shop.addStock({productId:product.id,date,quantity:-1,serials:['MAN-001'],requestId:randomUUID()})
    assert.equal(removed.stock,2)
    assert.equal(shop.availableSerials(product.id).filter(s=>s.serial==='MAN-002').length,1)
    assert.throws(()=>shop.addStock({productId:product.id,date,quantity:-1,serials:['MISSING'],requestId:randomUUID()}),/not found/)
  } finally { shop.close() }
})

test('savePurchase() stores optional saleRate on product without changing purchase bill totals',()=>{
  const shop=openStore(':memory:')
  try {
    const date='2026-12-26'
    const bill=shop.savePurchase({date,reference:'SALE-RATE-1',supplier:'Sample supplier',lines:[
      {name:'NVMe Drive',newProduct:true,hsn:'84717020',quantity:2,unitCost:250000,saleRate:340000,cgst:900,sgst:900},
    ]})
    assert.equal(bill.subtotal,500000)
    assert.equal(bill.tax,90000)
    assert.equal(bill.total,590000)
    assert.equal(bill.lines[0].saleRate,340000)
    const product=shop.products()[0]
    assert.equal(product.price,340000)
    assert.equal(product.purchaseCost,250000)
    shop.savePurchase({date,reference:'SALE-RATE-2',supplier:'Sample supplier',lines:[
      {productId:product.id,quantity:1,unitCost:260000,saleRate:355000,cgst:900,sgst:900},
    ]})
    assert.equal(shop.products()[0].price,355000)
    assert.equal(shop.products()[0].purchaseCost,260000)
  } finally { shop.close() }
})


