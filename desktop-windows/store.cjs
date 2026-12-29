const {sharedFinance}=require('./shared-finance.cjs')
const {businessJournal}=require('./business-sync.cjs')
const { makeCatalogSync } = require('./catalog-sync.cjs')
const { createCustomerBook, contactNumber } = require('./customers.cjs')
const { purchaseRegister } = require('./purchases.cjs')
const { migrateSchema } = require('./migrations.cjs')
const { fiscalSeriesSuffix } = require('./finance.cjs')
const { saleLineAmounts } = require('./ui/sale-math.js')
const { localEvents } = require('./local-events.cjs')
const { quotationBook } = require('./quotations.cjs')
const { DatabaseSync } = require('node:sqlite')
const { randomUUID, randomBytes } = require('node:crypto')

const accounts = {
  CASH: 'Cash in hand', BANK: 'Bank and digital payments', AR: 'Customer receivables',
  AP: 'Supplier payables', SALES: 'Sales', GST: 'GST on sales', PURCHASES: 'Purchases',
  INPUT_GST: 'Input GST on purchases', EXPENSE: 'Operating expenses',
  CAPITAL: 'Capital and opening balances', CLEARING: 'Clearing account',
  COGS: 'Cost of goods sold', INVENTORY: 'Inventory',
}
const recordStatuses = {
  repairs:['Received','Diagnosing','Waiting for Parts','In Progress','Completed','Delivered','Cancelled'],
  quotations:['Draft','Issued','Accepted','Declined'],
}
const nextServiceStatuses = {
  Received:['Diagnosing','Waiting for Parts','In Progress','Completed','Cancelled'],
  Diagnosing:['Waiting for Parts','In Progress','Completed','Cancelled'],
  'Waiting for Parts':['Diagnosing','In Progress','Completed','Cancelled'],
  'In Progress':['Waiting for Parts','Completed','Cancelled'],
  Completed:['Delivered'], Delivered:[], Cancelled:[],
}

function text(value, name, max = 150, optional = false) {
  const trimmed = typeof value === 'string' ? value.trim() : ''
  if ((!trimmed && !optional) || trimmed.length > max) throw new Error(`${name} is invalid.`)
  return trimmed
}

function integer(value, name, min, max) {
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new Error(`${name} is out of range.`)
  return value
}

function isoDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error('Choose a valid date.')
  const parsed = new Date(value + 'T00:00:00Z')
  if (!Number.isFinite(+parsed) || parsed.toISOString().slice(0, 10) !== value) throw new Error('Choose a valid date.')
  return value
}

function moneyAccount(method) {
  if (method === 'Cash') return 'CASH'
  if (['UPI', 'Card', 'Bank transfer'].includes(method)) return 'BANK'
  throw new Error('Choose a payment method.')
}

function openStore(path) {
  const db = new DatabaseSync(path)
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    PRAGMA busy_timeout = 5000;
  `)
  const query = sql => db.prepare(sql)
  const transaction = action => {
    db.exec('BEGIN IMMEDIATE')
    try {
      const result = action()
      db.exec('COMMIT')
      return result
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
  try {
    migrateSchema(db,transaction)
  } catch (error) {
    db.close()
    throw error
  }
  const customers = createCustomerBook(db,text,integer,transaction)
  db.function('customer_phone_key',{deterministic:true},value=>contactNumber(typeof value==='string' ? value : ''))
  const invoiceSummary = `id,number,date,customer,total,paid,total-paid AS due,
    json_extract(details,'$.customerId') AS customerId, json_extract(details,'$.billReference') AS billReference`
  const saleSearch = `(SELECT group_concat(line.value->>'description',' ')
    FROM json_each(invoices.details,'$.lines') line) AS itemNames`
  const dBillSummary = `id,number,date,customer,total,details->>'reference' AS reference,
    details->>'customerId' AS customerId,
    (SELECT group_concat(line.value->>'description',' ') FROM json_each(d_bills.details,'$.lines') line) AS itemNames`
  const events = localEvents(db)
  const purchases = purchaseRegister(db,{ text,integer,isoDate,transaction,post,moneyAccount,recordPayment,recordMovement,events })
  for (const table of ['products','invoices','postings','receipts','staff','staff_attendance','expenses','directory','customers',
    'suppliers','purchase_bills','stock_serials','service_details','payment_records','stock_movements','service_history','quotation_details','d_bills']) {
    for (const operation of ['INSERT','UPDATE','DELETE']) {
      db.exec(`CREATE TRIGGER IF NOT EXISTS backup_${table}_${operation} AFTER ${operation} ON ${table}
        BEGIN UPDATE settings SET value=CAST(value AS INTEGER)+1 WHERE key='backup_revision'; END;`)
    }
  }
  customers.upgrade()
  query("INSERT OR IGNORE INTO settings VALUES ('series',?)").run(randomBytes(2).toString('hex').toUpperCase())
  const series = query("SELECT value FROM settings WHERE key='series'").get().value
  query("INSERT OR IGNORE INTO settings VALUES ('desktop_sales_source',?)").run(randomUUID())
  const desktopSalesSource=query("SELECT value FROM settings WHERE key='desktop_sales_source'").get().value
  const shared=sharedFinance(db,desktopSalesSource)
  const quotations = quotationBook(db,{transaction,saveRecord,text,integer,isoDate,events,series})

  function post(date, kind, reference, memo, debit, credit, amount) {
    if (amount > 0) {
      query('INSERT INTO postings(date,kind,reference,memo,debit,credit,amount) VALUES (?,?,?,?,?,?,?)')
        .run(date, kind, reference, memo, debit, credit, amount)
    }
  }

  function recordPayment(date,method,amount,invoiceId,purchaseId) {
    const id = randomUUID()
    query('INSERT INTO payment_records VALUES (?,?,?,?,?,?)')
      .run(id,date,method,amount,invoiceId,purchaseId)
    return {id,date,method,amount}
  }

  function recordMovement(productId,date,sourceType,sourceId,lineIndex,quantity) {
    const id = randomUUID()
    query('INSERT INTO stock_movements VALUES (?,?,?,?,?,?,?)')
      .run(id,productId,date,sourceType,sourceId,lineIndex,quantity)
    return {id,productId,date,sourceType,sourceId,lineIndex,quantity}
  }

  function addManualStock(productId,date,quantity) {
    const product = query('UPDATE products SET stock=stock+? WHERE id=? RETURNING *').get(quantity,productId)
    if (!product) throw new Error('Product not found.')
    const movement = recordMovement(productId,date,'manual',randomUUID(),0,quantity)
    events.enqueue('stock.added_manually',productId,{product,movement})
    return { ...product }
  }

  function invoice(id) {
    const record = query('SELECT * FROM invoices WHERE id=?').get(id)
    if (!record) throw new Error('Invoice not found.')
    const { details, ...values } = record
    return { ...values, ...JSON.parse(details), due: record.total - record.paid }
  }

  function dBill(id) {
    const record=query('SELECT * FROM d_bills WHERE id=?').get(text(id,'D-Bill',100))
    if (!record) throw new Error('D-Bill not found.')
    const {details,...fields}=record
    return {...fields,...JSON.parse(details)}
  }

  function saveRecord(input) {
    const { kind } = input
    if (!Object.hasOwn(recordStatuses, kind) || !recordStatuses[kind].includes(input.status)) throw new Error('Choose a valid status.')
    const fields = [text(input.name,'Name'),text(input.phone,'Phone',40,true),text(input.details,'Details',2000,true),
      isoDate(input.date),input.status,integer(input.amount || 0,'Amount',0,1_000_000_000_000)]
    if (input.id) {
      if (!query('UPDATE directory SET name=?,phone=?,details=?,date=?,status=?,amount=? WHERE id=? AND kind=? RETURNING id')
        .get(...fields,input.id,kind)) throw new Error('Record not found.')
      return input.id
    }
    const id = randomUUID()
    const prefix = kind==='repairs' ? 'REP' : 'QT'
    query('INSERT INTO directory VALUES(?,?,?,?,?,?,?,?,?)').run(id,kind,...fields,prefix+'-'+id.slice(0,8).toUpperCase())
    return id
  }

  function service(id) {
    const record = query(`SELECT d.*,s.data,s.invoice_id,i.number AS invoiceNumber
      FROM directory d LEFT JOIN service_details s ON s.id=d.id LEFT JOIN invoices i ON i.id=s.invoice_id
      WHERE d.kind='repairs' AND d.id=?`).get(id)
    if (!record) throw new Error('Service job not found.')
    const {data,...fields} = record
    return { ...fields,...(data ? JSON.parse(data) : {}),nextStatuses:nextServiceStatuses[fields.status] || [] }
  }

  function checkServiceStatus(previous,status) {
    if (!previous && status!=='Received') throw new Error('New service jobs start as Received.')
    if (previous && status!==previous && !nextServiceStatuses[previous]?.includes(status)) {
      throw new Error(`A service job cannot move from ${previous} to ${status}.`)
    }
  }

  function finishServiceSave(id,previous,status) {
    if (previous!==status) query('INSERT INTO service_history VALUES (?,?,?,?,?)')
      .run(randomUUID(),id,previous,status,new Date().toISOString())
    const saved=service(id)
    events.enqueue('service.saved',id,{service:saved})
    return saved
  }

  function customerHistory(id) {
    const customer = customers.get(text(id,'Customer',100))
    if (!customer) throw new Error('Saved customer not found.')

    const nameOnly = !customer.phoneKey && !customer.altPhoneKey && !customer.emailKey &&
      !query('SELECT 1 FROM customers WHERE id<>? AND name=? COLLATE NOCASE LIMIT 1').get(id,customer.name)
    // An explicit customer ID takes precedence over legacy snapshots and shared contact details.
    const matchCustomer = (snapshot,name,phone) => `
      json_extract(${snapshot},'$.customerId')=$id OR
      (COALESCE(json_extract(${snapshot},'$.customerId'),'')='' AND NOT EXISTS (
        SELECT 1 FROM customers other WHERE other.id<>$id AND (
          (other.phoneKey<>'' AND other.phoneKey IN (${phone},customer_phone_key(json_extract(${snapshot},'$.altPhone')))) OR
          (other.altPhoneKey<>'' AND other.altPhoneKey IN (${phone},customer_phone_key(json_extract(${snapshot},'$.altPhone')))) OR
          (other.emailKey<>'' AND other.emailKey=lower(trim(json_extract(${snapshot},'$.email'))))
        )
      ) AND (
        ($phone<>'' AND $phone IN (${phone},customer_phone_key(json_extract(${snapshot},'$.altPhone')))) OR
        ($altPhone<>'' AND $altPhone IN (${phone},customer_phone_key(json_extract(${snapshot},'$.altPhone')))) OR
        ($email<>'' AND $email=lower(trim(json_extract(${snapshot},'$.email')))) OR
        ($nameOnly=1 AND ${name}=$name COLLATE NOCASE AND ${phone}=''
          AND customer_phone_key(json_extract(${snapshot},'$.altPhone'))=''
          AND COALESCE(trim(json_extract(${snapshot},'$.email')),'')=''
          AND COALESCE(NULLIF(json_extract(${snapshot},'$.gstin'),''),$gstin)=$gstin
          AND COALESCE(NULLIF(json_extract(${snapshot},'$.address'),''),$address)=$address)
      ))`
    const keys = {id,phone:customer.phoneKey,altPhone:customer.altPhoneKey,email:customer.emailKey,
      nameOnly:Number(nameOnly),name:customer.name,gstin:customer.gstin,address:customer.address}
    const invoices = query(`SELECT ${invoiceSummary},${saleSearch} FROM invoices
      WHERE ${matchCustomer('details','customer',"customer_phone_key(json_extract(details,'$.phone'))")}
      ORDER BY date DESC,rowid DESC`).all(keys)
    const dBills=query(`SELECT ${dBillSummary} FROM d_bills
      WHERE ${matchCustomer('details','customer',"customer_phone_key(json_extract(details,'$.phone'))")}
      ORDER BY date DESC,rowid DESC`).all(keys)
    const services = query(`SELECT d.id,d.reference,d.date,d.status,d.amount,d.details,
        json_extract(s.data,'$.serviceType') AS serviceType,json_extract(s.data,'$.deviceType') AS deviceType,
        json_extract(s.data,'$.brand') AS brand,json_extract(s.data,'$.model') AS model,json_extract(s.data,'$.serial') AS serial,
        s.invoice_id AS invoiceId,i.number AS invoiceNumber
      FROM directory d LEFT JOIN service_details s ON s.id=d.id LEFT JOIN invoices i ON i.id=s.invoice_id
      WHERE d.kind='repairs' AND (${matchCustomer('s.data','d.name','customer_phone_key(d.phone)')})
      ORDER BY d.date DESC,d.rowid DESC`).all(keys)
    return {customer,invoices,dBills,services}
  }

  function dashboard(from,through,today) {
    isoDate(from)
    isoDate(through)
    isoDate(today)
    if (from>through) throw new Error('The end date must be on or after the start date.')
    const days = (Date.parse(through)-Date.parse(from))/86_400_000+1
    const period = days<=31 ? 'day' : days<=1096 ? 'month' : 'year'
    const bucketLength = {day:10,month:7,year:4}[period]
    const sales = query(`SELECT COALESCE(SUM(total),0) AS billed,COALESCE(SUM(total-paid),0) AS due,COUNT(*) AS count
      FROM invoices WHERE date BETWEEN ? AND ?`).get(from,through)
    const purchaseTotals = query(`SELECT COALESCE(SUM(total),0) AS billed,COALESCE(SUM(total-paid),0) AS due
      FROM purchase_bills WHERE date BETWEEN ? AND ?`).get(from,through)
    const balances = query(`SELECT
      (SELECT COALESCE(SUM(total-paid),0) FROM invoices) AS customerDue,
      (SELECT COALESCE(SUM(total-paid),0) FROM purchase_bills) AS supplierDue`).get()
    const collections = query(`SELECT debit AS account,SUM(amount) AS amount FROM postings
      WHERE kind='Collection' AND date BETWEEN ? AND ? GROUP BY debit`).all(from,through)
    const todaySales = query('SELECT COALESCE(SUM(total),0) AS amount FROM invoices WHERE date=?').get(today).amount
    const todayIncome = query("SELECT COALESCE(SUM(amount),0) AS amount FROM postings WHERE kind='Collection' AND date=?").get(today).amount
    const todayExpenses = query('SELECT COALESCE(SUM(amount),0) AS amount FROM expenses WHERE date=?').get(today).amount
    // Transfers between cash and bank have no effect on total cash flow.
    const liquidDebit = "debit IN ('CASH','BANK')"
    const liquidCredit = "credit IN ('CASH','BANK')"
    const flowBuckets = query(`SELECT substr(date,1,${bucketLength}) AS bucket,
        SUM(CASE WHEN ${liquidDebit} THEN amount ELSE 0 END) AS inflow,
        SUM(CASE WHEN ${liquidCredit} THEN amount ELSE 0 END) AS outflow,
        SUM(CASE WHEN ${liquidCredit} AND kind='Supplier payment' THEN amount ELSE 0 END) AS supplierPayments,
        SUM(CASE WHEN ${liquidCredit} AND kind='Expense' THEN amount ELSE 0 END) AS expenses
      FROM postings WHERE date BETWEEN ? AND ? AND (${liquidDebit})<>(${liquidCredit})
      GROUP BY bucket ORDER BY bucket`)
    const trend = flowBuckets.all(from,through)
    const flow = {inflow:0,outflow:0,supplierPayments:0,expenses:0}
    for (const bucket of trend) {
      for (const field of Object.keys(flow)) flow[field]+=bucket[field]
    }
    const todayOutflow = flowBuckets.get(today,today)?.outflow ?? 0
    const recent = query(`SELECT ${invoiceSummary} FROM invoices WHERE date BETWEEN ? AND ?
      ORDER BY date DESC,rowid DESC LIMIT 12`).all(from,through)
    return {period,sales,purchaseTotals,balances,collections,todaySales,todayIncome,todayExpenses,todayOutflow,flow,trend,recent}
  }

  return {
    close: () => db.close(),
    customers: customers.search,
    customerHistory,
    dashboard,
    sharedFinance:shared,
    businessJournal:businessJournal(db,desktopSalesSource),
    catalogSync:makeCatalogSync(db,transaction,desktopSalesSource),
    pendingSalesSync(device) {
      const after=query('SELECT revision FROM desktop_sales_cursors WHERE device=?').get(device)?.revision ?? 0
      const sales=query('SELECT invoice_id,revision FROM desktop_sales_changes WHERE revision>? ORDER BY revision LIMIT 16').all(after)
      const payments=query('SELECT id,date,method,amount FROM payment_records WHERE invoice_id=? ORDER BY date,rowid')
      return {source:desktopSalesSource,sales:sales.map(({invoice_id,revision})=>({
        revision,invoice:invoice(invoice_id),payments:payments.all(invoice_id),
      }))}
    },
    acknowledgeSalesSync(device,revision) {
      query(`INSERT INTO desktop_sales_cursors VALUES (?,?) ON CONFLICT(device) DO UPDATE
        SET revision=MAX(revision,excluded.revision)`).run(device,revision)
    },
    saveCustomer: input => transaction(()=>customers.save(input)),
    outboxPending:events.pendingCount,
    quotations:quotations.list,
    quotation:quotations.get,
    saveQuotation:quotations.save,
    suppliers:purchases.suppliers,
    supplierHistory:purchases.supplierHistory,
    purchaseBills:purchases.list,
    purchaseBill:purchases.details,
    savePurchase:purchases.save,
    payPurchase:purchases.pay,
    stockSerial:purchases.serial,
    availableSerials:purchases.availableSerials,
    products: () => query('SELECT * FROM products ORDER BY name,sku').all(),

    product(input) {
      const sku = text(input.sku, 'Item code', 60)
      const name = text(input.name, 'Product name')
      const barcode = text(input.barcode, 'Barcode', 80, true) || null
      const price = integer(input.price, 'Unit price', 0, 100_000_000)
      const tax = integer(input.tax, 'GST rate', 0, 10_000)
      const setPurchaseCost=Object.hasOwn(input,'purchaseCost')
      const purchaseCost=input.purchaseCost==null ? null : integer(input.purchaseCost,'Purchase cost',0,100_000_000)
      const hsn=input.hsn===undefined ? null : text(input.hsn,'HSN/SAC',8,true)
      if (hsn && !/^\d{4,8}$/.test(hsn)) throw new Error('Enter an HSN/SAC code with 4 to 8 digits.')
      const details=Object.entries({brand:80,model:100,category:80,unit:16,description:1200,warrantyTerms:1000})
        .map(([key,max])=>input[key]===undefined ? null : text(input[key],key==='unit' ? 'Unit' : key,max,key!=='unit'))
      const warrantyProvider=input.warrantyProvider===undefined ? null : text(input.warrantyProvider,'Warranty provider',30,true)
      if (warrantyProvider!==null && !['','Manufacturer','Shop','Supplier'].includes(warrantyProvider)) {
        throw new Error('Choose a warranty provider.')
      }
      const warrantyMonths=warrantyProvider ? integer(input.warrantyMonths,'Warranty months',1,120)
        : warrantyProvider==='' ? 0 : null
      const openingStock = input.id ? 0 : integer(input.openingStock ?? 0,'Opening quantity',0,10_000)
      const date = openingStock ? isoDate(input.date) : null
      try {
        return transaction(()=>events.once('product',input,()=>{
          if (input.id) {
            const row = query(`UPDATE products SET sku=?,name=?,barcode=?,price=?,tax=?,
              hsn=COALESCE(?,hsn),brand=COALESCE(?,brand),model=COALESCE(?,model),category=COALESCE(?,category),
              unit=COALESCE(?,unit),description=COALESCE(?,description),warrantyTerms=COALESCE(?,warrantyTerms),
              warrantyProvider=COALESCE(?,warrantyProvider),warrantyMonths=COALESCE(?,warrantyMonths),
              purchaseCost=CASE WHEN ? THEN ? ELSE purchaseCost END
              WHERE id=? RETURNING *`).get(sku,name,barcode,price,tax,hsn,...details,warrantyProvider,warrantyMonths,
              Number(setPurchaseCost),purchaseCost,input.id)
            if (!row) throw new Error('Product not found.')
            return { ...row }
          }
          const newDetails=details.map((value,index)=>value ?? (index===3 ? 'NOS' : ''))
          const product = query(`INSERT INTO products(id,sku,name,barcode,price,tax,hsn,brand,model,category,unit,description,
            warrantyTerms,warrantyProvider,warrantyMonths,purchaseCost) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING *`)
            .get(randomUUID(),sku,name,barcode,price,tax,hsn ?? '',...newDetails,warrantyProvider ?? '',warrantyMonths ?? 0,purchaseCost)
          return openingStock ? addManualStock(product.id,date,openingStock) : { ...product }
        }))
      } catch (error) {
        if (error.errcode === 2067) throw new Error('That item code or barcode is already in use.')
        throw error
      }
    },

    addStock(input) {
      const productId = text(input.productId,'Product',100)
      const date = isoDate(input.date)
      const quantity = integer(input.quantity,'Quantity',-10_000,10_000)
      if (!quantity) throw Error('Quantity must be positive or negative.')
      const rawSerials = Array.isArray(input.serials) ? input.serials : []
      const serials = []
      const seen = new Set()
      for (const value of rawSerials) {
        const cleaned = text(value,'Serial number',100,true)
        if (!cleaned) continue
        const key = cleaned.toUpperCase()
        if (seen.has(key)) throw Error(`Serial number ${cleaned} is entered more than once.`)
        seen.add(key)
        serials.push(cleaned)
      }
      if (serials.length && serials.length !== Math.abs(quantity)) {
        throw Error('Enter one serial number per unit adjusted, or leave serial numbers empty.')
      }
      return transaction(()=>events.once('addStock',input,()=>{
        const existing = query('SELECT stock FROM products WHERE id=?').get(productId)
        if (!existing) throw new Error('Product not found.')
        const availableCount = purchases.availableSerialCount(productId)
        if (quantity<0 && serials.length===0 && existing.stock + quantity < availableCount) {
          throw Error('This item has serialised units. Enter the serial numbers to remove, or remove unassigned units.')
        }
        if (quantity>0 && serials.length>0) {
          const check = query('SELECT serial FROM stock_serials WHERE serial=?')
          const insert = query('INSERT INTO stock_serials(serial,product_id,purchase_id,sale_id) VALUES (?,?,NULL,NULL)')
          for (const serial of serials) {
            if (check.get(serial)) throw Error(`Serial number ${serial} already exists.`)
            insert.run(serial,productId)
          }
        }
        if (quantity<0 && serials.length>0) {
          const check = query('SELECT serial,product_id,sale_id FROM stock_serials WHERE serial=?')
          const remove = query('DELETE FROM stock_serials WHERE serial=? AND product_id=? AND sale_id IS NULL')
          for (const serial of serials) {
            const row = check.get(serial)
            if (!row) throw Error(`Serial number ${serial} was not found in available stock.`)
            if (row.product_id !== productId) throw Error(`Serial number ${serial} belongs to another product.`)
            if (row.sale_id) throw Error(`Serial number ${serial} has already been sold.`)
            remove.run(serial,productId)
          }
        }
        return addManualStock(productId,date,quantity)
      }))
    },

    receive(input) {
      const date = isoDate(input.date)
      const reference = text(input.reference, 'Supplier reference', 80)
      const supplier = text(input.supplier, 'Supplier name')
      const quantity = integer(input.quantity, 'Quantity', 1, 10_000)
      const unitCost = integer(input.unitCost, 'Unit cost', 0, 100_000_000)
      return transaction(() => {
        const item = query('UPDATE products SET stock=stock+? WHERE id=? RETURNING name').get(quantity, input.productId)
        if (!item) throw new Error('Product not found.')
        const id = randomUUID()
        query('INSERT INTO receipts VALUES (?,?,?,?,?,?,?)').run(id,date,reference,supplier,input.productId,quantity,unitCost)
        recordMovement(input.productId,date,'receipt',id,0,quantity)
        post(date, 'Purchase', reference, `${supplier} · ${item.name}`, 'PURCHASES', 'AP', quantity * unitCost)
        return true
      })
    },

    sell(input) {
      const date = isoDate(input.date)
      const taxMode = input.taxMode ?? 'local'
      if (!['local','igst'].includes(taxMode)) throw new Error('Choose CGST + SGST or IGST.')
      const priceMode = input.priceMode ?? 'exclusive'
      if (!['exclusive','inclusive'].includes(priceMode)) throw new Error('Choose GST exclusive or inclusive rate.')
      const supplyState = taxMode==='igst' ? text(input.supplyState,'Place of supply',100) : ''
      const supplyCode = taxMode==='igst' ? text(input.supplyCode,'State code',2) : ''
      if (taxMode==='igst' && !/^\d{2}$/.test(supplyCode)) throw new Error('Enter a two-digit state code for the place of supply.')
      const billReference = text(input.billReference,'Bill reference',80,true)
      if (!Array.isArray(input.items) || !input.items.length || input.items.length > 100) {
        throw new Error('Add between 1 and 100 lines.')
      }
      return transaction(() => events.once('sell',input,()=>{
        let subtotal = 0
        let tax = 0
        const lineSerials = new Set()
        const stockMovements = []
        const productsCreated = []
        const serviceJob = input.serviceId ? service(input.serviceId) : null
        if (serviceJob?.invoice_id) throw new Error('This service job already has an invoice.')
        if (serviceJob?.status==='Cancelled') throw new Error('This service job is cancelled.')
        const rawLines = input.items.map(line => {
          let item = line.productId ? query('SELECT * FROM products WHERE id=?').get(line.productId) : null
          if (line.productId && !item) throw new Error('Product not found.')
          const quantity = integer(line.quantity, 'Quantity', 1, 10_000)
          const price = integer(line.price, 'Unit price', 0, 100_000_000)
          const gross = quantity * price
          const discount = integer(line.discount, 'Discount', 0, gross)
          const rate = integer(line.tax, 'GST rate', 0, 10_000)
          const legacySerial = text(line.serial,'Serial number',100,true)
          const numbers = line.serials ?? (legacySerial ? [legacySerial] : [])
          if (!Array.isArray(numbers) || numbers.length>quantity) {
            throw new Error('Enter at most one serial number per unit on each line.')
          }
          const serials = numbers.map(value=>{
            const serial=text(value,'Serial number',100)
            const key=serial.toUpperCase()
            if (lineSerials.has(key)) throw new Error('A serial number can only be billed once per invoice.')
            lineSerials.add(key)
            return serial
          })
          if (!item && line.newProduct===true) {
            const name = text(line.description,'Product name')
            const barcode = text(line.barcode,'Barcode',80,true) || null
            const matches = query('SELECT * FROM products WHERE name=? COLLATE NOCASE LIMIT 2').all(name)
            if (matches.length>1) throw new Error(`More than one product is named ${name}. Select the correct item code.`)
            item = matches[0]
            if (barcode) {
              const identified = query('SELECT id FROM products WHERE barcode=? OR sku=?').all(barcode,barcode)
              if (identified.some(product=>product.id!==item?.id) || (item?.barcode && item.barcode.toLowerCase()!==barcode.toLowerCase())) {
                throw new Error('That barcode is already assigned or differs from the saved product. Select the correct item.')
              }
            }
            if (!item) {
              const productId = randomUUID()
              const baseUnit = priceMode==='inclusive' && rate>0 ? saleLineAmounts(1,price,0,rate,taxMode,priceMode).taxable : price
              item = query('INSERT INTO products(id,sku,name,barcode,price,tax) VALUES (?,?,?,?,?,?) RETURNING *')
                .get(productId,'SALE-'+productId.toUpperCase(),name,barcode,baseUnit,rate)
              productsCreated.push(item)
            }
          }
          const description = item?.name || text(line.description, 'Service description')
          const warranty=item?.warrantyMonths ? {provider:item.warrantyProvider,months:item.warrantyMonths,terms:item.warrantyTerms} : undefined
          return { productId:item?.id,description,serials,sku:item?.sku || '',hsn:item?.hsn || '',quantity,price,discount,rate,warranty }
        })
        const merged = []
        const mergedByKey = new Map()
        for (const entry of rawLines) {
          const key = entry.productId ? [entry.productId, entry.price, entry.rate, entry.description].join('|') : null
          const existing = key ? mergedByKey.get(key) : null
          if (existing) {
            existing.quantity += entry.quantity
            existing.discount += entry.discount
            existing.serials.push(...entry.serials)
          } else {
            const copy = { ...entry, serials: [...entry.serials] }
            merged.push(copy)
            if (key) mergedByKey.set(key, copy)
          }
        }
        const lines = merged.map(entry => {
          const amounts = saleLineAmounts(entry.quantity,entry.price,entry.discount,entry.rate,taxMode,priceMode)
          subtotal += amounts.taxable
          tax += amounts.gst
          const displayUnitRate = priceMode==='inclusive' && entry.rate>0 && entry.quantity>0
            ? (entry.discount > 0
                ? Number((BigInt(entry.price) * 10000n + BigInt(10000 + entry.rate) / 2n) / BigInt(10000 + entry.rate))
                : Math.round(amounts.taxable / entry.quantity))
            : entry.price
          return {
            productId:entry.productId,description:entry.description,serial:entry.serials[0] || '',serials:entry.serials,
            sku:entry.sku,hsn:entry.hsn,quantity:entry.quantity,price:displayUnitRate,
            ...(priceMode==='inclusive' ? { enteredPrice:entry.price, priceMode } : {}),
            discount:entry.discount,rate:entry.rate,warranty:entry.warranty,...amounts,
          }
        })
        const total = subtotal + tax
        const paid = integer(input.paid ?? total, 'Amount received', 0, total)
        const method = paid ? text(input.method, 'Payment method', 30) : 'Credit'
        const account = paid ? moneyAccount(method) : null
        const year = fiscalSeriesSuffix(date.slice(0,4),date.slice(5,7))
        const { value } = query(`INSERT INTO invoice_sequences VALUES (?,1)
          ON CONFLICT(year) DO UPDATE SET value=value+1 RETURNING value`).get(year)
        if (value > 99_999) throw new Error('The invoice series has reached its limit for this financial year.')
        const number = `G${year}/${series}/${String(value).padStart(5,'0')}`
        const id = randomUUID()
        const { name:customer,...billing } = customers.forSale(input)
        query('INSERT INTO invoices VALUES (?,?,?,?,?,?,?,?,?)')
          .run(id, number, date, customer, subtotal, tax, total, paid, JSON.stringify({
            lines, ...billing, method, taxMode, priceMode, supplyState, supplyCode, billReference, issuedAt:date + 'T' + new Date().toTimeString().slice(0,8),
          }))
        const stockByProduct = new Map()
        for (const {serials,quantity,productId,description} of lines) {
          const tracked = serials.reduce((count,serial)=>count+Number(purchases.applySerial(serial,productId,id)),0)
          if (!productId) continue
          const stock=stockByProduct.get(productId) || {description,quantity:0,untracked:0}
          stock.quantity+=quantity
          stock.untracked+=quantity-tracked
          stockByProduct.set(productId,stock)
        }
        for (const [productId,{quantity,untracked,description}] of stockByProduct) {
          const retained = untracked ? purchases.availableSerialCount(productId) : 0
          const updated = query('UPDATE products SET stock=stock-? WHERE id=? AND (?=0 OR stock>=?)')
            .run(quantity,productId,retained,quantity+retained)
          if (!updated.changes) throw new Error(`Insufficient unassigned stock for ${description}. Choose an available serial for each tracked unit.`)
        }
        for (const [index,{productId,quantity}] of lines.entries()) {
          if (productId) stockMovements.push(recordMovement(productId,date,'sale',id,index,-quantity))
        }
        if (serviceJob) query(`INSERT INTO service_details(id,data,invoice_id) VALUES(?,'{}',?)
          ON CONFLICT (id) DO UPDATE SET invoice_id=excluded.invoice_id`).run(serviceJob.id,id)
        post(date, 'Sale', number, customer, 'AR', 'SALES', subtotal)
        post(date, 'Sale', number, customer, 'AR', 'GST', tax)
        let payment = null
        if (account) {
          payment = recordPayment(date,method,paid,id,null)
          post(date, 'Collection', number, customer, account, 'AR', paid)
        }
        const saved = invoice(id)
        events.enqueue('invoice.issued',id,{ invoice:saved,stockMovements,payment,serviceId:serviceJob?.id,
          ...(productsCreated.length ? {productsCreated} : {}) })
        return saved
      }))
    },

    collect(input) {
      const date = isoDate(input.date)
      const account = moneyAccount(input.method)
      return transaction(() => events.once('collect',input,()=>{
        const current = invoice(input.id)
        const amount = integer(input.amount, 'Collection', 1, current.due)
        query('UPDATE invoices SET paid=paid+? WHERE id=?').run(amount, current.id)
        const payment = recordPayment(date,input.method,amount,current.id,null)
        post(date, 'Collection', current.number, current.customer, account, 'AR', amount)
        events.enqueue('invoice.payment_recorded',current.id,{ invoiceId:current.id,payment })
        return invoice(current.id)
      }))
    },

    applyExternalBillPayment(entry) {
      if (!entry || entry.source_id !== desktopSalesSource) return false
      const paymentId = typeof entry.id === 'string' ? entry.id : ''
      const invoiceId = typeof entry.invoice_id === 'string' ? entry.invoice_id : ''
      const amountPaise = Number(entry.amount_paise)
      if (!paymentId || !invoiceId || !Number.isSafeInteger(amountPaise) || amountPaise <= 0) return false
      const rawMethod = String(entry.payment_method || 'Cash').trim()
      const method = rawMethod.toLowerCase() === 'bank transfer' ? 'Bank transfer'
        : ['Cash','UPI','Card','Bank transfer'].includes(rawMethod) ? rawMethod
        : 'Bank transfer'
      const rawDate = String(entry.payment_date || '').slice(0, 10)
      const date = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : new Date().toISOString().slice(0, 10)
      const account = moneyAccount(method)
      return transaction(() => {
        const exists = query('SELECT id FROM payment_records WHERE id=?').get(paymentId)
        if (exists) return false
        const row = query('SELECT * FROM invoices WHERE id=?').get(invoiceId)
        if (!row) return false
        const due = Math.max(0, Number(row.total) - Number(row.paid))
        const applyAmount = Math.min(due, amountPaise)
        if (applyAmount <= 0) return false
        query('UPDATE invoices SET paid=paid+? WHERE id=?').run(applyAmount, invoiceId)
        query('INSERT INTO payment_records VALUES (?,?,?,?,?,?)')
          .run(paymentId, date, method, applyAmount, invoiceId, null)
        post(date, 'Collection', row.number, row.customer, account, 'AR', applyAmount)
        events.enqueue('invoice.payment_recorded', invoiceId, {
          invoiceId, payment: { id: paymentId, date, method, amount: applyAmount }, source: 'website',
        })
        return true
      })
    },

    invoice,
    register: () => query(`SELECT ${invoiceSummary},${saleSearch} FROM invoices ORDER BY date DESC,rowid DESC`).all(),
    dBill,
    dBills: () => query(`SELECT ${dBillSummary} FROM d_bills ORDER BY date DESC,rowid DESC`).all(),
    saveDBill(input) {
      const date=isoDate(input.date)
      const reference=text(input.reference,'Bill reference',80,true)
      if (!Array.isArray(input.items) || !input.items.length || input.items.length>100) {
        throw new Error('Add between 1 and 100 items.')
      }
      const usedSerials=new Set()
      const lines=input.items.map(line=>{
        const description=text(line.description,'Item description')
        const quantity=integer(line.quantity,'Quantity',1,10_000)
        const serial=text(line.serial,'Serial number',100,true)
        const serialValues=line.serials ?? (serial ? [serial] : [])
        if (!Array.isArray(serialValues) || serialValues.length>quantity) {
          throw new Error('Enter at most one serial number per unit on each line.')
        }
        const serials=serialValues.map(value=>{
          const number=text(value,'Serial number',100)
          const key=number.toUpperCase()
          if (usedSerials.has(key)) throw new Error('This serial number is already on the D-Bill.')
          usedSerials.add(key)
          return number
        })
        const rate=integer(line.rate,'Unit rate',0,100_000_000)
        const discount=integer(line.discount ?? 0,'Discount',0,quantity*rate)
        return {description,serial:serials[0] || '',serials,quantity,rate,discount,amount:quantity*rate-discount}
      })
      const total=lines.reduce((sum,line)=>sum+line.amount,0)
      return transaction(()=>events.once('saveDBill',input,()=>{
        const {name:customer,...contact}=customers.forSale(input)
        const {value}=query(`INSERT INTO settings VALUES ('d_bill_sequence','1') ON CONFLICT(key)
          DO UPDATE SET value=CAST(value AS INTEGER)+1 RETURNING value`).get()
        const number='DB/'+series+'/'+String(value).padStart(5,'0')
        const id=randomUUID()
        query('INSERT INTO d_bills VALUES (?,?,?,?,?,?)')
          .run(id,number,date,customer,total,JSON.stringify({...contact,reference,lines}))
        return dBill(id)
      }))
    },
    purchases: () => query(`SELECT r.date,r.reference,r.supplier,r.quantity,r.unit_cost,p.name
      FROM receipts r JOIN products p ON p.id=r.product_id ORDER BY r.date DESC,r.rowid DESC`).all(),

    voucher(input,device) {
      const date = isoDate(input.date)
      const kind = text(input.kind, 'Voucher type', 20)
      if (!['Journal', 'Receipt', 'Payment', 'Contra'].includes(kind)) throw new Error('Choose a voucher type.')
      if (!Object.hasOwn(accounts, input.debit) || !Object.hasOwn(accounts, input.credit) || input.debit === input.credit) {
        throw new Error('Choose two different accounts.')
      }
      const memo = text(input.memo, 'Narration')
      const amount = integer(input.amount, 'Amount', 1, 1_000_000_000_000)
      if (device) {
        const accountCode=key=>({GST:'GST_OUT',INPUT_GST:'GST_IN'}[key] || key)
        const version=integer(input.version ?? 0,'Voucher version',0,Number.MAX_SAFE_INTEGER)
        const id=input.id || (input.requestId ?? randomUUID())
        if (!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id)) throw Error('Invalid voucher reference.')
        return shared.queue(device,{id,edit_version:version,voucher_date:date,kind,memo,amount:amount/100,
          debit_account:accountCode(input.debit),credit_account:accountCode(input.credit)},input.requestId)
      }
      const reference = 'V-' + randomBytes(5).toString('hex').toUpperCase()
      post(date, kind, reference, memo, input.debit, input.credit, amount)
      return reference
    },

    ledger(from, through, options, device) {
      const start = isoDate(from)
      const end = isoDate(through)
      if (start > end) throw new Error('Choose an end date on or after the start date.')
      const account = options?.account || ''
      if (account && !Object.hasOwn(accounts,account)) throw new Error('Choose an existing account.')
      const totals = Object.fromEntries(Object.keys(accounts).map(key => [key, { opening: 0, debit: 0, credit: 0 }]))
      const external=shared.ledger(device).map(row=>({
        date:row.date,kind:row.type,reference:row.reference || '',memo:'',
        debit:row.debit ? ({GST_OUT:'GST',GST_IN:'INPUT_GST'}[row.account] || row.account) : null,
        credit:row.credit ? ({GST_OUT:'GST',GST_IN:'INPUT_GST'}[row.account] || row.account) : null,
        amount:Math.round(row.debit || row.credit),
      }))
      const cte=`WITH ledger_rows AS (
        SELECT id,date,kind,reference,memo,debit,credit,amount FROM postings
        UNION ALL SELECT -cast(key AS INTEGER)-1,value->>'date',value->>'kind',value->>'reference',value->>'memo',value->>'debit',
          value->>'credit',CAST(value->>'amount' AS INTEGER) FROM json_each(?5)
      ) `
      const grouped = query(cte+`SELECT debit,credit,
        sum(CASE WHEN date<?1 THEN amount ELSE 0 END) AS opening,
        sum(CASE WHEN date>=?1 THEN amount ELSE 0 END) AS period
        FROM ledger_rows WHERE date<=?2 GROUP BY debit,credit`).all({1:start,2:end,5:JSON.stringify(external)})
      for (const {debit,credit,opening,period} of grouped) {
        if (totals[debit]) {
          totals[debit].opening += opening
          totals[debit].debit += period
        }
        if (totals[credit]) {
          totals[credit].opening -= opening
          totals[credit].credit += period
        }
      }
      const parameters = { 1:start,2:end,3:account,5:JSON.stringify(external) }
      const range = "FROM ledger_rows WHERE date BETWEEN ?1 AND ?2 AND (?3='' OR debit=?3 OR credit=?3)"
      const activityQuery = cte+`SELECT date,kind,reference,memo,debit,credit,amount ${range} ORDER BY date DESC,id DESC`
      if (!options) return {accounts,totals,activity:query(activityQuery).all(parameters)}
      const limit = integer(options.limit ?? 100,'Page size',1,250)
      const offset = integer(options.offset ?? 0,'Offset',0,100_000_000)
      const activity = query(activityQuery+' LIMIT ?6 OFFSET ?7').all({...parameters,6:limit,7:offset})
      return {accounts,totals,activity,count:query(cte+'SELECT count(*) AS count '+range).get(parameters).count}
    },

    revision: () => Number(query("SELECT value FROM settings WHERE key='backup_revision'").get().value),

    staff: () => query('SELECT * FROM staff ORDER BY name').all(),
    saveStaff(input) {
      const name = text(input.name,'Staff name')
      const role = text(input.role,'Role',80)
      const phone = text(input.phone,'Phone',40,true)
      if (input.id) {
        if (!query('UPDATE staff SET name=?,role=?,phone=? WHERE id=? RETURNING id').get(name,role,phone,input.id)) {
          throw new Error('Staff member not found.')
        }
      } else {
        query('INSERT INTO staff VALUES(?,?,?,?)').run(randomUUID(),name,role,phone)
      }
    },
    attendance: () => query(`SELECT a.*,s.name FROM staff_attendance a JOIN staff s ON s.id=a.staff_id
      ORDER BY a.date DESC,s.name`).all(),
    recordAttendance(input) {
      const date = isoDate(input.date)
      if (!['Present','Absent','Half Day','Leave'].includes(input.status)) throw new Error('Choose an attendance status.')
      if (!query('SELECT 1 FROM staff WHERE id=?').get(input.staffId)) throw new Error('Staff member not found.')
      query(`INSERT INTO staff_attendance VALUES(?,?,?,?) ON CONFLICT(staff_id,date)
        DO UPDATE SET status=excluded.status,notes=excluded.notes`).run(input.staffId,date,input.status,text(input.notes,'Notes',250,true))
    },
    expenses: () => query('SELECT * FROM expenses ORDER BY date DESC,rowid DESC').all(),
    expense(input) {
      const date = isoDate(input.date)
      const category = text(input.category,'Category',80)
      const memo = text(input.memo,'Reason')
      const amount = integer(input.amount,'Amount',1,1_000_000_000_000)
      const account = moneyAccount(input.method)
      return transaction(() => {
        const id = randomUUID()
        query('INSERT INTO expenses VALUES(?,?,?,?,?,?)').run(id,date,category,memo,input.method,amount)
        post(date,'Expense',id,memo,'EXPENSE',account,amount)
        return id
      })
    },
    records(kind) {
      if (!Object.hasOwn(recordStatuses,kind)) throw new Error('Unknown workspace.')
      if (kind==='repairs') return query("SELECT id FROM directory WHERE kind='repairs' ORDER BY date DESC,rowid DESC").all().map(row=>service(row.id))
      return query('SELECT * FROM directory WHERE kind=? ORDER BY date DESC,rowid DESC').all(kind)
    },
    saveRecord,
    saveService(input) {
      const serviceType = text(input.serviceType,'Service type',100)
      const deviceType = text(input.deviceType,'Device type',100)
      const brand = text(input.brand,'Brand',100,true)
      const model = text(input.model,'Model',100,true)
      const serial = text(input.serial,'Device serial number',100,true)
      const accessories = text(input.accessories,'Accessories received',500,true)
      const details = text(input.details,'Problem description',2000)
      return transaction(()=>events.once('saveService',input,()=>{
        const previous = input.id ? service(input.id).status : null
        checkServiceStatus(previous,input.status)
        const {name,phone,altPhone,email,address,gstin,customerId} = customers.forSale({ ...input,customer:input.name })
        const id = saveRecord({ ...input,kind:'repairs',name,phone,details })
        const data = { serviceType,deviceType,brand,model,serial,accessories,altPhone,email,address,gstin,customerId }
        query(`INSERT INTO service_details(id,data) VALUES (?,?)
          ON CONFLICT(id) DO UPDATE SET data=excluded.data`).run(id,JSON.stringify(data))
        return finishServiceSave(id,previous,input.status)
      }))
    },
    setServiceStatus(input) {
      const id=text(input.id,'Service job',100)
      return transaction(()=>events.once('setServiceStatus',input,()=>{
        const current=service(id)
        checkServiceStatus(current.status,input.status)
        if (current.status===input.status) return current
        query('UPDATE directory SET status=? WHERE id=?').run(input.status,id)
        return finishServiceSave(id,current.status,input.status)
      }))
    },
    service,
    serviceHistory(id) {
      return query('SELECT previous_status,status,recorded_at FROM service_history WHERE job_id=? ORDER BY rowid DESC').all(id)
    },

    backup(path) {
      query('VACUUM INTO ?').run(path)
      return true
    },
  }
}

module.exports = { openStore }
