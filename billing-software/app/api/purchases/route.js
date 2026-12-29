// app/api/purchases/route.ts
import { NextResponse } from 'next/server';
import { supabaseService } from '@/lib/supabase';
import { getCurrentUserContext, hasPermission } from '@/lib/auth';
import { calculatePurchaseAmounts, summarizePurchase } from '@/lib/purchaseTotals';
import { z } from 'zod';
import { randomUUID } from 'node:crypto';
export const dynamic = 'force-dynamic';
const shortText = max => z.string().trim().max(max).nullish();
const precise = (schema, digits) => schema.refine(value => value === Number(value.toFixed(digits)), {
    message: `Use up to ${digits} decimal places.`,
});
const purchaseLine = z.object({
    product_id: z.uuid().optional(),
    product_name: z.string().trim().min(1).max(255),
    sku: shortText(100),
    hsn_code: shortText(12),
    quantity: precise(z.number().positive().max(10000), 3),
    rate: precise(z.number().positive().max(999999.9999), 4),
    sale_rate: precise(z.number().min(0).max(999999.9999), 4).nullish(),
    cgst_rate: precise(z.number().min(0).max(100), 2).default(0),
    sgst_rate: precise(z.number().min(0).max(100), 2).default(0),
    igst_rate: precise(z.number().min(0).max(100), 2).default(0),
    serial_numbers: z.array(z.string().trim().min(1).max(100)).max(2000).default([]),
}).refine(item => !item.serial_numbers.length || item.serial_numbers.length === item.quantity, {
    message: 'The number of scanned codes must equal the quantity.',
}).refine(item => !(item.igst_rate && (item.cgst_rate || item.sgst_rate)) &&
    item.cgst_rate + item.sgst_rate + item.igst_rate <= 100, {
    message: 'Use either CGST and SGST or IGST for each item.',
});
const purchaseBill = z.object({
    supplier: z.object({
        id: z.uuid().optional(),
        name: z.string().trim().min(1).max(255),
        gstin: shortText(30), phone: shortText(40), address: shortText(500), email: shortText(255),
    }),
    invoice_number: shortText(100),
    receipt_date: z.iso.date().optional(),
    branch_id: z.uuid().optional(),
    items: z.array(purchaseLine).min(1).max(100),
});
const denied = () => NextResponse.json({ error: 'Purchase access is required.' }, { status: 403 });
export async function GET() {
    try {
        const context = await getCurrentUserContext();
        if (!context)
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        if (!hasPermission(context.permissions, 'purchases')) return denied();
        // 1. Fetch purchase receipts with suppliers and items
        const { data: receipts, error } = await supabaseService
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
          products ( id, name, sku, description )
        )
      `)
            .eq('organization_id', context.organization_id)
            .order('receipt_date', { ascending: false });
        if (error)
            throw error;
        // 2. Fetch full purchase invoice snapshots from audit_logs
        const { data: snapshots } = await supabaseService
            .from('audit_logs')
            .select('entity_id, details, timestamp')
            .eq('organization_id', context.organization_id)
            .eq('action', 'CREATE_PURCHASE_INVOICE')
            .order('timestamp', { ascending: false });
        const snapshotMap = new Map();
        if (snapshots) {
            for (const s of snapshots) {
                if (s.entity_id && !snapshotMap.has(s.entity_id)) {
                    snapshotMap.set(s.entity_id, s.details);
                }
            }
        }
        // Merge snapshots with receipts
        const enriched = (receipts || []).map((r) => {
            const snap = snapshotMap.get(r.id) || null;
            let supplierGstin = snap?.supplier?.gstin || '';
            let supplierAddress = snap?.supplier?.address || '';
            if (!supplierGstin && r.suppliers?.contact_email) {
                try {
                    const parsed = JSON.parse(r.suppliers.contact_email);
                    supplierGstin = parsed.gstin || '';
                    supplierAddress = parsed.address || '';
                }
                catch { }
            }
            return {
                ...r,
                invoice_snapshot: snap,
                supplier_gstin: supplierGstin,
                supplier_address: supplierAddress,
            };
        });
        return NextResponse.json(enriched);
    }
    catch (error) {
        console.error('Fetch purchases error:', error);
        return NextResponse.json({ error: error?.message || "Internal Server Error" }, { status: 500 });
    }
}
export async function POST(request) {
    let draftNumber;
    try {
        const context = await getCurrentUserContext();
        if (!context)
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        if (!hasPermission(context.permissions, 'purchases')) return denied();
        const parsed = purchaseBill.safeParse(await request.json().catch(() => null));
        if (!parsed.success) return NextResponse.json({
            error: parsed.error.issues[0]?.message || 'Check the purchase bill fields.',
        }, { status: 400 });
        const { supplier, invoice_number, receipt_date, branch_id, items } = parsed.data;
        const orgId = context.organization_id;
        const productIds = items.map(item => item.product_id).filter(Boolean);
        const newNames = items.filter(item => !item.product_id).map(item => item.product_name.toLowerCase());
        if (new Set(productIds).size !== productIds.length || new Set(newNames).size !== newNames.length) {
            return NextResponse.json({ error: 'Use one line per product. Combine the quantities and scanned codes on that line.' }, { status: 400 });
        }
        const checkScope = async (table, ids) => {
            if (!ids.length) return true;
            const { data, error } = await supabaseService.from(table).select('id').eq('organization_id', orgId).in('id', ids);
            if (error) throw error;
            return data.length === ids.length;
        };
        const [allowedBranch, allowedSupplier, allowedProducts] = await Promise.all([
            checkScope('branches', branch_id ? [branch_id] : []),
            checkScope('suppliers', supplier.id ? [supplier.id] : []),
            checkScope('products', productIds),
        ]);
        if (!allowedBranch || !allowedSupplier || !allowedProducts) {
            return NextResponse.json({ error: 'Choose a branch, supplier and products belonging to your shop.' }, { status: 400 });
        }
        const calculatedItems = items.map(item => ({
            ...item, ...calculatePurchaseAmounts(item.quantity, item.rate, item.cgst_rate, item.sgst_rate, item.igst_rate),
        }));
        const totals = summarizePurchase(calculatedItems);
        // 1. Resolve Branch
        let resolvedBranchId = branch_id;
        if (!resolvedBranchId) {
            const { data: defaultBranch, error: branchLookupError } = await supabaseService
                .from('branches')
                .select('id')
                .eq('organization_id', context.organization_id)
                .order('id')
                .limit(1)
                .maybeSingle();
            if (branchLookupError) throw branchLookupError;
            if (defaultBranch) {
                resolvedBranchId = defaultBranch.id;
            }
            else {
                // Create a default branch if none exists
                const { data: newBranch, error: branchCreateError } = await supabaseService
                    .from('branches')
                    .insert([{
                        organization_id: context.organization_id,
                        name: 'Main Store',
                        address: 'Gnapika Computer Shopee, Vijayawada'
                    }])
                    .select('id')
                    .single();
                if (branchCreateError) throw branchCreateError;
                resolvedBranchId = newBranch.id;
            }
        }
        // 2. Resolve or Create Supplier
        let supplierId = supplier?.id;
        const supplierName = (supplier?.name || '').trim();
        if (!supplierId && supplierName) {
            // Check if supplier already exists by name
            const { data: existingSupp, error: supplierLookupError } = await supabaseService
                .from('suppliers')
                .select('id, contact_email, phone')
                .eq('organization_id', context.organization_id)
                .eq('name', supplierName)
                .maybeSingle();
            if (supplierLookupError) throw supplierLookupError;
            if (existingSupp) {
                supplierId = existingSupp.id;
            }
            else {
                // Auto-create new supplier
                const packedContact = JSON.stringify({
                    email: supplier.email || '',
                    gstin: supplier.gstin || '',
                    address: supplier.address || '',
                });
                const { data: newSupp, error: suppErr } = await supabaseService
                    .from('suppliers')
                    .insert([{
                        organization_id: context.organization_id,
                        name: supplierName,
                        phone: supplier.phone || null,
                        contact_email: packedContact,
                    }])
                    .select('id')
                    .single();
                if (suppErr) {
                    console.error("Error creating supplier:", suppErr);
                    throw new Error("Failed to register supplier: " + suppErr.message);
                }
                supplierId = newSupp.id;
            }
        }
        if (!supplierId) {
            return NextResponse.json({ error: "Supplier name is required." }, { status: 400 });
        }
        // 3. Resolve Unique Invoice / Receipt Number
        let receiptNumber = (invoice_number || '').trim();
        if (!receiptNumber) {
            receiptNumber = `PUR-${new Date().getFullYear()}-${randomUUID().slice(0, 8).toUpperCase()}`;
        }
        // Ensure uniqueness for organization
        const { data: existingReceipt, error: receiptLookupError } = await supabaseService
            .from('purchase_receipts')
            .select('id')
            .eq('organization_id', context.organization_id)
            .eq('receipt_number', receiptNumber)
            .maybeSingle();
        if (receiptLookupError) throw receiptLookupError;
        if (existingReceipt) {
            return NextResponse.json({ error: 'That purchase invoice number is already recorded. Check Purchase History.' }, { status: 409 });
        }
        const processedItems = [];
        for (const item of calculatedItems) {
            const productName = item.product_name;
            let productId = item.product_id;
            // If product ID is not provided, look up or create product in DB
            const cleanHsn = typeof item.hsn_code === 'string' ? item.hsn_code.replace(/\s+/g, '').trim() : '';
            const hasSaleRate = item.sale_rate !== undefined && item.sale_rate !== null && Number.isFinite(Number(item.sale_rate)) && Number(item.sale_rate) >= 0;
            if (productId && (cleanHsn || hasSaleRate)) {
                const { data: matchedProd } = await supabaseService
                    .from('products')
                    .select('id, description, catalog_details')
                    .eq('organization_id', context.organization_id)
                    .eq('id', productId)
                    .maybeSingle();
                if (matchedProd) {
                    const currentDetails = matchedProd.catalog_details || {};
                    const nextDetails = {
                        ...currentDetails,
                        ...(cleanHsn && !currentDetails.hsn ? { hsn: cleanHsn } : {}),
                        ...(hasSaleRate ? { price: Math.round(Number(item.sale_rate) * 100) } : {}),
                        ...(Number.isFinite(Number(item.rate)) ? { purchaseCost: Math.round(Number(item.rate) * 100) } : {}),
                    };
                    const nextDesc = cleanHsn && !(matchedProd.description && /HSN:\s*\d{4,8}/i.test(matchedProd.description))
                        ? [`HSN: ${cleanHsn}`, matchedProd.description].filter(Boolean).join(' | ')
                        : matchedProd.description;
                    await supabaseService
                        .from('products')
                        .update({ catalog_details: nextDetails, description: nextDesc })
                        .eq('id', matchedProd.id)
                        .eq('organization_id', context.organization_id);
                }
            }
            if (!productId && productName) {
                const { data: existingProd, error: productLookupError } = await supabaseService
                    .from('products')
                    .select('id, sku, description, catalog_details')
                    .eq('organization_id', context.organization_id)
                    .eq('name', productName)
                    .maybeSingle();
                if (productLookupError) throw productLookupError;
                if (existingProd) {
                    productId = existingProd.id;
                    const currentDetails = existingProd.catalog_details || {};
                    if ((cleanHsn && !currentDetails.hsn) || hasSaleRate || Number.isFinite(Number(item.rate))) {
                        const nextDetails = {
                            ...currentDetails,
                            ...(cleanHsn && !currentDetails.hsn ? { hsn: cleanHsn } : {}),
                            ...(hasSaleRate ? { price: Math.round(Number(item.sale_rate) * 100) } : {}),
                            ...(Number.isFinite(Number(item.rate)) ? { purchaseCost: Math.round(Number(item.rate) * 100) } : {}),
                        };
                        const nextDesc = cleanHsn && !(existingProd.description && /HSN:\s*\d{4,8}/i.test(existingProd.description))
                            ? [`HSN: ${cleanHsn}`, existingProd.description].filter(Boolean).join(' | ')
                            : existingProd.description;
                        await supabaseService
                            .from('products')
                            .update({ catalog_details: nextDetails, description: nextDesc })
                            .eq('id', existingProd.id)
                            .eq('organization_id', context.organization_id);
                    }
                }
                else {
                    // Auto-create product
                    const generatedSku = item.sku || `${productName.replace(/[^a-zA-Z0-9]/g, '').slice(0, 6).toUpperCase()}-${randomUUID().slice(0, 8).toUpperCase()}`;
                    const desc = [cleanHsn && `HSN: ${cleanHsn}`, `Unit Cost: ₹${item.rate}`].filter(Boolean).join(' | ');
                    const catalogDetails = {
                        ...(cleanHsn ? { hsn: cleanHsn } : {}),
                        ...(Number.isFinite(Number(item.rate)) ? { purchaseCost: Math.round(Number(item.rate) * 100) } : {}),
                        ...(hasSaleRate ? { price: Math.round(Number(item.sale_rate) * 100) } : {}),
                        tax: Math.round((Number(item.cgst_rate || 0) + Number(item.sgst_rate || 0) + Number(item.igst_rate || 0)) * 100),
                    };
                    const { data: newProd, error: prodErr } = await supabaseService
                        .from('products')
                        .insert([{
                            organization_id: context.organization_id,
                            name: productName,
                            sku: generatedSku,
                            description: desc,
                            catalog_details: catalogDetails,
                        }])
                        .select('id, sku')
                        .single();
                    if (prodErr) {
                        console.error("Error creating product:", prodErr);
                        throw new Error(`Failed to create product "${productName}": ${prodErr.message}`);
                    }
                    productId = newProd.id;
                }
            }
            processedItems.push({ ...item, product_id: productId });
        }
        if (new Set(processedItems.map(item => item.product_id)).size !== processedItems.length) {
            return NextResponse.json({ error: 'Two lines refer to the same product. Combine them into one line.' }, { status: 400 });
        }
        const dateToStore = receipt_date ? new Date(receipt_date).toISOString() : new Date().toISOString();
        const { data: newReceipt, error: receiptError } = await supabaseService
            .from('purchase_receipts')
            .insert({
                organization_id: orgId, supplier_id: supplierId, branch_id: resolvedBranchId,
                receipt_number: receiptNumber, receipt_date: dateToStore, status: 'DRAFT',
                recorded_by_user_id: context.user.id,
            }).select().single();
        if (receiptError) {
            if (receiptError.code === '23505') {
                return NextResponse.json({ error: 'This purchase invoice number is already in use.' }, { status: 409 });
            }
            throw receiptError;
        }
        draftNumber = receiptNumber;
        const { error: linesError } = await supabaseService.from('purchase_receipt_items').insert(
            processedItems.map(item => ({
                receipt_id: newReceipt.id, product_id: item.product_id, quantity: item.quantity, purchase_price: item.rate,
                gst_rate: item.cgst_rate + item.sgst_rate + item.igst_rate,
            })),
        );
        if (linesError) throw linesError;
        for (const item of processedItems) {
            const { product_id: productId, quantity, serial_numbers: serials } = item;
            const { error: stockError } = await supabaseService.rpc('increment_branch_stock', {
                p_branch_id: resolvedBranchId, p_product_id: productId, p_quantity: quantity,
            });
            if (stockError) throw stockError;
            const { error: movementError } = await supabaseService
                .from('stock_movements')
                .insert({
                    branch_id: resolvedBranchId,
                    product_id: productId,
                    quantity_change: quantity,
                    movement_type: 'RECEIPT',
                    source_ref_id: newReceipt.id,
                    recorded_by_user_id: context.user.id,
                    recorded_at: new Date().toISOString(),
                });
            if (movementError) throw movementError;
            // Save primary barcode if provided and product doesn't have one yet
            if (serials.length > 0) {
                const { data: existingBarcode } = await supabaseService
                    .from('product_barcodes')
                    .select('product_id')
                    .eq('product_id', productId)
                    .limit(1)
                    .maybeSingle();
                if (!existingBarcode) {
                    const { error: barcodeError } = await supabaseService.from('product_barcodes').upsert({
                        product_id: productId, barcode_value: serials[0], barcode_type: 'CODE128',
                    }, { onConflict: 'barcode_value', ignoreDuplicates: true });
                    if (barcodeError) console.warn('Purchase barcode was not linked:', barcodeError.code);
                }
            }
        }
        // 6. Build Comprehensive Purchase Invoice Snapshot
        const invoiceSnapshot = {
            receipt_id: newReceipt.id,
            invoice_number: receiptNumber,
            receipt_date: dateToStore,
            branch_id: resolvedBranchId,
            supplier: {
                id: supplierId,
                name: supplierName,
                phone: supplier.phone || '',
                gstin: supplier.gstin || '',
                address: supplier.address || '',
                email: supplier.email || '',
            },
            items: processedItems,
            totals,
            created_at: new Date().toISOString(),
            recorded_by: context.user?.email || 'Admin',
        };
        // Store complete invoice snapshot in audit_logs for permanent lossless retrieval
        const { error: auditError } = await supabaseService
            .from('audit_logs')
            .insert([{
                organization_id: context.organization_id,
                user_id: context.user.id,
                action: 'CREATE_PURCHASE_INVOICE',
                entity_type: 'PURCHASE_INVOICE',
                entity_id: newReceipt.id,
                details: invoiceSnapshot,
                timestamp: new Date().toISOString(),
            }]);
        if (auditError) throw auditError;
        const { data: receipt, error: finishError } = await supabaseService.from('purchase_receipts')
            .update({ status: 'RECEIVED' }).eq('id', newReceipt.id).eq('organization_id', orgId).eq('status', 'DRAFT')
            .select().single();
        if (finishError) throw finishError;
        return NextResponse.json({
            success: true,
            receipt,
            invoice_snapshot: invoiceSnapshot,
        }, { status: 201 });
    }
    catch (error) {
        console.error("Purchase creation error:", error);
        const message = draftNumber
            ? `Purchase ${draftNumber} needs review. Some stock changes may have been recorded. Check Purchase History before trying again.`
            : 'Could not start the purchase bill. Please check the fields and try again.';
        return NextResponse.json({ error: message }, { status: 500 });
    }
}
