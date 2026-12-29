import crypto from 'crypto';
import { gunzipSync } from 'node:zlib';
import {
    buildObjectKey,
    computeSha256Hex,
    createPresignedR2Url,
    deleteR2Object,
    getR2Config,
    getR2ObjectBuffer,
    headR2Object,
    safeContentDisposition,
    sanitizeFilename,
} from './cloudflareStorage.js';

function hasPermission(permissions, required) {
    if (!permissions || permissions.length === 0) return false;
    if (permissions.includes('*') || permissions.includes('all')) return true;
    return permissions.includes(required);
}

export const FILE_RULES = {
    invoice_pdf: {
        entityTypes: ['invoice'],
        permission: 'billing',
        maxBytes: 10 * 1024 * 1024,
        allowedMimeTypes: ['application/pdf'],
        inlineAllowed: true,
        disabledByDefault: true,
    },
    purchase_attachment: {
        entityTypes: ['purchase_receipt'],
        permission: 'purchases',
        maxBytes: 10 * 1024 * 1024,
        allowedMimeTypes: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'],
        inlineAllowed: true,
    },
    repair_attachment: {
        entityTypes: ['service_job'],
        permission: 'services',
        maxBytes: 15 * 1024 * 1024,
        allowedMimeTypes: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'audio/webm', 'audio/mpeg'],
        inlineAllowed: true,
    },
    desktop_backup: {
        entityTypes: ['desktop_backup_device'],
        permission: 'owner_only',
        maxBytes: 64 * 1024 * 1024,
        allowedMimeTypes: ['application/gzip', 'application/x-gzip', 'application/octet-stream'],
        inlineAllowed: false,
    },
    customer_request_attachment: {
        entityTypes: ['customer_request'],
        permission: 'services',
        maxBytes: 15 * 1024 * 1024,
        allowedMimeTypes: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'audio/webm', 'audio/mpeg'],
        inlineAllowed: true,
    },
};

export const ENTITY_TO_PERMISSION = {
    invoice: 'billing',
    purchase_receipt: 'purchases',
    service_job: 'services',
    desktop_backup_device: 'owner_only',
    customer_request: 'services',
};

export class StorageError extends Error {
    constructor(message, status = 400, code = 'BAD_REQUEST') {
        super(message);
        this.name = 'StorageError';
        this.status = status;
        this.code = code;
    }
}

export function canAccessPermission(userContext, requiredPermission) {
    if (!userContext?.organization_id) return false;
    if (userContext.isOwner) return true;
    if (requiredPermission === 'owner_only') return false;
    return hasPermission(userContext.permissions, requiredPermission);
}

export function publicFileRecord(row) {
    if (!row) return null;
    return {
        id: row.id,
        category: row.category,
        entityType: row.entity_type,
        entityId: row.entity_id,
        filename: row.original_filename,
        mimeType: row.mime_type,
        sizeBytes: Number(row.size_bytes),
        sha256: row.sha256,
        storageBackend: row.storage_backend,
        status: row.status,
        backupVersion: row.backup_version == null ? null : Number(row.backup_version),
        createdAt: row.created_at,
        verifiedAt: row.verified_at,
    };
}

export function isValidUuid(value) {
    return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

export async function assertEntityBelongsToOrg(db, { organizationId, entityType, entityId }) {
    const tableMap = {
        invoice: 'invoices',
        purchase_receipt: 'purchase_receipts',
        service_job: 'service_jobs',
        desktop_backup_device: 'desktop_backup_devices',
        customer_request: 'customer_service_requests',
    };
    const table = tableMap[entityType];
    if (!table) throw new StorageError('Unknown entity type.', 400);
    if (!isValidUuid(entityId)) throw new StorageError('Invalid entity identifier.', 400);
    const { data, error } = await db
        .from(table)
        .select('id')
        .eq('id', entityId)
        .eq('organization_id', organizationId)
        .maybeSingle();
    if (error) {
        throw new StorageError('Could not verify record ownership.', 503);
    }
    if (!data) {
        throw new StorageError('Record not found for this shop.', 404, 'NOT_FOUND');
    }
    return data;
}

export function validateUploadInput({ category, entityType, entityId, filename, mimeType, sizeBytes, sha256, idempotencyKey }) {
    const rule = FILE_RULES[category];
    if (!rule) throw new StorageError('Unsupported file category.', 400);
    if (rule.disabledByDefault && process.env.ALLOW_INVOICE_PDF_UPLOADS !== 'true') {
        throw new StorageError('Invoice PDF storage is disabled — regenerate PDFs on demand using Print / Save PDF.', 403, 'CATEGORY_DISABLED');
    }
    if (!rule.entityTypes.includes(entityType)) {
        throw new StorageError('File category does not match this record type.', 400);
    }
    const cleanEntityId = String(entityId || '').trim();
    if (!cleanEntityId || cleanEntityId.length > 128) {
        throw new StorageError('Missing record identifier.', 400);
    }
    const cleanMime = String(mimeType || '').trim().toLowerCase();
    if (!rule.allowedMimeTypes.includes(cleanMime)) {
        throw new StorageError(`Unsupported file type (${cleanMime || 'unknown'}).`, 400);
    }
    const bytes = Number(sizeBytes);
    if (!Number.isSafeInteger(bytes) || bytes <= 0 || bytes > rule.maxBytes) {
        throw new StorageError(`File must be between 1 byte and ${Math.round(rule.maxBytes / (1024 * 1024))} MB.`, 400);
    }
    const cleanHash = String(sha256 || '').trim().toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(cleanHash)) {
        throw new StorageError('Valid SHA-256 checksum is required.', 400);
    }
    const cleanKey = String(idempotencyKey || '').trim();
    if (!cleanKey || cleanKey.length > 160) {
        throw new StorageError('Missing idempotency key.', 400);
    }
    const cleanName = sanitizeFilename(filename, 'file.bin');
    return {
        category,
        entityType,
        entityId: cleanEntityId,
        filename: cleanName,
        mimeType: cleanMime,
        sizeBytes: bytes,
        sha256: cleanHash,
        idempotencyKey: cleanKey,
        rule,
    };
}

/**
 * Initiates an idempotent private R2 upload. Returns a short-lived presigned PUT URL,
 * or { duplicate: true, file } if the exact same idempotencyKey + sha256 is already ready.
 */
export async function initiateFileUpload({
    db,
    storage = { getConfig: getR2Config, presign: createPresignedR2Url },
    organizationId,
    uploadedBy = null,
    deviceId = null,
    backupVersion = null,
    skipEntityCheck = false,
    input,
}) {
    const cfg = storage.getConfig();
    if (!cfg.configured) {
        throw new StorageError('Cloudflare R2 storage is not configured on this server.', 503, 'R2_UNCONFIGURED');
    }
    const valid = validateUploadInput(input);
    if (!skipEntityCheck) {
        await assertEntityBelongsToOrg(db, {
            organizationId,
            entityType: valid.entityType,
            entityId: valid.entityId,
        });
    }

    const existingRes = await db
        .from('file_objects')
        .select('*')
        .eq('organization_id', organizationId)
        .eq('idempotency_key', valid.idempotencyKey)
        .maybeSingle();
    if (existingRes.error) {
        throw new StorageError('Could not inspect existing upload metadata.', 503);
    }
    const existing = existingRes.data;
    if (existing) {
        const samePayload =
            existing.sha256 === valid.sha256 &&
            Number(existing.size_bytes) === valid.sizeBytes &&
            existing.entity_type === valid.entityType &&
            existing.entity_id === valid.entityId &&
            existing.category === valid.category;
        if (!samePayload) {
            throw new StorageError('Idempotency key was already used for a different file.', 409, 'CONFLICT');
        }
        if (existing.status === 'ready') {
            return { duplicate: true, file: publicFileRecord(existing), uploadUrl: null, method: null, headers: {} };
        }
        if (existing.status === 'pending') {
            const signed = storage.presign({
                method: 'PUT',
                key: existing.object_key,
                contentType: existing.mime_type,
                expiresSeconds: 300,
            });
            return {
                duplicate: false,
                resumed: true,
                file: publicFileRecord(existing),
                uploadUrl: signed.url,
                method: signed.method,
                headers: signed.headers,
                expiresInSeconds: signed.expiresInSeconds,
            };
        }
        throw new StorageError('This upload was previously deleted.', 409, 'DELETED');
    }

    const fileId = crypto.randomUUID();
    const objectKey = buildObjectKey({
        organizationId,
        category: valid.category,
        entityType: valid.entityType,
        entityId: valid.entityId,
        fileId,
        filename: valid.filename,
    });

    const insertRes = await db
        .from('file_objects')
        .insert({
            id: fileId,
            organization_id: organizationId,
            category: valid.category,
            entity_type: valid.entityType,
            entity_id: valid.entityId,
            device_id: deviceId,
            idempotency_key: valid.idempotencyKey,
            bucket: cfg.bucketName,
            object_key: objectKey,
            original_filename: valid.filename,
            mime_type: valid.mimeType,
            size_bytes: valid.sizeBytes,
            sha256: valid.sha256,
            storage_backend: 'cloudflare_r2',
            status: 'pending',
            backup_version: backupVersion,
            uploaded_by: uploadedBy,
        })
        .select('*')
        .single();
    if (insertRes.error || !insertRes.data) {
        if (insertRes.error?.code === '23505') {
            return initiateFileUpload({ db, storage, organizationId, uploadedBy, deviceId, backupVersion, skipEntityCheck, input });
        }
        throw new StorageError('Could not register file upload.', 503);
    }

    const signed = storage.presign({
        method: 'PUT',
        key: objectKey,
        contentType: valid.mimeType,
        expiresSeconds: 300,
    });

    return {
        duplicate: false,
        resumed: false,
        file: publicFileRecord(insertRes.data),
        uploadUrl: signed.url,
        method: signed.method,
        headers: signed.headers,
        expiresInSeconds: signed.expiresInSeconds,
    };
}

/**
 * Verifies the uploaded R2 object (existence, byte size, SHA-256 checksum, and SQLite gzip
 * header for desktop backups) before marking status = 'ready'.
 */
export async function completeFileUpload({
    db,
    storage = { head: headR2Object, getBuffer: getR2ObjectBuffer, remove: deleteR2Object },
    organizationId,
    fileId,
    expectedDeviceId = null,
}) {
    if (!isValidUuid(fileId)) throw new StorageError('Invalid file identifier.', 400);
    const { data: row, error } = await db
        .from('file_objects')
        .select('*')
        .eq('id', fileId)
        .eq('organization_id', organizationId)
        .maybeSingle();
    if (error) throw new StorageError('Could not load file metadata.', 503);
    if (!row) throw new StorageError('File not found for this shop.', 404, 'NOT_FOUND');
    if (expectedDeviceId && row.device_id !== expectedDeviceId) {
        throw new StorageError('Device does not own this upload.', 403, 'FORBIDDEN');
    }
    if (row.status === 'ready') {
        return { duplicate: true, file: publicFileRecord(row), rawRow: row };
    }
    if (row.status !== 'pending') {
        throw new StorageError('File cannot be finalized.', 409, 'INVALID_STATE');
    }

    const head = await storage.head(row.object_key);
    if (!head.exists) {
        throw new StorageError('Uploaded object was not found in storage.', 400, 'MISSING_OBJECT');
    }
    if (Number(head.contentLength) !== Number(row.size_bytes)) {
        throw new StorageError('Uploaded file size does not match metadata.', 422, 'SIZE_MISMATCH');
    }

    // Verify exact SHA-256 checksum for files <= 64 MiB (our max size cap).
    const downloaded = await storage.getBuffer(row.object_key);
    const actualHash = computeSha256Hex(downloaded.buffer);
    if (actualHash !== row.sha256) {
        await storage.remove(row.object_key).catch(() => {});
        throw new StorageError('Uploaded file checksum verification failed.', 422, 'CHECKSUM_MISMATCH');
    }

    if (row.category === 'desktop_backup') {
        try {
            const sqliteBytes = gunzipSync(downloaded.buffer, { maxOutputLength: 64 * 1024 * 1024 });
            if (sqliteBytes.subarray(0, 16).toString() !== 'SQLite format 3\0') {
                throw new Error('Invalid SQLite header');
            }
        } catch {
            await storage.remove(row.object_key).catch(() => {});
            throw new StorageError('Backup file is not a valid gzipped SQLite database.', 422, 'INVALID_BACKUP');
        }
    }

    const verifiedAt = new Date().toISOString();
    const updateRes = await db
        .from('file_objects')
        .update({ status: 'ready', verified_at: verifiedAt })
        .eq('id', row.id)
        .eq('organization_id', organizationId)
        .select('*')
        .single();
    if (updateRes.error || !updateRes.data) {
        throw new StorageError('Could not finalize file metadata.', 503);
    }
    return { duplicate: false, file: publicFileRecord(updateRes.data), rawRow: updateRes.data };
}

/**
 * Generates a short-lived signed GET URL after verifying organization scope and permissions.
 */
export async function authorizeFileDownload({
    db,
    storage = { presign: createPresignedR2Url },
    organizationId,
    fileId,
    userContext = null,
    inline = false,
}) {
    if (!isValidUuid(fileId)) throw new StorageError('Invalid file identifier.', 400);
    const { data: row, error } = await db
        .from('file_objects')
        .select('*')
        .eq('id', fileId)
        .eq('organization_id', organizationId)
        .eq('status', 'ready')
        .maybeSingle();
    if (error) throw new StorageError('Could not load file metadata.', 503);
    if (!row) throw new StorageError('File not found for this shop.', 404, 'NOT_FOUND');

    const rule = FILE_RULES[row.category];
    if (userContext && !canAccessPermission(userContext, rule?.permission || 'owner_only')) {
        throw new StorageError('You do not have permission to access this file.', 403, 'FORBIDDEN');
    }

    const useInline = Boolean(inline && rule?.inlineAllowed);
    const signed = storage.presign({
        method: 'GET',
        key: row.object_key,
        expiresSeconds: 120,
        responseContentDisposition: safeContentDisposition(row.original_filename, useInline),
        responseContentType: row.mime_type,
    });
    return {
        file: publicFileRecord(row),
        downloadUrl: signed.url,
        expiresInSeconds: signed.expiresInSeconds,
    };
}

/**
 * Soft-deletes metadata and removes the private object from R2 (strictly org-scoped).
 */
export async function deleteAuthorizedFile({
    db,
    storage = { remove: deleteR2Object },
    organizationId,
    fileId,
    userContext,
}) {
    if (!isValidUuid(fileId)) throw new StorageError('Invalid file identifier.', 400);
    const { data: row, error } = await db
        .from('file_objects')
        .select('*')
        .eq('id', fileId)
        .eq('organization_id', organizationId)
        .neq('status', 'deleted')
        .maybeSingle();
    if (error) throw new StorageError('Could not load file metadata.', 503);
    if (!row) throw new StorageError('File not found for this shop.', 404, 'NOT_FOUND');

    const rule = FILE_RULES[row.category];
    if (!canAccessPermission(userContext, rule?.permission || 'owner_only')) {
        throw new StorageError('You do not have permission to delete this file.', 403, 'FORBIDDEN');
    }

    if (row.storage_backend === 'cloudflare_r2') {
        await storage.remove(row.object_key);
    }

    const deletedAt = new Date().toISOString();
    const upd = await db
        .from('file_objects')
        .update({ status: 'deleted', deleted_at: deletedAt })
        .eq('id', row.id)
        .eq('organization_id', organizationId);
    if (upd.error) throw new StorageError('Could not mark file deleted.', 503);
    return { ok: true, id: row.id };
}
