const { buildTaxInvoiceHtml } = require('./invoice-template/invoicePrinter.js')
const { buildServiceSlipHtml } = require('./invoice-template/serviceSlipPrinter.js')
const { buildQuotationHtml } = require('./invoice-template/quotationPrinter.js')

function printableInvoiceHtml(invoice,options) {
  const html=buildTaxInvoiceHtml(invoice,options)
  return html.replace('<head>', '<head><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:; base-uri \'none\'">')
}

function desktopInvoiceHtml(invoice) {
  return printableInvoiceHtml({
    invoice_number: invoice.number,
    invoice_date: invoice.issuedAt || invoice.date + 'T00:00:00',
    customer: { customer_name:invoice.customer, address:invoice.address, gstin:invoice.gstin, phone_number:invoice.phone, alt_phone_number:invoice.altPhone, email:invoice.email },
    payment_method:invoice.method, amount_paid:invoice.paid/100, balance_due:invoice.due/100,
    total_grand_amount:invoice.total/100,
    tax_mode:invoice.taxMode,place_of_supply:invoice.supplyState,state_code:invoice.supplyCode,bill_reference:invoice.billReference,
    items:invoice.lines.map(line => ({
      name:[line.description,line.warranty && `${line.warranty.provider} warranty · ${line.warranty.months} mo`].filter(Boolean).join(' · '),
      sku:line.sku,serial_number:line.serials?.join(', ') || line.serial,hsn_code:line.hsn,quantity:line.quantity,
      unit_price:line.price/100,discount:line.discount/100,gst_rate_snapshot:line.rate/100,
      cgst_snapshot:line.cgst===undefined ? undefined : line.cgst/100,
      sgst_snapshot:line.sgst===undefined ? undefined : line.sgst/100,
      igst_snapshot:line.igst===undefined ? undefined : line.igst/100,
    })),
  })
}

function desktopServiceSlipHtml(job) {
  return buildServiceSlipHtml({
    service_ref_number:job.reference,received_date:job.date,status:job.status,
    company_brand:job.brand,model:job.model,device_type:job.deviceType,serial_number:job.serial,
    problem_description:job.details,accessories:job.accessories?.split(/[\r\n,]+/),
    diagnosis:job.serviceType,estimated_cost:job.amount/100,
    customers:{customer_name:job.name,phone_number:job.phone,alt_phone_number:job.altPhone,address:job.address},
  })
}

function desktopQuotationHtml(quotation) {
  if (!quotation.structured) throw new Error('Add item details before printing this earlier quotation.')
  const items = quotation.items
  const totals = field => items.reduce((sum,item)=>sum+item[field],0)/100
  return buildQuotationHtml({
    ...quotation,quotation_number:quotation.reference,quotation_date:quotation.date,
    company_name:quotation.name,company_phone:quotation.phone,
    consignee_name:quotation.consignee.name,consignee_address:quotation.consignee.address,consignee_state:quotation.consignee.state,
    bank_details:{bank_name:quotation.bank_name,account_no:quotation.account_no,branch_ifsc:quotation.branch_ifsc},
    items:items.map(item=>({
      description:item.description,specifications:item.specifications,hsn_sac:item.hsn,quantity:item.quantity,unit:item.unit,
      rate_incl_tax:item.rateIncl/100,rate_excl_tax:item.rateExcl/100,discount_percent:item.discount/100,
      taxable_amount:item.taxable/100,cgst_rate:item.gst/200,sgst_rate:item.gst/200,
      cgst_amount:item.cgst/100,sgst_amount:item.sgst/100,
    })),
    taxable_total:totals('taxable'),total_cgst:totals('cgst'),total_sgst:totals('sgst'),grand_total:quotation.amount/100,
  })
}

function desktopDBillHtml(bill) {
  return printableInvoiceHtml({
    invoice_number:bill.number,
    invoice_date:bill.date+'T00:00:00',
    customer:{customer_name:bill.customer,address:bill.address || '—',phone_number:bill.phone,
      alt_phone_number:bill.altPhone,email:bill.email,gstin:bill.gstin},
    bill_reference:bill.reference,
    total_grand_amount:bill.total/100,
    items:bill.lines.map(line=>({
      name:line.description, serial_number:line.serials?.join(', ') || line.serial, quantity:line.quantity,
      unit_price:line.rate/100, discount:line.discount/100, gst_rate_snapshot:0,
    })),
  },{documentKind:'d-bill'})
}

function websiteInvoiceHtml(record, customer) {
  const snapshot = record?.invoice_snapshot || {}
  const resolvedCustomer = customer || record?.customer || record?.customers || snapshot.customer || {}
  const items = record?.invoice_items?.length ? record.invoice_items : (record?.items || snapshot.items || [])
  return printableInvoiceHtml({
    ...record,
    invoice_number: record?.invoice_number || 'INV-000000',
    invoice_date: record?.invoice_date || snapshot.issued_at || new Date().toISOString(),
    customer: {
      customer_name: resolvedCustomer.customer_name || 'Counter Customer / Walk-in',
      phone_number: resolvedCustomer.phone_number || '-',
      alt_phone_number: resolvedCustomer.alt_phone_number || '',
      email: resolvedCustomer.email || '',
      address: resolvedCustomer.address || 'Vijayawada',
      gstin: resolvedCustomer.gstin || 'NA',
    },
    service_charge: record?.service_charge ?? snapshot.service_charge ?? 0,
    service_charge_description: record?.service_charge_description || snapshot.service_charge_description || 'Service / Labor Charge',
    payment_method: record?.payment_method || snapshot.payment_method || 'Cash',
    amount_paid: record?.amount_paid ?? snapshot.amount_paid,
    balance_due: record?.balance_due ?? snapshot.balance_due,
    total_grand_amount: record?.total_grand_amount ?? record?.grand_total ?? 0,
    items,
  })
}

module.exports = { desktopInvoiceHtml,websiteInvoiceHtml,desktopServiceSlipHtml,desktopQuotationHtml,desktopDBillHtml }
