const { quoteLineAmounts } = require('./ui/quote-math.js')

const detailsFields = {
  quotation_name:150,company_address:500,company_state:120,company_gstin:30,company_email:160,
  consignee_name:150,consignee_address:500,consignee_state:120,
  delivery_note:150,mode_terms_of_payment:250,reference_no_date:150,other_references:150,
  buyers_order_no:120,dispatch_doc_no:120,dispatched_through:150,destination:150,terms_of_delivery:500,
  bank_name:150,account_no:80,branch_ifsc:150,
}

function quotationBook(db,{transaction,saveRecord,text,integer,isoDate,events,series}) {
  const includeDetails = `FROM directory d LEFT JOIN quotation_details q ON q.id=d.id WHERE d.kind='quotations'`
  const query = sql=>db.prepare(sql)
  const read = query(`SELECT d.*,q.data AS document ${includeDetails} AND d.id=?`)
  const advance=query(`INSERT INTO settings VALUES ('quotation_sequence','1') ON CONFLICT(key)
    DO UPDATE SET value=CAST(value AS INTEGER)+1 RETURNING value`)
  const referenceUsed=query("SELECT 1 FROM directory WHERE kind='quotations' AND reference=? COLLATE NOCASE")
  const list = query(`SELECT d.id,d.reference,d.name,d.phone,d.details,d.date,d.status,d.amount,
    q.data IS NOT NULL AS structured,json_extract(q.data,'$.quotation_name') AS title
    ${includeDetails}
    AND (?1='' OR instr(lower(d.name),?1)>0 OR instr(lower(d.reference),?1)>0
      OR instr(lower(d.phone),?1)>0 OR instr(lower(coalesce(json_extract(q.data,'$.quotation_name'),'')),?1)>0
      OR EXISTS (SELECT 1 FROM json_each(q.data,'$.items') line
        WHERE instr(lower(coalesce(json_extract(line.value,'$.description'),'')),?1)>0
          OR instr(lower(coalesce(json_extract(line.value,'$.specifications'),'')),?1)>0))
    ORDER BY d.date DESC,d.rowid DESC`)

  function get(id) {
    const found = read.get(id)
    if (!found) throw new Error('Quotation not found.')
    const {document,...record} = found
    return {...record,structured:!!document,...(document ? JSON.parse(document) : {})}
  }

  function line(input) {
    const description = text(input.description,'Item description',200)
    const specifications = text(input.specifications,'Specifications',1200,true)
    const hsn = text(input.hsn,'HSN/SAC',8,true)
    if (hsn && !/^\d{4,8}$/.test(hsn)) throw new Error('Enter a valid HSN/SAC code.')
    const quantity = input.quantity
    if (!Number.isFinite(quantity) || quantity<.001 || quantity>10000 || Number(quantity.toFixed(3))!==quantity) {
      throw new Error('Enter a quantity from 0.001 to 10,000 with at most three decimal places.')
    }
    const unit = text(input.unit,'Unit',16)
    const rate = integer(input.rate,'Unit rate',0,100_000_000)
    const gst = integer(input.gst,'GST rate',0,10000)
    const discount = integer(input.discount,'Discount',0,10000)
    const priceMode = input.priceMode
    if (!['inclusive','exclusive'].includes(priceMode)) throw new Error('Choose how GST applies to the rate.')
    const item = {description,specifications,hsn,quantity,unit,rate,gst,discount,priceMode}
    return {...item,...quoteLineAmounts(item)}
  }

  function save(input) {
    if (!Array.isArray(input.items) || !input.items.length || input.items.length>100) {
      throw new Error('Add between 1 and 100 quotation items.')
    }
    const items = input.items.map(line)
    const data = Object.fromEntries(Object.entries(detailsFields).map(([key,size])=>
      [key,text(input[key],key==='quotation_name'?'Quotation name':'Quotation details',size,key!=='quotation_name')]))
    const sameAsBuyer = input.sameAsBuyer===true
    const consignee = {
      name:sameAsBuyer ? '' : text(data.consignee_name,'Consignee name',150),
      address:sameAsBuyer ? '' : data.consignee_address,
      state:sameAsBuyer ? '' : data.consignee_state,
    }
    const email = data.company_email
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Enter a valid buyer email.')
    const amount = items.reduce((sum,item)=>sum+item.total,0)
    return transaction(()=>events.once('saveQuotation',input,()=>{
      const id = saveRecord({...input,kind:'quotations',amount})
      if (!input.id) {
        let reference
        do {
          reference='QT/'+series+'/'+String(advance.get().value).padStart(5,'0')
        } while (referenceUsed.get(reference))
        query('UPDATE directory SET reference=? WHERE id=?').run(reference,id)
      }
      const document = {...data,sameAsBuyer,consignee,items,
        buyers_order_date:input.buyers_order_date ? isoDate(input.buyers_order_date) : '',
        delivery_note_date:input.delivery_note_date ? isoDate(input.delivery_note_date) : ''}
      query('INSERT INTO quotation_details VALUES (?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data')
        .run(id,JSON.stringify(document))
      const saved = get(id)
      events.enqueue('quotation.saved',id,{quotation:saved})
      return saved
    }))
  }

  return { get,save,list:term=>list.all({1:text(term,'Search',160,true).toLowerCase()}) }
}

module.exports = { quotationBook }
