const { test } = require('node:test')
const assert = require('node:assert/strict')
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs')
const { randomUUID, randomBytes } = require('node:crypto')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { gunzipSync } = require('node:zlib')
const { openStore } = require('../store.cjs')
const { makeBackup } = require('../cloud-backup.cjs')

test('backup retries offline writes and restores the complete local database', async () => {
  const folder = mkdtempSync(join(tmpdir(),'gnapika-test-'))
  const desk = openStore(join(folder,'desktop.sqlite'))
  let online = false
  let accepted
  const worker = makeBackup(desk,folder,()=>{},async (_url,options) => {
    if (!online) throw new Error('Offline')
    accepted = JSON.parse(options.body)
    return Response.json('2026-12-19T06:30:00.000Z')
  })
  try {
    worker.pair(JSON.stringify({url:'https://testproject.supabase.co',key:'sb_publishable_demo',device:randomUUID(),token:randomBytes(32).toString('base64url')}))
    desk.saveStaff({name:'Cashier',role:'Sales',phone:''})
    desk.recordAttendance({staffId:desk.staff()[0].id,date:'2026-12-19',status:'Present'})
    desk.expense({date:'2026-12-19',category:'Stockroom',memo:'Sample expenses',amount:500,method:'Cash'})
    desk.saveRecord({kind:'repairs',name:'Demo',date:'2026-12-19',status:'Received',details:'Laptop battery'})
    await worker.run()
    assert.equal(worker.status().message,'Waiting to retry')
    online = true
    await worker.run()
    assert.equal(worker.status().message,'Backed up')
    assert.equal(accepted.p_version,desk.revision())
    const recovery = join(folder,'recovery.sqlite')
    writeFileSync(recovery,gunzipSync(Buffer.from(accepted.p_payload,'base64')))
    const snapshot = openStore(recovery)
    try {
      assert.equal(snapshot.attendance()[0].name,'Cashier')
      assert.equal(snapshot.expenses()[0].amount,500)
      assert.equal(snapshot.ledger('2026-12-19','2026-12-19').totals.EXPENSE.debit,500)
      assert.equal(snapshot.records('repairs')[0].details,'Laptop battery')
    } finally { snapshot.close() }
  } finally {
    worker.close()
    desk.close()
    rmSync(folder,{recursive:true,force:true})
  }
})
