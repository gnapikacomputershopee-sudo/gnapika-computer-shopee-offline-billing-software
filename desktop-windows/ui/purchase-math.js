'use strict'

function purchaseLineAmounts(quantity,unitCost,cgst,sgst,igst) {
  const paise = BigInt(quantity)*BigInt(unitCost)
  const component = rate=>(paise*BigInt(rate)+5000n)/10000n
  return {taxable:Number(paise),tax:Number(component(cgst)+component(sgst)+component(igst))}
}

if (typeof module!=='undefined') module.exports = {purchaseLineAmounts}
