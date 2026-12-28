'use strict'

const quoteStatuses = ['Draft','Issued','Accepted','Declined']
let quotationSearchRequest = 0

async function displayQuotations() {
  const request = ++quotationSearchRequest
  const records = await api('quotations',id('quotation-search').value)
  if (request!==quotationSearchRequest) return
  rows('quotations-rows',records,item=>{
    const actions = element('div',undefined,'actions')
    actions.append(button(item.structured?'View / print':'View',()=>void showQuotation(item)))
    actions.append(button(item.structured?'Edit':'Add item details',()=>void editQuotation(item.id)))
    if (item.structured) actions.append(button('Share',()=>void shareQuotation(item)))
    return [item.reference,item.title || item.details || '—',item.name,item.date,item.status,money(item.amount),actions]
  },7,'No matching quotations.')
}

async function shareQuotation(item) {
  try {
    const message = await window.desk.shareQuotation(item.id,'message')
    if (!message) return
    const preview = operationNotes('Message','shareMessage',message)
    preview.className='operation-list'
    preview.querySelector('textarea').readOnly=true
    const share = action => async ()=>{
      try {
        await window.desk.shareQuotation(item.id,action)
        if (action==='copy') notify('Quotation message copied.')
      } catch (error) {
        id('dialog-error').textContent=errorText(error)
        id('dialog-error').hidden=false
      }
    }
    detailDialog('Share '+item.reference,preview,[
      button('Save PDF',()=>void window.desk.pdf(item.id,'quotation').catch(error=>notify(errorText(error)))),
      button('Copy message',share('copy')),
      button('WhatsApp draft',share('whatsapp')),
      button('Email draft',share('email')),
    ])
  } catch (error) {
    notify(errorText(error))
  }
}

async function showQuotation(item) {
  try {
    if (item.structured) {
      await viewPaper(item.id,'quotation',item.reference,'Quotation')
      return
    }
    const content = element('div',undefined,'document-details')
    content.append(element('p',[item.name,item.date,item.status,money(item.amount)].join(' · ')))
    if (item.phone) content.append(element('p',item.phone))
    if (item.details) content.append(element('p',item.details))
    detailDialog(item.reference,content,[button('Add item details',()=>void editQuotation(item.id),'primary')])
  } catch (error) {
    notify(errorText(error))
  }
}

async function editQuotation(recordId) {
  try {
    const [item,catalogue]=await Promise.all([recordId ? api('quotation',recordId) : undefined,api('products')])
    quotationForm(item,catalogue)
  } catch (error) {
    notify(errorText(error))
  }
}

function quotationForm(item,catalogue) {
  const state = 'Andhra Pradesh, Code : 37'
  const buyerName=editorCustomer(field('Company / client','name',{value:item?.name,required:true,maxLength:150}),customer=>{
    const fields={phone:customer.phone,company_email:customer.email,company_gstin:customer.gstin,company_address:customer.address}
    for (const [key,value] of Object.entries(fields)) dialogForm.elements[key].value=value || ''
    dialogForm.querySelector('[name=description]').focus()
  })
  const buyer = editorSection('Buyer',[
    buyerName,
    field('Phone','phone',{value:item?.phone,type:'tel',maxLength:40}),
    editorDetails('Billing address, GSTIN and email',[editorSection('Billing details',[
      field('Email','company_email',{value:item?.company_email,type:'email',maxLength:160}),
      field('GSTIN','company_gstin',{value:item?.company_gstin,maxLength:30}),
      field('Billing address','company_address',{value:item?.company_address,maxLength:500}),
      field('State / code','company_state',{value:item?.company_state ?? state,maxLength:120}),
    ])]),
  ])

  const shippingMode = select('Consignee','shippingMode',[['buyer','Same as buyer'],['separate','Use separate details']])
  const shippingModeInput = shippingMode.querySelector('select')
  shippingModeInput.value=item?.sameAsBuyer===false ? 'separate' : 'buyer'
  const shippingInputs = [
    field('Consignee name','consignee_name',{value:item?.consignee?.name,maxLength:150,required:true}),
    field('Consignee address','consignee_address',{value:item?.consignee?.address,maxLength:500}),
    field('Consignee state / code','consignee_state',{value:item?.consignee?.state || state,maxLength:120}),
  ]
  function displayShipping() {
    for (const wrapper of shippingInputs) {
      wrapper.hidden=shippingModeInput.value==='buyer'
      wrapper.querySelector('input').disabled=wrapper.hidden
    }
  }
  shippingModeInput.addEventListener('change',displayShipping)
  displayShipping()
  const shipping=editorDetails('Consignee and shipping address',[editorSection('Consignee',[shippingMode,...shippingInputs])])
  shipping.open=item?.sameAsBuyer===false

  const lineList = element('div')
  const totals = element('p',undefined,'quote-totals')
  totals.setAttribute('aria-live','polite')
  const lineSection = element('div',undefined,'operation-list')
  const productList=element('datalist')
  productList.id='quotation-catalogue'
  const names=new Map()
  for (const product of catalogue) names.set(product.name.toLowerCase(),1+(names.get(product.name.toLowerCase()) || 0))
  for (const product of catalogue) {
    const option=element('option',product.name+' · '+product.sku)
    option.value=names.get(product.name.toLowerCase())===1 ? product.name : product.sku
    productList.append(option)
  }
  const readLine = row => {
    const fields = Object.fromEntries([...row.querySelectorAll('[name]')].map(control=>[control.name,control.value]))
    return {...fields,quantity:Number(fields.quantity),rate:minor(fields.rate),gst:minor(fields.gst),discount:minor(fields.discount)}
  }
  function refreshTotals() {
    let taxable=0
    let tax=0
    let grand=0
    for (const row of lineList.children) {
      const item = readLine(row)
      const output = row.querySelector('output')
      row.querySelector('.quote-remove').disabled=lineList.children.length===1
      output.textContent=''
      if (!item.description.trim() || !Number.isFinite(item.quantity) || item.quantity<=0 || item.quantity>10000 ||
          !Number.isSafeInteger(item.rate) || item.rate<0 || item.rate>100_000_000 ||
          ![item.gst,item.discount].every(value=>Number.isInteger(value) && value>=0 && value<=10000)) continue
      const amounts=quoteLineAmounts(item)
      output.textContent='Taxable '+money(amounts.taxable)+' · Amount '+money(amounts.total)
      taxable+=amounts.taxable
      tax+=amounts.cgst+amounts.sgst
      grand+=amounts.total
    }
    totals.textContent='Taxable '+money(taxable)+' · GST '+money(tax)+' · Total '+money(grand)
  }
  function addLine(item = {}) {
    const mode = select('Rate includes GST?','priceMode',[['exclusive','No'],['inclusive','Yes']])
    mode.querySelector('select').value=item.priceMode || 'exclusive'
    const description=field('Item or description','description',{required:true,maxLength:200,value:item.description})
    description.classList.add('quote-item-name')
    const input=description.querySelector('input')
    input.placeholder='Search products or enter an item'
    input.setAttribute('list',productList.id)
    input.autocomplete='off'
    const row = editorSection('Item',[
      description,
      field('Quantity','quantity',{type:'number',min:.001,max:10000,step:.001,required:true,value:item.quantity ?? 1}),
      field('Unit rate ₹','rate',{type:'number',min:0,max:1000000,step:.01,required:true,value:item.rate===undefined?'':item.rate/100}),
      field('GST %','gst',{type:'number',min:0,max:100,step:.01,required:true,value:(item.gst ?? 1800)/100}),
      field('Discount %','discount',{type:'number',min:0,max:100,step:.01,required:true,value:(item.discount ?? 0)/100}),
    ])
    const details=editorDetails('Specifications, HSN and rate options',[editorSection('Item details',[
      field('HSN / SAC','hsn',{maxLength:8,value:item.hsn}),
      field('Unit','unit',{required:true,maxLength:16,value:item.unit || 'NOS'}),
      mode,
      operationNotes('Specifications','specifications',item.specifications,1200),
    ])])
    const footer=element('div',undefined,'quote-item-footer')
    footer.append(element('output'),button('Remove item',()=>{
      if (lineList.children.length<=1) return
      row.remove()
      refreshTotals()
    },'quiet quote-remove'))
    row.classList.add('quote-item')
    row.append(details,footer)
    let lastCatalogueSpecs
    input.addEventListener('change',()=>{
      const term=input.value.trim().toLowerCase()
      const matches=catalogue.filter(product=>[product.name,product.sku,product.barcode].some(value=>value?.toLowerCase()===term))
      if (matches.length!==1) return
      const product=matches[0]
      const specification=[product.brand,product.model,product.description].filter(Boolean).join(' · ')
      const defaults={description:product.name,hsn:product.hsn || '',unit:product.unit || 'NOS',
        rate:product.price/100,gst:product.tax/100,priceMode:'exclusive'}
      for (const [name,value] of Object.entries(defaults)) row.querySelector('[name='+name+']').value=value
      const specs=row.querySelector('[name=specifications]')
      if (!specs.value || specs.value===lastCatalogueSpecs) {
        specs.value=specification
        lastCatalogueSpecs=specification
      }
      refreshTotals()
    })
    lineList.append(row)
    refreshTotals()
    return row
  }
  lineList.addEventListener('input',refreshTotals)
  lineList.addEventListener('change',refreshTotals)
  const lineActions=element('div',undefined,'quote-item-footer quote-totals-bar')
  lineActions.append(button('Add item',()=>{
    if (lineList.children.length<100) addLine().querySelector('input').focus()
  }),totals)
  lineSection.append(productList,lineList,lineActions)
  for (const line of item?.items || [{}]) addLine(line)

  const extra = element('details',undefined,'operation-list')
  extra.classList.add('editor-options')
  extra.append(element('summary','Delivery, references and bank details'),editorSection('Delivery and references',[
    field('Delivery note','delivery_note',{maxLength:150,value:item?.delivery_note}),
    field('Payment terms','mode_terms_of_payment',{maxLength:250,value:item?.mode_terms_of_payment}),
    field('Reference number and date','reference_no_date',{maxLength:150,value:item?.reference_no_date}),
    field('Other references','other_references',{maxLength:150,value:item?.other_references}),
    field('Buyer order number','buyers_order_no',{maxLength:120,value:item?.buyers_order_no}),
    field('Buyer order date','buyers_order_date',{type:'date',value:item?.buyers_order_date}),
    field('Dispatch document number','dispatch_doc_no',{maxLength:120,value:item?.dispatch_doc_no}),
    field('Delivery note date','delivery_note_date',{type:'date',value:item?.delivery_note_date}),
    field('Dispatched through','dispatched_through',{maxLength:150,value:item?.dispatched_through}),
    field('Destination','destination',{maxLength:150,value:item?.destination}),
    field('Delivery terms','terms_of_delivery',{maxLength:500,value:item?.terms_of_delivery}),
  ]),editorSection('Bank details',[
    field('Bank name','bank_name',{maxLength:150,value:item?.bank_name}),
    field('Account number','account_no',{maxLength:80,value:item?.account_no}),
    field('Branch / IFSC','branch_ifsc',{maxLength:150,value:item?.branch_ifsc}),
  ]))
  const status = select('Status','status',operationOptions(quoteStatuses))
  status.querySelector('select').value=item?.status || 'Issued'
  const number=field('Quotation number','reference',{value:item?.reference || 'Assigned on save'})
  number.querySelector('input').readOnly=true
  const content = element('div',undefined,'operation-list desk-editor quote-editor')
  content.append(editorSection('Quotation',[
    field('Quotation / project name','quotation_name',{value:item?.quotation_name,required:true,maxLength:150}),
    number,
    field('Date','date',{type:'date',required:true,value:item?.date || dateToday()}),status,
  ]),buyer,lineSection,shipping,extra,editorDetails('Internal notes',[operationNotes('Notes','details',item?.details,2000)]))
  openForm(item?'Edit quotation':'New quotation',[content],async input=>{
    const top = Object.fromEntries(Object.entries(input).filter(([key])=>
      !lineList.querySelector(`[name="${CSS.escape(key)}"]`) && !['shippingMode','reference'].includes(key)))
    const saved = await api('saveQuotation',{...top,id:item?.id,sameAsBuyer:shippingModeInput.value==='buyer',
      items:[...lineList.children].map(readLine)})
    await displayQuotations()
    notify('Saved quotation '+saved.reference+'.')
  },'Save quotation')
}
