// app/dashboard/purchases/page.tsx
import { getCurrentUserContext, hasPermission } from '@/lib/auth';
import { redirect } from 'next/navigation';
import { supabaseService } from '@/lib/supabase';
import { PurchaseBillTerminal } from '@/components/purchases/PurchaseBillTerminal';
import { PurchaseHistoryView } from '@/components/purchases/PurchaseHistoryView';
import Link from 'next/link';
export const dynamic = 'force-dynamic';

function parseDesktopPurchaseRecord(row) {
    const rec = row.record || {};
    let details = {};
    if (typeof rec.details === 'string') {
        try { details = JSON.parse(rec.details) || {}; } catch { details = {}; }
    } else if (rec.details && typeof rec.details === 'object') {
        details = rec.details;
    }
    const sup = details.supplierDetails || {};
    const lines = Array.isArray(details.lines) ? details.lines : [];
    const totalAmount = Number(rec.total || 0) / 100;
    const paidAmount = Number(rec.paid || 0) / 100;
    const balanceDue = Math.max(0, totalAmount - paidAmount);
    const status = balanceDue <= 0 ? 'PAID' : paidAmount > 0 ? 'PARTIAL' : 'UNPAID';
    return {
        id: String(rec.id || row.record_key),
        receipt_number: rec.reference || String(row.record_key).slice(0, 8),
        receipt_date: rec.date || row.updated_at || new Date().toISOString(),
        status,
        desktop_source: row.source,
        desktop_source_label: row.source_label || 'Desktop',
        total_amount: totalAmount,
        paid_amount: paidAmount,
        balance_due: balanceDue,
        suppliers: {
            id: sup.id || rec.supplier_id || '',
            name: sup.name || rec.supplier || 'Unknown Supplier',
            phone: sup.phone || '',
            gstin: sup.gstin || '',
            address: sup.address || '',
        },
        purchase_receipt_items: lines.map((line) => ({
            quantity: Number(line.quantity || 1),
            purchase_price: Number(line.unitCost || 0) / 100,
            gst_rate: (Number(line.cgst || 0) + Number(line.sgst || 0) + Number(line.igst || 0)) / 100,
            hsn_code: line.hsn || '',
            products: { name: line.name || 'Item', sku: line.sku || '' },
        })),
    };
}

async function getPurchasesData(showHistory) {
    const context = await getCurrentUserContext();
    if (!context)
        redirect('/auth/login');
    if (!hasPermission(context.permissions, 'purchases')) redirect('/dashboard');
    const orgId = context.organization_id;
    const [suppliersRes, productsRes, receiptsRes, desktopRes] = await Promise.all([
        supabaseService
            .from('suppliers')
            .select('id, name, phone, contact_email')
            .eq('organization_id', orgId)
            .order('name', { ascending: true }),
        showHistory
            ? Promise.resolve({ data: [] })
            : supabaseService
                .from('products')
                .select('id, name, sku, description, catalog_details')
                .eq('organization_id', orgId)
                .order('created_at', { ascending: false })
                .limit(300),
        supabaseService
            .from('purchase_receipts')
            .select(`
        id,
        receipt_number,
        receipt_date,
        status,
        suppliers ( id, name, phone, contact_email ),
        purchase_receipt_items (
          quantity,
          purchase_price,
          gst_rate,
          products ( name )
        )
      `)
            .eq('organization_id', orgId)
            .order('receipt_date', { ascending: false })
            .limit(200),
        supabaseService
            .from('shop_business_records')
            .select('source, source_label, kind, record_key, updated_at, record')
            .eq('organization_id', orgId)
            .neq('source', 'website')
            .in('kind', ['purchase_bills', 'suppliers'])
            .not('record', 'is', null)
            .order('updated_at', { ascending: false })
            .limit(300),
    ]);

    const suppliers = (suppliersRes.data || []).map((s) => {
        let gstin = '';
        let address = '';
        let email = s.contact_email || '';
        if (email && email.trim().startsWith('{') && email.trim().endsWith('}')) {
            try {
                const parsed = JSON.parse(email);
                gstin = parsed.gstin || '';
                address = parsed.address || '';
                email = parsed.email || '';
            }
            catch { }
        }
        return {
            id: s.id,
            name: s.name,
            phone: s.phone,
            gstin,
            address,
            email,
        };
    });

    const desktopRows = desktopRes.data || [];
    const seenSuppliers = new Set(suppliers.map((s) => (s.gstin || s.phone || s.name || '').toLowerCase()).filter(Boolean));
    for (const row of desktopRows) {
        if (row.kind !== 'suppliers' || !row.record) continue;
        const sup = row.record;
        const key = (sup.gstin || sup.phone || sup.name || '').toLowerCase();
        if (!key || seenSuppliers.has(key)) continue;
        seenSuppliers.add(key);
        suppliers.push({
            id: sup.id || row.record_key,
            name: sup.name || 'Supplier',
            phone: sup.phone || '',
            gstin: sup.gstin || '',
            address: sup.address || '',
            email: '',
            desktop_source: row.source,
        });
    }

    const desktopBills = desktopRows
        .filter((row) => row.kind === 'purchase_bills' && row.record)
        .map(parseDesktopPurchaseRecord);

    const pastReceipts = [...(receiptsRes.data || []), ...desktopBills].sort(
        (a, b) => String(b.receipt_date || '').localeCompare(String(a.receipt_date || '')),
    );

    return {
        suppliers,
        products: productsRes.data || [],
        pastReceipts,
    };
}
export default async function PurchasesPage({ searchParams: queryParams }) {
    const searchParams = await queryParams || {};
    const showHistory = searchParams?.tab === 'history';
    const { suppliers, products, pastReceipts } = await getPurchasesData(showHistory);
    return (<div className="space-y-6">
      {/* Top Navigation Tabs */}
      <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-4">
        <div className="flex items-center gap-3">
          <Link href="/dashboard/purchases" className={`px-4 py-2 rounded-xl text-xs font-bold transition ${!showHistory
            ? 'bg-primary text-white shadow-xs'
            : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 hover:text-slate-900 border border-slate-200 dark:border-slate-800'}`}>
            + Record Purchase Bill
          </Link>
          <Link href="/dashboard/purchases?tab=history" className={`px-4 py-2 rounded-xl text-xs font-bold transition ${showHistory
            ? 'bg-primary text-white shadow-xs'
            : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 hover:text-slate-900 border border-slate-200 dark:border-slate-800'}`}>
            Purchase History ({pastReceipts.length})
          </Link>
        </div>
      </div>

      {!showHistory ? (<PurchaseBillTerminal initialSuppliers={suppliers} initialProducts={products}/>) : (<PurchaseHistoryView initialReceipts={pastReceipts} suppliers={suppliers}/>)}
    </div>);
}
