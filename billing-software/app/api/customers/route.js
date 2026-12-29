// app/api/customers/route.ts
import { NextResponse } from 'next/server';
import { supabaseService } from '@/lib/supabase';
import { getCurrentUserContext } from '@/lib/auth';
import { getDesktopBillsByCustomer } from '@/lib/billingRegister';
export const dynamic = 'force-dynamic';

function mergeCustomerInvoices(customers, desktopByCustomer) {
    return (customers || []).map((c) => {
        const desktopBills = desktopByCustomer.get(c.id) || [];
        if (!desktopBills.length) return c;
        const merged = [...(c.invoices || []), ...desktopBills].sort(
            (a, b) => String(b.invoice_date || '').localeCompare(String(a.invoice_date || '')),
        );
        return { ...c, invoices: merged };
    });
}

export async function GET(request) {
    try {
        const context = await getCurrentUserContext();
        if (!context)
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        const { searchParams } = new URL(request.url);
        const query = searchParams.get('query') || searchParams.get('q') || '';
        const phone = searchParams.get('phone') || '';
        const lean = searchParams.get('lean') === '1';
        const paginated = searchParams.get('paginated') === '1';
        const includeServices = searchParams.get('includeServices') === '1';
        const filter = (searchParams.get('filter') || 'ALL').toUpperCase();
        const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1);
        const limit = Math.min(100, Math.max(5, parseInt(searchParams.get('limit') || '25', 10) || 25));
        const term = (query || phone || '').trim();
        // 1. ULTRA-FAST LEAN AUTOCOMPLETE SEARCH (used by LiveCustomerSearch, POS, Quotation, Service Intake)
        if (lean || (term && !paginated)) {
            const custQuery = supabaseService
                .from('customers')
                .select('id, customer_name, phone_number, alt_phone_number, email, address, gstin, created_at')
                .eq('organization_id', context.organization_id);
            if (term) {
                custQuery.or(`customer_name.ilike.%${term}%,phone_number.ilike.%${term}%,alt_phone_number.ilike.%${term}%,gstin.ilike.%${term}%`);
            }
            if (includeServices && term) {
                const [custRes, svcRes] = await Promise.all([
                    custQuery.order('created_at', { ascending: false }).limit(12),
                    supabaseService
                        .from('service_jobs')
                        .select('id, service_ref_number, device_type, company_brand, customers(id, customer_name, phone_number, address)')
                        .eq('organization_id', context.organization_id)
                        .ilike('service_ref_number', `%${term}%`)
                        .limit(5),
                ]);
                const map = new Map();
                for (const c of custRes.data || []) {
                    map.set(c.id, c);
                }
                for (const s of svcRes.data || []) {
                    const c = Array.isArray(s.customers) ? s.customers[0] : s.customers;
                    if (c && c.id && !map.has(c.id)) {
                        map.set(c.id, { ...c, matchedServiceRef: s.service_ref_number });
                    }
                }
                return NextResponse.json(Array.from(map.values()).slice(0, 15));
            }
            const { data: customers, error } = await custQuery
                .order('created_at', { ascending: false })
                .limit(15);
            if (error)
                throw error;
            return NextResponse.json(customers || []);
        }
        // 2. PAGINATED DIRECTORY MODE (used by Customers page)
        if (paginated) {
            const from = (page - 1) * limit;
            const to = from + limit - 1;
            const allCustomersRes = await supabaseService
                .from('customers')
                .select('id, customer_name, phone_number, alt_phone_number, email')
                .eq('organization_id', context.organization_id)
                .limit(1000);
            const desktopByCustomer = await getDesktopBillsByCustomer(context.organization_id, allCustomersRes.data || []);

            // If filtering by DUE / CLEARED we include both website and desktop dues
            if (filter === 'DUE' || filter === 'CLEARED') {
                const [filteredCustomersRes, dueInvsRes] = await Promise.all([
                    (() => {
                        let q = supabaseService
                            .from('customers')
                            .select(`
                *,
                invoices ( id, invoice_number, invoice_date, total_grand_amount, amount_paid, balance_due, payment_method ),
                service_jobs ( count )
              `)
                            .eq('organization_id', context.organization_id);
                        if (term) {
                            q = q.or(`customer_name.ilike.%${term}%,phone_number.ilike.%${term}%,alt_phone_number.ilike.%${term}%,email.ilike.%${term}%,gstin.ilike.%${term}%`);
                        }
                        return q.order('created_at', { ascending: false });
                    })(),
                    supabaseService
                        .from('invoices')
                        .select('customer_id, balance_due')
                        .eq('organization_id', context.organization_id)
                        .gt('balance_due', 0),
                ]);
                const dueIds = new Set((dueInvsRes.data || []).map((i) => i.customer_id));
                for (const [customerId, bills] of desktopByCustomer) {
                    if (bills.some((b) => b.balance_due > 0)) dueIds.add(customerId);
                }
                const merged = mergeCustomerInvoices(filteredCustomersRes.data || [], desktopByCustomer);
                const matched = merged.filter((c) => filter === 'DUE' ? dueIds.has(c.id) : !dueIds.has(c.id));
                const total = matched.length;
                const pageRows = matched.slice(from, to + 1);
                return NextResponse.json({
                    data: pageRows,
                    total,
                    page,
                    limit,
                    totalPages: Math.max(1, Math.ceil(total / limit)),
                });
            }
            // Standard ALL paginated query (server range)
            let dbQuery = supabaseService
                .from('customers')
                .select(`
          *,
          invoices ( id, invoice_number, invoice_date, total_grand_amount, amount_paid, balance_due, payment_method ),
          service_jobs ( count )
        `, { count: 'exact' })
                .eq('organization_id', context.organization_id);
            if (term) {
                dbQuery = dbQuery.or(`customer_name.ilike.%${term}%,phone_number.ilike.%${term}%,alt_phone_number.ilike.%${term}%,email.ilike.%${term}%,gstin.ilike.%${term}%`);
            }
            const { data: customers, count, error } = await dbQuery
                .order('created_at', { ascending: false })
                .range(from, to);
            if (error)
                throw error;
            const total = count || 0;
            return NextResponse.json({
                data: mergeCustomerInvoices(customers || [], desktopByCustomer),
                total,
                page,
                limit,
                totalPages: Math.max(1, Math.ceil(total / limit)),
            });
        }
        // 3. BACKWARD-COMPATIBLE DEFAULT (CRM refresh)
        const { data: customers, error } = await supabaseService
            .from('customers')
            .select(`
        *,
        invoices ( id, invoice_number, invoice_date, total_grand_amount, amount_paid, balance_due ),
        service_jobs ( id, service_ref_number, created_at, status, device_type )
      `)
            .eq('organization_id', context.organization_id)
            .order('created_at', { ascending: false })
            .limit(100);
        if (error)
            throw error;
        const desktopByCustomer = await getDesktopBillsByCustomer(context.organization_id, customers || []);
        return NextResponse.json(mergeCustomerInvoices(customers || [], desktopByCustomer));
    }
    catch (error) {
        return NextResponse.json({ error: error?.message || 'Internal Server Error' }, { status: 500 });
    }
}
export async function POST(request) {
    try {
        const context = await getCurrentUserContext();
        if (!context)
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        const { customer_name, phone_number, alt_phone_number, email, address, gstin } = await request.json();
        if (!customer_name) {
            return NextResponse.json({ error: 'Customer name is required.' }, { status: 400 });
        }
        if (phone_number) {
            const { data: existing } = await supabaseService
                .from('customers')
                .select('*')
                .eq('organization_id', context.organization_id)
                .eq('phone_number', phone_number)
                .maybeSingle();
            if (existing) {
                const { data: updated, error: updateError } = await supabaseService
                    .from('customers')
                    .update({
                    customer_name,
                    alt_phone_number: alt_phone_number || existing.alt_phone_number,
                    email: email || existing.email,
                    address: address || existing.address,
                    gstin: gstin || existing.gstin,
                })
                    .eq('id', existing.id)
                    .select()
                    .single();
                if (updateError)
                    throw updateError;
                return NextResponse.json(updated, { status: 200 });
            }
        }
        const { data: newCustomer, error } = await supabaseService
            .from('customers')
            .insert([
            {
                organization_id: context.organization_id,
                customer_name,
                phone_number: phone_number || null,
                alt_phone_number: alt_phone_number || null,
                email: email || null,
                address: address || null,
                gstin: gstin || null,
            },
        ])
            .select()
            .single();
        if (error) {
            if (error.code === '23505') {
                return NextResponse.json({ error: 'A customer with this phone number already exists in the organization.' }, { status: 409 });
            }
            throw error;
        }
        return NextResponse.json(newCustomer, { status: 201 });
    }
    catch (error) {
        return NextResponse.json({ error: error?.message || 'Internal Server Error' }, { status: 500 });
    }
}
