export const accounts = {
    CASH: 'Cash in hand', BANK: 'Bank and digital payments', AR: 'Customer receivables',
    AP: 'Supplier payables', SALES: 'Sales', GST_OUT: 'GST on sales', GST_IN: 'GST on purchases',
    PURCHASES: 'Purchases', EXPENSE: 'Operating expenses', CAPITAL: 'Capital and opening balances',
    CLEARING: 'Unclassified payments', COGS: 'Cost of goods sold', INVENTORY: 'Inventory',
};
export function isAccount(value) {
    return Object.prototype.hasOwnProperty.call(accounts, value);
}
export function accountName(code) {
    return isAccount(code) ? accounts[code] : code;
}
export const voucherKinds = ['Journal', 'Receipt', 'Payment', 'Contra'];
