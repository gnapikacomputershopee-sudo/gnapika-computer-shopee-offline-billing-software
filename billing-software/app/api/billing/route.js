// app/api/billing/route.ts
import { NextResponse } from 'next/server';
import { billingRegister } from '@/lib/billingRegister';
import { getCurrentUserContext, hasPermission } from '@/lib/auth';
export const dynamic = 'force-dynamic';
export async function GET(request) {
    try {
        const context = await getCurrentUserContext();
        if (!context)
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        if (!context.isOwner && !hasPermission(context.permissions, 'billing')) {
            return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
        }
        const { searchParams } = new URL(request.url);
        const q = (searchParams.get('q') || '').trim();
        const status = (searchParams.get('status') || 'ALL').toUpperCase();
        const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1);
        const limit = Math.min(100, Math.max(5, parseInt(searchParams.get('limit') || '25', 10) || 25));
        const from = (page - 1) * limit;
        const { data, total } = await billingRegister(context.organization_id, { from, limit, term: q, status });
        return NextResponse.json({
            data: data || [],
            total,
            page,
            limit,
            totalPages: Math.max(1, Math.ceil(total / limit)),
        });
    }
    catch (error) {
        console.error('Billing search API error:', error);
        return NextResponse.json({ error: error?.message || 'Internal Server Error' }, { status: 500 });
    }
}
