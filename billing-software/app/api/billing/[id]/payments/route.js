import { randomUUID } from 'node:crypto';
import { z } from 'zod';
// app/api/billing/[id]/payments/route.ts
import { NextResponse } from 'next/server';
import { supabaseService } from '@/lib/supabase';
import { getCurrentUserContext, hasPermission } from '@/lib/auth';
import { invalidateCache } from '@/lib/serverCache';
export const dynamic = 'force-dynamic';
export async function GET(request, { params }) {
    try {
        const context = await getCurrentUserContext();
        if (!context)
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        if (!hasPermission(context.permissions, 'billing')) {
            return NextResponse.json({ error: 'Billing permission required.' }, { status: 403 });
        }
        const invoiceId = (await params).id;
        if (!invoiceId) {
            return NextResponse.json({ error: "Invoice ID is required" }, { status: 400 });
        }
        // Fetch invoice details
        const { data: invoice, error: invErr } = await supabaseService
            .from('invoices')
            .select(`
        id,
        invoice_number,
        invoice_date,
        total_grand_amount,
        amount_paid,
        balance_due,
        payment_method,
        customers ( id, customer_name, phone_number )
      `)
            .eq('id', invoiceId)
            .eq('organization_id', context.organization_id)
            .single();
        if (invErr || !invoice) {
            return NextResponse.json({ error: "Invoice not found" }, { status: 404 });
        }
        // Fetch all payment slots for this invoice
        const { data: payments, error: payErr } = await supabaseService
            .from('payments')
            .select('*')
            .eq('invoice_id', invoiceId)
            .order('payment_date', { ascending: true });
        if (payErr)
            throw payErr;
        return NextResponse.json({
            invoice,
            payments: payments || [],
        });
    }
    catch (error) {
        console.error("Error fetching invoice payments:", error);
        return NextResponse.json({ error: error?.message || "Internal Server Error" }, { status: 500 });
    }
}
export async function POST(request, { params }) {
    try {
        const context = await getCurrentUserContext();
        if (!context)
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        if (!hasPermission(context.permissions, 'billing')) {
            return NextResponse.json({ error: 'Billing permission required.' }, { status: 403 });
        }
        const invoiceId = (await params).id;
        if (!invoiceId) {
            return NextResponse.json({ error: "Invoice ID is required" }, { status: 400 });
        }
        const parsed = z.object({
            request_id: z.string().uuid().optional(),
            amount: z.coerce.number().min(0.01).max(9999999999999),
            payment_method: z.string().trim().min(1).max(50).optional(),
            transaction_ref: z.string().trim().max(255).optional(),
            notes: z.string().trim().max(249).optional(),
            payment_date: z.string().datetime({ offset: true }).optional(),
        }).safeParse(await request.json().catch(() => null));
        if (!parsed.success)
            return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
        const payment = parsed.data;
        const { data: receipt, error } = await supabaseService.rpc('collect_invoice_payment', {
            p_payment_id: payment.request_id || randomUUID(),
            p_invoice_id: invoiceId,
            p_organization_id: context.organization_id,
            p_requested_amount: payment.amount,
            p_payment_method: payment.payment_method || null,
            p_transaction_ref: payment.transaction_ref || (payment.notes ? `Note: ${payment.notes}` : 'Payment Slot Collection'),
            p_payment_date: payment.payment_date || null,
        });
        if (error) {
            const status = error.code === 'P0002' ? 404 : error.code === '22023' ? 400 : error.code === '23505' ? 409 : 503;
            if (status === 503)
                console.error('Could not collect payment:', error);
            return NextResponse.json({ error: status === 503 ? 'Could not collect the payment.' : error.message }, { status });
        }
        invalidateCache(`dashboard:${context.organization_id}`, `reports:${context.organization_id}`);
        return NextResponse.json({
            ...receipt, success: true,
            message: `Payment of ₹${Number(receipt.amount).toFixed(2)} recorded successfully.`,
        }, { status: receipt.created ? 201 : 200 });
    }
    catch (error) {
        console.error("Payment slot collection error:", error);
        return NextResponse.json({ error: error?.message || "Internal Server Error" }, { status: 500 });
    }
}
