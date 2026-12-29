import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getCurrentUserContext, hasPermission } from '@/lib/auth';
import { syncCustomer } from '@/lib/customerSync';
import { invalidateCache } from '@/lib/serverCache';
import { supabaseService } from '@/lib/supabase';
const optionalText = (length) => z.string().trim().max(length).nullish();
const billSchema = z.object({
    request_id: z.string().uuid().optional(),
    organization_id: z.string().uuid().optional(),
    staff_id: z.string().uuid().optional(),
    terminal_id: z.string().uuid().optional(),
    invoice_number: z.string().regex(/^G[0-9]{4}\/[0-9A-F]{4}\/[0-9]{5}$/).optional(),
    issued_at: z.string().datetime({ offset: true }).optional(),
    branch_id: z.string().uuid().nullish(),
    customer: z.object({
        id: z.union([z.string().uuid(), z.literal('')]).nullish(),
        customer_name: z.string().trim().max(255).optional(),
        phone_number: optionalText(50),
        alt_phone_number: optionalText(50),
        email: optionalText(255),
        address: optionalText(2048),
        gstin: optionalText(50),
        company_name: optionalText(50),
    }),
    items: z.array(z.object({
        product_id: z.string().uuid(),
        name: z.string().max(255).optional(),
        sku: z.string().max(100).optional(),
        hsn_code: optionalText(12),
        gst_rate: z.coerce.number().min(0).max(100).optional(),
        serial_number: z.string().trim().max(120).optional(),
        quantity: z.coerce.number().positive().max(1000000),
        unit_price: z.coerce.number().min(0).max(999999.9999),
        discount: z.coerce.number().min(0).max(99999999.99).default(0),
        line_total: z.coerce.number().finite().optional(),
    })).max(200).default([]),
    service_charge: z.coerce.number().min(0).max(99999999.99).default(0),
    service_charge_description: z.string().trim().max(255).default('Service Charge'),
    amount_paid: z.coerce.number().min(0).max(9999999999999).optional(),
    payment_method: z.string().trim().min(1).max(50).default('Cash'),
    transaction_ref: optionalText(255),
}).refine(bill => bill.items.length > 0 || bill.service_charge > 0, {
    message: 'Add at least one product or service charge.',
}).refine(bill => bill.customer.id || bill.customer.customer_name, {
    message: 'Customer information is required.',
}).refine(bill => !bill.request_id || !!bill.issued_at, {
    message: 'A queued invoice requires its original date.',
}).refine(bill => !!bill.terminal_id === !!bill.invoice_number && (!bill.terminal_id || !!bill.request_id), {
    message: 'An offline invoice requires a valid terminal, number and request ID.',
});
export async function POST(request) {
    try {
        const context = await getCurrentUserContext();
        if (!context)
            return NextResponse.json({ error: 'Sign in to sync bills.' }, { status: 401 });
        if (!hasPermission(context.permissions, 'billing')) {
            return NextResponse.json({ error: 'This account cannot create invoices.' }, { status: 403 });
        }
        const parsed = billSchema.safeParse(await request.json().catch(() => null));
        if (!parsed.success) {
            return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
        }
        const bill = parsed.data;
        const { organization_id, user } = context;
        if ((bill.organization_id && bill.organization_id !== organization_id) ||
            (bill.staff_id && bill.staff_id !== user.id)) {
            return NextResponse.json({ error: 'Sign in to the shop account that saved this invoice.' }, { status: 403 });
        }
        const id = bill.request_id || randomUUID();
        const issuedAt = bill.issued_at || new Date().toISOString();
        if (Date.parse(issuedAt) > Date.now() + 5 * 60_000) {
            return NextResponse.json({ error: 'The invoice date is in the future. Check the terminal clock.' }, { status: 400 });
        }
        const transactionRef = bill.transaction_ref || 'Initial Payment at Bill Generation';
        const snapshot = {
            customer: bill.customer,
            items: bill.items,
            service_charge: bill.service_charge,
            service_charge_description: bill.service_charge_description,
            amount_paid: bill.amount_paid ?? null,
            payment_method: bill.payment_method,
            issued_at: issuedAt,
            branch_id: bill.branch_id ?? null,
            transaction_ref: transactionRef,
            ...(bill.terminal_id && { terminal_id: bill.terminal_id, invoice_number: bill.invoice_number }),
        };
        let customerId = bill.customer.id;
        let syncedCustomer = null;
        let previouslySaved = false;
        if (bill.request_id) {
            const { data: existing, error } = await supabaseService.from('invoices')
                .select('customer_id').eq('id', id).eq('organization_id', organization_id)
                .eq('created_by_user_id', user.id).maybeSingle();
            if (error)
                throw error;
            if (existing) {
                previouslySaved = true;
                customerId = existing.customer_id;
            }
        }
        if (!previouslySaved && bill.customer.customer_name) {
            syncedCustomer = await syncCustomer(organization_id, { ...bill.customer, customer_name: bill.customer.customer_name });
            customerId = syncedCustomer.id;
        }
        const { data: invoice, error } = await supabaseService.rpc('commit_pos_invoice', {
            p_invoice_id: id,
            p_organization_id: organization_id,
            p_user_id: user.id,
            p_customer_id: customerId,
            p_branch_id: bill.branch_id ?? null,
            p_issued_at: issuedAt,
            p_invoice_snapshot: snapshot,
            p_transaction_ref: transactionRef,
        }).single();
        if (error) {
            if (error.code === '23505') {
                return NextResponse.json({ error: error.message }, { status: 409 });
            }
            if (error.code === '22023' || error.code === '22003') {
                return NextResponse.json({ error: error.message }, { status: 422 });
            }
            throw error;
        }
        const saved = invoice;
        invalidateCache(`dashboard:${organization_id}`, `reports:${organization_id}`);
        return NextResponse.json({
            success: true, invoice, invoice_number: saved.invoice_number, customer: syncedCustomer,
        }, { status: 201 });
    }
    catch (error) {
        console.error('Billing creation error:', error);
        return NextResponse.json({ error: 'The billing server could not save the invoice.' }, { status: 503 });
    }
}
