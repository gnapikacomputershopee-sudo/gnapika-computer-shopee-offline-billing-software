const { test } = require('node:test')
const assert = require('node:assert/strict')
const { DatabaseSync } = require('node:sqlite')
const { mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { openStore } = require('../store.cjs')
const { passwordGate } = require('../password.cjs')

const service = { description:'Repair',quantity:1,price:50000,discount:0,tax:1800 }

test('customer book migrates previous records, fills details and saves customers with invoices',()=>{
  const folder=mkdtempSync(join(tmpdir(),'gnapika-customers-'))
  const path=join(folder,'accounts.sqlite')
  const legacy=new DatabaseSync(path)
  legacy.exec(`
    CREATE TABLE directory (id TEXT PRIMARY KEY,kind TEXT NOT NULL,name TEXT NOT NULL,phone TEXT NOT NULL,details TEXT NOT NULL,
      date TEXT NOT NULL,status TEXT NOT NULL,amount INTEGER NOT NULL,reference TEXT NOT NULL);
    INSERT INTO directory VALUES('legacy','customers','Legacy customer','+91 98765 43210','Original notes','2026-12-15','Active',0,'CUS-LEGACY');
    CREATE TABLE invoices (id TEXT PRIMARY KEY,number TEXT NOT NULL UNIQUE,date TEXT NOT NULL,customer TEXT NOT NULL,
      subtotal INTEGER NOT NULL,tax INTEGER NOT NULL,total INTEGER NOT NULL,paid INTEGER NOT NULL,details TEXT NOT NULL);
  `)
  legacy.prepare('INSERT INTO invoices VALUES (?,?,?,?,?,?,?,?,?)').run('original','OLD-1','2026-12-16','Legacy customer',50000,9000,59000,59000,
    JSON.stringify({phone:'09876543210',address:'Original address',gstin:'GSTOLD',lines:[service]}))
  legacy.close()
  let desk=openStore(path)
  try {
    assert.equal(desk.customers('9876543210').length,1)
    assert.equal(desk.customers('9876543210')[0].id,'legacy')
    assert.equal(desk.customers('gstold')[0].address,'Original address')
    assert.equal(desk.customers('legacy')[0].notes,'Original notes')

    assert.throws(()=>desk.sell({date:'2026-12-19',customer:'Failed bill',phone:'1122334455',method:'Cash',items:[{...service,quantity:0}]}),/Quantity/)
    assert.equal(desk.customers('1122334455').length,0)
    const input={date:'2026-12-19',customer:'Demo customer',phone:'99999 11111',altPhone:'9999922222',email:'demo@example.test',
      address:'New address',gstin:'gstnew',method:'UPI',items:[service]}
    const first=desk.sell(input)
    const saved=desk.customers('9999922222')[0]
    assert.equal(first.customerId,saved.id)
    assert.equal(desk.customers('DEMO@EXAMPLE.TEST')[0].exact,1)
    assert.equal(saved.address,'New address')
    const second=desk.sell({...input,phone:'+91 9999911111'})
    assert.equal(first.customerId,second.customerId)
    assert.equal(desk.customers('Demo customer').length,1)
    desk.saveCustomer({...saved,company:'Demo Industries',type:'Business',creditLimit:125000,creditDays:14,address:'Updated later'})
    assert.equal(desk.customers('industries')[0].creditDays,14)
    assert.equal(desk.invoice(first.id).address,'New address')
    assert.equal(desk.invoice('original').address,'Original address')
    assert.throws(()=>desk.saveCustomer({name:'Duplicate',phone:'09999911111'}),/already assigned/)
    desk.close()
    desk=openStore(path)
    assert.equal(desk.customers('Legacy')[0].id,'legacy')
    assert.equal(desk.customers('Demo customer').length,1)
  } finally {
    desk.close()
    rmSync(folder,{recursive:true,force:true})
  }
})

test('password is required offline with salted storage, persisted limit and password change',async()=>{
  const folder=mkdtempSync(join(tmpdir(),'gnapika-password-'))
  let clock=1_000_000
  const pw='Example local passphrase'
  try {
    let gate=passwordGate(folder,()=>clock)
    assert.deepEqual(gate.status(),{setup:true,broken:false})
    await assert.rejects(gate.authenticate({password:pw,confirmation:'incorrect'}),/do not match/)
    await gate.authenticate({password:pw,confirmation:pw})
    const file=join(folder,'app-password.json')
    assert.ok(!readFileSync(file,'utf8').includes(pw))
    for(let attempt=0;attempt<5;attempt++) await assert.rejects(gate.authenticate({password:'wrong password'}),/Incorrect password/)
    gate=passwordGate(folder,()=>clock)
    assert.equal(gate.status().setup,false)
    await assert.rejects(gate.authenticate({password:pw}),/Try again in 30 seconds/)
    clock+=31_000
    await gate.authenticate({password:pw})
    await gate.change({current:pw,password:'Next local password',confirmation:'Next local password'})
    await assert.rejects(gate.authenticate({password:pw}),/Incorrect password/)
    await gate.authenticate({password:'Next local password'})
    writeFileSync(file,'{}')
    gate=passwordGate(folder,()=>clock)
    assert.deepEqual(gate.status(),{setup:false,broken:true})
    await assert.rejects(gate.authenticate({password:pw}),/desk is locked/)
  } finally {
    rmSync(folder,{recursive:true,force:true})
  }
})
