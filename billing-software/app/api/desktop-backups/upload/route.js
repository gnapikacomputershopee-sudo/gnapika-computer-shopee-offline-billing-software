import { NextResponse } from 'next/server';
import { z } from 'zod';
import { supabaseService } from '@/lib/supabase';
import { deleteR2Object, isR2Configured } from '@/lib/cloudflareStorage';
import {
    StorageError,
    completeFileUpload,
    initiateFileUpload,
} from '@/lib/fileStorage';

export const dynamic = 'force-dynamic';

const MAX_RETAINED_R2_BACKUPS = 3;

const reply = (data, status = 200) =>
    NextResponse.json(data, { status, headers: { 'Cache-Control': 'no-store' } });

const initSchema = z.object({
    action: z.literal('init'),
    device: z.string().uuid(),
    token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    category: z.enum(['desktop_backup', 'invoice_pdf', 'purchase_attachment', 'repair_attachment']).default('desktop_backup'),
    entityType: z.enum(['desktop_backup_device', 'invoice', 'purchase_receipt', 'service_job']).optional(),
    entityId: z.string().trim().min(1).max(128).optional(),
    version: z.number().int().min(0).optional(),
    filename: z.string().trim().min(1).max(240),
    mimeType: z.string().trim().min(1).max(120),
    sizeBytes: z.number().int().positive(),
    sha256: z.string().regex(/^[0-9a-f]{64}$/i),
    idempotencyKey: z.string().trim().min(1).max(160),
});

const completeSchema = z.object({
    action: z.literal('complete'),
    device: z.string().uuid(),
    token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    fileId: z.string().uuid(),
});

async function verifyPairedDevice(deviceId, token) {
    const { data: orgId, error } = await supabaseService.rpc('verify_desktop_device', {
        p_device_id: deviceId,
        p_token: token,
    });
    if (error) {
        if (error.code === '42501') {
            throw new StorageError('Desktop pairing access denied.', 403, 'FORBIDDEN');
        }
        throw new StorageError('Device verification is unavailable until migration 022 is applied.', 503, 'MIGRATION_PENDING');
    }
    if (!orgId) throw new StorageError('Desktop pairing access denied.', 403, 'FORBIDDEN');
    return orgId;
}

async function pruneOldR2Backups(organizationId, deviceId) {
    const { data } = await supabaseService
        .from('file_objects')
        .select('id,object_key,backup_version')
        .eq('organization_id', organizationId)
        .eq('device_id', deviceId)
        .eq('category', 'desktop_backup')
        .eq('storage_backend', 'cloudflare_r2')
        .eq('status', 'ready')
        .order('backup_version', { ascending: false })
        .range(MAX_RETAINED_R2_BACKUPS, MAX_RETAINED_R2_BACKUPS + 10);

    for (const stale of data || []) {
        await deleteR2Object(stale.object_key).catch(() => {});
        await supabaseService
            .from('file_objects')
            .update({ status: 'deleted', deleted_at: new Date().toISOString() })
            .eq('id', stale.id)
            .eq('organization_id', organizationId);
    }
}

export async function POST(request) {
    if (!isR2Configured()) {
        return reply({ error: 'Cloudflare R2 storage is not configured.', code: 'R2_UNCONFIGURED' }, 503);
    }
    const raw = await request.json().catch(() => null);
    if (!raw || typeof raw !== 'object') return reply({ error: 'Invalid request body.' }, 400);

    try {
        if (raw.action === 'init') {
            const parsed = initSchema.safeParse(raw);
            if (!parsed.success) return reply({ error: 'Invalid upload init payload.' }, 400);
            const data = parsed.data;
            const organizationId = await verifyPairedDevice(data.device, data.token);

            const isBackup = data.category === 'desktop_backup';
            if (isBackup && data.version === undefined) {
                return reply({ error: 'Backup version is required.' }, 400);
            }
            const entityType = isBackup ? 'desktop_backup_device' : (data.entityType || 'desktop_backup_device');
            const entityId = isBackup ? data.device : (data.entityId || data.device);

            const result = await initiateFileUpload({
                db: supabaseService,
                organizationId,
                deviceId: data.device,
                backupVersion: isBackup ? data.version : null,
                skipEntityCheck: isBackup,
                input: {
                    category: data.category,
                    entityType,
                    entityId,
                    filename: data.filename,
                    mimeType: data.mimeType,
                    sizeBytes: data.sizeBytes,
                    sha256: data.sha256,
                    idempotencyKey: data.idempotencyKey,
                },
            });
            return reply(result, result.duplicate ? 200 : 201);
        }

        if (raw.action === 'complete') {
            const parsed = completeSchema.safeParse(raw);
            if (!parsed.success) return reply({ error: 'Invalid upload complete payload.' }, 400);
            const data = parsed.data;
            const organizationId = await verifyPairedDevice(data.device, data.token);

            const result = await completeFileUpload({
                db: supabaseService,
                organizationId,
                fileId: data.fileId,
                expectedDeviceId: data.device,
            });

            let acceptedAt = result.file.verifiedAt || new Date().toISOString();
            if (result.file.category === 'desktop_backup' && result.file.backupVersion !== null) {
                const { data: deviceRow } = await supabaseService
                    .from('desktop_backup_devices')
                    .select('last_version,last_backup_at')
                    .eq('id', data.device)
                    .eq('organization_id', organizationId)
                    .single();
                if (deviceRow && result.file.backupVersion > Number(deviceRow.last_version)) {
                    await supabaseService
                        .from('desktop_backup_devices')
                        .update({ last_version: result.file.backupVersion, last_backup_at: acceptedAt })
                        .eq('id', data.device)
                        .eq('organization_id', organizationId);
                } else if (deviceRow?.last_backup_at) {
                    acceptedAt = deviceRow.last_backup_at;
                }
                await pruneOldR2Backups(organizationId, data.device);
            }

            return reply({ duplicate: result.duplicate, file: result.file, acceptedAt });
        }

        return reply({ error: 'Unsupported action.' }, 400);
    } catch (err) {
        if (err instanceof StorageError) return reply({ error: err.message, code: err.code }, err.status);
        return reply({ error: 'Could not process desktop upload.' }, 500);
    }
}
