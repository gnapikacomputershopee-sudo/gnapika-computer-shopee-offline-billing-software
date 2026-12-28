/**
 * Round one non-negative tax component to paise. Pass the total rate and
 * component count when the rate is split equally across components.
 */
function taxComponentPaise(taxablePaise, rateBasisPoints, components = 1) {
  const divisor = 10000n * BigInt(components)
  return (BigInt(taxablePaise) * BigInt(rateBasisPoints) + divisor / 2n) / divisor
}

function fiscalSeriesSuffix(year, month) {
  const start = Number(year) - (Number(month) < 4 ? 1 : 0)
  return String(start).slice(-2) + String(start + 1).slice(-2)
}

module.exports = { taxComponentPaise, fiscalSeriesSuffix }
