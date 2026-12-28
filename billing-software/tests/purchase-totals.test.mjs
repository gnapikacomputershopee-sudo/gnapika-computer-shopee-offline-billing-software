import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calculatePurchaseAmounts, summarizePurchase } from '../lib/purchaseTotals.js';

test('inclusive purchase calculation reconciles GST and the gross total to paise', () => {
    assert.deepEqual(calculatePurchaseAmounts(2, 118, 9, 9, 0), {
        gross_amount: 236, taxable_amount: 200, cgst_amount: 18, sgst_amount: 18, igst_amount: 0, total_amount: 236,
    });
    assert.deepEqual(calculatePurchaseAmounts(1, 118, 0, 0, 18), {
        gross_amount: 118, taxable_amount: 100, cgst_amount: 0, sgst_amount: 0, igst_amount: 18, total_amount: 118,
    });
    assert.equal(calculatePurchaseAmounts(3, 0.335, 0, 0, 0).gross_amount, 1.01);
});

test('scanned quantity determines the line and bill totals', () => {
    const item = calculatePurchaseAmounts(3, 118, 9, 9, 0);
    const second = calculatePurchaseAmounts(1, 105, 0, 0, 5);
    assert.deepEqual(summarizePurchase([item, second]), {
        gross_total: 459, taxable_total: 400, cgst_total: 27, sgst_total: 27, igst_total: 5, grand_total: 459,
    });
});
