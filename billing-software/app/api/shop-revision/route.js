import { getCurrentUserContext } from '@/lib/auth';
import { supabaseService } from '@/lib/supabase';

export async function GET() {
    const headers = { 'Cache-Control': 'private, no-store' };
    const context = await getCurrentUserContext();
    if (!context?.organization_id) return Response.json({}, { status: 401, headers });
    const { data, error } = await supabaseService.from('shop_sync_state')
        .select('revision').eq('organization_id', context.organization_id).maybeSingle();
    if (error) return Response.json({}, { status: 503, headers });
    return Response.json({ revision: data?.revision ?? 0 }, { headers });
}
