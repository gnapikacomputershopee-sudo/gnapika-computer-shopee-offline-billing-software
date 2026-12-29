'use strict'

const id = name => document.getElementById(name)
const api = (method, ...args) => window.desk.call(method, ...args)
const format = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' })
const money = paise => format.format(paise / 100)
const minor = value => Math.round(Number(value || 0) * 100)
const saleForm = id('sale-form')
const dialogForm = id('dialog-form')
let products = []
let invoices = []
let accounts = {}
let ledgerOffset = 0
let ledgerRequest = 0
const ledgerPageSize = 100
let cart = []
let saleServiceId
let saleRequestId
let currentPage = 'dashboard'
let counterPage='sale'
const counterDrafts=new Map()
const isCounterPage=name=>name==='sale' || name==='d-bill-entry'
const isDBill=()=>counterPage==='d-bill-entry'
let submitDialog
let saving = false
let activeCustomer
let customerGeneration=0
let customerResults=[]
let customerIndex=-1
let productMatches=[]
let productIndex=-1
let lookupRequest=0
const customerInputs = { phone:'phone',customer:'name',altPhone:'altPhone',email:'email',gstin:'gstin',address:'address' }

function dateToday() {
  const now = new Date()
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(value => String(value).padStart(2, '0')).join('-')
}

function element(tag, text, className) {
  const node = document.createElement(tag)
  if (text !== undefined) node.textContent = text
  if (className) node.className = className
  return node
}

function button(text, action, className) {
  const item = element('button', text, className)
  item.type = 'button'
  item.addEventListener('click', action)
  return item
}

function notify(text) {
  id('notice').textContent = text || ''
  id('notice').hidden = !text
}

function errorText(error) {
  return String(error.message || error).replace(/^Error invoking remote method '[^']+': Error:\s*/, '')
}

function values(form) {
  return Object.fromEntries(new FormData(form))
}

function field(label, name, options = {}) {
  const wrapper = element('label', label)
  const input = element('input')
  input.name = name
  input.type = options.type || 'text'
  input.value = options.value ?? ''
  if (options.required) input.required = true
  if (options.min !== undefined) input.min = options.min
  if (options.minLength) input.minLength = options.minLength
  if (options.autocomplete) input.autocomplete = options.autocomplete
  if (options.step !== undefined) input.step = options.step
  if (options.max !== undefined) input.max = options.max
  if (options.maxLength) input.maxLength = options.maxLength
  wrapper.append(input)
  return wrapper
}

function select(label, name, data, selected) {
  const wrapper = element('label', label)
  const control = element('select')
  control.name = name
  for (const [value, display] of data) {
    const option = element('option', display)
    option.value = value
    control.append(option)
  }
  if (selected!==undefined) control.value=selected
  wrapper.append(control)
  return wrapper
}

function rows(bodyId, records, cells, columns, empty) {
  const body = id(bodyId)
  body.replaceChildren()
  if (!records.length) {
    const row = body.insertRow()
    const cell = row.insertCell()
    cell.colSpan = columns
    cell.className = 'empty'
    cell.textContent = empty
    return
  }
  for (const record of records) {
    const row = body.insertRow()
    cells(record).forEach(value => {
      const cell = row.insertCell()
      if (value instanceof Node) cell.append(value)
      else cell.textContent = value
    })
  }
}

async function page(name, showNotice = true) {
  if (showNotice && saving && isCounterPage(currentPage)) return
  currentPage = name
  if (showNotice) notify('')
  const counter=isCounterPage(name)
  if (counter) switchCounter(name)
  const visibleSection=counter ? 'sale' : name
  const sidebarPage=name==='d-bill-entry' ? 'd-bills' : name
  for (const section of document.querySelectorAll('main > section')) section.hidden = section.id !== visibleSection
  if (counter && showNotice) focusCustomerPhone()
  for (const control of document.querySelectorAll('nav [data-page]')) {
    if (control.dataset.page === sidebarPage) control.setAttribute('aria-current', 'page')
    else control.removeAttribute('aria-current')
  }
  try {
    if (counter || name === 'products' || name === 'purchases') products = await api('products')
    if (name === 'products') displayProducts()
    if (name === 'register') await loadSalesRegister()
    if (name === 'purchases') await refreshPurchaseSheet()
    if (name === 'purchase-register') await displayPurchases()
    if (name === 'd-bills') await displayDBills()
    if (name === 'accounts') await displayAccounts()
    if (name === 'online') await displayOnlineRecords()
    if (name === 'staff') await displayStaff()
    if (name === 'expenses') await displayExpenses()
    if (name === 'dashboard') await displayDashboard()
    if (name === 'customers') await showCustomerDirectory()
    if (name === 'organizations') await showOrganizationDirectory()
    if (name === 'repairs') await displayServices()
    if (name === 'quotations') await displayQuotations()
  } catch (error) {
    notify(errorText(error))
  }
}

function cartTotals() {
  const areas = new Map()
  const sums = {subtotal:0,tax:0,total:0,cgst:0,sgst:0,igst:0,units:0,areas}
  const priceMode = isDBill() ? 'exclusive' : (saleForm.elements.priceMode?.value || 'exclusive')
  for (const line of cart) {
    if (![line.quantity,line.price,line.discount,line.tax].every(Number.isSafeInteger) ||
        line.quantity<1 || line.quantity>10000 || line.price<0 || line.price>100000000 ||
        line.tax<0 || line.tax>10000 || line.discount<0) continue
    const amounts = saleLineAmounts(line.quantity,line.price,line.discount,line.tax,saleForm.elements.taxMode.value,priceMode)
    const slab = areas.get(line.tax) || {rate:line.tax,taxable:0,gst:0}
    slab.taxable+=amounts.taxable
    slab.gst+=amounts.gst
    areas.set(line.tax,slab)
    sums.subtotal+=amounts.taxable
    sums.tax+=amounts.gst
    sums.cgst+=amounts.cgst
    sums.sgst+=amounts.sgst
    sums.igst+=amounts.igst
    sums.units+=line.quantity
  }
  sums.total=sums.subtotal+sums.tax
  return sums
}

function displayTotals() {
  const totals = cartTotals()
  for (const key of ['subtotal','tax','total']) id(key).textContent = money(totals[key])
  id('bill-units').textContent=cart.length+' / '+totals.units
  const terms=saleForm.elements.terms.value
  saleForm.elements.paid.max=(totals.total/100).toFixed(2)
  const paid=terms==='full' ? totals.total : terms==='part' ? minor(saleForm.elements.paid.value) : 0
  id('sale-due').textContent=money(Math.max(0,totals.total-paid))
  const integrated=saleForm.elements.taxMode.value==='igst'
  id('counter-tax-first-label').textContent=integrated?'IGST':'CGST'
  id('counter-tax-first').textContent=money(integrated ? totals.igst : totals.cgst)
  id('counter-tax-second-row').hidden=integrated
  id('counter-tax-second').textContent=money(totals.sgst)
  rows('sale-tax-rows',[...totals.areas.values()].sort((a,b)=>a.rate-b.rate),
    item=>[(item.rate/100)+'%',money(item.taxable),money(item.gst)],3,'No items')
  const stockUsed = new Map()
  for (const line of cart) {
    if (line.productId) stockUsed.set(line.productId,(stockUsed.get(line.productId) || 0)+line.quantity)
  }
  for (const [index,line] of cart.entries()) {
    const stock=id('cart-'+index+'-stock')
    if (stock) {
      const product=products.find(item=>item.id===line.productId)
      const remaining=product ? product.stock-stockUsed.get(product.id) : -line.quantity
      stock.textContent=[product?.sku || 'New stock item','After bill: '+remaining].join(' · ')
      stock.classList.toggle('stock-negative',remaining<0)
    }
    const cell=id('cart-'+index+'-amount')
    if (!cell) continue
    const valid=[line.quantity,line.price,line.discount,line.tax].every(Number.isSafeInteger) &&
      line.quantity>=1 && line.quantity<=10000 && line.price>=0 && line.price<=100000000 &&
      line.discount>=0 && line.discount<=line.quantity*line.price && line.tax>=0 && line.tax<=10000
    if (!valid) {cell.textContent='—';continue}
    const priceMode=isDBill() ? 'exclusive' : (saleForm.elements.priceMode?.value || 'exclusive')
    const amounts=saleLineAmounts(line.quantity,line.price,line.discount,line.tax,saleForm.elements.taxMode.value,priceMode)
    cell.textContent=money(amounts.taxable+amounts.gst)
  }
}

function lineControl(line, key, index, label, settings = {}) {
  const input = element(settings.multiline?'textarea':'input')
  input.dataset.saleColumn=key
  input.dataset.sheetCell=key
  input.setAttribute('aria-label', label + ' on line ' + (index + 1))
  if (settings.multiline) {
    input.rows=1
    input.title='One serial per line. Use Alt+Enter for a new line.'
  } else {
    input.type = settings.number ? 'number' : 'text'
  }
  input.value = settings.minor ? line[key] / 100 : line[key]
  if (key==='price' && line.newProduct && !line.priceEntered) input.value=''
  if (settings.number) {
    input.min = settings.min ?? 0
    input.max = settings.max
    input.step = settings.minor ? '0.01' : '1'
    input.required = true
  } else {
    input.maxLength = settings.maxLength || 150
    input.required = key === 'description' && !line.productId
  }
  if (key === 'description' && line.productId) {
    input.readOnly = true
    delete input.dataset.sheetCell
  }
  input.addEventListener('input', () => {
    line[key] = settings.minor ? minor(input.value) : settings.number ? Number(input.value) : input.value
    if (key==='price' && line.newProduct) line.priceEntered=!!input.value
    displayTotals()
  })
  return input
}

function displayCart() {
  rows('cart', cart, line => {
    const index = cart.indexOf(line)
    const amount = element('span',undefined,'numeric')
    amount.id = 'cart-' + index + '-amount'
    const description = element('div')
    const product = products.find(item=>item.id===line.productId)
    description.append(lineControl(line,'description',index,'Description'))
    if (!isDBill() && (product || line.newProduct)) {
      const stock=element('small',undefined,'counter-item-meta')
      stock.id='cart-'+index+'-stock'
      description.append(stock)
    }
    const serial = element('div',undefined,'counter-serial')
    serial.append(lineControl(line,'serial',index,'Serial number',{multiline:true,maxLength:220000}))
    if (product) {
      const choose = button('…',()=>void chooseSerial(line),'quiet')
      choose.setAttribute('aria-label','Choose serial on line '+(index+1))
      choose.title='Available stock serials'
      serial.append(choose)
    }
    const remove = button('×',()=>{
      cart.splice(index,1)
      displayCart()
      id('lookup').focus()
    },'quiet')
    remove.setAttribute('aria-label','Remove line '+(index+1))
    return [
      element('span',String(index+1),'counter-row-number'), description,serial,
      lineControl(line, 'quantity', index, 'Quantity', { number: true, min: 1, max: 10000 }),
      lineControl(line, 'price', index, 'Rate', { number: true, minor: true, max: 1000000 }),
      lineControl(line, 'discount', index, 'Discount', { number: true, minor: true, max: 10000000000 }),
      lineControl(line, 'tax', index, 'GST percent', { number: true, minor: true, max: 100 }),
      amount,remove,
    ]
  }, 9, 'Scan or search in the item field below to start the bill.')
  for (const row of id('cart').rows) {
    if (row.cells.length===9) row.cells[6].hidden=isDBill()
    else row.cells[0].colSpan=isDBill() ? 8 : 9
  }
  displayTotals()
}

function addLine(product, scan=false) {
  if (product?.id) {
    const existing = cart.find(line => line.productId === product.id && line.price === (product.price || 0) && line.tax === (isDBill() ? 0 : product.tax ?? 1800))
    if (existing) {
      const currentSerials = saleSerials(existing.serial)
      const incoming = product.serial ? String(product.serial).trim() : ''
      if (incoming) {
        currentSerials.push(incoming)
        existing.serial = currentSerials.join('\n')
      }
      existing.quantity = Math.min(10000, Math.max(existing.quantity + 1, currentSerials.length))
      id('lookup').value = ''
      hideProductMatches()
      displayCart()
      id('lookup').focus()
      return
    }
  }
  if (cart.length>=100) {
    notify('An invoice can contain up to 100 lines.')
    return
  }
  cart.push({
    productId: product?.id, description: product?.name || '', serial: product?.serial || '',
    quantity: 1, price: product?.price || 0, discount: 0, tax: isDBill() ? 0 : product?.tax ?? 1800,
    ...(product?.newProduct ? {newProduct:true,barcode:product.barcode} : {}),
  })
  id('lookup').value = ''
  hideProductMatches()
  displayCart()
  if (scan) id('lookup').focus()
  else {
    const column = !product || product.newProduct && product.barcode ? 'description' : product.newProduct ? 'price' : 'quantity'
    id('cart').lastElementChild?.querySelector('[data-sale-column='+column+']')?.focus()
  }
}

function findProducts(needle) {
  return needle ? products.filter(item => [item.sku, item.name, item.barcode].some(value => value?.toLowerCase().includes(needle))) : []
}

function hideProductMatches() {
  lookupRequest++
  productMatches=[]
  productIndex=-1
  id('matches').hidden=true
  id('matches').replaceChildren()
  id('lookup').setAttribute('aria-expanded','false')
  id('lookup').removeAttribute('aria-activedescendant')
}

function showProductMatches(input) {
  hideProductMatches()
  const term=input.value.trim().toLowerCase()
  if (!term) return
  const matches=findProducts(term)
  productMatches=matches.slice(0,10)
  const list=id('matches')
  for (const [index,item] of productMatches.entries()) {
    const caption=[item.name,item.sku,isDBill() ? '' : 'Stock '+item.stock,money(item.price)].filter(Boolean).join(' · ')
    const option=button(caption,()=>addLine(item))
    option.id='product-match-'+index
    option.setAttribute('role','option')
    option.setAttribute('aria-selected','false')
    option.tabIndex=-1
    list.append(option)
  }
  if (!matches.some(item=>[item.name,item.sku,item.barcode].some(value=>value?.toLowerCase()===term))) {
    const create=button('Add “'+input.value.trim()+'” '+(isDBill() ? 'to this D-Bill' : 'as a stock item'),
      ()=>void resolveSaleItem(input,true))
    create.id='product-match-new'
    create.setAttribute('role','option')
    create.setAttribute('aria-selected','false')
    create.tabIndex=-1
    list.append(create)
  }
  list.hidden=false
  input.setAttribute('aria-expanded','true')
}

const productLookup=id('lookup')
productLookup.addEventListener('input',()=>showProductMatches(productLookup))
productLookup.addEventListener('focus',()=>{
  if (productLookup.value.trim()) showProductMatches(productLookup)
})
productLookup.addEventListener('blur',event=>{
  if (!id('matches').contains(event.relatedTarget)) hideProductMatches()
})
productLookup.addEventListener('keydown', async event => {
  const input = event.currentTarget
  if (event.key==='Escape' && !id('matches').hidden) {
    event.preventDefault()
    hideProductMatches()
    return
  }
  const options=[...id('matches').querySelectorAll('[role=option]')]
  if (options.length && ['ArrowDown','ArrowUp'].includes(event.key)) {
    event.preventDefault()
    const direction=event.key==='ArrowDown'?1:-1
    productIndex=productIndex<0 ? (direction>0?0:options.length-1)
      : (productIndex+direction+options.length)%options.length
    options.forEach((option,index)=>option.setAttribute('aria-selected',String(index===productIndex)))
    input.setAttribute('aria-activedescendant',options[productIndex].id)
    options[productIndex].scrollIntoView({block:'nearest'})
    return
  }
  if (event.key !== 'Enter' || event.shiftKey) return
  if (!input.value.trim()) return
  event.preventDefault()
  await resolveSaleItem(input,options[productIndex]?.id==='product-match-new')
})

async function resolveSaleItem(input,createNew=false) {
  const original = input.value
  const term = original.trim()
  if (!term) return
  const lookup = term.toLowerCase()
  const matches = findProducts(lookup)
  const exact = matches.find(item => item.barcode?.toLowerCase() === lookup || item.sku.toLowerCase() === lookup)
  if (!createNew && productIndex>=0 && productMatches[productIndex]) {
    addLine(productMatches[productIndex])
    return
  }
  if (exact) {
    addLine(exact,true)
    return
  }
  const request=++lookupRequest
  try {
    const serialProduct = term.length<=100 ? await api('stockSerial',term,true) : null
    if (request!==lookupRequest || input.value!==original || !isCounterPage(currentPage)) return
    if (serialProduct) {
      if (serialProduct.sold && !isDBill()) {
        notify('This serial number has already been sold.')
      } else addLine(serialProduct,true)
    } else if (!createNew && matches.length===1) addLine(matches[0])
    else if (createNew || !matches.length) {
      const barcode = !isDBill() && /^\d{8,18}$/.test(term) ? term : undefined
      addLine({name:barcode ? '' : term,barcode,newProduct:true})
    }
    else showProductMatches(input)
  } catch (error) {
    if (request===lookupRequest) notify(errorText(error))
  }
}

function saleSerials(value) {
  return value.split(/\r?\n/).map(serial=>serial.trim()).filter(Boolean)
}

async function chooseSerial(line) {
  const search = field('Find stock serial','serialSearch',{type:'search',maxLength:100})
  const selectLabel=select('Available serials','chosenSerial',[])
  const selector=selectLabel.querySelector('select')
  selector.size=5
  selector.multiple=true
  selector.title='Use Ctrl or Shift to select multiple serial numbers'
  const content=element('div',undefined,'operation-list counter-serial-picker')
  content.append(search,selectLabel)
  const searchInput=search.querySelector('input')
  const apply=()=>{
    if (!selector.selectedOptions.length || selector.disabled) return
    const selected=[...selector.selectedOptions].map(option=>option.value)
    const serials=[...new Map([...saleSerials(line.serial),...selected].map(serial=>[serial.toUpperCase(),serial])).values()]
    if (serials.length>line.quantity && !window.confirm('Set quantity to '+serials.length+' for these serial numbers?')) return
    line.serial=serials.join('\n')
    line.quantity=Math.max(line.quantity,serials.length)
    id('dialog').close()
    displayCart()
    id('cart').children[cart.indexOf(line)]?.querySelector('[data-sale-column=price]')?.focus()
  }
  const use=button('Use serial',apply,'primary')
  let request=0
  async function load() {
    const count=++request
    selector.disabled=true
    use.disabled=true
    try {
      const taken=new Set(cart.filter(other=>other!==line).flatMap(other=>saleSerials(other.serial).map(serial=>serial.toLowerCase())))
      const available=(await api('availableSerials',line.productId,searchInput.value)).filter(item=>!taken.has(item.serial.toLowerCase()))
      if (count!==request || !selector.isConnected) return
      selector.replaceChildren()
      for (const item of available) {
        const option=element('option',[item.serial,item.reference,item.date].filter(Boolean).join(' · '))
        option.value=item.serial
        selector.append(option)
      }
      if (!available.length) selector.append(element('option','No matching available serials.'))
      else selector.selectedIndex=0
      selector.disabled=!available.length
      use.disabled=!available.length
    } catch (error) {
      if (count!==request || !selector.isConnected) return
      id('dialog-error').textContent=errorText(error)
      id('dialog-error').hidden=false
    }
  }
  content.addEventListener('keydown',event=>{
    if (event.key==='Enter' && !event.shiftKey) {
      event.preventDefault()
      if (event.target===searchInput) selector.focus()
      else apply()
    }
  })
  searchInput.addEventListener('input',()=>void load())
  selector.addEventListener('dblclick',apply)
  detailDialog('Stock serials · '+line.description,content,[use])
  await load()
  if (selector.isConnected && !selector.disabled) selector.focus()
}

function hideCustomerMatches() {
  customerGeneration++
  customerResults=[]
  customerIndex=-1
  id('customer-matches').replaceChildren()
  id('customer-matches').hidden=true
  for (const name of Object.keys(customerInputs)) {
    const control=saleForm.elements[name]
    control.removeAttribute('aria-activedescendant')
    if (control.hasAttribute('aria-expanded')) control.setAttribute('aria-expanded','false')
  }
}

function useCustomer(item,current) {
  activeCustomer=item
  for (const [input,key] of Object.entries(customerInputs)) saleForm.elements[input].value=item[key] || ''
  id('customer-status').textContent='Saved customer selected'
  hideCustomerMatches()
  if (current) {
    const names=Object.keys(customerInputs)
    const next=names[names.indexOf(current.name)+1] || 'date'
    saleForm.elements[next].focus()
  }
}

function focusCustomerPhone() {
  const phone=saleForm.elements.phone
  phone.focus()
  phone.select()
}

function releaseCustomer(keepName=false) {
  activeCustomer=undefined
  for (const name of Object.keys(customerInputs)) {
    if (name!=='customer' || !keepName) saleForm.elements[name].value=''
  }
  id('customer-status').textContent='Saved when you issue the bill'
  hideCustomerMatches()
}

function selectSuggestion(input,next) {
  customerIndex=next
  const options=[...id('customer-matches').children]
  options.forEach((option,index)=>option.setAttribute('aria-selected',String(index===next)))
  input.setAttribute('aria-activedescendant',options[next].id)
  options[next].scrollIntoView({block:'nearest'})
}

async function suggestCustomers(input) {
  if (activeCustomer) {
    if (input.name==='customer' && input.value.trim()!==activeCustomer.name) releaseCustomer(true)
    else if (input.name==='phone' && input.value.trim()!==(activeCustomer.phone || '')) {
      const typed=input.value
      releaseCustomer()
      input.value=typed
    }
    else return
  }
  const name=saleForm.elements.customer.value.trim()
  const named=!!name && !/^(walk[ -]?in|counter|cash)(?: customer)?$/i.test(name)
  const contact=['phone','altPhone','email','gstin'].some(key=>saleForm.elements[key].value.trim())
  id('customer-status').textContent=named || contact ? 'Saved when you issue the bill' : 'Walk-in'
  hideCustomerMatches()
  const term=input.value.trim()
  if (term.length<2) return
  const request=customerGeneration
  try {
    const matches=(await api('customers',term)).slice(0,10)
    if (request!==customerGeneration || document.activeElement!==input) return
    const exact=matches.filter(match=>match.exact)
    if (exact.length===1 && ['', 'Walk-in customer',exact[0].name].includes(saleForm.elements.customer.value.trim())) {
      useCustomer(exact[0])
      return
    }
    customerResults=matches
    const list=id('customer-matches')
    for (const [index,item] of matches.entries()) {
      const caption=[item.name,item.phone || item.altPhone,item.company || item.gstin || item.email].filter(Boolean).join(' · ')
      const option=button(caption,()=>useCustomer(item,input))
      option.id='customer-match-'+index
      option.setAttribute('role','option')
      option.setAttribute('aria-selected','false')
      option.tabIndex=-1
      list.append(option)
    }
    if (matches.length) {
      list.hidden=false
      input.setAttribute('aria-expanded','true')
    }
  } catch(error) {
    if (request===customerGeneration) notify(errorText(error))
  }
}

for (const name of ['customer','phone','altPhone','email','gstin']) {
  const input=saleForm.elements[name]
  input.setAttribute('role','combobox')
  input.setAttribute('aria-autocomplete','list')
  input.setAttribute('aria-controls','customer-matches')
  input.setAttribute('aria-expanded','false')
  input.addEventListener('input',()=>void suggestCustomers(input))
  input.addEventListener('blur',event=>{
    if (!id('customer-matches').contains(event.relatedTarget)) hideCustomerMatches()
  })
  input.addEventListener('keydown',event=>{
    if (event.key==='Escape' && customerResults.length) {event.preventDefault();hideCustomerMatches();return}
    if (!customerResults.length || event.shiftKey) return
    if (event.key==='ArrowDown' || event.key==='ArrowUp') {
      event.preventDefault()
      const offset=event.key==='ArrowDown'?1:-1
      selectSuggestion(input,customerIndex<0 ? (offset===1 ? 0 : customerResults.length-1) :
        (customerIndex+offset+customerResults.length)%customerResults.length)
    } else if (event.key==='Enter') {
      const item=customerResults[customerIndex] ||
        (customerResults.length===1 && (customerResults[0].exact ||
          (name==='customer' && customerResults[0].name.toLowerCase()===input.value.trim().toLowerCase())) ? customerResults[0] : undefined)
      if (item) {event.preventDefault();useCustomer(item,input)}
    }
  })
}
saleForm.elements.customer.addEventListener('focus',()=>{
  if (saleForm.elements.customer.value==='Walk-in customer') saleForm.elements.customer.select()
})
id('new-bill-customer').addEventListener('click',()=>{
  releaseCustomer()
  focusCustomerPhone()
})

function clearBill() {
  saleForm.reset()
  saleServiceId=undefined
  saleRequestId=undefined
  activeCustomer=undefined
  hideCustomerMatches()
  id('customer-status').textContent='Walk-in'
  saleForm.elements.date.value = dateToday()
  cart = []
  id('lookup').value=''
  hideProductMatches()
  updateTaxMode()
  updateTerms()
  displayCart()
}

function switchCounter(name) {
  if (name===counterPage) return
  counterDrafts.set(counterPage,{fields:values(saleForm),lookup:id('lookup').value,cart,
    customer:activeCustomer,customerStatus:id('customer-status').textContent,requestId:saleRequestId,serviceId:saleServiceId})
  counterPage=name
  const documentMode=isDBill()
  id('sale').dataset.counter=name
  for (const control of ['counter-payment','counter-tax-mode','counter-price-mode','counter-tax-panel','counter-gst-heading','counter-payment-fields',
    'counter-gst-total','counter-due-total']) id(control).hidden=documentMode
  id('counter-subtotal-label').parentElement.hidden=documentMode
  id('counter-d-bill-register').hidden=!documentMode
  id('counter-title').textContent=documentMode ? 'D-Bill entry' : 'Sales counter'
  id('counter-document-type').textContent=documentMode ? 'D-Bill' : 'Invoice'
  id('counter-total-label').textContent=documentMode ? 'D-Bill total' : 'Invoice total'
  id('counter-save-label').textContent=documentMode ? 'Save D-Bill' : 'Save invoice'
  clearBill()
  const draft=counterDrafts.get(name)
  if (!draft) return
  for (const [key,value] of Object.entries(draft.fields)) saleForm.elements[key].value=value
  id('lookup').value=draft.lookup
  cart=draft.cart
  activeCustomer=draft.customer
  saleRequestId=draft.requestId
  saleServiceId=draft.serviceId
  id('customer-status').textContent=draft.customerStatus
  updateTaxMode()
  updateTerms()
  displayCart()
}

function updateTaxMode() {
  const integrated=!isDBill() && saleForm.elements.taxMode.value==='igst'
  for (const [wrapper,name] of [['supply-state','supplyState'],['supply-code','supplyCode']]) {
    id(wrapper).hidden=!integrated
    saleForm.elements[name].disabled=!integrated
    saleForm.elements[name].required=integrated
  }
  displayTotals()
}

function updateTerms() {
  const terms = saleForm.elements.terms.value
  id('paid-field').hidden = terms !== 'part'
  saleForm.elements.paid.required = !isDBill() && terms === 'part'
  id('sale-method').hidden = terms === 'credit'
  displayTotals()
}

saleForm.elements.terms.addEventListener('change', updateTerms)
saleForm.elements.paid.addEventListener('input',displayTotals)
saleForm.elements.taxMode.addEventListener('change',updateTaxMode)
saleForm.elements.priceMode?.addEventListener('change',displayTotals)
id('counter-customer').addEventListener('click',focusCustomerPhone)
id('counter-product').addEventListener('click',()=>id('lookup').focus())
id('counter-payment').addEventListener('click',()=>saleForm.elements.terms.focus())
saleForm.addEventListener('submit', async event => {
  event.preventDefault()
  if (saving) return
  saving = true
  id('save-sale').disabled = true
  notify('')
  try {
    saleRequestId ||= crypto.randomUUID()
    const input = { ...values(saleForm), customerId:activeCustomer?.id,serviceId:saleServiceId,requestId:saleRequestId }
    const paid = input.terms === 'credit' ? 0 : input.terms === 'part' ? minor(input.paid) : undefined
    const items=cart.map(({serial,...line})=>({...line,serials:saleSerials(serial)}))
    if (isDBill()) {
      const bill=await api('saveDBill',{...input,reference:input.billReference,
        items:items.map(({description,serials,quantity,price,discount})=>({description,serials,quantity,rate:price,discount}))})
      clearBill()
      await page('d-bills',false)
      await viewPaper(bill.id,'d-bill',bill.number,'D-Bill')
      notify('Saved D-Bill '+bill.number)
      return
    }
    const saved = await api('sell', { ...input, items, paid })
    clearBill()
    products = await api('products').catch(()=>products)
    await viewInvoice(saved)
    notify('Saved invoice ' + saved.number)
  } catch (error) {
    notify(errorText(error))
  } finally {
    saving = false
    id('save-sale').disabled = false
  }
})

async function loadSalesRegister() {
  const [local,website]=await Promise.all([api('register'),window.desk.onlineInvoices()])
  if (currentPage!=='register') return
  invoices=[...local,...(website || [])].sort((a,b)=>b.date.localeCompare(a.date))
  displayRegister()
}

function displayRegister() {
  const selected=filterBills('sales-bill-filter',invoices)
  const total=selected.reduce((sum,item)=>sum+item.total,0)
  const balance=selected.reduce((sum,item)=>sum+item.due,0)
  id('sales-summary').replaceChildren(element('span','Sales billed '+money(total)),
    element('span','Payments due '+money(balance)),element('span','Bills '+selected.length))
  rows('invoice-rows', selected, item => {
    const actions = element('div', undefined, 'actions')
    actions.append(button('View / print', async () => {
      try {
        if (item.website) {
          await viewPaper(item.id,'website-invoice',item.number,'Invoice')
        } else {
          await viewInvoice(await api('invoice', item.id))
        }
      } catch (error) { notify(errorText(error)) }
    }))
    if (item.website) {
      actions.append(button('Details', async () => {
        try {
          const detail=await window.desk.onlineInvoice(item.id)
          if (detail) showOnlineRecord('Website invoice',item.number,detail.record,detail.payments)
        } catch (error) { notify(errorText(error)) }
      }))
    }
    if (item.due && !item.website) actions.append(button('Collect', () => collectPayment(item)))
    return [item.website ? item.number+' · Website' : item.number,item.date,customerLink(item.customer,item.customerId),money(item.total),money(item.due),actions]
  }, 6, 'No matching invoices.')
}

function displayProducts() {
  const term=id('product-search').value.trim().toLowerCase()
  const matches=products.filter(item=>[item.name,item.sku,item.barcode,item.brand,item.model,item.category,item.hsn]
    .some(value=>value?.toLowerCase().includes(term)))
  rows('product-rows', matches, item => {
    const stock = element('span',item.stock,item.stock<0 ? 'stock-negative' : undefined)
    const actions = element('div',undefined,'actions')
    const add = button('Adjust stock',()=>addStockDialog(item))
    add.setAttribute('aria-label','Adjust stock for '+item.name)
    actions.append(add,button('Edit',()=>productDialog(item)))
    const product=element('div',undefined,'product-label')
    product.append(element('strong',item.name))
    const metadata=[item.brand,item.model,item.category].filter(Boolean).join(' · ')
    if (metadata) product.append(element('small',metadata))
    const warranty=item.warrantyMonths ? item.warrantyMonths+' mo · '+item.warrantyProvider : '—'
    return [item.sku,product,item.barcode || '—',item.hsn || '—',money(item.price),(item.tax/100).toFixed(2),stock,warranty,actions]
  },9,'No matching products.')
}

function openForm(title, fields, action, label) {
  id('dialog-title').textContent = title
  id('dialog-fields').replaceChildren(...fields)
  id('dialog-error').hidden = true
  const submit = element('button', label, 'primary')
  submit.type = 'submit'
  id('dialog-actions').replaceChildren(submit)
  const requestId = crypto.randomUUID()
  submitDialog = input=>action({...input,requestId})
  if (!id('dialog').open) id('dialog').showModal()
}

dialogForm.addEventListener('submit', async event => {
  event.preventDefault()
  if (!submitDialog || saving) return
  saving = true
  const submit = event.submitter
  if (submit) submit.disabled = true
  id('dialog-error').hidden = true
  try {
    await submitDialog(values(dialogForm))
    id('dialog').close()
  } catch (error) {
    id('dialog-error').textContent = errorText(error)
    id('dialog-error').hidden = false
  } finally {
    saving = false
    if (submit) submit.disabled = false
  }
})

dialogForm.addEventListener('invalid',event=>{
  for (let details=event.target.closest('details');details;details=details.parentElement.closest('details')) {
    details.open=true
  }
},true)

function productDialog(product) {
  const settings = { type:'number', min:0, step:'0.01', required:true }
  const date = dateToday()
  const catalogue = [
    field('Product name','name',{value:product?.name,required:true,maxLength:150}),
    field('Item code','sku',{value:product?.sku,required:true,maxLength:60}),
    field('Barcode','barcode',{value:product?.barcode,maxLength:80}),
    field('Brand','brand',{value:product?.brand,maxLength:80}),
    field('Model','model',{value:product?.model,maxLength:100}),
    field('Category','category',{value:product?.category,maxLength:80}),
    operationNotes('Specifications or notes','description',product?.description,1200),
  ]
  const pricing=[
    field('Sale rate ₹','price',{...settings,max:1000000,value:product ? product.price/100 : ''}),
    field('Purchase cost ₹','purchaseCost',{...settings,required:false,max:1000000,value:product?.purchaseCost==null ? '' : product.purchaseCost/100}),
    field('HSN / SAC','hsn',{maxLength:8,value:product?.hsn}),
    field('GST %','tax',{...settings,max:100,value:product ? product.tax/100 : 18}),
    field('Unit','unit',{value:product?.unit || 'NOS',maxLength:16,required:true}),
  ]
  if (!product) pricing.push(field('Opening quantity','openingStock',{type:'number',min:0,max:10000,step:1,value:0}))
  const provider=select('Warranty','warrantyProvider',[['','No warranty'],...operationOptions(['Manufacturer','Shop','Supplier'])])
  const providerInput=provider.querySelector('select')
  providerInput.value=product?.warrantyProvider || ''
  const duration=field('Duration in months','warrantyMonths',{type:'number',min:1,max:120,step:1,value:product?.warrantyMonths || ''})
  const terms=operationNotes('Coverage and terms','warrantyTerms',product?.warrantyTerms,1000)
  function showWarrantyFields() {
    const enabled=!!providerInput.value
    duration.hidden=terms.hidden=!enabled
    duration.querySelector('input').required=enabled
    duration.querySelector('input').disabled=terms.querySelector('textarea').disabled=!enabled
  }
  providerInput.addEventListener('change',showWarrantyFields)
  showWarrantyFields()
  const content=element('div',undefined,'operation-list desk-editor product-editor')
  content.append(editorSection('Product details',catalogue),editorSection('Pricing and stock',pricing),
    editorSection('Warranty',[provider,duration,terms]))
  openForm(product ? 'Edit product' : 'New product',[content],async input => {
    await api('product',{ ...input,id:product?.id,price:minor(input.price),tax:minor(input.tax),
      purchaseCost:input.purchaseCost==='' ? null : minor(input.purchaseCost),
      warrantyMonths:Number(input.warrantyMonths || 0),warrantyTerms:input.warrantyTerms || '',
      openingStock:Number(input.openingStock || 0),date })
    await page('products', false)
    notify('Product saved.')
  }, 'Save product')
}

function addStockDialog(product) {
  const date = dateToday()
  const quantity = field('Change in units','quantity',{type:'number',min:-10000,max:10000,step:1,required:true})
  const qtyInput = quantity.querySelector('input')
  const serialsField = operationNotes('Serial numbers (optional, one per line)','serials','',50000)
  const serialsLabel = serialsField.firstChild
  const serialsArea = serialsField.querySelector('textarea')
  serialsArea.placeholder = 'Optional: scan or enter one serial per line (units update automatically)'
  let manualQty = ''
  serialsArea.addEventListener('input',()=>{
    const count = serialsArea.value.split(/[\r\n,]+/).map(v=>v.trim()).filter(Boolean).length
    if (count > 0) {
      if (!qtyInput.readOnly) manualQty = qtyInput.value
      const sign = Number(manualQty) < 0 ? -1 : 1
      qtyInput.value = String(sign * count)
      qtyInput.readOnly = true
      serialsLabel.textContent = `Serial numbers (${count} scanned → ${sign > 0 ? '+' : ''}${sign * count} units)`
    } else {
      qtyInput.readOnly = false
      qtyInput.value = manualQty
      serialsLabel.textContent = 'Serial numbers (optional, one per line)'
    }
  })
  openForm('Adjust stock · '+product.name,[
    quantity,
    serialsField,
    element('p','Shared stock · '+product.stock),
    element('p','Use a positive number to add units or a negative number to remove units. Scanning serial numbers automatically sets the unit count (type a negative number first to remove).'),
  ],async input=>{
    const serials = (input.serials || '').split(/[\r\n,]+/).map(v=>v.trim()).filter(Boolean)
    const updated = await api('addStock',{productId:product.id,date,quantity:Number(input.quantity),serials,requestId:input.requestId})
    await page('products',false)
    notify(updated.name+' · Stock adjustment saved.')
  },'Save adjustment')
}

const methods = ['Cash','UPI','Card','Bank transfer'].map(value => [value,value])

function collectPayment(item) {
  openForm('Collect payment · ' + item.number, [
    field('Date','date',{ type:'date',value:dateToday(),required:true }),
    field('Amount ₹','amount',{ type:'number',min:.01,max:item.due/100,step:'0.01',value:item.due/100,required:true }),
    select('Method','method',methods),
  ], async input => {
    await api('collect',{ ...input,id:item.id,amount:minor(input.amount) })
    await page('register', false)
    notify('Payment recorded.')
  }, 'Record payment')
}

async function displayAccounts() {
  const request = ++ledgerRequest
  const filter = id('account-filter')
  const [ledger,vouchers]=await Promise.all([
    api('ledger',id('from').value,id('through').value,{account:filter.value,offset:ledgerOffset,limit:ledgerPageSize}),
    api('sharedVouchers'),
  ])
  if (request!==ledgerRequest || currentPage!=='accounts') return
  accounts = ledger.accounts
  if (filter.options.length === 1) {
    for (const [key,name] of Object.entries(accounts)) {
      const option = element('option', name)
      option.value = key
      filter.append(option)
    }
  }
  const balance = value => value ? money(Math.abs(value)) + (value > 0 ? ' Dr' : ' Cr') : money(0)
  rows('balances', Object.entries(ledger.totals).filter(([,row]) => row.opening || row.debit || row.credit),
    ([key,row]) => [accounts[key],balance(row.opening),money(row.debit),money(row.credit),balance(row.opening+row.debit-row.credit)],5,'No balances in this period.')
  rows('ledger-rows',ledger.activity,row=>[row.date,row.kind,row.reference,row.memo,accounts[row.debit] || '—',accounts[row.credit] || '—',money(row.amount)],7,'No postings in this period.')
  rows('shared-voucher-rows',vouchers.filter(row=>row.voucher_date>=id('from').value && row.voucher_date<=id('through').value),row=>[
    row.voucher_date,row.type,row.memo,money(minor(row.amount)),
    row.pending ? 'Pending' : button(row.conflict ? 'Review' : 'Edit',()=>voucher(row)),
  ],5,'No shared vouchers in this period.')
  id('ledger-previous').disabled=ledgerOffset===0
  id('ledger-next').disabled=ledgerOffset+ledgerPageSize>=ledger.count
  id('ledger-position').textContent=ledger.count ? `${ledgerOffset+1}–${ledgerOffset+ledger.activity.length} of ${ledger.count}` : ''
}

function voucher(existing) {
  const chart = [['','Choose account'], ...Object.entries(accounts)]
  const accountKey=key=>({GST_OUT:'GST',GST_IN:'INPUT_GST'}[key] || key)
  openForm(existing ? 'Edit voucher' : 'New voucher', [
    field('Date','date',{ type:'date',value:existing?.voucher_date || dateToday(),required:true }),
    select('Type','kind',['Journal','Receipt','Payment','Contra'].map(value => [value,value]),existing?.type),
    select('Debit account','debit',chart,accountKey(existing?.debit_account)),
    select('Credit account','credit',chart,accountKey(existing?.credit_account)),
    field('Narration','memo',{ required:true,maxLength:150,value:existing?.memo }),
    field('Amount ₹','amount',{ type:'number',min:.01,step:'0.01',required:true,value:existing?.amount }),
  ], async input => {
    await api('voucher',{ ...input,id:existing?.id,version:existing?.edit_version,amount:minor(input.amount) })
    await displayAccounts()
    notify('Voucher saved.')
  }, 'Post voucher')
}

function viewInvoice(invoice) {
  return viewPaper(invoice.id,'invoice',invoice.number,'Invoice')
}

async function viewPaper(recordId,kind,reference,label) {
  const html = await window.desk.paperHtml(recordId,kind)
  if (!html) return
  const frame = element('iframe',undefined,'paper-preview')
  frame.title = label + ' preview ' + reference
  frame.setAttribute('sandbox','')
  frame.src = 'data:text/html;charset=utf-8,' + encodeURIComponent(html)
  const execute = action => async () => {
    try { await action(recordId,kind) } catch (error) {
      id('dialog-error').textContent = errorText(error)
      id('dialog-error').hidden = false
    }
  }
  const print = button(kind==='d-bill' ? 'Print D-Bill' : 'Print '+label.toLowerCase(),execute(window.desk.print),'primary')
  print.id = 'print-document'
  detailDialog(reference,frame,[button('Save PDF',execute(window.desk.pdf)),print])
}

function detailDialog(title, content, actions) {
  id('dialog-title').textContent = title
  id('dialog-fields').replaceChildren(content)
  id('dialog-error').hidden = true
  id('dialog-actions').replaceChildren(...actions)
  submitDialog = undefined
  if (!id('dialog').open) id('dialog').showModal()
}

let staffList = []
async function displayStaff() {
  const [staff,attendance] = await Promise.all([api('staff'),api('attendance')])
  staffList = staff
  const today = attendance.filter(item=>item.date === dateToday())
  id('staff-summary').replaceChildren(element('span',staff.length+' staff'),element('span',today.filter(item=>item.status==='Present').length+' present today'),
    element('span',today.filter(item=>item.status==='Absent').length+' absent today'))
  rows('staff-rows',staff,item=>[item.name,item.role,item.phone,button('Edit',()=>staffForm(item))],4,'No staff saved.')
  rows('attendance-rows',attendance,item=>[item.date,item.name,item.status,item.notes],4,'No attendance recorded.')
}

function staffForm(item) {
  openForm(item ? 'Edit staff' : 'Add staff',[
    field('Name','name',{required:true,value:item?.name}),
    field('Role','role',{required:true,value:item?.role}),
    field('Phone','phone',{value:item?.phone}),
  ],async data=>{await api('saveStaff',{...data,id:item?.id});await displayStaff()},'Save staff')
}
function attendanceForm() {
  if (!staffList.length) return notify('Add staff before marking attendance.')
  openForm('Mark attendance',[
    select('Staff member','staffId',staffList.map(item=>[item.id,item.name])),
    field('Date','date',{type:'date',required:true,value:dateToday()}),
    select('Status','status',['Present','Absent','Half Day','Leave'].map(value=>[value,value])),
    field('Notes','notes',{maxLength:250}),
  ],async data=>{await api('recordAttendance',data);await displayStaff()},'Save attendance')
}

async function displayExpenses() {
  const items=await api('expenses')
  id('expense-summary').replaceChildren(element('span','Today '+money(items.filter(item=>item.date===dateToday()).reduce((total,item)=>total+item.amount,0))),
    element('span','All expenses '+money(items.reduce((total,item)=>total+item.amount,0))))
  rows('expense-rows',items,item=>[item.date,item.category,item.memo,item.method,money(item.amount)],5,'No expenses recorded.')
}
function expenseForm() {
  openForm('Record expense',[
    field('Date','date',{type:'date',required:true,value:dateToday()}),
    field('Category','category',{required:true,maxLength:80}),
    field('Reason','memo',{required:true,maxLength:150}),
    field('Amount ₹','amount',{type:'number',min:.01,step:'.01',required:true}),
    select('Method','method',methods),
  ],async data=>{await api('expense',{...data,amount:minor(data.amount)});await displayExpenses()},'Post expense')
}

let customerDirectoryRequest=0
async function displayCustomers() {
  const request=++customerDirectoryRequest
  const records=await api('customers',id('customer-search').value)
  if (request!==customerDirectoryRequest) return
  rows('customers-rows',records,item=>[customerLink(item.name,item.id),item.phone,item.altPhone,item.email,item.gstin,item.address,
    button('Edit',()=>customerForm(item))],7,'No matching customers.')
}
function customerForm(item, afterSave = displayCustomers) {
  const notes=element('label','Notes')
  const area=element('textarea')
  area.name='notes'
  area.maxLength=2000
  area.value=item?.notes || ''
  notes.append(area)
  openForm(item?'Edit customer':'New customer',[
    field('Customer name','name',{required:true,maxLength:150,value:item?.name}),
    field('Phone','phone',{type:'tel',maxLength:40,value:item?.phone}),
    field('Alternate phone','altPhone',{type:'tel',maxLength:40,value:item?.altPhone}),
    field('Email','email',{type:'email',maxLength:160,value:item?.email}),
    field('GSTIN','gstin',{maxLength:30,value:item?.gstin}),
    field('Billing address','address',{maxLength:500,value:item?.address}),
    field('Company','company',{maxLength:150,value:item?.company}),
    field('Customer type','type',{maxLength:80,value:item?.type}),
    field('Primary contact','contact',{maxLength:150,value:item?.contact}),
    field('Credit limit ₹','creditLimit',{type:'number',min:0,step:'0.01',value:(item?.creditLimit || 0)/100}),
    field('Credit period (days)','creditDays',{type:'number',min:0,max:3650,step:1,value:item?.creditDays || 0}),
    notes,
  ],async input=>{
    await api('saveCustomer',{...input,id:item?.id,creditLimit:minor(input.creditLimit),creditDays:Number(input.creditDays)})
    await afterSave()
    notify('Customer saved.')
  },'Save customer')
}

function shortcuts() {
  const list=element('ul')
  for(const label of ['Tab moves across item rows','Sales grid · Enter moves down, Alt+Enter starts a new serial line',
    'Purchase grid · Enter moves across fields and starts the next line in the serial cell','F2 Sales entry','F3 Sales register',
    'F4 Stock','F5 Dashboard','F6 Accounts','F7 Staff','F8 Save the active form',
    'F9 Item lookup','Ctrl+F9 Purchase bill entry','F10 Daily expenses','F11 Services',
    'F12 Quotations','Ctrl+P Print the open document','Ctrl+L Lock the desk']) list.append(element('li',label))
  detailDialog('Keyboard shortcuts',list,[button('Close',()=>id('dialog').close())])
}

function showBackupStatus(data) {
  if (!data) return
  id('status-label').textContent = data.configured ? 'Cloud backup · '+data.message : 'Local storage'
  if (id('backup-details')) id('backup-details').textContent = data.last
    ? 'Desktop backup · '+data.message+' · '+new Date(data.last).toLocaleString() : 'Desktop backup · '+data.message
}

async function showOnlineSyncStatus() {
  const line=id('backup-online-status')
  if (!line) return
  try {
    const status=await window.desk.onlineStatus()
    if (status && line.isConnected) line.textContent='Website → desktop sync · '+status
  } catch {
    if (line.isConnected) line.textContent='Website → desktop sync · Could not read status'
  }
}
function backupForm() {
  const fieldset=element('div',undefined,'backup-options')
  const description=element('p','Create a code in Website Settings → Desktop backups. Paste it here once.')
  const status=element('p','Checking backup status…')
  status.id='backup-details'
  const onlineStatus=element('p','Website → desktop sync · Checking status…')
  onlineStatus.id='backup-online-status'
  onlineStatus.setAttribute('role','status')
  const code=element('textarea')
  code.placeholder='Desktop backup pairing code'
  code.setAttribute('aria-label','Desktop backup pairing code')
  fieldset.append(description,status,onlineStatus,code)
  const address = field('Website address','website',{type:'url'})
  const addressField = address.querySelector('input')
  void window.desk.websiteUrl().then(value=>{addressField.value=value})
  fieldset.prepend(address)
  fieldset.append(button('Save website address',async()=>{
    try { addressField.value=await window.desk.saveWebsite(addressField.value.trim()); status.textContent='Website address saved.' }
    catch(error){ status.textContent=errorText(error) }
  }))
  detailDialog('Cloud backup',fieldset,[
    button('Website backup settings',()=>void window.desk.website('backups')),
    button('Online records',()=>{id('dialog').close();void page('online')}),
    button('Back up now',()=>void window.desk.backupNow()),
    button('Pair desktop',async()=>{
      try { showBackupStatus(await window.desk.pair(code.value.trim())); code.value=''; void showOnlineSyncStatus() }
      catch(error){ id('dialog-error').textContent=errorText(error);id('dialog-error').hidden=false }
    },'primary'),
  ])
  void window.desk.backupStatus().then(showBackupStatus)
  void showOnlineSyncStatus()
}

for (const navigation of document.querySelectorAll('[data-page]')) navigation.addEventListener('click', () => void page(navigation.dataset.page))
id('line').addEventListener('click', () => addLine())
id('clear').addEventListener('click',()=>{
  if (cart.length && !window.confirm(isDBill() ? 'Clear the unsaved D-Bill?' : 'Clear the unsaved invoice?')) return
  clearBill()
  id('lookup').focus()
})
mountBillFilter('sales-bill-filter',displayRegister,{dueToggle:true})
bindPurchaseRegister()
bindDBill()
id('add-product').addEventListener('click', () => productDialog())
id('product-search').addEventListener('input',displayProducts)
setUpPurchaseSheet()
document.querySelector('table[data-sheet=sale]').addEventListener('sheet-end',()=>id('lookup').focus())
id('new-voucher').addEventListener('click',()=>voucher())
id('close-dialog').addEventListener('click', () => {
  const invoicePreview=currentPage==='sale' && !!id('dialog').querySelector('.paper-preview')
  id('dialog').close()
  if (invoicePreview) id('lookup').focus()
})
id('dialog').addEventListener('cancel', event => { if (saving) event.preventDefault() })
for (const filter of ['from','through','account-filter']) id(filter).addEventListener('change',()=>{
  ledgerOffset=0
  void displayAccounts().catch(error=>notify(errorText(error)))
})
for (const [name,offset] of [['ledger-previous',-ledgerPageSize],['ledger-next',ledgerPageSize]]) {
  id(name).addEventListener('click',()=>{
    ledgerOffset=Math.max(0,ledgerOffset+offset)
    void displayAccounts().catch(error=>notify(errorText(error)))
  })
}
id('backup').addEventListener('click', async () => {
  try { if (await window.desk.backup()) notify('Database backup saved.') }
  catch (error) { notify(errorText(error)) }
})
id('new-staff').addEventListener('click',()=>staffForm())
id('attendance-entry').addEventListener('click',attendanceForm)
id('new-expense').addEventListener('click',expenseForm)
id('shortcuts').addEventListener('click',shortcuts)
id('new-customer').addEventListener('click',()=>customerForm())
id('customer-search').addEventListener('input',()=>displayCustomers().catch(error=>notify(errorText(error))))
bindInsights()
bindOrganizations()
bindOnlineRecords()
id('lock-desk').addEventListener('click',()=>void window.desk.lock())
id('change-password').addEventListener('click',()=>{
  const options={type:'password',required:true,maxLength:128,autocomplete:'new-password'}
  openForm('Change app password',[
    field('Current password','current',{...options,autocomplete:'current-password'}),
    field('New password','password',{...options,minLength:8}),
    field('Confirm new password','confirmation',{...options,minLength:8}),
  ],async input=>{await window.desk.changePassword(input);notify('App password changed.')},'Change password')
})
id('website').addEventListener('click',()=>void window.desk.website('dashboard'))
id('cloud-backup').addEventListener('click',backupForm)
document.querySelector('[data-new=repairs]').addEventListener('click',()=>serviceForm())
id('new-quotation').addEventListener('click',()=>void editQuotation())
id('quotation-search').addEventListener('input',()=>void displayQuotations().catch(error=>notify(errorText(error))))
id('service-search').addEventListener('input',()=>void displayServices().catch(error=>notify(errorText(error))))
bindServiceStatuses()
window.desk.onBackup(showBackupStatus)
window.desk.onOnlineRecords(()=>{
  void showOnlineSyncStatus()
  if (currentPage==='accounts') void displayAccounts().catch(error=>notify(errorText(error)))
  if (currentPage==='register') void loadSalesRegister().catch(error=>notify(errorText(error)))
  if (currentPage==='customers' && !id('customer-directory').hidden) void displayCustomers().catch(error=>notify(errorText(error)))
  if (currentPage==='products' || currentPage==='purchases' || isCounterPage(currentPage)) {
    void api('products').then(records=>{
      products=records
      if (currentPage==='products') displayProducts()
    }).catch(error=>notify(errorText(error)))
  }
})
void window.desk.backupStatus().then(showBackupStatus)

function moveField(event) {
  const current = event.target
  const form = current.form
  if (event.key!=='Enter' || event.isComposing || !form || !current.matches('input:not([type=button]):not([type=submit]),select')) return
  const enabled = field => !field.disabled && !field.readOnly && field.getClientRects().length>0
  const fields = [...form.querySelectorAll('input:not([type=button]):not([type=submit]),select,textarea')].filter(enabled)
  const index = fields.indexOf(current)
  if (index<0) return
  event.preventDefault()
  const target = fields[index + (event.shiftKey?-1:1)] ||
    (!event.shiftKey && [...form.querySelectorAll('[type=submit]')].find(enabled))
  target?.focus()
}
document.addEventListener('keydown',event=>{
  if (event.defaultPrevented || saving) return
  spreadsheetKey(event)
  if (!event.defaultPrevented) moveField(event)
})
window.addEventListener('keydown',event=>{
  if (event.defaultPrevented || saving || event.isComposing) return
  const modal = id('dialog').open
  if (event.key==='F8') {
    const form = modal ? dialogForm : isCounterPage(currentPage) ? saleForm :
      currentPage==='purchases' ? id('purchase-form') : null
    const submit = form?.querySelector('[type=submit]')
    if (submit && !submit.disabled) { event.preventDefault(); form.requestSubmit(submit) }
    return
  }
  if (modal && (event.ctrlKey || event.metaKey) && event.key.toLowerCase()==='p' && id('print-document')) {
    event.preventDefault()
    id('print-document').click()
    return
  }
  if (modal) return
  if (currentPage==='d-bill-entry' && !event.ctrlKey && !event.metaKey && ['F2','F9'].includes(event.key)) {
    event.preventDefault()
    if (event.key==='F2') focusCustomerPhone()
    else id('lookup').focus()
    return
  }
  if (currentPage==='sale' && event.altKey && event.key.toLowerCase()==='p') {
    event.preventDefault()
    saleForm.elements.terms.focus()
    return
  }
  if (event.key==='F1') {event.preventDefault();shortcuts();return}
  if ((event.ctrlKey || event.metaKey) && event.key==='F9') {
    event.preventDefault()
    void page('purchases').then(()=>id('purchase-form').elements.supplier.focus())
    return
  }
  if (currentPage==='purchases' && !id('purchase-form').hidden && event.key==='F9') {
    event.preventDefault()
    const row=document.activeElement?.closest('#purchase-sheet-rows tr') || id('purchase-sheet-rows').lastElementChild
    const search=row?.querySelector('[data-sheet-cell=product]')
    search?.focus()
    search?.select()
    return
  }
  const pages={F2:'sale',F3:'register',F4:'products',F5:'dashboard',F6:'accounts',F7:'staff',F9:'sale',F10:'expenses',F11:'repairs',F12:'quotations'}
  if (pages[event.key]) {
    event.preventDefault()
    void page(pages[event.key]).then(()=>{
      if (event.key==='F9') id('lookup').focus()
    })
  }
})
id('through').value = dateToday()
const today = dateToday()
id('from').value = (Number(today.slice(0, 4)) - (Number(today.slice(5, 7)) < 4 ? 1 : 0)) + '-04-01'
clearBill()
void page(currentPage)
