import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { NextResponse } from 'next/server';
import { supabaseService } from '@/lib/supabase';
import { getCurrentUserContext, hasPermission } from '@/lib/auth';
import { invalidateCache } from '@/lib/serverCache';
import { desktopBillDetails } from '@/lib/billingRegister';

export const dynamic = 'force-dynamic';
const uuidSchema = z.string().uuid();

export async function GET(_request, { params }) {
    try {
        const context = await getCurrentUserContext();
        if (!context) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        if (!context.isOwner && !hasPermission(context.permissions, 'billing')) {
            return NextResponse.json({ error: 'Billing permission required.' }, { status: 403 });
        }
        const { source, id } = await params;
        if (!uuidSchema.safeParse(source).success || !uuidSchema.safeParse(id).success) {
            return NextResponse.json({ error: 'Invalid desktop invoice reference.' }, { status: 400 });
        }
        const detail = await desktopBillDetails(context.organization_id, source, id);
        if (!detail) return NextResponse.json({ error: 'Desktop invoice not found.' }, { status: 404 });
        return NextResponse.json({
            invoice: detail.invoice_record,
            payments: detail.merged_payments,
        });
    } catch (error) {
        console.error('Error fetching desktop invoice payments:', error);
        return NextResponse.json({ error: error?.message || 'Internal Server Error' }, { status: 500 });
    }
}

export async function POST(request, { params }) {
    try {
        const context = await getCurrentUserContext();
        if (!context) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        if (!context.isOwner && !hasPermission(context.permissions, 'billing')) {
            return NextResponse.json({ error: 'Billing permission required.' }, { status: 403 });
        }
        const { source, id } = await params;
        if (!uuidSchema.safeParse(source).success || !uuidSchema.safeParse(id).success) {
            return NextResponse.json({ error: 'Invalid desktop invoice reference.' }, { status: 400 });
        }
        const parsed = z.object({
            request_id: z.string().uuid().optional(),
            amount: z.coerce.number().min(0.01).max(9999999999999),
            payment_method: z.string().trim().min(1).max(50).optional(),
            transaction_ref: z.string().trim().max(255).optional(),
            notes: z.string().trim().max(249).optional(),
            payment_date: z.string().datetime({ offset: true }).optional(),
        }).safeParse(await request.json().catch(() => null));
        if (!parsed.success) {
            return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
        }
        const payment = parsed.data;
        const { data: receipt, error } = await supabaseService.rpc('collect_desktop_bill_payment', {
            p_payment_id: payment.request_id || randomUUID(),
            p_organization_id: context.organization_id,
            p_source_id: source,
            p_invoice_id: id,
            p_requested_amount: payment.amount,
            p_payment_method: payment.payment_method || null,
            p_transaction_ref: payment.transaction_ref || (payment.notes ? `Note: ${payment.notes}` : 'Website Collection'),
            p_payment_date: payment.payment_date || null,
            p_user_id: context.user.id,
        });
        if (error) {
            if (error.code === '42883' || error.code === 'PGRST202') {
                return NextResponse.json(
                    { error: 'Run migration 023_unified_billing_customer_payments.sql in Supabase to enable website collections on desktop bills.' },
                    { status: 503 },
                );
            }
            const status = error.code === 'P0002' ? 404 : error.code === '22023' ? 400 : error.code === '23505' ? 409 : 503;
            if (status === 503) console.error('Could not collect desktop bill payment:', error);
            return NextResponse.json({ error: status === 503 ? 'Could not collect the payment.' : error.message }, { status });
        }
        invalidateCache(`dashboard:${context.organization_id}`, `reports:${context.organization_id}`);
        return NextResponse.json({
            ...receipt,
            success: true,
            message: `Payment of ₹${Number(receipt.amount).toFixed(2)} recorded successfully.`,
        }, { status: receipt.created ? 201 : 200 });
    } catch (error) {
        console.error('Desktop payment slot collection error:', error);
        return NextResponse.json({ error: error?.message || 'Internal Server Error' }, { status: 500 });
    }
}
