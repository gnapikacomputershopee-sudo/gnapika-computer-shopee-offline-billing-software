import fs from 'fs/promises';
import path from 'path';
import crypto from 'crypto';

const R2_REGION = 'auto';
const R2_SERVICE = 's3';
const MAX_UPLOAD_EXPIRES_SECONDS = 300;
const MAX_DOWNLOAD_EXPIRES_SECONDS = 120;

export function getR2Config() {
    const accountId = process.env.CLOUDFLARE_R2_ACCOUNT_ID?.trim() || '';
    const accessKeyId = process.env.CLOUDFLARE_R2_ACCESS_KEY_ID?.trim() || '';
    const secretAccessKey = process.env.CLOUDFLARE_R2_SECRET_ACCESS_KEY?.trim() || '';
    const bucketName = process.env.CLOUDFLARE_R2_BUCKET_NAME?.trim() || '';
    const endpointOverride = process.env.CLOUDFLARE_R2_ENDPOINT?.trim() || '';
    const publicUrl = process.env.CLOUDFLARE_R2_PUBLIC_URL?.trim().replace(/\/$/, '') || '';
    const endpoint = endpointOverride || (accountId ? `https://${accountId}.r2.cloudflarestorage.com` : '');
    const configured = Boolean(endpoint && accessKeyId && secretAccessKey && bucketName);
    return {
        configured,
        accountId,
        accessKeyId,
        secretAccessKey,
        bucketName,
        endpoint,
        endpointOverride: Boolean(endpointOverride),
        publicUrl,
    };
}

export function isR2Configured() {
    return getR2Config().configured;
}

export function sanitizeFilename(fileName, fallback = 'file.bin') {
    const base = path.basename(String(fileName || fallback)).replace(/[\u0000-\u001f\u007f]/g, '');
    const cleaned = base
        .replace(/[^A-Za-z0-9._-]+/g, '-')
        .replace(/-+/g, '-')
        .replace(/^[-.]+|[-.]+$/g, '');
    if (!cleaned) return fallback;
    if (cleaned.length <= 120) return cleaned;
    const ext = path.extname(cleaned).slice(0, 16);
    const stem = cleaned.slice(0, 120 - ext.length).replace(/[-.]+$/g, '') || 'file';
    return `${stem}${ext}`;
}

function sanitizeSegment(value, maxLen = 80) {
    const cleaned = String(value || '')
        .trim()
        .replace(/[^A-Za-z0-9_-]+/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, maxLen);
    if (!cleaned || cleaned === '.' || cleaned === '..') {
        throw new Error('Invalid object key segment.');
    }
    return cleaned;
}

export function buildObjectKey({ organizationId, category, entityType, entityId, fileId, filename }) {
    const safeOrg = sanitizeSegment(organizationId, 64);
    const safeCategory = sanitizeSegment(category, 48);
    const safeEntityType = sanitizeSegment(entityType, 48);
    const safeEntityId = sanitizeSegment(entityId, 80);
    const safeFileId = sanitizeSegment(fileId, 64);
    const safeName = sanitizeFilename(filename, 'file.bin');
    return `org/${safeOrg}/${safeCategory}/${safeEntityType}/${safeEntityId}/${safeFileId}-${safeName}`;
}

function encodeRfc3986(value) {
    return encodeURIComponent(value).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

function encodeS3KeyPath(key) {
    return key.split('/').map(encodeRfc3986).join('/');
}

function hmac(key, data) {
    return crypto.createHmac('sha256', key).update(data, 'utf8').digest();
}

function sha256Hex(data) {
    return crypto.createHash('sha256').update(data).digest('hex');
}

function formatAmzDate(date = new Date()) {
    const iso = date.toISOString().replace(/[:-]|\.\d{3}/g, '');
    return { amzDate: iso, dateStamp: iso.slice(0, 8) };
}

/**
 * Generates an AWS Signature V4 presigned URL for a private Cloudflare R2 object.
 * Keeps R2 credentials strictly server-side while giving clients short-lived access.
 */
export function createPresignedR2Url({
    method,
    key,
    contentType,
    expiresSeconds,
    responseContentDisposition,
    responseContentType,
    now = new Date(),
}) {
    const cfg = getR2Config();
    if (!cfg.configured) {
        throw new Error('Cloudflare R2 storage is not configured.');
    }
    const upperMethod = String(method || 'GET').toUpperCase();
    if (!['GET', 'PUT', 'HEAD'].includes(upperMethod)) {
        throw new Error('Unsupported presigned URL method.');
    }
    const cap = upperMethod === 'PUT' ? MAX_UPLOAD_EXPIRES_SECONDS : MAX_DOWNLOAD_EXPIRES_SECONDS;
    const ttl = Math.max(15, Math.min(cap, Math.floor(expiresSeconds || cap)));
    const { amzDate, dateStamp } = formatAmzDate(now);
    const credentialScope = `${dateStamp}/${R2_REGION}/${R2_SERVICE}/aws4_request`;
    const base = new URL(cfg.endpoint);
    const pathPrefix = base.pathname.replace(/\/+$/, '');
    const canonicalUri = `${pathPrefix}/${encodeRfc3986(cfg.bucketName)}/${encodeS3KeyPath(key)}`;

    const signedHeadersMap = new Map([['host', base.host]]);
    if (upperMethod === 'PUT' && contentType) {
        signedHeadersMap.set('content-type', contentType);
    }
    const sortedHeaderNames = [...signedHeadersMap.keys()].sort();
    const signedHeaders = sortedHeaderNames.join(';');
    const canonicalHeaders = sortedHeaderNames.map((name) => `${name}:${signedHeadersMap.get(name).trim()}\n`).join('');

    const queryEntries = [
        ['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'],
        ['X-Amz-Credential', `${cfg.accessKeyId}/${credentialScope}`],
        ['X-Amz-Date', amzDate],
        ['X-Amz-Expires', String(ttl)],
        ['X-Amz-SignedHeaders', signedHeaders],
    ];
    if (upperMethod === 'GET' && responseContentDisposition) {
        queryEntries.push(['response-content-disposition', responseContentDisposition]);
    }
    if (upperMethod === 'GET' && responseContentType) {
        queryEntries.push(['response-content-type', responseContentType]);
    }
    queryEntries.sort(([a, av], [b, bv]) => {
        const ka = encodeRfc3986(a);
        const kb = encodeRfc3986(b);
        return ka === kb ? encodeRfc3986(av).localeCompare(encodeRfc3986(bv)) : ka.localeCompare(kb);
    });
    const canonicalQuery = queryEntries
        .map(([k, v]) => `${encodeRfc3986(k)}=${encodeRfc3986(v)}`)
        .join('&');

    const canonicalRequest = [
        upperMethod,
        canonicalUri,
        canonicalQuery,
        canonicalHeaders,
        signedHeaders,
        'UNSIGNED-PAYLOAD',
    ].join('\n');

    const stringToSign = [
        'AWS4-HMAC-SHA256',
        amzDate,
        credentialScope,
        sha256Hex(canonicalRequest),
    ].join('\n');

    const kDate = hmac(`AWS4${cfg.secretAccessKey}`, dateStamp);
    const kRegion = hmac(kDate, R2_REGION);
    const kService = hmac(kRegion, R2_SERVICE);
    const kSigning = hmac(kService, 'aws4_request');
    const signature = crypto.createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');

    const url = `${base.protocol}//${base.host}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
    const headers = upperMethod === 'PUT' && contentType ? { 'Content-Type': contentType } : {};
    return { url, method: upperMethod, headers, expiresInSeconds: ttl };
}

async function createS3Client() {
    const cfg = getR2Config();
    if (!cfg.configured) {
        throw new Error('Cloudflare R2 storage is not configured.');
    }
    const { S3Client } = await import('@aws-sdk/client-s3');
    return {
        bucket: cfg.bucketName,
        s3: new S3Client({
            region: R2_REGION,
            endpoint: cfg.endpoint,
            forcePathStyle: cfg.endpointOverride,
            credentials: {
                accessKeyId: cfg.accessKeyId,
                secretAccessKey: cfg.secretAccessKey,
            },
        }),
    };
}

export async function headR2Object(key) {
    const { HeadObjectCommand } = await import('@aws-sdk/client-s3');
    const { s3, bucket } = await createS3Client();
    try {
        const res = await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
        return {
            exists: true,
            contentLength: Number(res.ContentLength ?? 0),
            contentType: res.ContentType || 'application/octet-stream',
            etag: res.ETag || null,
            metadata: res.Metadata || {},
        };
    } catch (err) {
        const status = err?.$metadata?.httpStatusCode;
        if (status === 404 || err?.name === 'NotFound' || err?.name === 'NoSuchKey') {
            return { exists: false };
        }
        throw err;
    }
}

export async function getR2ObjectBuffer(key) {
    const { GetObjectCommand } = await import('@aws-sdk/client-s3');
    const { s3, bucket } = await createS3Client();
    const res = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    const chunks = [];
    for await (const chunk of res.Body) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return {
        buffer: Buffer.concat(chunks),
        contentType: res.ContentType || 'application/octet-stream',
        etag: res.ETag || null,
    };
}

export async function putR2Object({ key, body, contentType, metadata }) {
    const { PutObjectCommand } = await import('@aws-sdk/client-s3');
    const { s3, bucket } = await createS3Client();
    await s3.send(new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: body,
        ContentType: contentType || 'application/octet-stream',
        Metadata: metadata,
    }));
    return { bucket, key };
}

export async function deleteR2Object(key) {
    const { DeleteObjectCommand } = await import('@aws-sdk/client-s3');
    const { s3, bucket } = await createS3Client();
    await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
}

export function computeSha256Hex(buffer) {
    return crypto.createHash('sha256').update(buffer).digest('hex');
}

export function safeContentDisposition(filename, inline = false) {
    const safe = sanitizeFilename(filename, 'download.bin').replace(/"/g, '');
    const mode = inline ? 'inline' : 'attachment';
    return `${mode}; filename="${safe}"`;
}

/**
 * Legacy helper retained for existing /api/public/upload callers.
 * When R2 is configured without CLOUDFLARE_R2_PUBLIC_URL (private bucket),
 * returns a short-lived signed download URL instead of fabricating an r2.dev URL.
 */
export async function uploadToCloudflareStorage(fileBuffer, fileName, contentType) {
    const cfg = getR2Config();
    const safeName = sanitizeFilename(fileName, contentType?.includes('audio') ? 'audio.webm' : 'upload.bin');
    const uniqueKey = `uploads/${Date.now()}-${crypto.randomBytes(6).toString('hex')}-${safeName}`;
    if (cfg.configured) {
        try {
            await putR2Object({
                key: uniqueKey,
                body: fileBuffer,
                contentType: contentType || 'application/octet-stream',
            });
            if (cfg.publicUrl) {
                return {
                    url: `${cfg.publicUrl}/${uniqueKey}`,
                    key: uniqueKey,
                    storageType: 'cloudflare_r2',
                };
            }
            const signed = createPresignedR2Url({
                method: 'GET',
                key: uniqueKey,
                expiresSeconds: MAX_DOWNLOAD_EXPIRES_SECONDS,
                responseContentDisposition: safeContentDisposition(safeName, false),
            });
            return {
                url: signed.url,
                key: uniqueKey,
                storageType: 'cloudflare_r2',
                private: true,
                expiresInSeconds: signed.expiresInSeconds,
            };
        } catch (r2Error) {
            console.warn('Cloudflare R2 upload failed, falling back to local storage:', r2Error);
        }
    }
    const uploadsDir = path.join(process.cwd(), 'public', 'uploads');
    await fs.mkdir(uploadsDir, { recursive: true });
    const localFileName = path.basename(uniqueKey);
    const localFilePath = path.join(uploadsDir, localFileName);
    await fs.writeFile(localFilePath, fileBuffer);
    return {
        url: `/uploads/${localFileName}`,
        key: uniqueKey,
        storageType: 'local_fallback',
    };
}
