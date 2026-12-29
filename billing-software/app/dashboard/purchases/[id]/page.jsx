// app/dashboard/purchases/[id]/page.tsx
import { getCurrentUserContext, hasPermission } from '@/lib/auth';
import { redirect, notFound } from 'next/navigation';
import { supabaseService } from '@/lib/supabase';
import { PurchaseInvoiceDetailView } from '@/components/purchases/PurchaseInvoiceDetailView';
export const dynamic = 'force-dynamic';
async function getPurchaseInvoice(id) {
    const context = await getCurrentUserContext();
    if (!context)
        redirect('/auth/login');
    if (!hasPermission(context.permissions, 'purchases')) redirect('/dashboard');
    // 1. Fetch website purchase receipt
    const { data: receipt, error } = await supabaseService
        .from('purchase_receipts')
        .select(`
      *,
      suppliers ( id, name, phone, contact_email ),
      branches ( id, name ),
      purchase_receipt_items (
        receipt_id,
        product_id,
        quantity,
        purchase_price,
        gst_rate,
        products ( id, name, sku, description, catalog_details )
      )
    `)
        .eq('id', id)
        .eq('organization_id', context.organization_id)
        .maybeSingle();
    if (!error && receipt) {
        const { data: logEntry } = await supabaseService
            .from('audit_logs')
            .select('details')
            .eq('organization_id', context.organization_id)
            .eq('entity_id', id)
            .eq('action', 'CREATE_PURCHASE_INVOICE')
            .maybeSingle();
        const snapshot = logEntry?.details || null;
        let supplierGstin = snapshot?.supplier?.gstin || '';
        let supplierAddress = snapshot?.supplier?.address || '';
        if (!supplierGstin && receipt.suppliers?.contact_email) {
            try {
                const parsed = JSON.parse(receipt.suppliers.contact_email);
                supplierGstin = parsed.gstin || '';
                supplierAddress = parsed.address || '';
            }
            catch { }
        }
        return {
            ...receipt,
            invoice_snapshot: snapshot,
            supplier_gstin: supplierGstin,
            supplier_address: supplierAddress,
        };
    }

    // 2. Fallback: look up desktop-synced purchase bill in shop_business_records
    const { data: desktopRow } = await supabaseService
        .from('shop_business_records')
        .select('source, source_label, record_key, updated_at, record')
        .eq('organization_id', context.organization_id)
        .eq('kind', 'purchase_bills')
        .eq('record_key', id)
        .not('record', 'is', null)
        .maybeSingle();
    if (!desktopRow?.record) return null;

    const rec = desktopRow.record;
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
    const subtotalAmount = Number(rec.subtotal || 0) / 100;
    const taxAmount = Number(rec.tax || 0) / 100;
    const balanceDue = Math.max(0, totalAmount - paidAmount);
    let cgstTotal = 0;
    let sgstTotal = 0;
    let igstTotal = 0;
    const items = lines.map((line) => {
        const rate = Number(line.unitCost || 0) / 100;
        const qty = Number(line.quantity || 1);
        const cgstRate = Number(line.cgst || 0) / 100;
        const sgstRate = Number(line.sgst || 0) / 100;
        const igstRate = Number(line.igst || 0) / 100;
        const taxable = Number(line.taxable || 0) / 100;
        const lineTax = Number(line.tax || 0) / 100;
        const cgstAmt = Math.round(((taxable * cgstRate) / 100) * 100) / 100;
        const sgstAmt = Math.round(((taxable * sgstRate) / 100) * 100) / 100;
        const igstAmt = Math.round(((taxable * igstRate) / 100) * 100) / 100;
        const lineTotal = Math.round((taxable + lineTax) * 100) / 100;
        cgstTotal += cgstAmt;
        sgstTotal += sgstAmt;
        igstTotal += igstAmt;
        return {
            product_id: line.productId,
            product_name: line.name || 'Item',
            sku: line.sku || '',
            hsn_code: line.hsn || '',
            quantity: qty,
            rate,
            ...(line.saleRate !== undefined ? { sale_rate: Number(line.saleRate) / 100 } : {}),
            gross: qty * rate,
            discount: 0,
            taxable,
            taxable_amount: taxable,
            cgst_rate: cgstRate,
            cgst_amount: cgstAmt,
            sgst_rate: sgstRate,
            sgst_amount: sgstAmt,
            igst_rate: igstRate,
            igst_amount: igstAmt,
            total: lineTotal,
            total_amount: lineTotal,
            serial_numbers: Array.isArray(line.serials) ? line.serials : [],
        };
    });
    const totals = {
        taxable_total: Math.round(subtotalAmount * 100) / 100,
        gross_total: Math.round(subtotalAmount * 100) / 100,
        cgst_total: Math.round(cgstTotal * 100) / 100,
        sgst_total: Math.round(sgstTotal * 100) / 100,
        igst_total: Math.round(igstTotal * 100) / 100,
        grand_total: Math.round(totalAmount * 100) / 100,
    };

    return {
        id: String(rec.id || desktopRow.record_key),
        receipt_number: rec.reference || String(desktopRow.record_key).slice(0, 8),
        receipt_date: rec.date || desktopRow.updated_at || new Date().toISOString(),
        status: balanceDue <= 0 ? 'PAID' : paidAmount > 0 ? 'PARTIAL' : 'UNPAID',
        desktop_source: desktopRow.source,
        desktop_source_label: desktopRow.source_label || 'Desktop',
        suppliers: {
            id: sup.id || rec.supplier_id || '',
            name: sup.name || rec.supplier || 'Unknown Supplier',
            phone: sup.phone || '',
            contact_email: '',
        },
        branches: { name: desktopRow.source_label || 'Desktop Store' },
        supplier_gstin: sup.gstin || '',
        supplier_address: sup.address || '',
        purchase_receipt_items: items.map((it) => ({
            receipt_id: id,
            product_id: it.product_id,
            quantity: it.quantity,
            purchase_price: it.rate,
            gst_rate: it.cgst_rate + it.sgst_rate + it.igst_rate,
            products: { id: it.product_id, name: it.product_name, sku: it.sku, description: it.hsn_code ? `HSN: ${it.hsn_code}` : '' },
        })),
        invoice_snapshot: {
            invoice_number: rec.reference,
            receipt_date: rec.date,
            supplier: sup,
            items,
            totals,
            subtotal: subtotalAmount,
            tax_total: taxAmount,
            grand_total: totalAmount,
            amount_paid: paidAmount,
            balance_due: balanceDue,
            payment_method: details.method || 'Cash',
        },
    };
}
export default async function PurchaseDetailPage({ params: routeParams }) {
    const params = await routeParams;
    const purchase = await getPurchaseInvoice(params.id);
    if (!purchase)
        notFound();
    return <PurchaseInvoiceDetailView purchase={purchase}/>;
}
