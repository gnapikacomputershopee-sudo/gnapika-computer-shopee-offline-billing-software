import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm'

const db = new PGlite({ extensions: { pg_trgm } })
const sql = name => readFile(new URL('../db/' + name, import.meta.url), 'utf8')
await db.exec('CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS; CREATE ROLE supabase_admin;')
await db.exec(await sql('schema.sql'))
for (const name of [
    '002_atomic_invoice_function.sql','003_stock_functions.sql','004_add_accessories_to_service_jobs.sql',
    '005_quotations_table.sql','006_attendance_and_expenses.sql','007_crm_expansion.sql',
    '008_customer_portal_and_requests.sql','009_performance_indexes.sql',
]) await db.exec(await sql('migrations/' + name))
await db.exec(await sql('migrations/010_replay_safe_pos_invoices.sql'))
await db.exec(await sql('migrations/011_offline_terminal_series.sql'))
await db.exec(await sql('migrations/012_accounts.sql'))
await db.exec(await sql('migrations/013_private_shop_tables.sql'))
await db.exec(await sql('migrations/014_invoice_collections.sql'))
const org = (await db.query("INSERT INTO organizations(name) VALUES ('Test shop') RETURNING id")).rows[0].id
const user = (await db.query("INSERT INTO user_profiles(organization_id,email,full_name) VALUES ($1,'test@example.invalid','Test') RETURNING id", [org])).rows[0].id
const customer = (await db.query("INSERT INTO customers(organization_id,customer_name) VALUES ($1,'Test customer') RETURNING id", [org])).rows[0].id
const product = (await db.query("INSERT INTO products(organization_id,sku,name) VALUES ($1,'TEST','Test product') RETURNING id", [org])).rows[0].id
const issueDate = '2026-12-19T09:00:00.000Z'
const payload = { items: [{ product_id: product, quantity: 2, unit_price: 100, discount: 0 }], service_charge: 10, payment_method: 'Cash', amount_paid: 50, issued_at: issueDate }
async function invoice(id, snapshot = payload) {
  return (await db.query('SELECT (commit_pos_invoice($1,$2,$3,$4,NULL,$5,$6,$7)).*',
    [id, org, user, customer, snapshot.issued_at, JSON.stringify(snapshot), 'Test payment'])).rows[0]
}
const id = '0f8f619c-d120-426d-943a-abf96323421c'
const first = await invoice(id)
assert.equal(first.invoice_number, 'GCS26-27/1')
assert.equal(Number(first.total_grand_amount), 247.8)
assert.equal(Number(first.balance_due), 197.8)
assert.equal((await invoice(id)).id, first.id)
await assert.rejects(() => invoice(id, {...payload, payment_method:'Card'}), { code: '23505' })
const badId = '0f8f619c-d120-426d-943a-abf96323421d'
await assert.rejects(() => invoice(badId, { ...payload, items: [...payload.items, {...payload.items[0], product_id: badId}] }), { code: '22023' })
for (const table of ['invoices', 'invoice_items', 'payments', 'stock_movements']) {
  assert.equal(Number((await db.query('SELECT count(*) FROM ' + table)).rows[0].count), 1)
}
assert.equal(Number((await db.query('SELECT current_stock FROM branch_products')).rows[0].current_stock), -2)
const next = await invoice(badId)
assert.equal(next.invoice_number, 'GCS26-27/2')
assert.equal(Number((await db.query('SELECT current_stock FROM branch_products')).rows[0].current_stock), -4)
const grants = await db.query(`SELECT has_function_privilege('authenticated',
  'commit_pos_invoice(uuid,uuid,uuid,uuid,uuid,timestamptz,jsonb,text)', 'EXECUTE') AS staff`)
assert.equal(grants.rows[0].staff, false)
const terminalId = '9d4500a7-f70d-44d3-bc26-c35eb2b38a4a'
await db.exec('SET ROLE service_role')
const terminal = (await db.query('INSERT INTO pos_terminals(id,organization_id,staff_id) VALUES ($1,$2,$3) RETURNING series', [terminalId, org, user])).rows[0]
const offlineId = '9d4500a7-f70d-44d3-bc26-c35eb2b38a4b'
const localNumber = 'G2627/' + terminal.series + '/00001'
const offlinePayload = { ...payload, terminal_id: terminalId, invoice_number: localNumber }
await db.exec('RESET ROLE')
const offline = await invoice(offlineId, offlinePayload)
assert.equal(offline.invoice_number, localNumber)
assert.equal((await invoice(offlineId, offlinePayload)).invoice_number, localNumber)
await assert.rejects(() => invoice('9d4500a7-f70d-44d3-bc26-c35eb2b38a4c', {...offlinePayload, invoice_number: 'G2728/' + terminal.series + '/00002'}), {code:'22023'})
await db.query("INSERT INTO daily_expenses(organization_id,expense_date,reason,cost) VALUES ($1,'2026-12-18','Test postage',100)", [org])
await db.query("INSERT INTO account_vouchers(id,organization_id,voucher_date,kind,memo,debit_account,credit_account,amount) VALUES ('9d4500a7-f70d-44d3-bc26-c35eb2b38a4d',$1,'2026-12-19','Contra','Deposit','BANK','CASH',20)",[org])
const trial = (await db.query("SELECT * FROM account_trial_balance($1,'2026-12-19','2026-12-19')", [org])).rows
assert.equal(Number(trial.find(row => row.account === 'CASH').opening), -100)
assert.equal(Number(trial.find(row => row.account === 'BANK').closing), 20)
assert.equal(Number(trial.find(row => row.account === 'AR').debit), 743.40)
const totals = (await db.query('SELECT sum(debit) AS debit, sum(credit) AS credit FROM account_postings WHERE organization_id = $1', [org])).rows[0]
assert.equal(totals.debit, totals.credit)
assert.equal((await db.query("SELECT has_table_privilege('anon','account_postings','SELECT') AS access")).rows[0].access, false)
const collectionId = '7088da42-0f7f-456c-bc38-01216e082de4'
const params = [collectionId, offline.id, org, 29.99, 'Cash', 'Test collection', issueDate]
const collectSql = 'SELECT collect_invoice_payment($1,$2,$3,$4,$5,$6,$7) AS result'
const collection = (await db.query(collectSql, params)).rows[0].result
const repeatCollection = (await db.query(collectSql, params)).rows[0].result
assert.equal(collection.new_amount_paid, 79.99)
assert.equal(collection.new_balance_due, 167.81)
assert.equal(collection.created, true)
assert.equal(repeatCollection.created, false)
assert.equal(repeatCollection.payments.length, 2)
assert.equal((await db.query("SELECT has_table_privilege('authenticated','invoices','SELECT') AS access")).rows[0].access, false)
await db.exec(await sql('migrations/015_desktop_backups.sql'))
await db.exec(await sql('migrations/016_online_records.sql'))
await db.exec(await sql('migrations/017_desktop_sales_sync.sql'))
const deviceToken='a'.repeat(43)
const device=(await db.query(`INSERT INTO desktop_backup_devices(organization_id,label,token_hash)
  VALUES ($1,'Test desktop',sha256(convert_to($2,'UTF8'))) RETURNING id`,[org,deviceToken])).rows[0].id
const pull=after=>db.query('SELECT * FROM pull_shop_records($1,$2,$3)',[device,deviceToken,after]).then(result=>result.rows)
const initial=await pull(0)
assert.equal(initial.filter(row=>row.kind==='invoices').length,3)
assert.ok(initial.some(row=>row.kind==='payments'))
let cursor=initial.at(-1).revision
const secondShop=(await db.query("INSERT INTO organizations(name) VALUES ('Other shop') RETURNING id")).rows[0].id
await db.query("INSERT INTO daily_expenses(organization_id,reason,cost) VALUES ($1,'Other shop item',120)",[secondShop])
const livePaymentParams=['7088da42-0f7f-456c-bc38-01216e082de5',offline.id,org,30,'Cash','Next payment',issueDate]
await db.query(collectSql,livePaymentParams)
const incoming=await pull(cursor)
assert.deepEqual(incoming.map(row=>row.kind).sort(),['invoices','payments'])
assert.equal(incoming.find(row=>row.kind==='invoices').record.balance_due,137.81)
assert.equal(incoming.find(row=>row.kind==='payments').record.amount,30)
cursor=incoming.at(-1).revision
await db.query("DELETE FROM daily_expenses WHERE organization_id=$1 AND reason='Test postage'",[org])
const deleted=await pull(cursor)
assert.equal(deleted[0].kind,'daily_expenses')
assert.equal(deleted[0].record,null)
assert.equal((await db.query("SELECT has_table_privilege('anon','shop_sync_records','SELECT') AS access")).rows[0].access,false)
await assert.rejects(()=>db.query('SELECT * FROM pull_shop_records($1,$2,0)',[device,'b'.repeat(43)]),{code:'42501'})
const sourceId='34a878ca-d347-4970-82d1-e9eaa62de35b'
const desktopId='eb1049a2-b888-4a77-a316-9cac724ab327'
const sale={revision:1,invoice:{id:desktopId,number:'TEST-1',date:'2026-12-28',customer:'Desktop customer',total:10000,paid:0},payments:[]}
const push=(entry,token=deviceToken)=>db.query('SELECT push_desktop_sales($1,$2,$3,$4) AS count',
  [device,token,sourceId,JSON.stringify([entry])]).then(result=>result.rows[0].count)
assert.equal(await push(sale),1)
assert.equal(await push(sale),0)
const updatedSale={...sale,revision:2,invoice:{...sale.invoice,paid:4000},payments:[{date:'2026-12-28',method:'Cash',amount:4000}]}
assert.equal(await push(updatedSale),1)
assert.equal(await push(sale),0)
const [mirrored]=(await db.query('SELECT organization_id,paid_paise,payments FROM desktop_synced_invoices')).rows
assert.equal(mirrored.organization_id,org)
assert.equal(Number(mirrored.paid_paise),4000)
assert.deepEqual(mirrored.payments,updatedSale.payments)
await db.exec(await sql('migrations/018_billing_register.sql'))
const register=(await db.query('SELECT id,desktop_source_id,balance_due FROM billing_register WHERE organization_id=$1',[org])).rows
assert.equal(register.length,4)
assert.equal(register.find(row=>row.id===desktopId).desktop_source_id,sourceId)
assert.equal(Number(register.find(row=>row.id===desktopId).balance_due),60)
const registerTotals=(await db.query('SELECT * FROM billing_register_totals($1)',[org])).rows[0]
assert.equal(Number(registerTotals.invoice_count),4)
assert.equal(Math.round(Number(registerTotals.due)*100),register.reduce((total,row)=>total+Math.round(Number(row.balance_due)*100),0))
assert.equal((await db.query("SELECT has_table_privilege('authenticated','billing_register','SELECT') AS access")).rows[0].access,false)

assert.equal((await db.query("SELECT has_table_privilege('anon','desktop_synced_invoices','SELECT') AS access")).rows[0].access,false)
await assert.rejects(()=>push(sale,'b'.repeat(43)),{code:'42501'})
await db.exec(await sql('migrations/019_customer_product_sync.sql'))
const otherCustomer='70bc8447-98ec-4d62-aa7a-86e8ffab6d10'
const otherProduct='8537dd7f-4b64-4f18-8011-af0561ac48f8'
const customerEntry={id:otherCustomer,kind:'customers',revision:1,fields:{name:'Synced profile',phone:'+91 90123 45678',
  creditLimit:250000,creditDays:30,company:'Sample company'}}
const productEntry={id:otherProduct,kind:'products',revision:1,fields:{name:'Synced product',sku:'DESK-CATALOG-01',
  barcode:'CATALOG-BARCODE-01',category:'Hardware',price:79000,tax:1800,hsn:'84716040',warrantyMonths:12,warrantyProvider:'Shop'}}
const sendCatalog=(entries,token=deviceToken)=>db.query('SELECT push_desktop_catalog($1,$2,$3,$4) AS answers',
  [device,token,sourceId,JSON.stringify(entries)]).then(result=>result.rows[0].answers)
const receipts=await sendCatalog([customerEntry,productEntry])
assert.deepEqual(receipts.map(row=>row.cloudId),[otherCustomer,otherProduct])
assert.deepEqual(await sendCatalog([customerEntry,productEntry]),receipts)
const synchronized=await pull(0)
assert.equal(synchronized.find(row=>row.record_id===otherProduct).record.catalog_details.barcode,'CATALOG-BARCODE-01')
assert.equal(synchronized.find(row=>row.record_id===otherProduct).record.catalog_details.warrantyMonths,12)
assert.equal(synchronized.find(row=>row.record_id===otherCustomer).record.desktop_company,'Sample company')
const edited={...productEntry,revision:2,fields:{...productEntry.fields,sku:'DESK-CATALOG-02',price:85000}}
assert.equal((await sendCatalog([edited]))[0].cloudId,otherProduct)
assert.equal((await db.query('SELECT sku FROM products WHERE id=$1',[otherProduct])).rows[0].sku,'DESK-CATALOG-02')
await assert.rejects(()=>sendCatalog([customerEntry],'b'.repeat(43)),{code:'42501'})
await db.exec(await sql('migrations/020_shop_business_records.sql'))
const publishBusiness=(entries,token=deviceToken)=>db.query('SELECT push_business_records($1,$2,$3,$4) AS count',
  [device,token,sourceId,JSON.stringify(entries)])
const businessRecords=after=>db.query('SELECT * FROM pull_business_records($1,$2,$3)',[device,deviceToken,after]).then(result=>result.rows)
const expensesBefore=await businessRecords(0)
assert.ok(expensesBefore.some(row=>row.kind==='invoices'))
assert.ok(!expensesBefore.some(row=>row.record?.reason==='Other shop item'))
const lastBusiness=expensesBefore.at(-1).revision
const entry={kind:'purchase_bills',record_key:'local-purchase-1',revision:1,record:{reference:'PUR-1',paid:2000,total:8000}}
assert.equal((await publishBusiness([entry])).rows[0].count,1)
assert.equal((await publishBusiness([entry])).rows[0].count,1)
const billRecord=(await businessRecords(lastBusiness)).find(row=>row.record_key===entry.record_key)
assert.equal(billRecord.record.paid,2000)
assert.equal(billRecord.record_group,'purchases')
await publishBusiness([{...entry,revision:2,record:null}])
assert.equal((await businessRecords(billRecord.revision))[0].record,null)
const expense=(await db.query("INSERT INTO daily_expenses(organization_id,reason,cost) VALUES ($1,'Sync courier',40) RETURNING id",[org])).rows[0].id
const mirroredExpense=(await db.query("SELECT revision,record FROM shop_business_records WHERE record_key=$1",[expense])).rows[0]
assert.equal(mirroredExpense.record.cost,40)
await db.query('DELETE FROM daily_expenses WHERE id=$1',[expense])
assert.ok((await businessRecords(mirroredExpense.revision)).some(row=>row.record_key===expense && row.record===null))
await assert.rejects(()=>publishBusiness([entry],'b'.repeat(43)),{code:'42501'})
await assert.rejects(()=>publishBusiness([{...entry,kind:'settings'}]),{code:'22023'})
assert.equal((await db.query("SELECT has_table_privilege('anon','shop_business_records','SELECT') AS access")).rows[0].access,false)
await db.exec(await sql('migrations/021_shared_stock_accounts.sql'))
const sharedProduct=(await db.query('SELECT id FROM products WHERE id=$1',[otherProduct])).rows[0].id
const sharedBranch=(await db.query('SELECT id FROM branches WHERE organization_id=$1 LIMIT 1',[org])).rows[0].id
const stockRequest='aa3fbd45-6c2f-4b8b-88c0-9ea5602e8ced'
await publishBusiness([{kind:'products',record_key:otherProduct,revision:6,record:{stock:12,sku:'DESK-CATALOG-02'}}])
const stockParams=[org,user,stockRequest,sharedProduct,sharedBranch,-2]
const adjust=()=>db.query('SELECT adjust_shared_stock($1,$2,$3,$4,$5,$6) AS stock',stockParams).then(result=>Number(result.rows[0].stock))
assert.equal(await adjust(),10)
assert.equal(await adjust(),10)
const voucherId='8670c6ed-cc38-425c-a530-ebd95fccd1ec'
const draft={id:voucherId,edit_version:0,voucher_date:'2026-12-28',kind:'Journal',memo:'Shared test voucher',
  debit_account:'CASH',credit_account:'CAPITAL',amount:25}
const voucherFromDesktop=(request,d)=>db.query('SELECT save_desktop_voucher($1,$2,$3,$4) AS version',
  [device,deviceToken,request,JSON.stringify(d)]).then(result=>Number(result.rows[0].version))
assert.equal(await voucherFromDesktop(voucherId,draft),1)
assert.equal(await voucherFromDesktop(voucherId,draft),1)
const editId='53580463-e327-4068-ac3a-2294e9e28cbd'
assert.equal(Number((await db.query('SELECT save_shared_voucher($1,$2,$3,$4) AS version',
  [org,user,editId,JSON.stringify({...draft,edit_version:1,amount:30})])).rows[0].version),2)
await assert.rejects(()=>voucherFromDesktop('f1fe4f18-784c-48fb-8ff4-405889a7db05',{...draft,edit_version:1,amount:35}),{code:'23505'})
await publishBusiness([{kind:'postings',record_key:'test',revision:10,record:{
  date:'2026-12-28',kind:'Expense',memo:'Desktop courier',debit:'EXPENSE',credit:'CASH',amount:1234,
}}])
const combinedLedger=(await db.query('SELECT * FROM shared_account_postings WHERE organization_id=$1',[org])).rows
assert.ok(combinedLedger.some(row=>row.reference==='Desktop courier' && row.account==='EXPENSE' && Number(row.debit)===12.34))
const trialBalance=(await db.query("SELECT * FROM shared_trial_balance($1,'2026-12-28','2026-12-28')",[org])).rows
assert.ok(trialBalance.some(row=>row.account==='CAPITAL' && Number(row.credit)===30))
const projection=(await db.query('SELECT pull_shared_finance($1,$2,$3,-1,0) AS data',[device,deviceToken,sourceId])).rows[0].data
assert.ok(projection.rows.some(row=>row.kind==='stock' && row.id===sharedProduct && Number(row.other)===-2))
assert.ok(projection.rows.some(row=>row.kind==='voucher' && row.id===voucherId && row.edit_version===2))
assert.ok(!projection.rows.some(row=>row.reference==='Desktop courier'))
await db.exec(await sql('migrations/023_unified_billing_customer_payments.sql'))
assert.equal((await db.query("SELECT has_table_privilege('service_role','desktop_catalog_links','SELECT') AS access")).rows[0].access,true)
assert.equal((await db.query("SELECT has_table_privilege('anon','desktop_bill_payments','SELECT') AS access")).rows[0].access,false)
assert.equal((await db.query("SELECT has_table_privilege('authenticated','desktop_bill_payments','SELECT') AS access")).rows[0].access,false)
// Desktop bill with normalized phone matching synced customer (+91 90123 45678 vs 9012345678)
const matchedDesktopId='eb1049a2-b888-4a77-a316-9cac724ab399'
const matchedSale={revision:1,invoice:{id:matchedDesktopId,number:'TEST-MATCH-1',date:'2026-12-29',customer:'Synced profile',phone:'9012345678',total:20000,paid:5000},payments:[]}
assert.equal(await push(matchedSale),1)
const matchedRow=(await db.query('SELECT id,desktop_source_id,amount_paid,balance_due,customers FROM billing_register WHERE organization_id=$1 AND id=$2',[org,matchedDesktopId])).rows[0]
assert.equal(matchedRow.customers.id,otherCustomer)
assert.equal(Number(matchedRow.amount_paid),50)
assert.equal(Number(matchedRow.balance_due),150)
const syncBeforeWebPay=(await pull(0)).at(-1)?.revision ?? 0
const webPayId='c2c7b1e3-5e32-4475-9a21-b4dc5f1f60aa'
const collectDesktopSql='SELECT collect_desktop_bill_payment($1,$2,$3,$4,$5,$6,$7,$8,$9) AS result'
const webPayParams=[webPayId,org,sourceId,matchedDesktopId,80,'UPI','GPay-123',issueDate,user]
const webPay=(await db.query(collectDesktopSql,webPayParams)).rows[0].result
const webPayRepeat=(await db.query(collectDesktopSql,webPayParams)).rows[0].result
assert.equal(webPay.created,true)
assert.equal(webPayRepeat.created,false)
assert.equal(Number(webPay.new_amount_paid),130)
assert.equal(Number(webPay.new_balance_due),70)
assert.equal(webPay.payments.length,1)
const afterWebPay=(await db.query('SELECT amount_paid,balance_due FROM billing_register WHERE organization_id=$1 AND id=$2',[org,matchedDesktopId])).rows[0]
assert.equal(Number(afterWebPay.amount_paid),130)
assert.equal(Number(afterWebPay.balance_due),70)
const pulledWebPay=await pull(syncBeforeWebPay)
assert.ok(pulledWebPay.some(r=>r.kind==='desktop_bill_payments' && r.record_id===webPayId && Number(r.record.amount_paise)===8000))
// Simulate desktop acknowledging the same payment ID and pushing revision+1 -> must NOT double count.
const ackedSale={...matchedSale,revision:2,invoice:{...matchedSale.invoice,paid:13000},payments:[{id:webPayId,date:'2026-12-19',method:'UPI',amount:8000}]}
assert.equal(await push(ackedSale),1)
const afterAck=(await db.query('SELECT amount_paid,balance_due FROM billing_register WHERE organization_id=$1 AND id=$2',[org,matchedDesktopId])).rows[0]
assert.equal(Number(afterAck.amount_paid),130)
assert.equal(Number(afterAck.balance_due),70)
const finalTotals=(await db.query('SELECT * FROM billing_register_totals($1)',[org])).rows[0]
assert.equal(Number(finalTotals.invoice_count),5)
assert.equal(Math.round(Number(finalTotals.due)*100),(await db.query('SELECT balance_due FROM billing_register WHERE organization_id=$1',[org])).rows.reduce((s,r)=>s+Math.round(Number(r.balance_due)*100),0))
await db.query('UPDATE desktop_backup_devices SET revoked_at=now() WHERE id=$1',[device])
await assert.rejects(()=>push(sale),{code:'42501'})
await assert.rejects(()=>pull(0),{code:'42501'})
await db.close()
console.log('Passed: unified billing register customer mapping, desktop bill collections, idempotency, anti-double-counting, and sync pull.')
console.log('Passed: online sync bootstrap, invoice/payment changes, deletion, shop isolation and revocation.')
console.log('Passed: atomic payment collection and idempotent retry.')
console.log('Passed: offline numbering retained, wrong fiscal year rejected, opening ledger balance, vouchers and trial balance.')
console.log('Passed: invoice total, amount due, numbering, repeated delivery, conflicting replay, stock and payment effects, rollback, RPC grants.')
