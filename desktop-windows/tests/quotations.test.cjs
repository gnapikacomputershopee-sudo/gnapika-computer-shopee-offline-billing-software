const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { test } = require('node:test')
const { openStore } = require('../store.cjs')

test('quotations persist website fields, calculate GST, and leave stock and accounts alone',()=>{
  const shop = openStore(':memory:')
  try {
    const legacyId = shop.saveRecord({kind:'quotations',name:'Earlier buyer',date:'2026-12-26',status:'Draft',
      details:'Prior estimate notes',amount:4321})
    const legacy = shop.quotation(legacyId)
    assert.equal(legacy.structured,false)
    const fields = {
      requestId:randomUUID(),quotation_name:'Laptop proposal',name:'Sample Buyer',
      company_address:'Billing address',phone:'9990099900',company_email:'buyer@example.test',
      date:'2026-12-26',status:'Issued',consignee_name:'Receiving Office',consignee_address:'Receiving address',
      sameAsBuyer:false,mode_terms_of_payment:'Against delivery',terms_of_delivery:'On site',items:[
        {description:'Laptop',specifications:'16 GB RAM\n512 GB SSD',hsn:'84713010',unit:'NOS',
          quantity:2,rate:11800,priceMode:'inclusive',gst:1800,discount:1000},
        {description:'Cable',unit:'NOS',quantity:1,rate:10000,priceMode:'exclusive',gst:0,discount:0},
      ],
    }
    const quote = shop.saveQuotation(fields)
    assert.match(quote.reference,/^QT\/[^/]+\/00001$/)
    assert.equal(quote.items[0].rateExcl,10000)
    assert.equal(quote.items[0].taxable,18000)
    assert.equal(quote.items[0].cgst,1620)
    assert.equal(quote.amount,31240)
    assert.equal(quote.consignee.name,'Receiving Office')
    assert.equal(shop.quotations('proposal')[0].id,quote.id)
    assert.equal(shop.quotations('512 gb')[0].id,quote.id)
    assert.deepEqual(shop.saveQuotation(fields),quote)
    assert.equal(shop.outboxPending(),1)
    const second=shop.saveQuotation({...fields,requestId:randomUUID(),reference:'MANUAL-REF'})
    assert.match(second.reference,/^QT\/[^/]+\/00002$/)
    assert.throws(()=>shop.saveQuotation({...fields,requestId:randomUUID(),id:quote.id,items:[]}),/quotation items/)
    const updated = shop.saveQuotation({...fields,requestId:randomUUID(),id:quote.id,status:'Accepted'})
    assert.equal(updated.id,quote.id)
    assert.equal(updated.reference,quote.reference)
    assert.equal(shop.quotation(quote.id).status,'Accepted')
    assert.equal(shop.quotation(legacyId).amount,4321)
    const upgraded=shop.saveQuotation({...fields,requestId:randomUUID(),id:legacyId,details:legacy.details})
    assert.equal(upgraded.reference,legacy.reference)
    assert.equal(shop.quotation(legacyId).details,'Prior estimate notes')
    assert.equal(shop.products().length,0)
    assert.equal(shop.register().length,0)
    assert.equal(shop.ledger('2026-12-26','2026-12-26').activity.length,0)
  } finally { shop.close() }
})
