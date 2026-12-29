import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getCurrentUserContext, hasPermission } from '@/lib/auth';
import { supabaseService } from '@/lib/supabase';
import { desktopBillDetails } from '@/lib/billingRegister';
import { DesktopBillDetailsView } from '@/components/billing/DesktopBillDetailsView';

const path = '/dashboard/billing/desktop';
const pageSize = 25;
const currency = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const money = (paise) => currency.format(Number(paise) / 100);
const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const summary = 'source_id,invoice_id,invoice_number,bill_date,customer_name,total_paise,paid_paise';

export default async function DesktopBills({ searchParams }) {
    const context = await getCurrentUserContext();
    if (!context) redirect('/auth/login');
    if (!context.isOwner && !hasPermission(context.permissions, 'billing')) redirect('/dashboard');
    const { q, p, invoice, source } = await searchParams;
    const term = typeof q === 'string' ? q.trim().slice(0, 100) : '';
    const page = typeof p === 'string' && /^\d{1,6}$/.test(p) ? Math.max(1, Number(p)) : 1;
    const listing = (n) => path + '?' + new URLSearchParams({ q: term, p: String(n) });
    const showDetail = typeof invoice === 'string' && typeof source === 'string' && uuid.test(invoice) && uuid.test(source);

    if (showDetail) {
        let detail = null;
        let loadError = null;
        try {
            detail = await desktopBillDetails(context.organization_id, source, invoice);
        } catch (error) {
            loadError = error;
        }
        return (
            <section className="mx-auto max-w-[1320px] space-y-5 p-4 sm:p-6">
                <Link href={listing(page)} className="text-sm underline">
                    Back to desktop bills
                </Link>
                <h1 className="text-2xl font-semibold">{detail ? detail.invoice_number : 'Desktop bills and payments'}</h1>
                {loadError ? (
                    <p role="alert">Desktop records are temporarily unavailable.</p>
                ) : detail ? (
                    <DesktopBillDetailsView detail={detail} />
                ) : (
                    <p>Bill not found.</p>
                )}
            </section>
        );
    }

    const offset = (page - 1) * pageSize;
    let query = supabaseService
        .from('desktop_synced_invoices')
        .select(summary)
        .eq('organization_id', context.organization_id)
        .order('bill_date', { ascending: false })
        .order('invoice_id')
        .order('source_id');
    if (term) query = query.ilike('search_text', '%' + term.replace(/[\\%_*]/g, '\\$&') + '%');
    const result = await query.range(offset, offset + pageSize);

    // Fold in unapplied website payments when migration 023 is available.
    const rows = result.data || [];
    const webPaidMap = new Map();
    if (rows.length) {
        const { data: webPays } = await supabaseService
            .from('desktop_bill_payments')
            .select('id, source_id, invoice_id, amount_paise')
            .eq('organization_id', context.organization_id)
            .in('invoice_id', rows.map((r) => r.invoice_id));
        if (webPays?.length) {
            const { data: withPayments } = await supabaseService
                .from('desktop_synced_invoices')
                .select('source_id, invoice_id, payments')
                .eq('organization_id', context.organization_id)
                .in('invoice_id', rows.map((r) => r.invoice_id));
            const appliedIds = new Map();
            for (const row of withPayments || []) {
                appliedIds.set(
                    `${row.source_id}/${row.invoice_id}`,
                    new Set((row.payments || []).map((pay) => (pay?.id ? String(pay.id) : '')).filter(Boolean)),
                );
            }
            for (const wp of webPays) {
                const key = `${wp.source_id}/${wp.invoice_id}`;
                if (appliedIds.get(key)?.has(String(wp.id))) continue;
                webPaidMap.set(key, (webPaidMap.get(key) || 0) + Number(wp.amount_paise || 0));
            }
        }
    }

    return (
        <section className="mx-auto max-w-6xl space-y-5 p-4 sm:p-8">
            <Link href="/dashboard/billing" className="text-sm underline">
                Back to all bills
            </Link>
            <h1 className="text-2xl font-semibold">Desktop bills and payments</h1>
            {result.error ? (
                <p role="alert">Desktop records are temporarily unavailable.</p>
            ) : (
                <>
                    <form className="flex max-w-lg gap-2">
                        <input
                            name="q"
                            type="search"
                            aria-label="Search desktop bills"
                            maxLength={100}
                            defaultValue={term}
                            placeholder="Bill number, customer or phone"
                            className="min-w-0 flex-1 rounded-md border bg-background px-3 py-2"
                        />
                        <button className="rounded-md border px-4 py-2">Search</button>
                    </form>
                    <div className="overflow-x-auto rounded-lg border">
                        <table className="w-full text-left text-sm [&_td]:p-3 [&_th]:p-3">
                            <thead className="bg-muted">
                                <tr>
                                    {['Bill', 'Date', 'Customer', 'Total', 'Paid', 'Due'].map((title) => (
                                        <th key={title} scope="col">{title}</th>
                                    ))}
                                </tr>
                            </thead>
                            <tbody>
                                {rows.slice(0, pageSize).map((bill) => {
                                    const key = `${bill.source_id}/${bill.invoice_id}`;
                                    const effectivePaid = Math.min(Number(bill.total_paise), Number(bill.paid_paise) + (webPaidMap.get(key) || 0));
                                    return (
                                        <tr className="border-t" key={key}>
                                            <td>
                                                <Link className="font-medium underline" href={listing(page) + '&source=' + bill.source_id + '&invoice=' + bill.invoice_id}>
                                                    {bill.invoice_number}
                                                </Link>
                                            </td>
                                            <td>{bill.bill_date}</td>
                                            <td>{bill.customer_name}</td>
                                            <td>{money(bill.total_paise)}</td>
                                            <td>{money(effectivePaid)}</td>
                                            <td>{money(Number(bill.total_paise) - effectivePaid)}</td>
                                        </tr>
                                    );
                                })}
                                {!rows.length && (
                                    <tr>
                                        <td colSpan={6}>{term ? 'No matching desktop bills.' : 'No desktop bills have synced yet.'}</td>
                                    </tr>
                                )}
                            </tbody>
                        </table>
                    </div>
                    <nav className="flex gap-4 text-sm" aria-label="Desktop bill pages">
                        {page > 1 && <Link className="underline" href={listing(page - 1)}>Previous</Link>}
                        {rows.length > pageSize && <Link className="underline" href={listing(page + 1)}>Next</Link>}
                    </nav>
                </>
            )}
        </section>
    );
}
