'use strict'

function mountBillFilter(holderId,onChange,{dueToggle=false,placeholder='Number, name, item or reference'}={}) {
  const filter=element('form',undefined,'bill-filters')
  filter.append(
    field('Search bills','term',{type:'search'}),
    field('From','from',{type:'date'}),
    field('Through','through',{type:'date'}),
  )
  filter.elements.term.placeholder=placeholder
  const clear=element('button','Clear filters')
  clear.type='reset'
  filter.append(clear)
  if (dueToggle) {
    const modes=element('div',undefined,'bill-modes')
    modes.setAttribute('role','group')
    modes.setAttribute('aria-label','Bill status')
    for (const [mode,label] of [['all','All bills'],['due','Due bills']]) {
      const control=button(label,()=>{
        filter.dataset.mode=mode
        for (const choice of modes.children) choice.setAttribute('aria-pressed',String(choice===control))
        onChange()
      })
      control.setAttribute('aria-pressed',String(mode==='all'))
      modes.append(control)
    }
    filter.prepend(modes)
  }
  const message=element('p',undefined,'bill-date-error')
  message.setAttribute('role','alert')
  filter.append(message)
  filter.addEventListener('input',onChange)
  filter.addEventListener('reset',()=>queueMicrotask(onChange))
  filter.addEventListener('submit',event=>{event.preventDefault();onChange()})
  id(holderId).replaceChildren(filter)
}

function filterBills(holderId,records) {
  const form=id(holderId).firstElementChild
  const {term,from,through}=values(form)
  const reversed=from && through && from>through
  form.querySelector('.bill-date-error').textContent=reversed ? 'Choose an end date on or after the start date.' : ''
  if (reversed) return []
  const search=term.trim().toLowerCase()
  return records.filter(bill=>{
    if (from && bill.date<from || through && bill.date>through) return false
    if (form.dataset.mode==='due' && !(bill.due>0)) return false
    return !search || [bill.number,bill.reference,bill.billReference,bill.customer,bill.supplier,bill.itemNames,bill.name]
      .some(value=>value?.toLowerCase().includes(search))
  })
}

let dBills=[]

async function displayDBills() {
  dBills=await api('dBills')
  renderDBills()
}

function renderDBills() {
  rows('d-bill-rows',filterBills('d-bill-filter',dBills),bill=>[
    documentLink(bill.id,'d-bill',bill.number,'D-Bill'),bill.date,customerLink(bill.customer,bill.customerId),bill.reference,money(bill.total),
    button('View / print',()=>void viewPaper(bill.id,'d-bill',bill.number,'D-Bill').catch(error=>notify(errorText(error)))),
  ],6,dBills.length ? 'No matching D-Bills.' : 'No saved D-Bills yet.')
}

function bindDBill() {
  mountBillFilter('d-bill-filter',renderDBills,{placeholder:'D-Bill number, customer, item or reference'})
  id('new-d-bill').addEventListener('click',()=>void page('d-bill-entry'))
}
