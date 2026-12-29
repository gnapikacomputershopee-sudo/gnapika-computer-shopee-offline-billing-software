'use strict'

function saleLineAmounts(quantity,price,discount,rate,taxMode,priceMode='exclusive') {
  const gross = Math.max(0,quantity*price-discount)
  if (priceMode==='inclusive' && rate>0) {
    const base = Number((BigInt(gross)*10000n + BigInt(10000+rate)/2n) / BigInt(10000+rate))
    const rawGst = Math.max(0, gross - base)
    if (taxMode==='igst') {
      return {taxable:base,cgst:0,sgst:0,igst:rawGst,gst:rawGst}
    }
    const cgst = Math.floor(rawGst / 2)
    const taxable = gross - 2 * cgst
    return {taxable,cgst,sgst:cgst,igst:0,gst:2*cgst}
  }
  const taxable = gross
  const product = BigInt(taxable)*BigInt(rate)
  const cgst = taxMode==='igst' ? 0 : Number((product+10000n)/20000n)
  const igst = taxMode==='igst' ? Number((product+5000n)/10000n) : 0
  return {taxable,cgst,sgst:cgst,igst,gst:2*cgst+igst}
}

if (typeof module!=='undefined') module.exports = {saleLineAmounts}
