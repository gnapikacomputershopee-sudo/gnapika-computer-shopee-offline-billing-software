import { supabaseService } from '@/lib/supabase';

const GENERIC_CUSTOMER_NAMES = ['walk-in', 'walkin', 'walk in', 'counter customer', 'cash customer'];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function normalizePhoneKey(value) {
    if (!value) return '';
    const cleaned = String(value).replace(/[\s().+\-]/g, '').trim();
    if (!cleaned) return '';
    if (cleaned.startsWith('91') && cleaned.length === 12) return cleaned.slice(2);
    if (cleaned.startsWith('0') && cleaned.length === 11) return cleaned.slice(1);
    return cleaned;
}

function normalizeEmailKey(value) {
    return value ? String(value).trim().toLowerCase() : '';
}

function normalizeNameKey(value) {
    return value ? String(value).trim().toLowerCase() : '';
}

function isGenericCustomerName(nameKey) {
    return !nameKey || nameKey.length < 3 || GENERIC_CUSTOMER_NAMES.some((g) => nameKey.includes(g));
}

function buildCustomerMatcher(customers) {
    const byId = new Map();
    const byPhone = new Map();
    const byEmail = new Map();
    const byName = new Map();

    const addUnique = (map, key, customer) => {
        if (!key) return;
        if (!map.has(key)) map.set(key, [customer]);
        else if (!map.get(key).some((c) => c.id === customer.id)) map.get(key).push(customer);
    };

    for (const c of customers || []) {
        if (!c?.id) continue;
        byId.set(c.id, c);
        addUnique(byPhone, normalizePhoneKey(c.phone_number), c);
        addUnique(byPhone, normalizePhoneKey(c.alt_phone_number), c);
        addUnique(byEmail, normalizeEmailKey(c.email), c);
        const nameKey = normalizeNameKey(c.customer_name);
        if (!isGenericCustomerName(nameKey)) addUnique(byName, nameKey, c);
    }

    return function matchCustomer({ customerId, phone, email, name }) {
        if (customerId && byId.has(customerId)) return byId.get(customerId);
        const phoneKey = normalizePhoneKey(phone);
        if (phoneKey) {
            const list = byPhone.get(phoneKey) || [];
            if (list.length === 1) return list[0];
        }
        const emailKey = normalizeEmailKey(email);
        if (emailKey) {
            const list = byEmail.get(emailKey) || [];
            if (list.length === 1) return list[0];
        }
        const nameKey = normalizeNameKey(name);
        if (!isGenericCustomerName(nameKey)) {
            const list = byName.get(nameKey) || [];
            if (list.length === 1) return list[0];
        }
        return null;
    };
}

export function mergeDesktopPayments(desktopPayments = [], webPayments = [], fallbackDate = '') {
    const desktopIds = new Set();
    const merged = [];
    (desktopPayments || []).forEach((dp, index) => {
        const id = dp?.id ? String(dp.id) : `desktop:${index + 1}`;
        if (dp?.id) desktopIds.add(String(dp.id));
        merged.push({
            id,
            payment_date: dp?.date || fallbackDate,
            amount: Number(dp?.amount || 0) / 100,
            payment_method: dp?.method || 'Cash',
            transaction_ref: 'Desktop',
            source: 'desktop',
        });
    });
    for (const wp of webPayments || []) {
        const id = String(wp.id);
        if (desktopIds.has(id)) continue;
        merged.push({
            id,
            payment_date: wp.payment_date || fallbackDate,
            amount: Number(wp.amount_paise || 0) / 100,
            payment_method: wp.payment_method || 'Cash',
            transaction_ref: wp.transaction_ref || 'Website Collection',
            source: 'website',
        });
    }
    return merged.sort((a, b) => String(a.payment_date || '').localeCompare(String(b.payment_date || '')));
}

function unappliedWebPaise(desktopPayments = [], webPayments = []) {
    const desktopIds = new Set((desktopPayments || []).map((p) => (p?.id ? String(p.id) : '')).filter(Boolean));
    let sum = 0;
    for (const wp of webPayments || []) {
        if (!desktopIds.has(String(wp.id))) sum += Number(wp.amount_paise || 0);
    }
    return sum;
}

async function fetchWebPaymentsForDesktop(org, invoiceIds = []) {
    if (!invoiceIds.length) return new Map();
    const { data, error } = await supabaseService
        .from('desktop_bill_payments')
        .select('id, source_id, invoice_id, payment_date, amount_paise, payment_method, transaction_ref')
        .eq('organization_id', org)
        .in('invoice_id', invoiceIds);
    // Gracefully handle DBs where migration 023 hasn't been executed yet.
    if (error) return new Map();
    const map = new Map();
    for (const row of data || []) {
        const key = `${row.source_id}/${row.invoice_id}`;
        if (!map.has(key)) map.set(key, []);
        map.get(key).push(row);
    }
    return map;
}

export async function billingRegister(org, { from = 0, limit = 25, term = '', status = 'ALL', includeItems = true } = {}) {
    let query = supabaseService.from('billing_register')
        .select('id,desktop_source_id,invoice_number,invoice_date,total_grand_amount,amount_paid,balance_due,payment_method,customers', { count: 'exact' })
        .eq('organization_id', org);
    if (status === 'DUE') query = query.gt('balance_due', 0);
    if (status === 'PAID') query = query.lte('balance_due', 0);
    if (term) query = query.ilike('search_text', '%' + term.slice(0, 100).replace(/[\\%_*]/g, '\\$&') + '%');

    const { data, count, error } = await query
        .order('invoice_date', { ascending: false })
        .order('invoice_number', { ascending: false })
        .order('id')
        .order('desktop_source_id')
        .range(from, from + limit - 1);
    if (error) throw error;

    const desktop = data.filter((row) => row.desktop_source_id);
    const website = data.filter((row) => !row.desktop_source_id);
    const counts = new Map();
    if (includeItems && website.length) {
        const { data: items, error: itemsError } = await supabaseService
            .from('invoices')
            .select('id,invoice_items(count)')
            .eq('organization_id', org)
            .in('id', website.map((row) => row.id));
        if (itemsError) throw itemsError;
        for (const item of items) counts.set(item.id, item.invoice_items?.[0]?.count ?? 0);
    }

    let desktopCustomerMatcher = null;
    const desktopMeta = new Map();
    if (desktop.length) {
        const promises = [
            supabaseService
                .from('desktop_synced_invoices')
                .select('invoice_id,source_id,customer_name,invoice')
                .eq('organization_id', org)
                .in('invoice_id', desktop.map((row) => row.id)),
        ];
        const needsCustomerFallback = desktop.some((row) => !row.customers?.id);
        if (needsCustomerFallback) {
            promises.push(
                supabaseService
                    .from('customers')
                    .select('id, customer_name, phone_number, alt_phone_number, email')
                    .eq('organization_id', org)
                    .limit(1000),
            );
        }
        const [linesRes, customersRes] = await Promise.all(promises);
        if (linesRes.error) throw linesRes.error;
        for (const row of linesRes.data || []) {
            const key = `${row.source_id}/${row.invoice_id}`;
            desktopMeta.set(key, row);
            if (includeItems) counts.set(key, row.invoice?.lines?.length ?? 0);
        }
        if (customersRes?.data) {
            desktopCustomerMatcher = buildCustomerMatcher(customersRes.data);
        }
    }

    return {
        data: data.map((invoice) => {
            const source = invoice.desktop_source_id;
            const rowKey = source ? `${source}/${invoice.id}` : invoice.id;
            let customers = invoice.customers;
            if (source && !customers?.id && desktopCustomerMatcher) {
                const meta = desktopMeta.get(rowKey);
                const matched = desktopCustomerMatcher({
                    customerId: meta?.invoice?.customerId,
                    phone: customers?.phone_number || meta?.invoice?.phone,
                    email: customers?.email || meta?.invoice?.email,
                    name: customers?.customer_name || meta?.customer_name,
                });
                if (matched) {
                    customers = {
                        id: matched.id,
                        customer_name: matched.customer_name || customers?.customer_name,
                        phone_number: customers?.phone_number || matched.phone_number,
                        email: customers?.email || matched.email,
                    };
                }
            }
            return {
                ...invoice,
                customers,
                rowKey,
                itemCount: counts.get(rowKey) ?? 0,
                href: source ? `/dashboard/billing/desktop?source=${source}&invoice=${invoice.id}` : `/dashboard/billing/${invoice.id}`,
            };
        }),
        total: count ?? 0,
    };
}

export async function billingRegisterTotals(org) {
    const { data, error } = await supabaseService.rpc('billing_register_totals', { p_org: org }).single();
    if (error) throw error;
    return {
        invoiceCount: Number(data.invoice_count),
        dueCount: Number(data.due_count),
        totalSales: Number(data.billed),
        totalPaid: Number(data.paid),
        totalDue: Number(data.due),
    };
}

export async function desktopBillDetails(org, sourceId, invoiceId) {
    if (!UUID_RE.test(sourceId || '') || !UUID_RE.test(invoiceId || '')) return null;
    const { data: bill, error } = await supabaseService
        .from('desktop_synced_invoices')
        .select('source_id,invoice_id,invoice_number,bill_date,customer_name,total_paise,paid_paise,invoice,payments')
        .eq('organization_id', org)
        .eq('source_id', sourceId)
        .eq('invoice_id', invoiceId)
        .maybeSingle();
    if (error) throw error;
    if (!bill) return null;

    const [webPaymentsMap, customersRes] = await Promise.all([
        fetchWebPaymentsForDesktop(org, [invoiceId]),
        supabaseService
            .from('customers')
            .select('id, customer_name, phone_number, alt_phone_number, email, address, gstin')
            .eq('organization_id', org)
            .limit(1000),
    ]);
    const webPayments = webPaymentsMap.get(`${sourceId}/${invoiceId}`) || [];
    const effectivePaidPaise = Math.min(
        Number(bill.total_paise || 0),
        Number(bill.paid_paise || 0) + unappliedWebPaise(bill.payments, webPayments),
    );
    const duePaise = Math.max(0, Number(bill.total_paise || 0) - effectivePaidPaise);
    const matcher = buildCustomerMatcher(customersRes.data || []);
    const matchedCustomer = matcher({
        customerId: bill.invoice?.customerId,
        phone: bill.invoice?.phone,
        email: bill.invoice?.email,
        name: bill.customer_name,
    });
    const payments = mergeDesktopPayments(bill.payments, webPayments, bill.bill_date);

    return {
        ...bill,
        effective_paid_paise: effectivePaidPaise,
        due_paise: duePaise,
        matched_customer: matchedCustomer,
        merged_payments: payments,
        invoice_record: {
            id: bill.invoice_id,
            desktop_source_id: bill.source_id,
            rowKey: `${bill.source_id}/${bill.invoice_id}`,
            invoice_number: bill.invoice_number,
            invoice_date: bill.bill_date,
            total_grand_amount: Number(bill.total_paise || 0) / 100,
            amount_paid: effectivePaidPaise / 100,
            balance_due: duePaise / 100,
            payment_method: bill.invoice?.method || 'Cash',
            customers: matchedCustomer
                ? {
                    id: matchedCustomer.id,
                    customer_name: matchedCustomer.customer_name,
                    phone_number: matchedCustomer.phone_number || bill.invoice?.phone || null,
                    email: matchedCustomer.email || bill.invoice?.email || null,
                }
                : {
                    id: null,
                    customer_name: bill.customer_name,
                    phone_number: bill.invoice?.phone || null,
                    email: bill.invoice?.email || null,
                },
        },
    };
}

/**
 * Fetches all desktop-synced bills matched to the provided customer list.
 * Returns a Map<customerId, NormalizedInvoice[]>.
 */
export async function getDesktopBillsByCustomer(org, customers = []) {
    const result = new Map();
    if (!customers.length) return result;
    const { data: rows, error } = await supabaseService
        .from('desktop_synced_invoices')
        .select('source_id,invoice_id,invoice_number,bill_date,customer_name,total_paise,paid_paise,invoice,payments')
        .eq('organization_id', org)
        .order('bill_date', { ascending: false });
    if (error || !rows?.length) return result;

    const webPaymentsMap = await fetchWebPaymentsForDesktop(org, rows.map((r) => r.invoice_id));
    const matcher = buildCustomerMatcher(customers);

    for (const row of rows) {
        const matched = matcher({
            customerId: row.invoice?.customerId,
            phone: row.invoice?.phone,
            email: row.invoice?.email,
            name: row.customer_name,
        });
        if (!matched) continue;
        const key = `${row.source_id}/${row.invoice_id}`;
        const webPayments = webPaymentsMap.get(key) || [];
        const effectivePaidPaise = Math.min(
            Number(row.total_paise || 0),
            Number(row.paid_paise || 0) + unappliedWebPaise(row.payments, webPayments),
        );
        const duePaise = Math.max(0, Number(row.total_paise || 0) - effectivePaidPaise);
        const normalized = {
            id: row.invoice_id,
            rowKey: key,
            desktop_source_id: row.source_id,
            invoice_number: row.invoice_number,
            invoice_date: row.bill_date,
            total_grand_amount: Number(row.total_paise || 0) / 100,
            amount_paid: effectivePaidPaise / 100,
            balance_due: duePaise / 100,
            payment_method: row.invoice?.method || 'Cash',
            href: `/dashboard/billing/desktop?source=${row.source_id}&invoice=${row.invoice_id}`,
            customers: {
                id: matched.id,
                customer_name: matched.customer_name,
                phone_number: matched.phone_number || row.invoice?.phone || null,
                email: matched.email || row.invoice?.email || null,
            },
            desktop_lines: row.invoice?.lines || [],
            desktop_payments: mergeDesktopPayments(row.payments, webPayments, row.bill_date),
        };
        if (!result.has(matched.id)) result.set(matched.id, []);
        result.get(matched.id).push(normalized);
    }
    return result;
}
