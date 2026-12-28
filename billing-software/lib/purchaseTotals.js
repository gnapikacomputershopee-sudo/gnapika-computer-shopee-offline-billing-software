function scaled(value, digits) {
    return BigInt(value.toFixed(digits).replace('.', ''));
}

function divideRounded(amount, divisor) {
    return (amount + divisor / 2n) / divisor;
}

export function calculatePurchaseAmounts(quantity, rate, cgstRate, sgstRate, igstRate) {
    const gross = divideRounded(scaled(quantity, 3) * scaled(rate, 4), 100000n);
    const cgst = igstRate ? 0n : scaled(cgstRate, 2);
    const sgst = igstRate ? 0n : scaled(sgstRate, 2);
    const igst = scaled(igstRate, 2);
    const combined = cgst + sgst + igst;
    const tax = divideRounded(gross * combined, 10000n + combined);
    const cgstAmount = cgst ? divideRounded(tax * cgst, combined) : 0n;
    return {
        gross_amount: Number(gross) / 100,
        taxable_amount: Number(gross - tax) / 100,
        cgst_amount: Number(cgstAmount) / 100,
        sgst_amount: Number(igst ? 0n : tax - cgstAmount) / 100,
        igst_amount: Number(igst ? tax : 0n) / 100,
        total_amount: Number(gross) / 100,
    };
}

export function summarizePurchase(items) {
    return Object.fromEntries(Object.entries({
        gross_total: 'gross_amount', taxable_total: 'taxable_amount',
        cgst_total: 'cgst_amount', sgst_total: 'sgst_amount', igst_total: 'igst_amount', grand_total: 'total_amount',
    }).map(([total, field]) => [
        total,
        Number(items.reduce((sum, item) => sum + scaled(item[field], 2), 0n)) / 100,
    ]));
}
