const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { resolve } = require('node:path')
const { webcrypto } = require('node:crypto')
const vm = require('node:vm')
require('fake-indexeddb/auto')

global.window = new EventTarget()
if (!global.crypto) global.crypto = webcrypto
const settings = { online: false, server: 'unavailable' }
Object.defineProperty(global, 'navigator', { configurable: true, value: {
  get onLine() { return settings.online },
}})
const requests = []
global.fetch = async (_path, options) => {
  const bill = JSON.parse(options.body)
  requests.push(bill)
  if (settings.server === 'unavailable') return Response.json({}, { status: 503 })
  if (settings.server === 'reject') return Response.json({ error: 'Item unavailable' }, { status: 422 })
  if (settings.server === 'wrong-number') {
    return Response.json({ invoice: { id: bill.request_id }, invoice_number: 'unexpected' })
  }
  return Response.json({ invoice: { id: bill.request_id }, invoice_number: bill.invoice_number })
}

async function run() {
  const {calculatePosTotals,terminalFiscalYear} = await import('../lib/posInvoice.js')
  let outbox = await import('../lib/posOutbox.js')
  const scope = { organization_id: 'test-shop', staff_id: 'test-cashier' }
  const terms = { ...scope, shop: 'Test shop', id: 'test-register', series: '00AD',
    products: [], downloaded_at: new Date().toISOString(), unlocked: true }
  const bill = {
    customer: { customer_name: 'Test customer' },
    items: [{ product_id: 'test-keyboard', name: 'Keyboard', serial_number: 'TEST-001',
      quantity: 1, unit_price: 499.5, discount: 0 }],
    service_charge: 0, service_charge_description: 'Service charge', payment_method: 'Cash',
  }
  const register = await outbox.updateRegister(terms)
  const [first, second] = await Promise.all([
    outbox.issueLocalInvoice(register.id, bill),
    outbox.issueLocalInvoice(register.id, { ...bill, items: [], service_charge: 100 }),
  ])
  assert.match(first.invoice_number, /^G[0-9]{4}\/00AD\/00001$/)
  assert.match(second.invoice_number, /^G[0-9]{4}\/00AD\/00002$/)
  assert.equal(first.total_grand_amount, 589.42)
  assert.equal(terminalFiscalYear(new Date('2026-03-31T18:30:00Z')), '2627')
  assert.equal(calculatePosTotals(bill.items, 0).gst_amount, 89.92)
  await outbox.syncQueuedBills(scope)
  assert.equal(requests.length, 0)

  // Load the same persistent register after a new page is opened.
  outbox = await import('../lib/posOutbox.js?reload')
  assert.equal((await outbox.getRegister()).id, register.id)
  assert.equal((await outbox.getLocalReceipts(scope)).length, 2)
  assert.equal((await outbox.getLocalReceipts({ ...scope, staff_id: 'other-staff' })).length, 0)

  settings.online = true
  await outbox.syncQueuedBills(scope)
  assert.equal((await outbox.getQueuedBills(scope)).length, 2)
  settings.server = 'wrong-number'
  await outbox.syncQueuedBills(scope)
  assert.equal((await outbox.getQueuedBills(scope)).length, 2)
  settings.server = 'success'
  await outbox.syncQueuedBills(scope)
  assert.deepEqual(requests.slice(-2).map(row => row.invoice_number), [first.invoice_number, second.invoice_number])
  assert.ok((await outbox.getLocalReceipts(scope)).every(receipt => receipt.synced))

  await outbox.updateRegister({ ...terms, products: [{ id: 'updated', name: 'Mouse', sku: 'M' }] })
  const third = await outbox.issueLocalInvoice(register.id, bill)
  assert.match(third.invoice_number, /00003$/)
  settings.server = 'reject'
  await outbox.syncQueuedBills(scope)
  assert.equal((await outbox.getQueuedBills(scope))[0].issue, 'Item unavailable')
  settings.server = 'success'
  await outbox.syncQueuedBills(scope, true)
  assert.equal((await outbox.getQueuedBills(scope)).length, 0)

  const backgroundSale = await outbox.issueLocalInvoice(register.id, bill)
  const handlers = new Map()
  const self = {
    navigator,
    clients: { matchAll: async () => [] },
    addEventListener: (type, callback) => handlers.set(type, callback),
  }
  vm.runInNewContext(readFileSync(resolve(__dirname, '../public/terminal-worker.js'), 'utf8'),
    { self, indexedDB, IDBKeyRange, fetch, AbortSignal })
  let background
  handlers.get('sync')({ tag: 'gnapika-upload-invoices', waitUntil: job => { background = job } })
  await background
  assert.equal((await outbox.getQueuedBills(scope)).length, 0)
  assert.equal((await outbox.getLocalReceipts(scope)).find(row => row.id === backgroundSale.id).synced, true)
  await outbox.lockRegister()
  await assert.rejects(() => outbox.issueLocalInvoice(register.id, bill), /unlock/)
  console.log('Passed: offline numbering, concurrent sales, reload, retry, serial data, exact confirmation, account separation and register lock.')
}

run().catch(error => { console.error(error); process.exitCode = 1 })
