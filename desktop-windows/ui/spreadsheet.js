'use strict'

function spreadsheetKey(event) {
  const cell = event.target
  if (event.isComposing || event.ctrlKey || event.metaKey || !cell.matches?.('[data-sheet-cell]')) return
  const table = cell.closest('table[data-sheet]')
  if (!table) return
  if (event.altKey && event.key==='Enter' && cell.tagName==='TEXTAREA') {
    event.preventDefault()
    cell.setRangeText('\n',cell.selectionStart,cell.selectionEnd,'end')
    cell.dispatchEvent(new Event('input',{bubbles:true}))
    return
  }
  if (event.altKey) return
  const tableRow = cell.closest('tr')
  const editable = row=>[...row.querySelectorAll('[data-sheet-cell]')].filter(control=>!control.disabled && !control.readOnly)
  const rowControls = editable(tableRow)
  let next
  const {key,shiftKey} = event
  if (key==='Tab') {
    const controls = editable(table)
    if (!controls.includes(cell)) return
    next = controls[controls.indexOf(cell)+(shiftKey?-1:1)]
    if (!next) return
  } else if (['Enter','ArrowDown','ArrowUp'].includes(key)) {
    if (shiftKey && key!=='Enter') return
    const forward = key!=='ArrowUp' && !shiftKey
    const row = forward ? tableRow.nextElementSibling : tableRow.previousElementSibling
    const column = cell.dataset.sheetCell
    event.preventDefault()
    if (row) {
      const controls = editable(row)
      next = controls.find(control=>control.dataset.sheetCell===column) || controls[0]
    } else if (key==='Enter' && forward) {
      table.dispatchEvent(new CustomEvent('sheet-end',{detail:{column}}))
    }
  } else if (!shiftKey && ['ArrowRight','ArrowLeft'].includes(key)) {
    if (!rowControls.includes(cell)) return
    const forward = key==='ArrowRight'
    if (cell.selectionStart!==null && (cell.selectionStart!==cell.selectionEnd ||
      (forward ? cell.selectionEnd!==cell.value.length : cell.selectionStart!==0))) return
    next = rowControls[rowControls.indexOf(cell)+(forward?1:-1)]
  }
  if (!next) return
  event.preventDefault()
  next.focus()
  if (next.type!=='number' && typeof next.select==='function') next.select()
}
