'use strict'

let purchaseRequestId
let purchaseSuppliers=[]

async function refreshPurchaseSheet() {
  purchaseSuppliers=await api('suppliers')
  if (!id('purchase-sheet-rows').rows.length) resetPurchaseSheet()
}

function bindPurchaseOrganization(form) {
  const {supplier,supplierId,gstin,phone,address}=form.elements
  const options=id('purchase-organizations')
  let matches=[]
  let active=-1

  function close() {
    options.hidden=true
    matches=[]
    active=-1
    supplier.setAttribute('aria-expanded','false')
    supplier.removeAttribute('aria-activedescendant')
  }

  function choose(item) {
    supplierId.value=item.id
    supplier.value=item.name
    for (const control of [gstin,phone,address]) control.value=item[control.name]
    close()
    form.elements.reference.focus()
  }

  function show() {
    close()
    if (supplierId.value || !supplier.value.trim()) return
    matches=filterOrganizations(purchaseSuppliers,supplier.value).slice(0,8)
    options.replaceChildren(...matches.map((item,index)=>{
      const option=button([item.name,item.gstin,item.phone].filter(Boolean).join(' · '),()=>choose(item))
      option.id='purchase-organization-option-'+index
      option.tabIndex=-1
      option.setAttribute('role','option')
      option.setAttribute('aria-selected','false')
      option.addEventListener('mousedown',event=>event.preventDefault())
      return option
    }))
    options.hidden=!matches.length
    supplier.setAttribute('aria-expanded',String(!!matches.length))
  }

  supplier.addEventListener('input',()=>{
    const previous=purchaseSuppliers.find(item=>item.id===supplierId.value)
    if (previous && supplier.value.trim()!==previous.name) {
      for (const control of [gstin,phone,address]) {
        if (control.value===previous[control.name]) control.value=''
      }
      supplierId.value=''
    }
    show()
  })
  supplier.addEventListener('focus',show)
  supplier.addEventListener('blur',close)
  form.addEventListener('reset',close)
  supplier.addEventListener('keydown',event=>{
    if (event.isComposing || options.hidden) return
    if (event.key==='ArrowDown' || event.key==='ArrowUp') {
      event.preventDefault()
      const down=event.key==='ArrowDown'
      active=active<0 ? (down ? 0 : matches.length-1) : (active+(down ? 1 : -1)+matches.length)%matches.length
      for (const [index,option] of [...options.children].entries()) {
        option.setAttribute('aria-selected',String(index===active))
      }
      supplier.setAttribute('aria-activedescendant',options.children[active].id)
    } else if (event.key==='Enter') {
      const term=supplier.value.trim().toLowerCase()
      const exact=matches.filter(item=>[item.name,item.gstin,item.phone].some(value=>value.toLowerCase()===term))
      const match=matches[active] ?? (exact.length===1 ? exact[0] : undefined)
      if (match) {
        event.preventDefault()
        choose(match)
      }
    } else if (event.key==='Escape') {
      event.preventDefault()
      close()
    }
  })
}

function purchaseCell(key,label,index,options={}) {
  const control=element(options.multiline?'textarea':'input')
  if (!options.multiline) control.type=options.type || 'text'
  control.dataset.sheetCell=key
  control.setAttribute('aria-label',label+' on purchase row '+index)
  control.value=options.value ?? ''
  for (const property of ['min','max','step','maxLength']) {
    if (options[property]!==undefined) control[property]=options[property]
  }
  return control
}

const purchaseControl = (row,key) => row.querySelector('[data-sheet-cell="'+key+'"]')

function purchaseMatches(value) {
  const term=value.trim().toLowerCase()
  if (!term) return {exact:[],suggestions:[]}
  const codes=[]
  const names=[]
  const partial=[]
  for (const product of products) {
    const fields=[product.sku,product.barcode,product.name].map(value=>value?.toLowerCase() || '')
    if (fields.slice(0,2).includes(term)) codes.push(product)
    else if (fields[2]===term) names.push(product)
    else if (partial.length<8 && fields.some(value=>value.includes(term))) partial.push(product)
  }
  return {exact:codes.length ? codes : names,suggestions:[...codes,...names,...partial].slice(0,8)}
}

function setPurchaseProduct(row,product) {
  const search=purchaseControl(row,'product')
  const hsn=purchaseControl(row,'hsn')
  const rate=purchaseControl(row,'unitCost')
  const info=row.querySelector('.purchase-product-info')
  if (product) {
    search.value=product.name
    row.dataset.productId=product.id
    delete row.dataset.newProduct
    hsn.value=product.hsn || ''
    hsn.readOnly=!!product.hsn
    const half=Math.floor(product.tax/2)
    purchaseControl(row,'cgst').value=half/100
    purchaseControl(row,'sgst').value=(product.tax-half)/100
    purchaseControl(row,'igst').value=0
    const saleRateControl = purchaseControl(row,'saleRate')
    if (saleRateControl) {
      saleRateControl.value = product.price != null ? product.price/100 : ''
      saleRateControl.placeholder = 'Optional'
    }
    info.textContent=product.sku
    info.title=product.sku
    hsn.placeholder=product.hsn ? '' : 'HSN'
  } else {
    row.dataset.newProduct='true'
    const saleRateControl = purchaseControl(row,'saleRate')
    if (saleRateControl) saleRateControl.placeholder = 'Optional'
    info.textContent='New product · Enter rate, HSN and GST'
    info.removeAttribute('title')
    hsn.placeholder='Required'
  }
  rate.placeholder='Required'
  refreshPurchaseTotals()
}

function resolvePurchaseProduct(row,allowNewWithMatches=false) {
  const search=purchaseControl(row,'product')
  if (row.dataset.productId || row.dataset.newProduct) return true
  if (!search.value.trim()) return false
  const {exact,suggestions}=purchaseMatches(search.value)
  if (exact.length===1) setPurchaseProduct(row,exact[0])
  else if (!exact.length && (allowNewWithMatches || !suggestions.length)) setPurchaseProduct(row)
  else return false
  return true
}

function bindPurchaseSearch(row,search,results,serials) {
  let matches=[]
  let active=-1
  results.id='purchase-matches-'+crypto.randomUUID()
  results.setAttribute('role','listbox')
  search.setAttribute('role','combobox')
  search.setAttribute('aria-autocomplete','list')
  search.setAttribute('aria-controls',results.id)
  search.setAttribute('aria-expanded','false')
  search.autocomplete='off'
  search.placeholder='Name, item code or barcode'
  results.hidden=true

  function closeMatches() {
    matches=[]
    active=-1
    results.hidden=true
    search.setAttribute('aria-expanded','false')
    search.removeAttribute('aria-activedescendant')
  }

  function selectProduct(product) {
    setPurchaseProduct(row,product)
    closeMatches()
    serials.focus()
  }

  function showMatches() {
    closeMatches()
    if (!search.value.trim() || row.dataset.productId || row.dataset.newProduct) return
    const {exact,suggestions}=purchaseMatches(search.value)
    matches=suggestions.map(product=>({product,label:[product.name,product.sku].join(' · ')}))
    if (!exact.length) matches.push({label:'Add “'+search.value.trim()+'” to this bill'})
    const options=matches.map(({product,label},position)=>{
      const option=button(label,()=>selectProduct(product),product ? undefined : 'purchase-new-item')
      option.id=results.id+'-'+position
      option.tabIndex=-1
      option.setAttribute('role','option')
      option.setAttribute('aria-selected','false')
      option.addEventListener('mousedown',event=>event.preventDefault())
      return option
    })
    results.replaceChildren(...options)
    row.querySelector('.purchase-product-info').textContent=exact.length>1 ? 'Choose the matching item code' : ''
    results.hidden=!options.length
    search.setAttribute('aria-expanded',String(!!options.length))
  }

  search.addEventListener('input',()=>{
    if (row.dataset.productId) {
      for (const key of ['hsn','cgst','sgst','igst']) purchaseControl(row,key).value=key==='hsn' ? '' : 0
    }
    delete row.dataset.productId
    delete row.dataset.newProduct
    purchaseControl(row,'hsn').readOnly=false
    purchaseControl(row,'hsn').placeholder=''
    purchaseControl(row,'unitCost').placeholder=''
    const info=row.querySelector('.purchase-product-info')
    info.textContent=''
    info.removeAttribute('title')
    showMatches()
  })
  search.addEventListener('focus',showMatches)
  search.addEventListener('blur',()=>{
    resolvePurchaseProduct(row)
    closeMatches()
  })
  search.addEventListener('keydown',event=>{
    if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return
    if (event.key==='Enter' && search.value.trim()) {
      event.preventDefault()
      if (active>=0) selectProduct(matches[active].product)
      else if (resolvePurchaseProduct(row,true)) {
        closeMatches()
        serials.focus()
      } else showMatches()
    } else if ((event.key==='ArrowDown' || event.key==='ArrowUp') && matches.length) {
      event.preventDefault()
      active=active<0 ? (event.key==='ArrowDown' ? 0 : matches.length-1)
        : (active+(event.key==='ArrowDown' ? 1 : -1)+matches.length)%matches.length
      for (const [index,option] of [...results.children].entries()) {
        option.setAttribute('aria-selected',String(index===active))
      }
      search.setAttribute('aria-activedescendant',results.children[active].id)
    } else if (event.key==='Escape' && !results.hidden) {
      event.preventDefault()
      closeMatches()
    } else if (event.key==='Tab') resolvePurchaseProduct(row)
  })
}

function purchaseSerials(value) {
  return value.split(/[\r\n]+/).map(value=>value.trim()).filter(Boolean)
}

function updatePurchaseQuantity(row) {
  const serials=purchaseControl(row,'serials')
  const quantity=purchaseControl(row,'quantity')
  const count=purchaseSerials(serials.value).length
  if (count && !quantity.readOnly) row.dataset.manualQuantity=quantity.value
  if (!count && quantity.readOnly) quantity.value=row.dataset.manualQuantity ?? '1'
  if (count) quantity.value=count
  quantity.readOnly=!!count
  const lines=Math.min(5,serials.value.split('\n').length)
  serials.style.height=(31+(lines-1)*20)+'px'
}

function appendPurchaseRow(focusColumn) {
  const body=id('purchase-sheet-rows')
  if (body.rows.length>=100) {
    notify('A purchase can contain up to 100 rows.')
    return
  }
  const index=body.rows.length+1
  const row=body.insertRow()
  row.insertCell().append(element('span',String(index),'counter-row-number'))
  const search=purchaseCell('product','Find product',index,{maxLength:150})
  const results=element('div',undefined,'purchase-matches')
  const info=element('small',undefined,'purchase-product-info counter-item-meta')
  row.insertCell().append(search,results,info)
  const serials=purchaseCell('serials','Serial numbers',index,{multiline:true,maxLength:220000})
  serials.placeholder='Scan or type · Enter for next'
  serials.setAttribute('wrap','off')
  serials.spellcheck=false
  serials.addEventListener('keydown',event=>{
    if (event.key==='Enter' && !event.isComposing && !event.ctrlKey && !event.metaKey) {
      event.preventDefault()
      serials.setRangeText('\n',serials.selectionStart,serials.selectionEnd,'end')
      serials.dispatchEvent(new Event('input',{bubbles:true}))
    } else if (['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(event.key)) {
      event.stopPropagation()
    }
  })
  bindPurchaseSearch(row,search,results,serials)
  const fraction={type:'number',min:0,max:100,step:.01,value:0}
  const fields=[
    serials,purchaseCell('quantity','Quantity',index,{type:'number',min:1,max:10000,step:1,value:1}),
    purchaseCell('unitCost','Purchase rate',index,{type:'number',min:0,max:1000000,step:.01}),
    purchaseCell('saleRate','Sale rate',index,{type:'number',min:0,max:1000000,step:.01}),
    purchaseCell('hsn','HSN',index,{maxLength:8}),
    purchaseCell('cgst','CGST percent',index,fraction),purchaseCell('sgst','SGST percent',index,fraction),
    purchaseCell('igst','IGST percent',index,fraction),
  ]
  for (const control of fields) row.insertCell().append(control)
  row.insertCell().append(element('output','—','numeric'))
  const remove=button('×',()=>{
    row.remove()
    if (!body.rows.length) appendPurchaseRow()
    for (const [position,item] of [...body.rows].entries()) {
      const number=position+1
      item.cells[0].firstElementChild.textContent=number
      for (const control of item.querySelectorAll('[aria-label]')) {
        control.setAttribute('aria-label',control.getAttribute('aria-label').replace(/\d+$/,String(number)))
      }
    }
    refreshPurchaseTotals()
  },'quiet')
  remove.setAttribute('aria-label','Remove purchase row '+index)
  row.insertCell().append(remove)
  if (focusColumn) (fields.find(control=>control.dataset.sheetCell===focusColumn) || search).focus()
}

function purchaseRow(row) {
  const raw=Object.fromEntries([...row.querySelectorAll('[data-sheet-cell]')].map(control=>[control.dataset.sheetCell,control.value.trim()]))
  if (!raw.product && !raw.hsn && !raw.unitCost && !raw.saleRate && !raw.serials &&
      raw.quantity==='1' && raw.cgst==='0' && raw.sgst==='0' && raw.igst==='0') return undefined
  const serials=purchaseSerials(raw.serials)
  return {
    productId:row.dataset.productId,newProduct:row.dataset.newProduct==='true',name:raw.product,hsn:raw.hsn,
    quantity:serials.length || Number(raw.quantity),
    unitCost:raw.unitCost==='' ? undefined : minor(raw.unitCost),
    saleRate:raw.saleRate==='' ? undefined : minor(raw.saleRate),
    cgst:minor(raw.cgst),sgst:minor(raw.sgst),igst:minor(raw.igst),serials,
  }
}

function purchaseLineError(line) {
  if (!line.name) return ['product','Enter a product name.']
  if (!line.productId && !line.newProduct) return ['product','Select a matching product or press Enter to accept a new name.']
  if ((line.newProduct || line.hsn) && !/^\d{4,8}$/.test(line.hsn)) return ['hsn','Enter an HSN code with 4 to 8 digits.']
  if (!Number.isSafeInteger(line.quantity) || line.quantity<1 || line.quantity>10000) {
    return [line.serials.length ? 'serials' : 'quantity','Enter a quantity between 1 and 10,000.']
  }
  if (!Number.isSafeInteger(line.unitCost) || line.unitCost<0 || line.unitCost>100000000) {
    return ['unitCost','Enter a valid purchase rate.']
  }
  if (line.saleRate!==undefined && (!Number.isSafeInteger(line.saleRate) || line.saleRate<0 || line.saleRate>100000000)) {
    return ['saleRate','Enter a valid sale rate.']
  }
  if ([line.cgst,line.sgst,line.igst].some(rate=>!Number.isSafeInteger(rate) || rate<0) ||
    (line.igst && (line.cgst || line.sgst)) || line.cgst+line.sgst+line.igst>10000) {
    return ['cgst','Use either CGST and SGST or IGST, up to 100% total.']
  }
  if (line.serials.some(serial=>serial.length>100)) return ['serials','Use at most 100 characters per serial number.']
}

function refreshPurchaseTotals() {
  let taxable=0
  let tax=0
  let units=0
  let count=0
  for (const row of id('purchase-sheet-rows').rows) {
    const line=purchaseRow(row)
    const output = row.querySelector('output')
    output.textContent='—'
    if (!line) continue
    const validQty = Number.isSafeInteger(line.quantity) && line.quantity>0 && line.quantity<=10000
    const validCost = Number.isSafeInteger(line.unitCost) && line.unitCost>=0 && line.unitCost<=100000000
    const validTax = [line.cgst,line.sgst,line.igst].every(rate=>Number.isSafeInteger(rate) && rate>=0) &&
      !(line.igst && (line.cgst || line.sgst)) && line.cgst+line.sgst+line.igst<=10000
    units+=validQty ? line.quantity : 0
    count++
    if (!validQty || !validCost || !validTax) continue
    const amounts=purchaseLineAmounts(line.quantity,line.unitCost,line.cgst,line.sgst,line.igst)
    taxable+=amounts.taxable
    tax+=amounts.tax
    output.textContent=money(amounts.taxable+amounts.tax)
    const err = purchaseLineError(line)
    output.title = err ? err[1] : ''
  }
  const total=taxable+tax
  const paid=id('purchase-form').elements.paid
  paid.max=(total/100).toFixed(2)
  id('purchase-units').textContent=count+' / '+units
  id('purchase-taxable').textContent=money(taxable)
  id('purchase-tax').textContent=money(tax)
  id('purchase-total').textContent=money(total)
  id('purchase-due').textContent=money(Math.max(0,total-minor(paid.value)))
}

function resetPurchaseSheet() {
  const form=id('purchase-form')
  form.reset()
  form.elements.supplierId.value=''
  form.elements.date.value=dateToday()
  purchaseRequestId=undefined
  id('purchase-sheet-rows').replaceChildren()
  appendPurchaseRow()
  refreshPurchaseTotals()
}

function setUpPurchaseSheet() {
  const form=id('purchase-form')
  const body=id('purchase-sheet-rows')
  const table=body.closest('table')
  let rowValidation
  bindPurchaseOrganization(form)
  form.addEventListener('reset',()=>{
    if (rowValidation?.text===id('notice').textContent) notify('')
    rowValidation=undefined
  })
  form.elements.paid.addEventListener('input',refreshPurchaseTotals)
  body.addEventListener('input',event=>{
    if (event.target.dataset.sheetCell==='serials') updatePurchaseQuantity(event.target.closest('tr'))
    if (rowValidation?.control===event.target) {
      if (rowValidation.text===id('notice').textContent) notify('')
      rowValidation=undefined
    }
    refreshPurchaseTotals()
  })
  table.addEventListener('keydown',event=>{
    const cell=event.target
    if (event.defaultPrevented || event.key!=='Enter' || event.isComposing || event.altKey || event.ctrlKey ||
      event.metaKey || event.shiftKey || !cell.matches('[data-sheet-cell]:not([data-sheet-cell=product]):not(textarea)')) return
    const row=cell.closest('tr')
    const fields=[...row.querySelectorAll('[data-sheet-cell]:not([readonly])')]
    const next=fields[fields.indexOf(cell)+1]
    event.preventDefault()
    if (next) next.focus()
    else if (row.nextElementSibling) purchaseControl(row.nextElementSibling,'product').focus()
    else if (purchaseRow(row)) appendPurchaseRow('product')
  })
  table.addEventListener('sheet-end',event=>{
    if (purchaseRow(body.lastElementChild)) appendPurchaseRow(event.detail.column)
  })
  id('purchase-add-row').addEventListener('click',()=>appendPurchaseRow('product'))
  id('purchase-clear').addEventListener('click',()=>{
    const hasBill=form.elements.reference.value || form.elements.supplier.value || [...body.rows].some(purchaseRow)
    if (hasBill && !window.confirm('Clear the unsaved purchase bill?')) return
    resetPurchaseSheet()
    form.elements.supplier.focus()
  })
  form.addEventListener('submit',async event=>{
    event.preventDefault()
    if (saving) return
    for (const row of body.rows) resolvePurchaseProduct(row)
    const entries=[...body.rows].map(row=>({row,line:purchaseRow(row)})).filter(entry=>entry.line)
    if (!entries.length) {
      notify('Add a product to the purchase bill.')
      body.querySelector('[data-sheet-cell=product]')?.focus()
      return
    }
    const seen=new Set()
    for (const {row,line} of entries) {
      let error=purchaseLineError(line)
      if (!error) {
        for (const serial of line.serials) {
          const key=serial.toUpperCase()
          if (seen.has(key)) { error=['serials','Serial number '+serial+' is entered more than once.']; break }
          seen.add(key)
        }
        if (seen.size>2000) error=['serials','A purchase bill can contain up to 2,000 serial numbers.']
      }
      if (error) {
        const [field,message]=error
        rowValidation={control:purchaseControl(row,field),text:'Purchase row '+(row.sectionRowIndex+1)+' · '+message}
        notify(rowValidation.text)
        rowValidation.control.focus()
        return
      }
    }
    saving=true
    id('save-purchase').disabled=true
    try {
      purchaseRequestId ||= crypto.randomUUID()
      const input=values(form)
      const bill=await api('savePurchase',{...input,requestId:purchaseRequestId,paid:minor(input.paid),lines:entries.map(entry=>entry.line)})
      resetPurchaseSheet()
      const savedMessage='Saved supplier invoice '+bill.reference+'.'
      notify(savedMessage)
      if (currentPage==='purchases') {
        form.elements.supplier.focus()
        void api('products').then(items=>{
          products=items
          if (currentPage==='purchases') return refreshPurchaseSheet()
        }).catch(error=>notify(savedMessage+' '+errorText(error)))
      }
    } catch (error) {
      notify(errorText(error))
    } finally {
      id('save-purchase').disabled=false
      saving=false
    }
  })
  resetPurchaseSheet()
}
