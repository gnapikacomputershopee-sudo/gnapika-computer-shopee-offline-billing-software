import finance from '../packages/business-core/finance.cjs';

export function shopDateParts(date = new Date()) {
    const parts = new Intl.DateTimeFormat('en-IN', {
        timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(date);
    return Object.fromEntries(parts.map(({ type, value }) => [type, value]));
}
export function terminalFiscalYear(date) {
    const { year, month } = shopDateParts(date);
    return finance.fiscalSeriesSuffix(year, month);
}
export function priceFromProduct(product) {
    if (product.catalog_details?.price != null) return product.catalog_details.price / 100;
    const descriptionPrice = product.description?.match(/(?:Unit\s*Cost|Cost|Price|MRP|Rate):\s*₹?\s*(\d+(?:\.\d+)?)/i)?.[1];
    return Number(product.price || product.cost_price || descriptionPrice || 0);
}
function scale(value, decimals) {
    return BigInt(value.toFixed(decimals).replace('.', ''));
}
export function calculatePosTotals(items, serviceCharge) {
    // Price has four decimal places and quantity has three. Compute the
    // taxable subtotal at that precision before rounding to paise.
    const precision = 100000n;
    const net = items.reduce((total, item) => {
        const taxable = scale(item.unit_price, 4) * scale(item.quantity, 3) - scale(item.discount, 2) * precision;
        return total + (taxable > 0n ? taxable : 0n);
    }, scale(serviceCharge, 2) * precision);
    const subtotalPaise = (net + precision / 2n) / precision;
    const halfTax = finance.taxComponentPaise(subtotalPaise, 1800, 2);
    return {
        subtotal: Number(subtotalPaise) / 100,
        gst_amount: Number(halfTax * 2n) / 100,
        grand_total: Number(subtotalPaise + halfTax * 2n) / 100,
    };
}

