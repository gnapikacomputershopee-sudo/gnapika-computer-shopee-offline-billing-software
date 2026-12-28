const { test } = require('node:test')
const assert = require('node:assert/strict')
const { mkdtempSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { openStore } = require('../store.cjs')

test('offline sale, purchase, partial payment, balanced books and database backup', () => {
  const directory = mkdtempSync(join(tmpdir(), 'gnapika-offline-'))
  let shop = openStore(join(directory, 'desk.sqlite'))
  try {
    const item = shop.product({ sku: 'KBD-A', name: 'Keyboard', barcode: '123', price: 49950, tax: 1800 })
    assert.throws(() => shop.product({ sku: 'kbd-a', name: 'Duplicate', price: 10, tax: 0 }), /already in use/)
    shop.receive({ date: '2026-12-18', reference: 'DEMO-PURCHASE', supplier: 'Demo Supplier',
      productId: item.id, quantity: 4, unitCost: 30000 })
    const line = { productId: item.id, serial: 'SERIAL-1', quantity: 1, price: 49950, discount: 0, tax: 1800 }
    assert.throws(() => shop.sell({ date:'2026-12-19',customer:'Demo Customer',method:'Cash',paid:100,
      items:[line,{...line,quantity:2}] }), /can only be billed once/)
    assert.equal(shop.products()[0].stock, 4)
    assert.equal(shop.register().length, 0)

    const sale = shop.sell({ date: '2026-12-19', customer: 'Demo Customer', method: 'Cash', paid: 10000, items:[line] })
    assert.match(sale.number, /^G2627\/[A-F0-9]{4}\/00001$/)
    assert.equal(sale.total, 58942)
    assert.equal(sale.due, 48942)
    assert.equal(sale.lines[0].serial, 'SERIAL-1')
    assert.equal(shop.products()[0].stock, 3)
    shop.close()

    shop = openStore(join(directory, 'desk.sqlite'))
    assert.equal(shop.invoice(sale.id).number, sale.number)
    assert.throws(() => shop.collect({ id: sale.id,date:'2026-12-19',method:'UPI',amount:48943 }), /out of range/)
    assert.equal(shop.collect({ id:sale.id,date:'2026-12-19',method:'UPI',amount:48942 }).due,0)
    shop.voucher({ date:'2026-12-19',kind:'Contra',memo:'Cash deposit',debit:'BANK',credit:'CASH',amount:2500 })
    const ledger = shop.ledger('2026-12-19','2026-12-31')
    assert.equal(ledger.totals.AP.opening,-120000)
    assert.equal(ledger.totals.CASH.debit,10000)
    assert.equal(ledger.totals.BANK.debit,51442)
    assert.equal(ledger.totals.AR.debit, ledger.totals.AR.credit)
    assert.equal(Object.values(ledger.totals).reduce((sum,row)=>sum+row.debit-row.credit,0),0)
    const cashRows = ledger.activity.filter(row=>row.debit==='CASH'||row.credit==='CASH')
    const page = shop.ledger('2026-12-19','2026-12-31',{account:'CASH',offset:1,limit:1})
    assert.equal(page.count,cashRows.length)
    assert.deepEqual(page.activity,cashRows.slice(1,2))
    assert.deepEqual(page.totals,ledger.totals)

    const backup = join(directory, 'backup.sqlite')
    shop.backup(backup)
    const verification = openStore(backup)
    try {
      assert.equal(verification.invoice(sale.id).due,0)
      assert.equal(verification.products()[0].stock,3)
      assert.equal(verification.purchases()[0].reference,'DEMO-PURCHASE')
    } finally {
      verification.close()
    }
  } finally {
    shop.close()
    rmSync(directory, { recursive:true, force:true })
  }
})
