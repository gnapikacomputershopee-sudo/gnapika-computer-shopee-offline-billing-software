import { NextResponse } from 'next/server';
import { getCurrentUserContext } from '@/lib/auth';
import { supabaseService } from '@/lib/supabase';
import { isR2Configured } from '@/lib/cloudflareStorage';
import {
    ENTITY_TO_PERMISSION,
    FILE_RULES,
    StorageError,
    assertEntityBelongsToOrg,
    canAccessPermission,
    initiateFileUpload,
    publicFileRecord,
} from '@/lib/fileStorage';

export const dynamic = 'force-dynamic';

const reply = (data, status = 200) =>
    NextResponse.json(data, { status, headers: { 'Cache-Control': 'no-store' } });

export async function GET(request) {
    const context = await getCurrentUserContext();
    if (!context) return reply({ error: 'Unauthorized' }, 401);

    const { searchParams } = new URL(request.url);
    const entityType = searchParams.get('entityType') || '';
    const entityId = searchParams.get('entityId') || '';
    const required = ENTITY_TO_PERMISSION[entityType];
    if (!required) return reply({ error: 'Select a valid record type.' }, 400);
    if (!canAccessPermission(context, required)) {
        return reply({ error: 'You do not have permission to view these files.' }, 403);
    }

    try {
        await assertEntityBelongsToOrg(supabaseService, {
            organizationId: context.organization_id,
            entityType,
            entityId,
        });
        const { data, error } = await supabaseService
            .from('file_objects')
            .select('*')
            .eq('organization_id', context.organization_id)
            .eq('entity_type', entityType)
            .eq('entity_id', entityId)
            .eq('status', 'ready')
            .order('created_at', { ascending: false });
        if (error) {
            if (error.code === 'PGRST205' || error.code === '42P01') {
                return reply({ files: [], r2Configured: isR2Configured(), migrationPending: true });
            }
            return reply({ error: 'Could not load files.' }, 503);
        }
        return reply({
            files: (data || []).map(publicFileRecord),
            r2Configured: isR2Configured(),
            migrationPending: false,
        });
    } catch (err) {
        if (err instanceof StorageError) return reply({ error: err.message, code: err.code }, err.status);
        return reply({ error: 'Could not load files.' }, 500);
    }
}

export async function POST(request) {
    const context = await getCurrentUserContext();
    if (!context) return reply({ error: 'Unauthorized' }, 401);

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') return reply({ error: 'Invalid upload request.' }, 400);

    const rule = FILE_RULES[body.category];
    if (!rule) return reply({ error: 'Unsupported file category.' }, 400);
    if (!canAccessPermission(context, rule.permission)) {
        return reply({ error: 'You do not have permission to upload this file.' }, 403);
    }

    try {
        const result = await initiateFileUpload({
            db: supabaseService,
            organizationId: context.organization_id,
            uploadedBy: context.user.id,
            input: {
                category: body.category,
                entityType: body.entityType,
                entityId: body.entityId,
                filename: body.filename,
                mimeType: body.mimeType,
                sizeBytes: body.sizeBytes,
                sha256: body.sha256,
                idempotencyKey: body.idempotencyKey,
            },
        });
        return reply(result, result.duplicate ? 200 : 201);
    } catch (err) {
        if (err instanceof StorageError) return reply({ error: err.message, code: err.code }, err.status);
        return reply({ error: 'Could not prepare upload.' }, 500);
    }
}
