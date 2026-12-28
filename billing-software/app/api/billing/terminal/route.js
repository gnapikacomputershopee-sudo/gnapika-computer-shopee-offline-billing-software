import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getCurrentUserContext, hasPermission } from '@/lib/auth';
import { supabaseService } from '@/lib/supabase';
export const dynamic = 'force-dynamic';
function reply(data, status = 200) {
    return NextResponse.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });
}
async function terminalContext() {
    const context = await getCurrentUserContext();
    if (!context || !hasPermission(context.permissions, 'billing'))
        return null;
    return { organization_id: context.organization_id, staff_id: context.user.id, shop: context.organization_name };
}
export async function GET() {
    try {
        const context = await terminalContext();
        if (!context)
            return reply({ error: 'Sign in with a billing account.' }, 401);
        const products = [];
        const pageSize = 500;
        for (let start = 0;; start += pageSize) {
            const { data, error } = await supabaseService.from('products')
                .select('id, name, sku, description, catalog_details, product_categories(name), product_barcodes(barcode_value, barcode_type)')
                .eq('organization_id', context.organization_id)
                .order('id')
                .range(start, start + pageSize - 1);
            if (error)
                throw error;
            products.push(...data);
            if (data.length < pageSize)
                break;
        }
        return reply({ ...context, products });
    }
    catch (error) {
        console.error('Terminal catalogue error:', error);
        return reply({ error: 'The catalogue could not be downloaded.' }, 503);
    }
}
export async function POST(request) {
    try {
        const context = await terminalContext();
        if (!context)
            return reply({ error: 'Sign in with a billing account.' }, 401);
        const body = z.object({ id: z.string().uuid() }).safeParse(await request.json().catch(() => null));
        if (!body.success)
            return reply({ error: 'Enter a valid terminal ID.' }, 400);
        const id = body.data.id;
        const existing = await supabaseService.from('pos_terminals').select('id, organization_id, staff_id, series')
            .eq('id', id).maybeSingle();
        if (existing.error)
            throw existing.error;
        if (existing.data) {
            if (existing.data.organization_id !== context.organization_id || existing.data.staff_id !== context.staff_id) {
                return reply({ error: 'This terminal belongs to a different billing account.' }, 403);
            }
            return reply({ id, series: existing.data.series });
        }
        const result = await supabaseService.from('pos_terminals')
            .insert({ id, organization_id: context.organization_id, staff_id: context.staff_id })
            .select('id, series').single();
        if (result.error?.code === '23505')
            return reply({ error: 'Try pairing the terminal again.' }, 409);
        if (result.error)
            throw result.error;
        return reply(result.data, 201);
    }
    catch (error) {
        console.error('Terminal pairing error:', error);
        return reply({ error: 'The terminal could not be paired.' }, 503);
    }
}
