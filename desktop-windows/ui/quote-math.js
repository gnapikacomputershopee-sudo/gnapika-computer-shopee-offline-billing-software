'use strict'

function quoteLineAmounts({ quantity,rate,gst,discount,priceMode }) {
  const scale = 10000n
  const units = BigInt(quantity.toFixed(3).replace('.', ''))
  const percentage = BigInt(gst)
  const round = (value, divisor) => (value + divisor/2n)/divisor
  const net = priceMode==='inclusive' ? round(BigInt(rate)*scale,scale+percentage) : BigInt(rate)
  const gross = round(net*units,1000n)
  const discountAmount = round(gross*BigInt(discount),scale)
  const taxable = gross-discountAmount
  const component = round(taxable*percentage,2n*scale)
  return {
    rateExcl:Number(net),
    rateIncl:priceMode==='inclusive' ? rate : Number(round(net*(scale+percentage),scale)),
    discountAmount:Number(discountAmount),taxable:Number(taxable),
    cgst:Number(component),sgst:Number(component),total:Number(taxable+2n*component),
  }
}

if (typeof module!=='undefined') module.exports = { quoteLineAmounts }
