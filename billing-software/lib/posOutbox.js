import { calculatePosTotals, terminalFiscalYear } from './posInvoice.js';
export const billingQueueChanged = 'gnapika:billing-queue';
const storeName = 'invoices';
const terminalStore = 'terminal';
const receiptsStore = 'receipts';
const registerKey = 'register';
function openDatabase() {
    const open = indexedDB.open('gnapika-billing-outbox', 2);
    open.onupgradeneeded = event => {
        if (event.oldVersion < 1) {
            const store = open.result.createObjectStore(storeName, { keyPath: 'request_id' });
            store.createIndex('shop_staff', ['organization_id', 'staff_id']);
        }
        if (event.oldVersion < 2) {
            open.result.createObjectStore(terminalStore);
            const receipts = open.result.createObjectStore(receiptsStore, { keyPath: 'id' });
            receipts.createIndex('shop_staff', ['organization_id', 'staff_id']);
        }
    };
    return open;
}
const activeSyncs = new Map();
function scopeKey(scope) {
    return [scope.organization_id, scope.staff_id];
}
function withStore(mode, operation, name = storeName) {
    return new Promise((resolve, reject) => {
        const open = openDatabase();
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
            const database = open.result;
            const transaction = database.transaction(name, mode);
            const request = operation(transaction.objectStore(name));
            transaction.oncomplete = () => {
                database.close();
                resolve(request.result);
            };
            transaction.onabort = () => {
                database.close();
                reject(transaction.error || request.error || new Error('Local storage transaction stopped.'));
            };
        };
    });
}
export function getQueuedBills(scope) {
    return withStore('readonly', store => store.index('shop_staff').getAll(IDBKeyRange.only(scopeKey(scope))));
}
export async function queueBill(bill) {
    await withStore('readwrite', store => store.add(bill));
    window.dispatchEvent(new Event(billingQueueChanged));
}
async function sendQueuedBills(scope, retryIssues) {
    const synced = new Map();
    if (!navigator.onLine)
        return synced;
    const bills = (await getQueuedBills(scope)).sort((a, b) => a.issued_at.localeCompare(b.issued_at));
    for (const bill of bills) {
        if (bill.issue && !retryIssues)
            continue;
        const { issue: _issue, ...payload } = bill;
        let response;
        try {
            response = await fetch('/api/billing/create', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                signal: AbortSignal.timeout(5000),
                body: JSON.stringify(payload),
            });
        }
        catch {
            break;
        }
        if (response.status === 401 || response.status === 429 || response.status >= 500)
            break;
        const result = await response.json().catch(() => null);
        if (response.ok && result?.invoice?.id === bill.request_id && result.invoice_number &&
            (!bill.invoice_number || bill.invoice_number === result.invoice_number)) {
            await acknowledge(bill);
            synced.set(bill.request_id, result);
        }
        else if (!response.ok) {
            await markIssue(bill, result?.error || 'The billing server rejected this invoice.');
        }
        else {
            break;
        }
    }
    return synced;
}
export async function syncQueuedBills(scope, retryIssues = false, newBillId) {
    const key = scopeKey(scope).join(':');
    const running = activeSyncs.get(key);
    if (running) {
        const result = await running;
        if (!newBillId || result.has(newBillId))
            return result;
        return syncQueuedBills(scope, retryIssues);
    }
    // The browser lock coordinates tabs. The database still deduplicates across all clients.
    const job = (async () => {
        if (navigator.locks) {
            return await navigator.locks.request('gnapika-billing-' + key, () => sendQueuedBills(scope, retryIssues));
        }
        return sendQueuedBills(scope, retryIssues);
    })();
    activeSyncs.set(key, job);
    try {
        return await job;
    }
    finally {
        activeSyncs.delete(key);
        window.dispatchEvent(new Event(billingQueueChanged));
    }
}
export function getRegister() {
    return withStore('readonly', store => store.get(registerKey), terminalStore);
}
export function updateRegister(update) {
    return registerTransaction([terminalStore], (tx, existing) => {
        if (existing && existing.id !== update.id)
            throw new Error('Close the current register before pairing a different account.');
        const register = { ...update, counters: existing?.counters || {} };
        tx.objectStore(terminalStore).put(register, registerKey);
        return register;
    });
}
export function lockRegister() {
    return registerTransaction([terminalStore], (tx, existing) => {
        if (existing)
            tx.objectStore(terminalStore).put({ ...existing, unlocked: false }, registerKey);
    });
}
export function closeRegister() {
    return registerTransaction([terminalStore], tx => {
        tx.objectStore(terminalStore).delete(registerKey);
    });
}
export function getLocalReceipts(scope) {
    return withStore('readonly', store => store.index('shop_staff').getAll(IDBKeyRange.only(scopeKey(scope))), receiptsStore);
}
function registerTransaction(stores, write) {
    return new Promise((resolve, reject) => {
        const open = openDatabase();
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
            const db = open.result;
            const tx = db.transaction(stores, 'readwrite', { durability: 'strict' });
            const read = tx.objectStore(terminalStore).get(registerKey);
            let result;
            let failure;
            read.onsuccess = () => {
                try {
                    result = write(tx, read.result);
                }
                catch (error) {
                    failure = error;
                    tx.abort();
                }
            };
            tx.oncomplete = () => {
                db.close();
                resolve(result);
            };
            tx.onabort = () => {
                db.close();
                reject(failure || tx.error || new Error('Could not update local register storage.'));
            };
        };
    });
}
export async function issueLocalInvoice(registerId, invoice) {
    const now = new Date();
    const issued_at = now.toISOString();
    const year = terminalFiscalYear(now);
    const id = crypto.randomUUID();
    const totals = calculatePosTotals(invoice.items, invoice.service_charge);
    const amount_paid = Math.min(invoice.amount_paid ?? totals.grand_total, totals.grand_total);
    const receipt = await registerTransaction([terminalStore, storeName, receiptsStore], (tx, register) => {
        if (!register || register.id !== registerId || !register.unlocked) {
            throw new Error('Connect and sign in to unlock this register.');
        }
        const number = (register.counters[year] || 0) + 1;
        if (number > 99999)
            throw new Error('This terminal has used its invoice series for this financial year.');
        const invoice_number = `G${year}/${register.series}/${String(number).padStart(5, '0')}`;
        const scope = { organization_id: register.organization_id, staff_id: register.staff_id };
        const receipt = {
            ...invoice, ...scope, ...totals, id, invoice_number, invoice_date: issued_at,
            amount_paid, balance_due: Math.round((totals.grand_total - amount_paid) * 100) / 100,
            total_grand_amount: totals.grand_total, synced: false,
        };
        const queued = {
            ...invoice, ...scope, request_id: id, issued_at, terminal_id: register.id, invoice_number, amount_paid,
        };
        tx.objectStore(storeName).add(queued);
        tx.objectStore(receiptsStore).add(receipt);
        tx.objectStore(terminalStore).put({ ...register, counters: { ...register.counters, [year]: number } }, registerKey);
        return receipt;
    });
    window.dispatchEvent(new Event(billingQueueChanged));
    if ('serviceWorker' in navigator) {
        void navigator.serviceWorker.getRegistration('/terminal').then(registration => {
            const background = registration;
            return background?.sync?.register('gnapika-upload-invoices');
        }).catch(() => { });
    }
    return receipt;
}
async function acknowledge(bill) {
    await registerTransaction([terminalStore, storeName, receiptsStore], tx => {
        const receipts = tx.objectStore(receiptsStore);
        const read = receipts.get(bill.request_id);
        read.onsuccess = () => {
            if (read.result)
                receipts.put({ ...read.result, synced: true });
        };
        tx.objectStore(storeName).delete(bill.request_id);
    });
}
async function markIssue(bill, issue) {
    await registerTransaction([terminalStore, storeName], tx => {
        const bills = tx.objectStore(storeName);
        const read = bills.get(bill.request_id);
        read.onsuccess = () => {
            if (read.result)
                bills.put({ ...read.result, issue });
        };
    });
}
