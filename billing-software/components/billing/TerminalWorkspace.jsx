'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Barcode, ChevronRight, Cloud, CloudOff, LockKeyhole, Plus, Printer, Search, Trash2 } from 'lucide-react';
import { BillingSyncStatus } from './BillingSyncStatus';
import { TaxInvoicePaperView } from './TaxInvoicePaperView';
import { printTaxInvoice } from '@/lib/invoicePrinter';
import { formatCurrency } from '@/lib/formatters';
import { billingQueueChanged, closeRegister, getLocalReceipts, getQueuedBills, getRegister, issueLocalInvoice, lockRegister, syncQueuedBills, updateRegister, } from '@/lib/posOutbox';
import { calculatePosTotals, priceFromProduct } from '@/lib/posInvoice';
import { prepareTerminal } from '@/lib/prepareTerminal';
import styles from './TerminalWorkspace.module.css';
const blankCustomer = { customer_name: '', phone_number: '', gstin: '', address: '' };
const number = (value) => Number(value) || 0;
const matchesAccount = (a, b) => a.organization_id === b.organization_id && a.staff_id === b.staff_id;
function editNumber(event) {
    return Number(event.target.value);
}
export function TerminalWorkspace() {
    const [register, setRegister] = useState();
    const [initializing, setInitializing] = useState(true);
    const [working, setWorking] = useState(false);
    const [online, setOnline] = useState(true);
    const [notice, setNotice] = useState('');
    const [install, setInstall] = useState();
    const [tab, setTab] = useState('sale');
    const [customer, setCustomer] = useState(blankCustomer);
    const [query, setQuery] = useState('');
    const [cart, setCart] = useState([]);
    const [service, setService] = useState('');
    const [serviceDetails, setServiceDetails] = useState('');
    const [method, setMethod] = useState('Cash');
    const [payment, setPayment] = useState('Full');
    const [partial, setPartial] = useState('');
    const [receipts, setReceipts] = useState([]);
    const [preview, setPreview] = useState();
    const [journalQuery, setJournalQuery] = useState('');
    const queryField = useRef(null);
    const customerField = useRef(null);
    const submitButton = useRef(null);
    const dialog = useRef(null);
    const saveLock = useRef(false);
    const currentRegister = useRef();
    currentRegister.current = register;
    useEffect(() => {
        let active = true;
        getRegister().then(data => { if (active)
            setRegister(data); })
            .catch(() => { if (active)
            setNotice('Local storage could not be opened.'); })
            .finally(() => { if (active)
            setInitializing(false); });
        const connection = () => setOnline(navigator.onLine);
        const captureInstall = (event) => {
            event.preventDefault();
            setInstall(event);
        };
        connection();
        window.addEventListener('online', connection);
        window.addEventListener('offline', connection);
        window.addEventListener('beforeinstallprompt', captureInstall);
        if ('serviceWorker' in navigator && window.isSecureContext) {
            void navigator.serviceWorker.register('/terminal-worker.js', { scope: '/terminal' }).catch(() => { });
        }
        return () => {
            active = false;
            window.removeEventListener('online', connection);
            window.removeEventListener('offline', connection);
            window.removeEventListener('beforeinstallprompt', captureInstall);
        };
    }, []);
    const refreshReceipts = useCallback(async () => {
        try {
            const paired = await getRegister();
            setRegister(paired);
            if (!paired?.unlocked) {
                setReceipts([]);
                dialog.current?.close();
                setPreview(undefined);
                return;
            }
            const rows = await getLocalReceipts(paired);
            setReceipts(rows.sort((a, b) => b.invoice_date.localeCompare(a.invoice_date)));
        }
        catch {
            setNotice('Could not refresh local sales.');
        }
    }, []);
    useEffect(() => {
        const refreshOnFocus = () => { if (!document.hidden)
            void refreshReceipts(); };
        const workerUpdated = (event) => {
            if (event.data === 'register-sync-complete')
                window.dispatchEvent(new Event(billingQueueChanged));
        };
        navigator.serviceWorker?.addEventListener('message', workerUpdated);
        window.addEventListener(billingQueueChanged, refreshReceipts);
        document.addEventListener('visibilitychange', refreshOnFocus);
        return () => {
            navigator.serviceWorker?.removeEventListener('message', workerUpdated);
            window.removeEventListener(billingQueueChanged, refreshReceipts);
            document.removeEventListener('visibilitychange', refreshOnFocus);
        };
    }, [refreshReceipts]);
    const activeRegisterId = register?.unlocked ? register.id : null;
    useEffect(() => {
        if (activeRegisterId)
            void refreshReceipts();
    }, [activeRegisterId, refreshReceipts]);
    useEffect(() => {
        const keys = (event) => {
            if (!currentRegister.current?.unlocked || dialog.current?.open)
                return;
            if (event.key === 'F2' || event.key === 'F4') {
                event.preventDefault();
                setTab('sale');
                requestAnimationFrame(() => (event.key === 'F2' ? customerField : queryField).current?.focus());
            }
            if (event.key === 'F8') {
                event.preventDefault();
                submitButton.current?.click();
            }
        };
        window.addEventListener('keydown', keys);
        return () => window.removeEventListener('keydown', keys);
    }, []);
    useEffect(() => {
        if (preview && !dialog.current?.open)
            dialog.current?.showModal();
    }, [preview]);
    async function pair() {
        if (working)
            return;
        setWorking(true);
        setNotice('');
        try {
            const response = await fetch('/api/billing/terminal', { cache: 'no-store', signal: AbortSignal.timeout(10000) });
            const account = await response.json();
            if (!response.ok)
                throw new Error(account.error || 'Sign in to pair the register.');
            let current = await getRegister();
            if (current && !matchesAccount(current, account)) {
                throw new Error('This register is paired with another account. Sign in to that account to sync its bills before switching.');
            }
            if (!current) {
                const paired = await fetch('/api/billing/terminal', {
                    method: 'POST', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ id: crypto.randomUUID() }), signal: AbortSignal.timeout(10000),
                });
                const terminal = await paired.json();
                if (!paired.ok)
                    throw new Error(terminal.error || 'Could not pair the register.');
                current = await updateRegister({
                    ...account, ...terminal, unlocked: false, downloaded_at: new Date().toISOString(),
                });
            }
            await prepareTerminal();
            const updated = await updateRegister({
                ...current, products: account.products, shop: account.shop,
                downloaded_at: new Date().toISOString(), unlocked: true,
            });
            setRegister(updated);
            setNotice('Register ready. Sales can be entered and printed offline.');
            void syncQueuedBills(updated).catch(() => { });
        }
        catch (error) {
            setNotice(error instanceof Error ? error.message : 'Could not prepare the register.');
        }
        finally {
            setWorking(false);
        }
    }
    async function lock() {
        await lockRegister();
        resetSale();
        await refreshReceipts();
    }
    async function unpair() {
        if (!register)
            return;
        if ((await getQueuedBills(register)).length) {
            setNotice('Sync the remaining sales before removing this terminal.');
            return;
        }
        await closeRegister();
        resetSale();
        await refreshReceipts();
    }
    function addProduct(product) {
        setCart(rows => {
            const already = rows.find(row => row.product_id === product.id && !row.serial_number);
            if (already) {
                return rows.map(row => row === already ? { ...row, quantity: row.quantity + 1 } : row);
            }
            return [...rows, {
                    product_id: product.id, name: product.name, sku: product.sku, serial_number: '',
                    quantity: 1, unit_price: priceFromProduct(product), discount: 0,
                }];
        });
        setQuery('');
        queryField.current?.focus();
    }
    function changeItem(index, change) {
        setCart(rows => rows.map((row, i) => i === index ? { ...row, ...change } : row));
    }
    function resetSale() {
        setCustomer(blankCustomer);
        setCart([]);
        setService('');
        setPartial('');
        setServiceDetails('');
        setPayment('Full');
        setMethod('Cash');
        setQuery('');
    }
    const terms = query.trim().toLowerCase();
    const products = register?.products || [];
    const exact = terms && products.find(product => product.sku.toLowerCase() === terms ||
        product.product_barcodes?.some(barcode => barcode.barcode_value.toLowerCase() === terms));
    const results = terms ? products.filter(product => `${product.name} ${product.sku} ${product.product_barcodes?.map(barcode => barcode.barcode_value).join(' ') || ''}`
        .toLowerCase().includes(terms)).slice(0, 8) : [];
    const totals = calculatePosTotals(cart, number(service));
    const paid = payment === 'Credit' ? 0 : payment === 'Part payment'
        ? Math.min(totals.grand_total, number(partial))
        : totals.grand_total;
    async function issue(event) {
        event.preventDefault();
        if (!register || saveLock.current)
            return;
        if (!cart.length && number(service) <= 0) {
            setNotice('Add a product or enter a service charge.');
            queryField.current?.focus();
            return;
        }
        if (!customer.customer_name.trim()) {
            setNotice('Enter the customer name.');
            customerField.current?.focus();
            return;
        }
        if (cart.some(item => item.serial_number?.trim() && item.quantity !== 1)) {
            setNotice('Enter each serialised item on a separate line with quantity 1.');
            return;
        }
        if (cart.length > 200 || totals.grand_total > 9_999_999_999_999) {
            setNotice('This sale exceeds the supported invoice size.');
            return;
        }
        saveLock.current = true;
        setWorking(true);
        setNotice('');
        try {
            const receipt = await issueLocalInvoice(register.id, {
                customer: { ...customer, customer_name: customer.customer_name.trim() },
                items: cart.map(item => ({ ...item, serial_number: item.serial_number?.trim() })),
                service_charge: number(service),
                service_charge_description: serviceDetails.trim() || 'Service charge',
                payment_method: payment === 'Credit' ? 'Due / Credit' : method,
                amount_paid: paid,
            });
            setPreview(receipt);
            resetSale();
            setNotice('Sale saved to this register.');
            void syncQueuedBills(register, false, receipt.id).catch(() => { });
        }
        catch (error) {
            setNotice(error instanceof Error ? error.message : 'This sale could not be saved locally.');
        }
        finally {
            setWorking(false);
            saveLock.current = false;
        }
    }
    const shownReceipts = receipts.filter(receipt => [receipt.invoice_number, receipt.customer.customer_name, ...receipt.items.map(item => item.serial_number)]
        .join(' ').toLowerCase().includes(journalQuery.trim().toLowerCase()));
    const ready = register?.unlocked;
    return (<div className={styles.desk}>
      <header className={styles.masthead}>
        <div className={styles.brand}>
          <span className={styles.emblem} aria-hidden="true">G</span>
          <div><strong>Gnapika Desk</strong><small>{register?.shop || 'Computer Shopee'}</small></div>
        </div>
        <div className={styles.topActions}>
          <span className={online ? styles.connection : styles.offline}>
            {online ? <Cloud size={15}/> : <CloudOff size={15}/>} {online ? 'Online' : 'Offline'}
          </span>
          <a href="/dashboard">Cloud dashboard <ArrowUpRight size={15}/></a>
        </div>
      </header>
      {initializing ? <main className={styles.setup}>Opening register…</main> : !ready ? (<main className={styles.setup}>
          <span className={styles.setupIcon}><LockKeyhole size={24}/></span>
          <h1>{register ? 'Unlock the billing register' : 'Set up your billing register'}</h1>
          <p>Sign in online once on this trusted device to download your product catalogue and reserve an invoice series. The register can then open and print sales without internet.</p>
          <div className={styles.setupActions}>
            <a href="/auth/login?next=/terminal">Staff sign-in <ChevronRight size={15}/></a>
            <button className={styles.primary} type="button" onClick={pair} disabled={!online || working}>
              {working ? 'Preparing register…' : register ? 'Unlock register' : 'Enable offline billing'}
            </button>
          </div>
          {register && online && <button className={styles.textButton} type="button" onClick={() => void unpair().catch(() => setNotice('Could not remove the terminal.'))}>Remove paired register</button>}
          {notice && <p className={styles.notice} role="status">{notice}</p>}
        </main>) : (<>
          <div className={styles.toolbar}>
            <nav aria-label="Register views">
              <button type="button" aria-current={tab === 'sale' ? 'page' : undefined} onClick={() => setTab('sale')}>Sales entry</button>
              <button type="button" aria-current={tab === 'journal' ? 'page' : undefined} onClick={() => setTab('journal')}>Local sales register</button>
            </nav>
            <div className={styles.tools}>
              {install && <button type="button" onClick={() => void install.prompt().then(() => setInstall(undefined))}>Install app</button>}
              <button type="button" onClick={pair} disabled={!online || working}>Refresh catalogue</button>
              <button type="button" onClick={() => void lock().catch(() => setNotice('Could not lock the register.'))}><LockKeyhole size={14}/> Lock</button>
            </div>
          </div>
          <main className={styles.workspace}>
            <BillingSyncStatus scope={register}/>
            {notice && <p role="status" className={styles.notice}>{notice}</p>}
            {tab === 'sale' ? <form onSubmit={issue} className={styles.salesForm}>
              <section className={styles.entry}>
                <div className={styles.sectionHeading}><h1>New sale</h1><span>Series {register.series}</span></div>
                <div className={styles.customerGrid}>
                  <label>Customer <kbd>F2</kbd><input ref={customerField} required maxLength={255} autoComplete="off" placeholder="Walk-in customer" value={customer.customer_name} onChange={event => setCustomer({ ...customer, customer_name: event.target.value })}/></label>
                  <label>Phone<input type="tel" maxLength={50} value={customer.phone_number} onChange={event => setCustomer({ ...customer, phone_number: event.target.value })}/></label>
                  <label>GSTIN<input maxLength={50} value={customer.gstin} onChange={event => setCustomer({ ...customer, gstin: event.target.value.toUpperCase() })}/></label>
                  <label>Billing address<input maxLength={2048} value={customer.address} onChange={event => setCustomer({ ...customer, address: event.target.value })}/></label>
                </div>
                <div className={styles.lookup}>
                  <label htmlFor="product-lookup">Product or barcode <kbd>F4</kbd></label>
                  <div className={styles.lookupInput}><Barcode size={18}/><input id="product-lookup" ref={queryField} value={query} autoComplete="off" placeholder="Scan a barcode or type a product name" onChange={event => setQuery(event.target.value)} onKeyDown={event => {
                    if (event.key === 'Enter') {
                        event.preventDefault();
                        if (exact)
                            addProduct(exact);
                        else if (results.length === 1)
                            addProduct(results[0]);
                    }
                }}/></div>
                  {terms && <div className={styles.results}>
                    {results.map(product => (<button type="button" key={product.id} onClick={() => addProduct(product)}>
                        <span>{product.name}<small>{product.sku}</small></span><span>{formatCurrency(priceFromProduct(product))} <Plus size={14}/></span>
                      </button>))}
                    {!results.length && <p>No matching products in this catalogue.</p>}
                  </div>}
                </div>
                <div className={styles.tableScroll}>
                  <table className={styles.lines}>
                    <thead><tr><th>Product</th><th>Serial number</th><th>Qty</th><th>Rate ₹</th><th>Discount ₹</th><th>Taxable ₹</th><th aria-label="Actions"></th></tr></thead>
                    <tbody>{cart.map((item, index) => <tr key={index}>
                      <td><strong>{item.name}</strong><small>{item.sku}</small></td>
                      <td><input aria-label={`Serial number for line ${index + 1}`} maxLength={120} value={item.serial_number} onChange={event => changeItem(index, { serial_number: event.target.value })}/></td>
                      <td><input aria-label={`Quantity for line ${index + 1}`} type="number" min=".001" max="1000000" step=".001" required value={item.quantity || ''} onChange={event => changeItem(index, { quantity: editNumber(event) })}/></td>
                      <td><input aria-label={`Rate for line ${index + 1}`} type="number" min="0" max="999999.9999" step=".0001" required value={item.unit_price} onChange={event => changeItem(index, { unit_price: editNumber(event) })}/></td>
                      <td><input aria-label={`Discount for line ${index + 1}`} type="number" min="0" max="99999999.99" step=".01" required value={item.discount} onChange={event => changeItem(index, { discount: editNumber(event) })}/></td>
                      <td className={styles.currency}>{formatCurrency(Math.max(0, item.quantity * item.unit_price - item.discount))}</td>
                      <td><button type="button" aria-label={`Remove line ${index + 1}`} className={styles.iconButton} onClick={() => setCart(rows => rows.filter((_, i) => i !== index))}><Trash2 size={15}/></button></td>
                    </tr>)}</tbody>
                  </table>
                </div>
                {cart.length === 0 && <p className={styles.empty}>Scan or select a product to start the bill.</p>}
                <div className={styles.service}>
                  <label>Service description<input maxLength={255} placeholder="Labour, installation or repair" value={serviceDetails} onChange={event => setServiceDetails(event.target.value)}/></label>
                  <label>Service charge ₹<input type="number" min="0" max="99999999.99" step=".01" value={service} onChange={event => setService(event.target.value)}/></label>
                </div>
              </section>
              <aside className={styles.totals}>
                <h2>Payment</h2>
                <dl>
                  <div><dt>Taxable amount</dt><dd>{formatCurrency(totals.subtotal)}</dd></div>
                  <div><dt>GST</dt><dd>{formatCurrency(totals.gst_amount)}</dd></div>
                  <div className={styles.grand}><dt>Invoice total</dt><dd>{formatCurrency(totals.grand_total)}</dd></div>
                </dl>
                <label>Terms<select value={payment} onChange={event => setPayment(event.target.value)}>
                  <option>Full</option><option>Part payment</option><option>Credit</option>
                </select></label>
                {payment !== 'Credit' && <label>Payment method<select value={method} onChange={event => setMethod(event.target.value)}>
                  <option>Cash</option><option>UPI</option><option>Card</option><option>Bank Transfer</option>
                </select></label>}
                {payment === 'Part payment' && <label>Amount received ₹<input type="number" min="0" step=".01" max={totals.grand_total} required value={partial} onChange={event => setPartial(event.target.value)}/></label>}
                <dl className={styles.balance}><div><dt>Balance due</dt><dd>{formatCurrency(totals.grand_total - paid)}</dd></div></dl>
                <button className={styles.primary} ref={submitButton} type="submit" disabled={working}>Save invoice <kbd>F8</kbd></button>
              </aside>
            </form> : <section className={styles.entry}>
              <div className={styles.sectionHeading}><h1>Local sales register</h1><label className={styles.filter}><Search size={15}/><input type="search" aria-label="Search local sales" value={journalQuery} onChange={event => setJournalQuery(event.target.value)} placeholder="Invoice, customer or serial"/></label></div>
              <div className={styles.tableScroll}><table className={styles.lines}>
                <thead><tr><th>Invoice</th><th>Customer</th><th>Date</th><th>Total ₹</th><th>Cloud</th><th>Print</th></tr></thead>
                <tbody>{shownReceipts.map(receipt => <tr key={receipt.id}>
                  <td><button type="button" className={styles.textButton} onClick={() => setPreview(receipt)}>{receipt.invoice_number}</button></td>
                  <td>{receipt.customer.customer_name}</td><td>{new Date(receipt.invoice_date).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })}</td>
                  <td className={styles.currency}>{formatCurrency(receipt.total_grand_amount)}</td><td>{receipt.synced ? 'Synced' : 'Queued'}</td>
                  <td><button type="button" className={styles.iconButton} aria-label={`Print ${receipt.invoice_number}`} onClick={() => printTaxInvoice(receipt)}><Printer size={15}/></button></td>
                </tr>)}</tbody>
              </table></div>
              {!shownReceipts.length && <p className={styles.empty}>No local sales match this view.</p>}
            </section>}
          </main>
          <footer className={styles.statusBar}><span>{register.products.length} products loaded</span><span>Catalogue downloaded {new Date(register.downloaded_at).toLocaleDateString('en-IN')}</span></footer>
        </>)}
      <dialog ref={dialog} className={styles.preview} onClose={() => setPreview(undefined)}>
        {preview && <>
          <header><strong>{preview.invoice_number}</strong><button type="button" className={styles.iconButton} onClick={() => dialog.current?.close()}>Close</button></header>
          <div className={styles.paper}><TaxInvoicePaperView invoice={preview}/></div>
          <footer><button type="button" className={styles.primary} onClick={() => printTaxInvoice(preview)}><Printer size={16}/> Print invoice</button></footer>
        </>}
      </dialog>
    </div>);
}
