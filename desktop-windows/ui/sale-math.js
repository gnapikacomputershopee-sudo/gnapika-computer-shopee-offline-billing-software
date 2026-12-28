'use strict'

function saleLineAmounts(quantity,price,discount,rate,taxMode) {
  const taxable = Math.max(0,quantity*price-discount)
  const product = BigInt(taxable)*BigInt(rate)
  const cgst = taxMode==='igst' ? 0 : Number((product+10000n)/20000n)
  const igst = taxMode==='igst' ? Number((product+5000n)/10000n) : 0
  return {taxable,cgst,sgst:cgst,igst,gst:2*cgst+igst}
}

if (typeof module!=='undefined') module.exports = {saleLineAmounts}
