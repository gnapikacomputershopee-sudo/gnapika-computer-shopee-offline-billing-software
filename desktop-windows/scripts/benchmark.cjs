const { randomUUID } = require('node:crypto')
const { mkdtempSync,rmSync,statSync } = require('node:fs')
const { tmpdir,platform,arch,cpus } = require('node:os')
const { join } = require('node:path')
const { performance } = require('node:perf_hooks')
const { DatabaseSync } = require('node:sqlite')
const { openStore } = require('../store.cjs')
const { desktopInvoiceHtml } = require('../invoice.cjs')

const date = '2026-12-26'
const counts = {customers:10000,products:10000,invoices:50000,items:100000,payments:100000,postings:200000,services:10000}

function seed(path) {
  openStore(path).close()
  const db = new DatabaseSync(path)
  try {
    db.exec('PRAGMA foreign_keys=ON; BEGIN IMMEDIATE;')
    const product = db.prepare('INSERT INTO products VALUES(?,?,?,NULL,10000,0,500)')
    const customer = db.prepare('INSERT INTO customers VALUES(?,?,?,?,?,?,?,?,?,?,?,0,0,?,?,?)')
    const directory = db.prepare("INSERT INTO directory VALUES(?,'repairs',?,?,'Sample power issue',?,'Received',10000,?)")
    const service = db.prepare('INSERT INTO service_details(id,data) VALUES(?,?)')
    const invoice = db.prepare('INSERT INTO invoices VALUES(?,?,?,?,20000,0,20000,20000,?)')
    const payment = db.prepare("INSERT INTO payment_records VALUES(?,?,'Cash',10000,?,NULL)")
    const posting = db.prepare('INSERT INTO postings(date,kind,reference,memo,debit,credit,amount) VALUES(?,?,?,?,?,?,?)')
    const customers = []
    let invoiceId
    for (let index=0; index<counts.customers; index++) {
      const id = randomUUID()
      const name = 'Sample customer '+index
      const phone = String(9000000000+index)
      customers.push({id,name,phone})
      customer.run(id,name,phone,'','','','','','','','',phone,'','')
      product.run(randomUUID(),'SKU-'+index,'Sample product '+index)
      const job = randomUUID()
      directory.run(job,name,phone,date,'REP-SAMPLE-'+index)
      service.run(job,JSON.stringify({customerId:id,deviceType:'Laptop',serviceType:'Hardware Repair'}))
    }
    const templateLine = {quantity:1,price:10000,discount:0,taxable:10000,rate:0,gst:0,serial:''}
    for (let index=0; index<counts.invoices; index++) {
      const details = customers[index%customers.length]
      const number = 'BENCH/'+(index+1)
      invoiceId = randomUUID()
      const lines = [0,1].map(offset=>({...templateLine,description:'Sample product '+(index+offset)%counts.products,sku:'SKU-'+(index+offset)%counts.products}))
      invoice.run(invoiceId,number,date,details.name,JSON.stringify({lines,customerId:details.id,phone:details.phone,method:'Cash'}))
      posting.run(date,'Sale',number,details.name,'AR','SALES',10000)
      posting.run(date,'Sale',number,details.name,'AR','SALES',10000)
      for (let portion=0; portion<2; portion++) {
        payment.run(randomUUID(),date,invoiceId)
        posting.run(date,'Collection',number,details.name,'CASH','AR',10000)
      }
    }
    db.exec('COMMIT; PRAGMA wal_checkpoint(TRUNCATE);')
    return invoiceId
  } finally { db.close() }
}

function sample(action, iterations) {
  action()
  const times = []
  for (let index=0; index<iterations; index++) {
    const start = performance.now()
    action()
    times.push(performance.now()-start)
  }
  times.sort((a,b)=>a-b)
  const rounded = value=>Math.round(value*100)/100
  const percentile = ratio=>rounded(times[Math.ceil(times.length*ratio)-1])
  return {samples:iterations,medianMs:percentile(.5),p95Ms:percentile(.95)}
}

const folder = mkdtempSync(join(tmpdir(),'gnapika-erp-benchmark-'))
try {
  const path = join(folder,'accounts.sqlite')
  const invoiceId = seed(path)
  const size = statSync(path).size
  const start = performance.now()
  const shop = openStore(path)
  const storeOpenMs = Math.round((performance.now()-start)*100)/100
  try {
    const products = shop.products()
    const checks = {
      storeOpenMs,
      customerSearch:sample(()=>shop.customers('Sample customer 923'),25),
      productFilter:sample(()=>products.filter(item=>item.sku.toLowerCase().includes('sku-923')),25),
      saleCommit:sample(()=>shop.sell({date,customer:'Walk-in customer',method:'Cash',
        items:[{description:'Sample service',price:10000,tax:1800,quantity:1,discount:0}]}),25),
      invoicePrintHtml:sample(()=>desktopInvoiceHtml(shop.invoice(invoiceId)),25),
      salesRegisterQuery:sample(()=>shop.register(),10),
      ledgerPage:sample(()=>shop.ledger(date,date,{limit:100}),10),
    }
    const result = {environment:{platform:platform(),arch:arch(),node:process.version,cpu:cpus()[0]?.model},
      counts,checks,databaseMiB:Math.round(size/1048576*100)/100,
      processRssMiB:Math.round(process.memoryUsage().rss/1048576)}
    console.log(JSON.stringify(result,null,2))
  } finally { shop.close() }
} finally { rmSync(folder,{recursive:true,force:true}) }
