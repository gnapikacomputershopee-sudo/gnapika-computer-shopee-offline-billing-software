'use strict'

let profileRequest = 0
let profileInvoices=[]
let profileDBills=[]
let dashboardRequest = 0
let dashboardPreset = '7'
const shortDate = new Intl.DateTimeFormat('en-IN',{day:'numeric',month:'short',timeZone:'UTC'})
const fullDate = new Intl.DateTimeFormat('en-IN',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'})
const shortMonth = new Intl.DateTimeFormat('en-IN',{month:'short',year:'2-digit',timeZone:'UTC'})
const fullMonth = new Intl.DateTimeFormat('en-IN',{month:'long',year:'numeric',timeZone:'UTC'})
const utcDate = date => new Date(date+'T00:00:00Z')

function bindInsights() {
  mountBillFilter('customer-bill-filter',renderCustomerInvoices,{placeholder:'Invoice number, reference or item name'})
  mountBillFilter('customer-d-bill-filter',renderCustomerDBills,{placeholder:'D-Bill number, reference or item name'})
  id('customer-back').addEventListener('click',async () => {
    try {
      await showCustomerDirectory()
      id('customer-search').focus()
    } catch (error) { notify(errorText(error)) }
  })
  for (const control of document.querySelectorAll('[data-sales-days]')) {
    control.addEventListener('click',()=>{
      setDashboardPreset(control.dataset.salesDays)
      void displayDashboard()
    })
  }
  id('dashboard-filter').addEventListener('submit',event=>{
    event.preventDefault()
    dashboardPreset = ''
    void displayDashboard()
  })
}

function renderCustomerInvoices() {
  rows('profile-invoices',filterBills('customer-bill-filter',profileInvoices),item=>[
    documentLink(item.id,'invoice',item.number,'Invoice'),fullDate.format(utcDate(item.date)),
    money(item.total),money(item.paid),money(item.due),
  ],5,'No matching sales bills.')
}

function renderCustomerDBills() {
  rows('profile-d-bills',filterBills('customer-d-bill-filter',profileDBills),bill=>[
    documentLink(bill.id,'d-bill',bill.number,'D-Bill'),fullDate.format(utcDate(bill.date)),bill.reference,money(bill.total),
  ],4,'No matching D-Bills.')
}

function customerLink(name,customerId) {
  return customerId ? button(name,()=>void openCustomerProfile(customerId),'text-button') : name
}

function documentLink(recordId,kind,reference,label) {
  return button(reference,()=>void viewPaper(recordId,kind,reference,label).catch(error=>notify(errorText(error))),'text-button')
}

async function showCustomerDirectory() {
  ++profileRequest
  id('customer-profile').hidden = true
  id('customer-directory').hidden = false
  await displayCustomers()
}

function insightCard(label,value,description,className) {
  const card = element('div',undefined,'insight-card')
  if (className) card.classList.add(className)
  card.append(element('span',label),element('strong',value))
  if (description) card.append(element('small',description))
  return card
}

async function openCustomerProfile(customerId) {
  if (currentPage!=='customers') await page('customers')
  if (currentPage!=='customers') return
  const request = ++profileRequest
  try {
    const {customer,invoices,dBills,services} = await api('customerHistory',customerId)
    if (request!==profileRequest || currentPage!=='customers') return
    id('profile-name').textContent = customer.name
    id('profile-company').textContent = [customer.company,customer.type].filter(Boolean).join(' · ')
    id('profile-actions').replaceChildren(button('Edit customer',()=>customerForm(customer,()=>openCustomerProfile(customerId))))
    const contacts = [
      ['Phone',customer.phone],['Alternate phone',customer.altPhone],['Email',customer.email],
      ['GSTIN',customer.gstin],['Billing address',customer.address],['Primary contact',customer.contact],
    ].filter(([,value])=>value).map(([label,value])=>{
      const pair = element('div')
      pair.append(element('dt',label),element('dd',value))
      return pair
    })
    id('profile-contact').replaceChildren(...contacts)
    id('profile-summary').replaceChildren(
      insightCard('Total billed',money(invoices.reduce((sum,item)=>sum+item.total,0)),
        `${invoices.length} ${invoices.length===1 ? 'invoice' : 'invoices'}`),
      insightCard('Outstanding',money(invoices.reduce((sum,item)=>sum+item.due,0))),
      insightCard('Service jobs',services.length),
    )
    id('customer-bill-filter').firstElementChild.reset()
    profileInvoices=invoices
    renderCustomerInvoices()
    id('customer-d-bill-filter').firstElementChild.reset()
    profileDBills=dBills
    renderCustomerDBills()
    rows('profile-services',services,item=>{
      const job = element('div',undefined,'profile-job')
      const title = [item.serviceType,[item.deviceType,item.brand,item.model].filter(Boolean).join(' '),item.serial].filter(Boolean).join(' · ')
      if (title) job.append(element('strong',title))
      if (item.details) job.append(element('span',item.details))
      const status = element('div',undefined,'profile-job')
      status.append(serviceStatusBadge(item.status),button('History',()=>void viewServiceHistory(item),'text-button'))
      return [
        documentLink(item.id,'service',item.reference,'Service slip'),fullDate.format(utcDate(item.date)),
        job,status,
        item.invoiceId ? documentLink(item.invoiceId,'invoice',item.invoiceNumber,'Invoice') : '—',
      ]
    },5,'No service jobs for this customer.')
    id('customer-directory').hidden = true
    id('customer-profile').hidden = false
    if (!id('dialog').open) id('profile-name').focus()
  } catch (error) {
    if (request===profileRequest && currentPage==='customers') notify(errorText(error))
  }
}

function setDashboardPreset(preset) {
  dashboardPreset = preset
  const today = dateToday()
  const from = utcDate(today)
  if (preset==='month') from.setUTCDate(1)
  else from.setUTCDate(from.getUTCDate()-Number(preset)+1)
  id('dashboard-from').value = from.toISOString().slice(0,10)
  id('dashboard-through').value = today
}

function chartBuckets(data,from,through) {
  const {period,trend} = data
  const keyLength = {day:10,month:7,year:4}[period]
  const byDate = new Map(trend.map(entry=>[entry.bucket,entry]))
  const date = utcDate(from)
  if (period!=='day') date.setUTCDate(1)
  if (period==='year') date.setUTCMonth(0)
  const points = []
  const end = utcDate(through)
  while (date<=end) {
    const bucket = date.toISOString().slice(0,keyLength)
    points.push(byDate.get(bucket) ?? {bucket,inflow:0,outflow:0})
    if (period==='day') date.setUTCDate(date.getUTCDate()+1)
    else if (period==='month') date.setUTCMonth(date.getUTCMonth()+1)
    else date.setUTCFullYear(date.getUTCFullYear()+1)
  }
  return points
}

function renderCashTrend(data,from,through) {
  const chart = id('dashboard-trend')
  const readout = id('dashboard-point')
  const points = chartBuckets(data,from,through)
  const peak = points.reduce((max,item)=>Math.max(max,item.inflow,item.outflow),0)
  const periodNames = {day:'By day',month:'By month',year:'By year'}
  id('dashboard-period').textContent = periodNames[data.period]
  chart.replaceChildren()
  readout.textContent = ''
  readout.hidden = !peak
  if (!peak) {
    chart.classList.add('no-chart')
    chart.append(element('p','No money moved in this range.','insight-muted'))
    return
  }

  chart.classList.remove('no-chart')
  const formatBucket = (key,short) => {
    if (data.period==='year') return key
    if (data.period==='month') return (short ? shortMonth : fullMonth).format(utcDate(key+'-01'))
    return (short ? shortDate : fullDate).format(utcDate(key))
  }
  const controls = points.map(({bucket,inflow,outflow})=>{
    const description = `${formatBucket(bucket,false)} · In ${money(inflow)} · Out ${money(outflow)}`
    const group = button(undefined,()=>{readout.textContent=description},'trend-group')
    group.setAttribute('aria-label',description)
    group.title = description
    const bars = element('span',undefined,'trend-bars')
    for (const [className,amount] of [['inflow-bar',inflow],['outflow-bar',outflow]]) {
      const bar = element('span',undefined,className)
      bar.style.height = amount ? `max(3px, ${amount/peak*100}%)` : '0'
      bars.append(bar)
    }
    group.append(bars,element('span',formatBucket(bucket,true),'trend-label'))
    for (const event of ['focus','mouseenter']) group.addEventListener(event,()=>{readout.textContent=description})
    return group
  })
  chart.append(...controls)
  readout.textContent = controls[points.findLastIndex(item=>item.inflow || item.outflow)].title
}

function renderCashBreakdown(data,collected) {
  const {flow}=data
  const channels=new Map(data.collections.map(entry=>[entry.account,entry.amount]))
  const incoming=[['Cash collections',channels.get('CASH') ?? 0],['Bank & digital collections',channels.get('BANK') ?? 0]]
  const outgoing=[['Supplier payments',flow.supplierPayments],['Expenses',flow.expenses]]
  if (flow.inflow>collected) incoming.push(['Other receipts',flow.inflow-collected])
  const otherOut=flow.outflow-flow.supplierPayments-flow.expenses
  if (otherOut>0) outgoing.push(['Other payments',otherOut])
  const groups=[
    ['Money in','inflow-breakdown',flow.inflow,incoming],
    ['Money out','outflow-breakdown',flow.outflow,outgoing],
  ]
  id('dashboard-payments').replaceChildren(...groups.map(([name,className,total,items])=>{
    const group=element('div',undefined,className)
    group.append(element('h3',name))
    for (const [label,value] of items) {
      const row=element('div')
      const title=element('div',undefined,'payment-title')
      title.append(element('span',label),element('strong',money(value)))
      const track=element('progress')
      track.max=total || 1
      track.value=value
      track.setAttribute('aria-label',label+' share of '+name.toLowerCase())
      row.append(title,track)
      group.append(row)
    }
    return group
  }))
}

async function displayDashboard() {
  if (dashboardPreset) setDashboardPreset(dashboardPreset)
  for (const control of document.querySelectorAll('[data-sales-days]')) {
    control.setAttribute('aria-pressed',String(control.dataset.salesDays===dashboardPreset))
  }
  const from = id('dashboard-from').value
  const through = id('dashboard-through').value
  const today = dateToday()
  const request = ++dashboardRequest
  const content = id('dashboard-data')
  const errorBox = id('dashboard-error')
  errorBox.hidden = true
  content.setAttribute('aria-busy','true')
  id('dashboard-today').textContent = fullDate.format(utcDate(today))
  try {
    const data = await api('dashboard',from,through,today)
    if (request!==dashboardRequest) return
    const collected = data.collections.reduce((sum,item)=>sum+item.amount,0)
    const {inflow,outflow}=data.flow
    const net=inflow-outflow
    id('dashboard-summary').replaceChildren(
      insightCard('Collected today',money(data.todayIncome),
        `Billed ${money(data.todaySales)} · Expenses ${money(data.todayExpenses)}`,'income-card'),
      insightCard('Total cash inflow',money(inflow),`Customer collections ${money(collected)}`,'inflow-card'),
      insightCard('Total cash outflow',money(outflow),`Today ${money(data.todayOutflow)}`,'outflow-card'),
      insightCard('Net cash flow',money(net),'Selected range',net<0 ? 'outflow-card' : 'inflow-card'),
      insightCard('Sales billed',money(data.sales.billed),'Selected range · including GST'),
      insightCard('Purchases billed',money(data.purchaseTotals.billed),'Selected range · including GST'),
      insightCard('Customer dues',money(data.balances.customerDue),`All dates · In range ${money(data.sales.due)}`),
      insightCard('Purchase dues',money(data.balances.supplierDue),`All dates · In range ${money(data.purchaseTotals.due)}`),
    )
    renderCashTrend(data,from,through)
    renderCashBreakdown(data,collected)
    const count = data.sales.count
    id('dashboard-invoice-count').textContent = `${count} ${count===1 ? 'invoice' : 'invoices'}`
    rows('dashboard-sales',data.recent,item=>[
      documentLink(item.id,'invoice',item.number,'Invoice'),fullDate.format(utcDate(item.date)),
      customerLink(item.customer,item.customerId),money(item.total),money(item.due),
    ],5,'No invoices in this range.')
    content.hidden = false
  } catch (error) {
    if (request!==dashboardRequest) return
    errorBox.textContent = errorText(error)
    errorBox.hidden = false
    content.hidden = true
  } finally {
    if (request===dashboardRequest) content.setAttribute('aria-busy','false')
  }
}
