import { NextResponse } from 'next/server';
import { getCurrentUserContext } from '@/lib/auth';
import { supabaseService } from '@/lib/supabase';
import { FILE_RULES, StorageError, canAccessPermission, completeFileUpload, isValidUuid } from '@/lib/fileStorage';

export const dynamic = 'force-dynamic';

const reply = (data, status = 200) =>
    NextResponse.json(data, { status, headers: { 'Cache-Control': 'no-store' } });

export async function POST(_request, { params: routeParams }) {
    const context = await getCurrentUserContext();
    if (!context) return reply({ error: 'Unauthorized' }, 401);

    const { id } = await routeParams;
    if (!isValidUuid(id)) return reply({ error: 'Invalid file identifier.' }, 400);

    const existing = await supabaseService
        .from('file_objects')
        .select('id,category')
        .eq('id', id)
        .eq('organization_id', context.organization_id)
        .maybeSingle();
    if (existing.error) return reply({ error: 'Could not load file metadata.' }, 503);
    if (!existing.data) return reply({ error: 'File not found for this shop.' }, 404);

    const rule = FILE_RULES[existing.data.category];
    if (!canAccessPermission(context, rule?.permission || 'owner_only')) {
        return reply({ error: 'You do not have permission to finalize this file.' }, 403);
    }

    try {
        const result = await completeFileUpload({
            db: supabaseService,
            organizationId: context.organization_id,
            fileId: id,
        });
        return reply({ duplicate: result.duplicate, file: result.file });
    } catch (err) {
        if (err instanceof StorageError) return reply({ error: err.message, code: err.code }, err.status);
        return reply({ error: 'Could not verify upload.' }, 500);
    }
}
