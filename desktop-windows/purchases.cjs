const { randomUUID } = require('node:crypto')
const { purchaseLineAmounts } = require('./ui/purchase-math.js')

function purchaseRegister(db, { text, integer, isoDate, transaction, post, moneyAccount, recordPayment, recordMovement, events }) {
  const query = sql => db.prepare(sql)
  const itemSearch = `(SELECT group_concat(line.value->>'name',' ')
    FROM json_each(purchase_bills.details,'$.lines') line) AS itemNames`
  const findSupplier = query('SELECT * FROM suppliers WHERE id=?')
  const supplierByIdentity = query(`SELECT * FROM suppliers WHERE
    (gstin<>'' AND gstin=?) OR ((?='' OR gstin='') AND name=? COLLATE NOCASE)
    ORDER BY gstin<>'',name LIMIT 2`)
  const recordedSerial = query('SELECT * FROM stock_serials WHERE serial=?')

  function saveSupplier(input) {
    const name = text(input.supplier,'Supplier name')
    const gstin = text(input.gstin,'Supplier GSTIN',15,true).toUpperCase()
    const phone = text(input.phone,'Supplier phone',40,true)
    const address = text(input.address,'Supplier address',500,true)
    if (gstin && !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/.test(gstin)) throw new Error('Enter a valid supplier GSTIN.')
    const candidates = input.supplierId ? [findSupplier.get(input.supplierId)].filter(Boolean) : supplierByIdentity.all(gstin,gstin,name)
    if (input.supplierId && !candidates.length) throw new Error('Supplier not found.')
    if (candidates.length > 1) throw new Error('Select a supplier from the supplier list.')
    const current = candidates[0]
    if (gstin && query('SELECT id FROM suppliers WHERE gstin=? AND id<>?').get(gstin,current?.id || '')) {
      throw new Error('That GSTIN is already assigned to a different supplier.')
    }
    const supplier = { id:current?.id || randomUUID(), name, gstin:gstin || current?.gstin || '',phone:phone || current?.phone || '',address:address || current?.address || '' }
    query(`INSERT INTO suppliers VALUES (?,?,?,?,?) ON CONFLICT (id)
      DO UPDATE SET name=excluded.name,gstin=excluded.gstin,phone=excluded.phone,address=excluded.address`)
      .run(supplier.id,supplier.name,supplier.gstin,supplier.phone,supplier.address)
    return supplier
  }

  function productFor(line, tax, cost, hsn, saleRate) {
    const initialPrice = saleRate !== undefined ? saleRate : cost
    if (line.productId) {
      const item = query('SELECT id,name,sku,hsn FROM products WHERE id=?').get(line.productId)
      if (!item) throw new Error('Product not found.')
      return item
    }
    const name = text(line.name,'Product name')
    const id = randomUUID()
    const automatic = line.newProduct===true && !line.sku
    if (automatic) {
      const matches = query('SELECT id,name,sku,hsn FROM products WHERE name=? COLLATE NOCASE LIMIT 2').all(name)
      if (matches.length>1) throw new Error(`Select the matching item code for ${name}.`)
      if (matches.length) {
        if (matches[0].hsn && hsn && hsn!==matches[0].hsn) throw new Error(`Use the saved HSN for ${name}.`)
        return matches[0]
      }
      if (!hsn) throw new Error(`Enter the HSN code for ${name}.`)
    }
    const sku = automatic ? 'PUR-'+id.toUpperCase() : text(line.sku,'Item code',60)
    const existing = query('SELECT id,name,sku,hsn FROM products WHERE sku=?').get(sku)
    if (existing && existing.name.toLowerCase() !== name.toLowerCase()) {
      throw new Error('That item code belongs to a different product.')
    }
    return existing || query('INSERT INTO products(id,sku,name,price,tax,hsn) VALUES (?,?,?,?,?,?) RETURNING id,name,sku,hsn')
      .get(id,sku,name,initialPrice,tax,hsn)
  }

  function bill(id) {
    const row = query('SELECT * FROM purchase_bills WHERE id=?').get(id)
    if (!row) throw new Error('Purchase bill not found.')
    const { details,...fields } = row
    return { ...fields,...JSON.parse(details), due:row.total-row.paid }
  }

  function details(id) {
    const purchase=bill(id)
    const payments=query(`SELECT id,date,method,amount FROM payment_records
      WHERE purchase_id=? ORDER BY date,rowid`).all(purchase.id)
    return {...purchase,payments}
  }

  function supplierHistory(id) {
    const supplier=findSupplier.get(text(id,'Organization',100))
    if (!supplier) throw new Error('Saved organization not found.')
    const bills=query(`SELECT id,date,reference,total,paid,total-paid AS due,${itemSearch}
      FROM purchase_bills WHERE supplier_id=? ORDER BY date DESC,rowid DESC`).all(id)
    const payments=query(`SELECT p.date,p.method,p.amount,b.id AS billId,b.reference
      FROM purchase_bills b JOIN payment_records p ON p.purchase_id=b.id
      WHERE b.supplier_id=? ORDER BY p.date DESC,p.rowid DESC`).all(id)
    return {supplier,bills,payments}
  }

  function save(input) {
    const date = isoDate(input.date)
    const reference = text(input.reference,'Supplier invoice number',80)
    if (!Array.isArray(input.lines) || !input.lines.length || input.lines.length>100) throw new Error('Add between 1 and 100 purchase items.')
    return transaction(()=>events.once('savePurchase',input,()=>{
      const supplier = saveSupplier(input)
      if (query('SELECT 1 FROM purchase_bills WHERE supplier_id=? AND reference=?').get(supplier.id,reference)) throw new Error('This supplier invoice is already saved.')
      const serials = new Set()
      let serialCount = 0
      const lines = input.lines.map(line=>{
        const quantity = integer(line.quantity,'Quantity',1,10_000)
        const unitCost = integer(line.unitCost,'Purchase rate',0,100_000_000)
        const saleRate = line.saleRate===undefined || line.saleRate===null || line.saleRate===''
          ? undefined
          : integer(line.saleRate,'Sale rate',0,100_000_000)
        const hsn = text(line.hsn,'HSN code',8,true)
        if (hsn && !/^\d{4,8}$/.test(hsn)) throw new Error('Enter a valid HSN code.')
        const cgst = integer(line.cgst ?? 0,'CGST',0,10_000)
        const sgst = integer(line.sgst ?? 0,'SGST',0,10_000)
        const igst = integer(line.igst ?? 0,'IGST',0,10_000)
        if ((igst && (cgst || sgst)) || cgst+sgst+igst>10_000) throw new Error('Use either CGST and SGST or IGST for each item.')
        const numbers = line.serials ?? []
        if (!Array.isArray(numbers) || (numbers.length && numbers.length!==quantity)) throw new Error('Enter one serial number per unit, or leave serial numbers empty.')
        serialCount += numbers.length
        if (serialCount > 2000) throw new Error('A purchase bill can contain up to 2,000 serial numbers.')
        const itemSerials = numbers.map(value=>text(value,'Serial number',100))
        const item = productFor(line,cgst+sgst+igst,unitCost,hsn,saleRate)
        if (hsn && !item.hsn) query("UPDATE products SET hsn=? WHERE id=? AND hsn=''").run(hsn,item.id)
        if (saleRate !== undefined) query('UPDATE products SET price=? WHERE id=?').run(saleRate,item.id)
        query('UPDATE products SET purchaseCost=? WHERE id=?').run(unitCost,item.id)
        const {taxable,tax} = purchaseLineAmounts(quantity,unitCost,cgst,sgst,igst)
        return {
          productId:item.id,name:item.name,sku:item.sku,hsn:hsn || item.hsn,quantity,unitCost,
          ...(saleRate !== undefined ? {saleRate} : {}),
          cgst,sgst,igst,taxable,tax,serials:itemSerials,
        }
      })
      const subtotal = lines.reduce((sum,line)=>sum+line.taxable,0)
      const tax = lines.reduce((sum,line)=>sum+line.tax,0)
      const total = subtotal+tax
      const paid = integer(input.paid ?? 0,'Amount paid',0,total)
      const method = paid ? text(input.method,'Payment method',30) : 'Credit'
      const account = paid ? moneyAccount(method) : null
      const id = randomUUID()
      query('INSERT INTO purchase_bills VALUES (?,?,?,?,?,?,?,?,?,?)').run(id,date,supplier.id,reference,supplier.name,
        subtotal,tax,total,paid,JSON.stringify({supplierDetails:supplier,method,lines}))
      const stockMovements = []
      for (const [index,line] of lines.entries()) {
        query('UPDATE products SET stock=stock+? WHERE id=?').run(line.quantity,line.productId)
        stockMovements.push(recordMovement(line.productId,date,'purchase',id,index,line.quantity))
        const record = query('INSERT INTO stock_serials(serial,product_id,purchase_id) VALUES (?,?,?)')
        for (const serial of line.serials) record.run(serial,line.productId,id)
      }
      post(date,'Purchase',reference,supplier.name,'PURCHASES','AP',subtotal)
      post(date,'Purchase',reference,supplier.name,'INPUT_GST','AP',tax)
      let payment = null
      if (account) {
        payment = recordPayment(date,method,paid,null,id)
        post(date,'Supplier payment',reference,supplier.name,'AP',account,paid)
      }
      const saved = bill(id)
      events.enqueue('purchase.recorded',id,{purchase:saved,stockMovements,payment})
      return saved
    }))
  }

  function pay(input) {
    const date = isoDate(input.date)
    const account = moneyAccount(input.method)
    return transaction(()=>events.once('payPurchase',input,()=>{
      const purchase = bill(input.id)
      const amount = integer(input.amount,'Payment amount',1,purchase.due)
      query('UPDATE purchase_bills SET paid=paid+? WHERE id=?').run(amount,purchase.id)
      const payment = recordPayment(date,input.method,amount,null,purchase.id)
      post(date,'Supplier payment',purchase.reference,purchase.supplier,'AP',account,amount)
      events.enqueue('purchase.payment_recorded',purchase.id,{purchaseId:purchase.id,payment})
      return bill(purchase.id)
    }))
  }

  function applySerial(serial, productId, invoiceId) {
    if (!serial) return false
    const anyRecord = query('SELECT id,product_id,sale_id FROM stock_serials WHERE serial=? AND product_id=? ORDER BY sale_id IS NOT NULL, id LIMIT 1').get(serial,productId)
    if (!anyRecord) {
      const other = query('SELECT product_id FROM stock_serials WHERE serial=? LIMIT 1').get(serial)
      if (other && other.product_id !== productId) throw new Error(`Serial number ${serial} belongs to another product.`)
      return false
    }
    if (anyRecord.sale_id) throw new Error(`Serial number ${serial} has already been sold.`)
    query('UPDATE stock_serials SET sale_id=? WHERE id=?').run(invoiceId,anyRecord.id)
    return true
  }

  return {
    save, details, pay, applySerial, supplierHistory,
    availableSerialCount:productId=>query('SELECT count(*) AS count FROM stock_serials WHERE product_id=? AND sale_id IS NULL').get(productId).count,
    availableSerials(productId, value='') {
      const term = text(value,'Serial search',100,true).toLowerCase()
      return query(`SELECT s.serial,COALESCE(b.reference,'Manual stock') AS reference,COALESCE(b.date,'') AS date
        FROM stock_serials s LEFT JOIN purchase_bills b ON b.id=s.purchase_id
        WHERE s.product_id=? AND s.sale_id IS NULL AND instr(lower(s.serial),?)>0 ORDER BY COALESCE(b.date,'') DESC,s.serial,s.id LIMIT 100`)
        .all(productId,term)
    },
    list:()=>query(`SELECT id,date,reference,supplier_id,supplier,subtotal,tax,total,paid,total-paid AS due,${itemSearch}
      FROM purchase_bills ORDER BY date DESC,rowid DESC`).all(),
    suppliers:()=>query('SELECT * FROM suppliers ORDER BY name COLLATE NOCASE').all(),
    serial:(value,includeSold=false)=>query(`SELECT p.*,s.serial,s.sale_id IS NOT NULL AS sold
      FROM stock_serials s JOIN products p ON p.id=s.product_id
      WHERE s.serial=? AND (s.sale_id IS NULL OR ?)
      ORDER BY s.sale_id IS NOT NULL, s.id LIMIT 1`)
      .get(text(value,'Serial number',100,true),includeSold===true ? 1 : 0),
  }
}

module.exports = { purchaseRegister }
