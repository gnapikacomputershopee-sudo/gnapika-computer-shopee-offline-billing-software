'use strict'

function operationOptions(values) {
  return values.map(value => [value, value])
}

function operationNotes(label, name, value = '', maxLength = 2000) {
  const wrapper = element('label', label)
  const control = element('textarea')
  control.name = name
  control.maxLength = maxLength
  control.value = value
  wrapper.append(control)
  return wrapper
}

function editorSection(title,controls) {
  const block=element('fieldset',undefined,'operation-fields')
  block.append(element('legend',title),...controls)
  return block
}

function editorDetails(title,controls) {
  const wrapper=element('details',undefined,'editor-options')
  wrapper.append(element('summary',title),...controls)
  return wrapper
}

function editorCustomer(fieldLabel,onSelect,onEdit=()=>{}) {
  const wrapper=element('div',undefined,'editor-lookup')
  const input=fieldLabel.querySelector('input')
  const options=element('div',undefined,'editor-matches')
  options.id='editor-matches-'+crypto.randomUUID()
  options.setAttribute('role','listbox')
  input.setAttribute('role','combobox')
  input.setAttribute('aria-controls',options.id)
  input.setAttribute('aria-autocomplete','list')
  input.placeholder='Type a name or search by phone'
  input.autocomplete='off'
  wrapper.append(fieldLabel,options)
  let generation=0
  let matches=[]
  let index=-1
  function close() {
    ++generation
    options.hidden=true
    input.setAttribute('aria-expanded','false')
    input.removeAttribute('aria-activedescendant')
    matches=[]
    index=-1
  }
  function choose(customer) {
    close()
    input.value=customer.name
    onSelect(customer)
  }
  close()
  input.addEventListener('blur',close)
  input.addEventListener('input',async ()=>{
    onEdit()
    close()
    const request=generation
    const term=input.value.trim()
    if (term.length<2) return
    try {
      const records=await api('customers',term)
      if (request!==generation || !wrapper.isConnected) return
      matches=records.slice(0,6)
      options.replaceChildren(...matches.map((customer,position)=>{
        const choice=button([customer.name,customer.phone].filter(Boolean).join(' · '),()=>choose(customer))
        choice.id=options.id+'-'+position
        choice.tabIndex=-1
        choice.setAttribute('role','option')
        choice.setAttribute('aria-selected','false')
        choice.addEventListener('mousedown',event=>event.preventDefault())
        return choice
      }))
      options.hidden=!matches.length
      input.setAttribute('aria-expanded',String(!!matches.length))
    } catch (error) {
      if (request===generation) notify(errorText(error))
    }
  })
  input.addEventListener('keydown',event=>{
    if (event.isComposing || options.hidden) return
    if (event.key==='Escape') {
      event.preventDefault()
      close()
    } else if (event.key==='ArrowDown' || event.key==='ArrowUp') {
      event.preventDefault()
      const down=event.key==='ArrowDown'
      index=index<0 ? (down ? 0 : matches.length-1) : (index+(down ? 1 : -1)+matches.length)%matches.length
      for (const [position,choice] of [...options.children].entries()) choice.setAttribute('aria-selected',String(index===position))
      input.setAttribute('aria-activedescendant',options.children[index].id)
    } else if (event.key==='Enter' && index>=0) {
      event.preventDefault()
      choose(matches[index])
    }
  })
  return wrapper
}

let purchaseRegister=[]
let earlierReceipts=[]

async function displayPurchases() {
  [purchaseRegister,earlierReceipts]=await Promise.all([api('purchaseBills'),api('purchases')])
  renderPurchaseRegister()
}

function renderPurchaseRegister() {
  const bills=filterBills('purchase-bill-filter',purchaseRegister)
  const total=bills.reduce((sum,bill)=>sum+bill.total,0)
  const due=bills.reduce((sum,bill)=>sum+bill.due,0)
  id('purchase-register-summary').replaceChildren(element('span','Purchases billed '+money(total)),
    element('span','Payments due '+money(due)),element('span','Bills '+bills.length))
  rows('purchase-rows',bills,item=>{
    const actions = element('div',undefined,'actions')
    actions.append(button('View',()=>void viewPurchase(item.id)))
    if (item.due) actions.append(button('Pay supplier',()=>supplierPayment(item)))
    return [item.date,item.reference,organizationLink(item.supplier,item.supplier_id),money(item.total),money(item.due),actions]
  },6,'No matching purchase bills.')
  const showReceipts=id('purchase-bill-filter').firstElementChild.dataset.mode!=='due'
  id('purchase-earlier').hidden=!showReceipts || !earlierReceipts.length
  rows('receipt-rows',filterBills('purchase-bill-filter',earlierReceipts),
    item=>[item.date,item.reference,item.supplier,item.name,item.quantity,money(item.unit_cost)],
    6,'No earlier stock receipts.')
}

function bindPurchaseRegister() {
  mountBillFilter('purchase-bill-filter',renderPurchaseRegister,{dueToggle:true})
}

function purchaseDetailTable(bodyId,headings) {
  const frame=element('div',undefined,'table-wrap')
  const table=element('table')
  const heading=table.createTHead().insertRow()
  for (const label of headings) {
    const cell=element('th',label)
    cell.scope='col'
    heading.append(cell)
  }
  table.createTBody().id=bodyId
  frame.append(table)
  return frame
}

async function viewPurchase(purchaseId) {
  try {
    const bill=await api('purchaseBill',purchaseId)
    const supplier=bill.supplierDetails || {}
    const content=element('div',undefined,'document-details purchase-detail')
    const header=element('dl',undefined,'purchase-detail-summary')
    const fields=[
      ['Supplier',bill.supplier],['Bill date',fullDate.format(utcDate(bill.date))],
      ['GSTIN',supplier.gstin],['Phone',supplier.phone],['Address',supplier.address],
    ]
    for (const [label,value] of fields) {
      if (!value) continue
      const pair=element('div')
      pair.append(element('dt',label),element('dd',value))
      header.append(pair)
    }
    const totals=element('dl',undefined,'purchase-detail-summary purchase-detail-totals')
    for (const [label,value] of [['Taxable',bill.subtotal],['GST',bill.tax],['Bill total',bill.total],['Paid',bill.paid],['Due',bill.due]]) {
      const pair=element('div')
      pair.append(element('dt',label),element('dd',money(value)))
      totals.append(pair)
    }
    content.append(header,element('h3','Items'),
      purchaseDetailTable('purchase-detail-items',['Product','Qty','Rate','Taxable','GST','Total']),
      totals,element('h3','Payment history'),purchaseDetailTable('purchase-detail-payments',['Date','Method','Amount']))
    const earlier=bill.paid-bill.payments.reduce((amount,payment)=>amount+payment.amount,0)
    if (earlier>0) content.append(element('p',`Earlier payments without individual records · ${money(earlier)}`,'insight-muted'))
    detailDialog('Supplier invoice '+bill.reference,content,[])
    rows('purchase-detail-items',bill.lines,line=>{
      const item=element('div')
      item.append(element('strong',line.name),element('small',[line.sku,line.hsn && 'HSN '+line.hsn].filter(Boolean).join(' · ')))
      if (line.serials?.length) item.append(element('small','Serials · '+line.serials.join(', ')))
      const gst=element('div',money(line.tax))
      const rates=[['CGST',line.cgst],['SGST',line.sgst],['IGST',line.igst]].filter(([,rate])=>rate)
      for (const [label,rate] of rates) gst.append(element('small',label+' '+rate/100+'%'))
      return [item,line.quantity,money(line.unitCost),money(line.taxable),gst,money(line.taxable+line.tax)]
    },6,'No items recorded.')
    rows('purchase-detail-payments',bill.payments,payment=>[
      fullDate.format(utcDate(payment.date)),payment.method,money(payment.amount),
    ],3,'No payment records for this bill.')
  } catch (error) {
    notify(errorText(error))
  }
}

function supplierPayment(purchase,afterSave=displayPurchases) {
  openForm('Supplier payment · '+purchase.reference,[
    field('Date','date',{type:'date',required:true,value:dateToday()}),
    field('Amount ₹','amount',{type:'number',min:.01,max:purchase.due/100,step:'.01',required:true,value:purchase.due/100}),
    select('Method','method',methods),
  ],async input=>{
    await api('payPurchase',{...input,id:purchase.id,amount:minor(input.amount)})
    await afterSave()
    notify('Supplier payment recorded.')
  },'Post supplier payment')
}

let organizations=[]
let organizationRequest=0
let organizationBills=[]
let visibleSupplierId

function filterOrganizations(items,value) {
  const term=value.trim().toLowerCase()
  const digits=term.replace(/[\s()+.-]/g,'')
  return items.filter(item=>[item.name,item.gstin,item.phone].some(field=>field.toLowerCase().includes(term)) ||
    (/^\d+$/.test(digits) && item.phone.replace(/\D/g,'').includes(digits)))
}

function organizationLink(name,supplierId) {
  return button(name,()=>void openOrganization(supplierId),'text-button')
}

function renderOrganizationDirectory() {
  const entries=filterOrganizations(organizations,id('organization-search').value)
  rows('organization-rows',entries,item=>[organizationLink(item.name,item.id),item.gstin,item.phone,item.address],
    4,'No matching organizations.')
}

async function showOrganizationDirectory() {
  const request=++organizationRequest
  id('organization-directory').hidden=false
  id('organization-profile').hidden=true
  const entries=await api('suppliers')
  if (request!==organizationRequest || currentPage!=='organizations') return
  organizations=entries
  renderOrganizationDirectory()
}

function bindOrganizations() {
  mountBillFilter('organization-bill-filter',renderOrganizationBills,{placeholder:'Supplier invoice or item name'})
  id('organization-search').addEventListener('input',renderOrganizationDirectory)
  id('organization-back').addEventListener('click',async ()=>{
    try {
      await showOrganizationDirectory()
      id('organization-search').focus()
    } catch (error) { notify(errorText(error)) }
  })
}

function purchaseBillLink(billId,reference) {
  return button(reference,()=>void viewPurchase(billId),'text-button')
}

function renderOrganizationBills() {
  const supplierId=visibleSupplierId
  rows('organization-bills',filterBills('organization-bill-filter',organizationBills),bill=>[
    purchaseBillLink(bill.id,bill.reference),fullDate.format(utcDate(bill.date)),money(bill.total),money(bill.paid),money(bill.due),
    bill.due ? button('Record payment',()=>supplierPayment(bill,()=>openOrganization(supplierId))) : '—',
  ],6,'No matching purchase bills.')
}

async function openOrganization(supplierId) {
  if (currentPage!=='organizations') await page('organizations')
  if (currentPage!=='organizations') return
  const request=++organizationRequest
  try {
    const {supplier,bills,payments}=await api('supplierHistory',supplierId)
    if (request!==organizationRequest || currentPage!=='organizations') return
    id('organization-name').textContent=supplier.name
    const contacts=[]
    for (const [label,value] of [['GSTIN',supplier.gstin],['Phone',supplier.phone],['Address',supplier.address]]) {
      if (!value) continue
      const pair=element('div')
      pair.append(element('dt',label),element('dd',value))
      contacts.push(pair)
    }
    id('organization-contact').replaceChildren(...contacts)
    id('organization-summary').replaceChildren(
      insightCard('Balance due',money(bills.reduce((total,bill)=>total+bill.due,0))),
      insightCard('Total purchases',money(bills.reduce((total,bill)=>total+bill.total,0))),
      insightCard('Paid to supplier',money(bills.reduce((total,bill)=>total+bill.paid,0))),
    )
    if (id('organization-profile').hidden || visibleSupplierId!==supplierId) id('organization-bill-filter').firstElementChild.reset()
    visibleSupplierId=supplierId
    organizationBills=bills
    renderOrganizationBills()
    rows('organization-payments',payments,payment=>[
      fullDate.format(utcDate(payment.date)),purchaseBillLink(payment.billId,payment.reference),payment.method,money(payment.amount),
    ],4,'No payment entries for this organization.')
    id('organization-directory').hidden=true
    id('organization-profile').hidden=false
    if (!id('dialog').open) id('organization-name').focus()
  } catch (error) {
    if (request===organizationRequest && currentPage==='organizations') notify(errorText(error))
  }
}

const serviceStatuses=['Received','Diagnosing','Waiting for Parts','In Progress','Completed','Delivered','Cancelled']
let serviceListRequest=0

function bindServiceStatuses() {
  const filter=id('service-status-filter')
  for (const status of serviceStatuses) {
    const option=element('option',status)
    option.value=status
    filter.append(option)
  }
  filter.addEventListener('change',()=>void displayServices().catch(error=>notify(errorText(error))))
}

function serviceStatusBadge(status) {
  const badge=element('span',status,'job-status')
  badge.dataset.status=status
  return badge
}

function updateServiceStatus(item) {
  const status=select('Move to','status',operationOptions(item.nextStatuses))
  const current=element('div',undefined,'operation-list service-status-current')
  current.append(element('span','Current status'),serviceStatusBadge(item.status))
  openForm('Update status · '+item.reference,[current,status],async input=>{
    const updated=await api('setServiceStatus',{...input,id:item.id})
    await displayServices()
    notify(updated.reference+' · '+updated.status)
  },'Update status')
}

async function displayServices() {
  const request=++serviceListRequest
  const all=await api('records','repairs')
  if (request!==serviceListRequest) return
  const term=id('service-search').value.trim().toLowerCase()
  const status=id('service-status-filter').value
  const repairs=all.filter(item=>(!status || item.status===status) &&
    [item.reference,item.name,item.phone,item.serial,item.brand,item.model,item.details].some(value=>value?.toLowerCase().includes(term)))
  id('service-summary').replaceChildren(
    element('span',repairs.length+' shown'),
    element('span',all.filter(item=>!['Completed','Delivered','Cancelled'].includes(item.status)).length+' active'),
    element('span',all.filter(item=>item.status==='Waiting for Parts').length+' waiting for parts'),
    element('span',all.filter(item=>item.status==='Completed').length+' completed'),
  )
  rows('repairs-rows',repairs,item=>{
    const actions = element('div',undefined,'actions')
    actions.append(button('Edit',()=>serviceForm(item)))
    actions.append(button('History',()=>void viewServiceHistory(item)))
    actions.append(button('Intake slip',()=>void viewPaper(item.id,'service',item.reference,'Service slip')
      .catch(error=>notify(errorText(error)))))
    if (item.invoice_id) {
      actions.append(button(item.invoiceNumber || 'Invoice',()=>void api('invoice',item.invoice_id)
        .then(viewInvoice).catch(error=>notify(errorText(error)))))
    } else if (item.status!=='Cancelled') {
      actions.append(button('Bill job',()=>void billService(item)))
    }
    const device = [item.deviceType,item.brand,item.model,item.serial].filter(Boolean).join(' ')
    const statusCell=element('div',undefined,'profile-job')
    statusCell.append(serviceStatusBadge(item.status))
    if (item.nextStatuses.length) statusCell.append(button('Update status',()=>updateServiceStatus(item),'text-button'))
    return [item.reference,customerLink(item.name,item.customerId),item.phone,[device,item.details].filter(Boolean).join(' · '),
      item.date,statusCell,money(item.amount),actions]
  },8,'No matching jobs.')
}

async function viewServiceHistory(item) {
  try {
    const history = await api('serviceHistory',item.id)
    const content = element('div',undefined,'document-details')
    for (const entry of history) {
      const date = new Date(entry.recorded_at).toLocaleString()
      content.append(element('p',`${date} · ${entry.previous_status ? entry.previous_status+' → ' : ''}${entry.status}`))
    }
    if (!history.length) content.append(element('p','Current status: '+item.status))
    detailDialog('Service history · '+item.reference,content,[])
  } catch (error) {
    notify(errorText(error))
  }
}

function serviceForm(item) {
  let selected = item?.customerId
  let selectedContact=selected ? item : undefined
  const status=select('Status','status',operationOptions(item ? [item.status,...item.nextStatuses] : ['Received']))
  status.querySelector('select').value = item?.status || 'Received'
  const customer=editorCustomer(field('Customer name','name',{value:item?.name,maxLength:150,required:true}),choice=>{
    selected=choice.id
    selectedContact=choice
    for (const key of ['phone','altPhone','email','address','gstin']) dialogForm.elements[key].value=choice[key] || ''
    dialogForm.elements.deviceType.focus()
  },()=>{
    if (selectedContact) {
      for (const key of ['phone','altPhone','email','address','gstin']) {
        const target=dialogForm.elements[key]
        if (target.value===selectedContact[key]) target.value=''
      }
    }
    selected=selectedContact=undefined
  })
  const problem = operationNotes('Problem description','details',item?.details)
  problem.querySelector('textarea').required = true
  const extraContact=editorDetails('More customer details',[editorSection('Contact and billing',[
    field('Alternate phone','altPhone',{type:'tel',maxLength:40,value:item?.altPhone}),
    field('Email','email',{type:'email',maxLength:160,value:item?.email}),
    field('Address','address',{maxLength:500,value:item?.address}),
    field('GSTIN','gstin',{maxLength:30,value:item?.gstin}),
  ])])
  const content=element('div',undefined,'operation-list desk-editor service-editor')
  content.append(editorSection('Customer',[customer,
    field('Phone','phone',{type:'tel',maxLength:40,value:item?.phone}),extraContact]),
    editorSection('Device and issue',[
    field('Device type','deviceType',{maxLength:100,required:true,value:item?.deviceType || 'Laptop'}),
    field('Brand','brand',{maxLength:100,value:item?.brand}),field('Model','model',{maxLength:100,value:item?.model}),
    field('Serial number','serial',{maxLength:100,value:item?.serial}),
    problem,operationNotes('Accessories received','accessories',item?.accessories,500),
  ]),editorSection('Job details',[
    field('Service type','serviceType',{maxLength:100,required:true,value:item?.serviceType || 'Hardware Repair'}),
    field('Received date','date',{type:'date',required:true,value:item?.date || dateToday()}),status,
    field('Estimate ₹','amount',{type:'number',min:0,step:'.01',value:(item?.amount || 0)/100}),
  ]))
  openForm(item ? 'Edit service job' : 'New service job',[content],async input=>{
    const saved = await api('saveService',{...input,customerId:selected,id:item?.id,amount:minor(input.amount)})
    await displayServices()
    notify('Saved service job '+saved.reference+'.')
  },'Save job')
}

async function billService(job) {
  const salesCart=isDBill() ? counterDrafts.get('sale')?.cart : cart
  if (salesCart?.length && !window.confirm('Replace the unsaved invoice with this service job?')) return
  await page('sale',false)
  clearBill()
  saleServiceId=job.id
  useCustomer({...job,id:job.customerId})
  addLine()
  cart[0].description = [job.serviceType || 'Repair',job.reference].join(' · ')
  cart[0].price = job.amount
  displayCart()
  notify('Billing service job '+job.reference+'. Review the rate and GST before saving.')
}

let onlineRequest=0
let onlinePage=0

function bindOnlineRecords() {
  function refresh() {
    if (currentPage==='online') void displayOnlineRecords().catch(error=>notify(errorText(error)))
  }
  id('online-kind').addEventListener('change',()=>{ onlinePage=0; refresh() })
  id('online-search').addEventListener('input',()=>{ onlinePage=0; refresh() })
  id('online-pair').addEventListener('click',backupForm)
  id('online-previous').addEventListener('click',()=>{ onlinePage=Math.max(0,onlinePage-1); refresh() })
  id('online-next').addEventListener('click',()=>{ onlinePage++; refresh() })
  window.desk.onOnlineRecords(refresh)
  window.addEventListener('online',()=>void window.desk.reconnect())
}

async function displayOnlineRecords() {
  const request=++onlineRequest
  const select=id('online-kind')
  const data=await window.desk.businessRecords(select.value,id('online-search').value,onlinePage)
  if (request!==onlineRequest || currentPage!=='online' || !data) return
  if (select.options.length===1) {
    for (const [value,label] of data.groups) {
      const option=element('option',label)
      option.value=value
      select.append(option)
    }
  }
  id('online-status').textContent=data.status
  id('online-previous').disabled=onlinePage===0
  id('online-next').disabled=!data.next
  rows('online-rows',data.records,item=>[
    item.label,item.title,item.source_label,new Date(item.updated_at).toLocaleString('en-IN'),
    button('View',async ()=>{
      try {
        const detail=await window.desk.businessDetail(item.source,item.kind,item.record_key)
        if (detail) detailDialog(detail.title,onlineFields(detail.fields),[])
      } catch (error) { notify(errorText(error)) }
    }),
  ],5,'No matching shop records.')
}

function onlineFields(fields) {
  const list=element('dl',undefined,'purchase-detail-summary')
  for (const [label,value] of fields) {
    const row=element('div')
    const body=element('dd')
    row.append(element('dt',label),body)
    if (Array.isArray(value)) {
      if (value.length && value.every(child=>Array.isArray(child) && typeof child[0]==='string' && child.length===2)) {
        body.append(onlineFields(value))
      } else {
        const items=element('ul')
        for (const child of value) {
          const item=element('li')
          item.append(Array.isArray(child) ? onlineFields(child) : document.createTextNode(String(child ?? '')))
          items.append(item)
        }
        body.append(items)
      }
    } else body.textContent=String(value)
    list.append(row)
  }
  return list
}

function showOnlineRecord(kind,title,record,payments) {
  const content=element('div',undefined,'document-details purchase-detail')
  const details=element('dl',undefined,'purchase-detail-summary')
  for (const [key,value] of Object.entries(record)) {
    if (value==null || value==='' || typeof value==='object' || ['organization_id','id'].includes(key)) continue
    const pair=element('div')
    pair.append(element('dt',key.replaceAll('_',' ')),element('dd',value))
    details.append(pair)
  }
  content.append(details)
  const snapshot=record.invoice_snapshot || record.quotation_snapshot
  if (snapshot?.items?.length) {
    const items=element('ul')
    for (const item of snapshot.items) {
      const name=item.name || item.description || item.product_name || item.product_id
      items.append(element('li',[name,item.quantity==null ? '' : 'Qty '+item.quantity].filter(Boolean).join(' · ')))
    }
    content.append(element('h3','Items'),items)
  }
  if (payments) {
    const list=element('ul')
    for (const payment of payments) list.append(element('li',
      [payment.payment_date?.slice(0,10),payment.payment_method,money(minor(payment.amount))].filter(Boolean).join(' · ')))
    content.append(element('h3','Payments'),payments.length ? list : element('p','No itemized payments.'))
  }
  detailDialog(kind+' · '+title,content,[])
}
