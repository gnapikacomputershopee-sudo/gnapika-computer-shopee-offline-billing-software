// app/api/inventory/route.ts
import { NextResponse } from 'next/server';
import { sharedInventory } from '@/lib/sharedInventory';
import { getCurrentUserContext, hasPermission } from '@/lib/auth';
export const dynamic = 'force-dynamic';
export async function GET(request) {
    try {
        const context = await getCurrentUserContext();
        if (!context)
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        if (!context.isOwner && !hasPermission(context.permissions, 'inventory')) {
            return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
        }
        const { searchParams } = new URL(request.url);
        const q = (searchParams.get('q') || '').trim();
        const branchId = (searchParams.get('branchId') || '').trim();
        const stockStatus = (searchParams.get('stockStatus') || 'ALL').toUpperCase();
        const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1);
        const limit = Math.min(100, Math.max(5, parseInt(searchParams.get('limit') || '25', 10) || 25));
        const from = (page - 1) * limit;
        const {data,total}=await sharedInventory(context.organization_id,{branch:branchId,term:q,status:stockStatus,from,limit});
        return NextResponse.json({
            data: data || [],
            total,
            page,
            limit,
            totalPages: Math.max(1, Math.ceil(total / limit)),
        });
    }
    catch (error) {
        console.error('Inventory search API error:', error);
        return NextResponse.json({ error: error?.message || 'Internal Server Error' }, { status: 500 });
    }
}
