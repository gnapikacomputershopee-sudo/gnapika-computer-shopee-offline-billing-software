const groups={
  sales:['Sales','invoices','invoice_items','payments','d_bills'],
  customers:['Customers','customers','customer_addresses','crm_leads','crm_activities','amc_contracts','customer_devices'],
  products:['Products and stock','products','product_barcodes','product_categories','branch_products','inventory_balances',
    'stock_serials','stock_movements','stock_transfers','stock_transfer_items'],
  purchases:['Purchases and suppliers','suppliers','purchase_bills','purchase_receipts','purchase_receipt_items','receipts','payment_records'],
  repairs:['Repairs and requests','directory','service_jobs','service_details','service_history','service_status_history','service_job_parts',
    'customer_service_requests','service_request_messages'],
  quotations:['Quotations','quotations','quotation_details','customer_quotation_requests'],
  staff:['Staff and attendance','staff','user_profiles','staff_attendance'],
  accounts:['Expenses and accounts','expenses','daily_expenses','postings','account_vouchers'],
  shop:['Branches and documents','branches','stored_documents'],
}

const labels={
  invoices:'Sales invoice',invoice_items:'Invoice item',payments:'Website payment',payment_records:'Desktop payment',
  d_bills:'D-Bill',products:'Product',customers:'Customer',customer_addresses:'Customer address',
  crm_leads:'Lead',crm_activities:'CRM activity',amc_contracts:'Maintenance contract',customer_devices:'Customer device',
  product_barcodes:'Barcode',product_categories:'Product category',branch_products:'Branch stock',
  inventory_balances:'Inventory balance',stock_serials:'Serial number',stock_movements:'Stock movement',
  stock_transfers:'Stock transfer',stock_transfer_items:'Transfer item',suppliers:'Supplier',
  purchase_bills:'Purchase bill',purchase_receipts:'Purchase receipt',purchase_receipt_items:'Purchase item',
  receipts:'Stock receipt',directory:'Service or quotation',service_jobs:'Repair job',service_details:'Repair details',
  service_history:'Repair status history',service_status_history:'Repair status history',service_job_parts:'Repair part',
  customer_service_requests:'Service request',service_request_messages:'Service request message',quotations:'Quotation',
  quotation_details:'Quotation details',customer_quotation_requests:'Quotation request',staff:'Staff member',
  user_profiles:'Staff profile',staff_attendance:'Attendance',expenses:'Expense',daily_expenses:'Expense',
  postings:'Ledger posting',account_vouchers:'Account voucher',branches:'Branch',stored_documents:'Document metadata',
}

const localTables=[
  'invoices','d_bills','payment_records','customers','products','stock_serials','stock_movements','suppliers','purchase_bills',
  'receipts','directory','service_details','service_history','quotation_details','staff','staff_attendance','expenses','postings',
]
const skip=new Set(['organization_id','phoneKey','altPhoneKey','emailKey'])
const jsonFields=new Set(['details','data'])
const paiseFields=new Set(['subtotal','tax','total','paid','amount','price','purchaseCost','unit_cost','creditLimit',
  'discount','gst','taxable','unitCost','rateExcl','rateIncl','lineTotal','gstTotal','gross','cgst','sgst','igst','grandTotal','rateAmount','balance','due'])
function isTaxRate(kind,key,path) {
  return path==='catalog_details' && key==='tax' ||
    kind==='products' && key==='tax' ||
    kind==='invoices' && key==='rate' ||
    kind==='quotation_details' && key==='gst' ||
    kind==='purchase_bills' && ['cgst','sgst','igst'].includes(key)
}
const currency=new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'})

function recordGroup(kind,record) {
  if (kind==='directory' && record?.kind==='quotations') return 'quotations'
  if (kind==='payment_records' && !record?.purchase_id) return 'sales'
  return Object.keys(groups).find(key=>groups[key].slice(1).includes(kind)) || 'shop'
}
function recordTitle(kind,row) {
  const value=row.number || row.invoice_number || row.quotation_number || row.service_ref_number || row.receipt_number
    || row.request_number || row.contract_number || row.reference || row.customer_name || row.full_name || row.name
    || row.title || row.reason || row.summary || row.memo || row.serial || row.serial_number || row.barcode_value
    || row.file_name || row.movement_type || row.source_type || row.category || row.status || row.date
  return value && String(value)!==labels[kind] ? String(value) : labels[kind] || 'Record'
}
function recordLabel(key) {
  return key.replace(/([a-z])([A-Z])/g,'$1 $2').replaceAll('_',' ').replace(/^./,char=>char.toUpperCase())
}
function recordFields(kind,row,desktop,path=kind) {
  return Object.entries(row).flatMap(([key,initial])=>{
    if (skip.has(key) || initial==null || initial==='') return []
    let value=initial
    if (typeof value==='string' && jsonFields.has(key) && /^[\[{]/.test(value)) {
      try { value=JSON.parse(value) } catch { /* Plain-text notes can start with a brace. */ }
    }
    if (Array.isArray(value)) value=value.map(entry=>entry && typeof entry==='object' ? recordFields(kind,entry,desktop,key) : entry)
    else if (typeof value==='object') value=recordFields(kind,value,desktop,key)
    else if (typeof value==='number' && ((desktop || path==='catalog_details') && isTaxRate(kind,key,path))) value=value/100+'%'
    else if (typeof value==='number' && ((desktop && (paiseFields.has(key) || ['quotation_details','d_bills'].includes(kind) && key==='rate')) || (path==='catalog_details' && ['price','purchaseCost'].includes(key)))) value=currency.format(value/100)
    return [[recordLabel(key),value]]
  })
}
module.exports={groups,labels,localTables,recordGroup,recordTitle,recordFields}
