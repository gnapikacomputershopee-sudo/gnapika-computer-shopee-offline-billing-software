import crypto from 'node:crypto';
import fs from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createClient } from '@supabase/supabase-js';
import {
    buildObjectKey,
    computeSha256Hex,
    getR2Config,
    getR2ObjectBuffer,
    putR2Object,
} from '../lib/cloudflareStorage.js';

// Load .env.local if present without printing secrets.
const envFile = new URL('../.env.local', import.meta.url);
if (fs.existsSync(envFile)) {
    for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
        const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
        if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
    }
}

const dryRun = process.argv.includes('--dry-run');
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!supabaseUrl || !serviceKey) {
    console.error('Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.');
    process.exit(1);
}
const r2 = getR2Config();
if (!dryRun && !r2.configured) {
    console.error('Missing CLOUDFLARE_R2_* env vars. Re-run with --dry-run to inspect legacy snapshots safely.');
    process.exit(1);
}

const sb = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });

const { data: devices, error: devErr } = await sb
    .from('desktop_backup_devices')
    .select('id,organization_id,label');
if (devErr) throw devErr;
const deviceMap = new Map(devices.map((d) => [d.id, d]));

const { data: snapshots, error: snapErr } = await sb
    .from('desktop_backup_snapshots')
    .select('device_id,version,payload,created_at')
    .order('created_at', { ascending: true });
if (snapErr) throw snapErr;

console.log(`Found ${snapshots.length} legacy backup snapshot(s) across ${devices.length} device(s).`);
let copied = 0;
let skipped = 0;

for (const snap of snapshots) {
    const dev = deviceMap.get(snap.device_id);
    if (!dev) {
        console.warn(`Skipping orphan snapshot device=${snap.device_id} version=${snap.version}`);
        skipped++;
        continue;
    }
    const gzBuffer = Buffer.from(snap.payload, 'base64');
    const sqliteBytes = gunzipSync(gzBuffer, { maxOutputLength: 64 * 1024 * 1024 });
    if (sqliteBytes.subarray(0, 16).toString() !== 'SQLite format 3\0') {
        throw new Error(`Invalid SQLite snapshot for device=${snap.device_id} version=${snap.version}`);
    }
    const sha256 = computeSha256Hex(gzBuffer);
    const idempotencyKey = `legacy-backup:${snap.device_id}:${snap.version}`;

    if (dryRun) {
        console.log(`[DRY-RUN] Would copy "${dev.label}" v${snap.version} (${gzBuffer.length} B gz, sha256=${sha256.slice(0, 12)}...)`);
        continue;
    }

    const existing = await sb
        .from('file_objects')
        .select('id,status,sha256')
        .eq('organization_id', dev.organization_id)
        .eq('idempotency_key', idempotencyKey)
        .maybeSingle();
    if (existing.error) throw existing.error;
    if (existing.data?.status === 'ready' && existing.data.sha256 === sha256) {
        console.log(`[SKIP] Already verified in R2: "${dev.label}" v${snap.version}`);
        skipped++;
        continue;
    }

    const fileId = existing.data?.id || crypto.randomUUID();
    const filename = `gnapika-backup-v${snap.version}.sqlite.gz`;
    const objectKey = buildObjectKey({
        organizationId: dev.organization_id,
        category: 'desktop_backup',
        entityType: 'desktop_backup_device',
        entityId: dev.id,
        fileId,
        filename,
    });

    await putR2Object({
        key: objectKey,
        body: gzBuffer,
        contentType: 'application/gzip',
        metadata: { sha256, version: String(snap.version), source: 'legacy_snapshot' },
    });

    // Verify copied object byte-for-byte before marking file_objects ready.
    const verified = await getR2ObjectBuffer(objectKey);
    const actualSha = computeSha256Hex(verified.buffer);
    if (actualSha !== sha256 || verified.buffer.length !== gzBuffer.length) {
        throw new Error(`Verification failed after copying "${dev.label}" v${snap.version}. Legacy row preserved.`);
    }

    const upsertRes = await sb.from('file_objects').upsert({
        id: fileId,
        organization_id: dev.organization_id,
        category: 'desktop_backup',
        entity_type: 'desktop_backup_device',
        entity_id: dev.id,
        device_id: dev.id,
        idempotency_key: idempotencyKey,
        bucket: r2.bucketName,
        object_key: objectKey,
        original_filename: filename,
        mime_type: 'application/gzip',
        size_bytes: gzBuffer.length,
        sha256,
        storage_backend: 'cloudflare_r2',
        status: 'ready',
        backup_version: snap.version,
        created_at: snap.created_at,
        verified_at: new Date().toISOString(),
    }, { onConflict: 'organization_id,idempotency_key' });
    if (upsertRes.error) throw upsertRes.error;

    console.log(`[VERIFIED] Copied "${dev.label}" v${snap.version} -> ${objectKey} (legacy row preserved)`);
    copied++;
}

console.log(`Done. copied=${copied}, skipped=${skipped}. Legacy desktop_backup_snapshots rows remain untouched.`);
