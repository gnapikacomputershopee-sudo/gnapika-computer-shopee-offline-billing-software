import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { gzipSync, gunzipSync } from 'node:zlib';
import { PGlite } from '@electric-sql/pglite';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import {
    computeSha256Hex,
    createPresignedR2Url,
    getR2Config,
} from '../lib/cloudflareStorage.js';
import {
    StorageError,
    authorizeFileDownload,
    completeFileUpload,
    deleteAuthorizedFile,
    initiateFileUpload,
} from '../lib/fileStorage.js';

/** Minimal Supabase-like query adapter over PGlite for real SQL + constraint testing. */
function makePgAdapter(db) {
    function from(table) {
        const state = {
            op: 'select',
            cols: '*',
            payload: null,
            filters: [],
            orderCol: null,
            orderAsc: true,
            limitN: null,
            singleMode: null,
        };
        const builder = {
            select(cols = '*') {
                if (state.op === 'select') state.cols = cols;
                return builder;
            },
            insert(payload) {
                state.op = 'insert';
                state.payload = Array.isArray(payload) ? payload[0] : payload;
                return builder;
            },
            update(payload) {
                state.op = 'update';
                state.payload = payload;
                return builder;
            },
            eq(col, val) {
                state.filters.push({ col, op: '=', val });
                return builder;
            },
            neq(col, val) {
                state.filters.push({ col, op: '<>', val });
                return builder;
            },
            order(col, opts = {}) {
                state.orderCol = col;
                state.orderAsc = opts.ascending !== false;
                return builder;
            },
            limit(n) {
                state.limitN = n;
                return builder;
            },
            maybeSingle() {
                state.singleMode = 'maybe';
                return new Promise((resolve, reject) => builder.then(resolve, reject));
            },
            single() {
                state.singleMode = 'single';
                return new Promise((resolve, reject) => builder.then(resolve, reject));
            },
            async then(resolve, reject) {
                try {
                    const params = [];
                    const where = () =>
                        state.filters.length
                            ? ' WHERE ' +
                              state.filters
                                  .map((f) => {
                                      params.push(f.val);
                                      return `"${f.col}" ${f.op} $${params.length}`;
                                  })
                                  .join(' AND ')
                            : '';

                    let res;
                    if (state.op === 'select') {
                        let sql = `SELECT ${state.cols} FROM "${table}"${where()}`;
                        if (state.orderCol) sql += ` ORDER BY "${state.orderCol}" ${state.orderAsc ? 'ASC' : 'DESC'}`;
                        if (state.limitN !== null) sql += ` LIMIT ${state.limitN}`;
                        res = await db.query(sql, params);
                    } else if (state.op === 'insert') {
                        const cols = Object.keys(state.payload);
                        const placeholders = cols.map((c) => {
                            params.push(state.payload[c]);
                            return `$${params.length}`;
                        });
                        const sql = `INSERT INTO "${table}" (${cols.map((c) => `"${c}"`).join(',')}) VALUES (${placeholders.join(',')}) RETURNING *`;
                        res = await db.query(sql, params);
                    } else if (state.op === 'update') {
                        const sets = Object.keys(state.payload).map((c) => {
                            params.push(state.payload[c]);
                            return `"${c}" = $${params.length}`;
                        });
                        const sql = `UPDATE "${table}" SET ${sets.join(',')}${where()} RETURNING *`;
                        res = await db.query(sql, params);
                    }

                    const rows = res.rows || [];
                    if (state.singleMode === 'maybe') {
                        resolve({ data: rows[0] ?? null, error: null });
                    } else if (state.singleMode === 'single') {
                        if (!rows[0]) resolve({ data: null, error: { code: 'PGRST116', message: 'Not found' } });
                        else resolve({ data: rows[0], error: null });
                    } else {
                        resolve({ data: rows, error: null });
                    }
                } catch (err) {
                    const out = { data: null, error: { code: err.code || 'ERROR', message: err.message } };
                    if (resolve) resolve(out);
                    else if (reject) reject(err);
                }
            },
        };
        return builder;
    }
    return { from };
}

/** Local S3/R2-compatible HTTP mock enforcing private presigned PUT/GET URLs. */
async function startMockR2() {
    const objects = new Map();
    const server = http.createServer(async (req, res) => {
        const parsed = new URL(req.url, 'http://127.0.0.1');
        const parts = parsed.pathname.split('/').filter(Boolean);
        const key = parts.slice(1).map(decodeURIComponent).join('/');
        if (!parsed.searchParams.has('X-Amz-Signature')) {
            res.writeHead(403).end('Private bucket — signature required');
            return;
        }
        if (req.method === 'PUT') {
            const chunks = [];
            for await (const c of req) chunks.push(c);
            objects.set(key, {
                body: Buffer.concat(chunks),
                contentType: req.headers['content-type'] || 'application/octet-stream',
            });
            res.writeHead(200, { ETag: '"mock-etag"' }).end();
            return;
        }
        if (req.method === 'GET') {
            const item = objects.get(key);
            if (!item) {
                res.writeHead(404).end();
                return;
            }
            const disp = parsed.searchParams.get('response-content-disposition');
            if (disp) res.setHeader('Content-Disposition', disp);
            res.writeHead(200, { 'Content-Type': item.contentType }).end(item.body);
            return;
        }
        res.writeHead(405).end();
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const port = server.address().port;
    const storage = {
        getConfig: () => ({
            configured: true,
            bucketName: 'gnapika-private-test',
            endpoint: `http://127.0.0.1:${port}`,
            accessKeyId: 'TEST_KEY',
            secretAccessKey: 'TEST_SECRET',
        }),
        presign: (opts) => createPresignedR2Url(opts),
        head: async (key) => {
            const item = objects.get(key);
            return item
                ? { exists: true, contentLength: item.body.length, contentType: item.contentType, etag: '"mock-etag"' }
                : { exists: false };
        },
        getBuffer: async (key) => {
            const item = objects.get(key);
            if (!item) throw new Error('Missing object');
            return { buffer: item.body, contentType: item.contentType };
        },
        remove: async (key) => {
            objects.delete(key);
        },
    };
    return { server, port, objects, storage };
}

async function setupDatabase(include021 = false) {
    const db = new PGlite({ extensions: { pg_trgm } });
    const sql = (name) => readFile(new URL('../db/' + name, import.meta.url), 'utf8');
    await db.exec('CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS; CREATE ROLE supabase_admin;');
    await db.exec(await sql('schema.sql'));
    const migrations = [
        '002_atomic_invoice_function.sql',
        '003_stock_functions.sql',
        '004_add_accessories_to_service_jobs.sql',
        '005_quotations_table.sql',
        '006_attendance_and_expenses.sql',
        '007_crm_expansion.sql',
        '008_customer_portal_and_requests.sql',
        '009_performance_indexes.sql',
        '010_replay_safe_pos_invoices.sql',
        '011_offline_terminal_series.sql',
        '012_accounts.sql',
        '013_private_shop_tables.sql',
        '014_invoice_collections.sql',
        '015_desktop_backups.sql',
        '016_online_records.sql',
        '017_desktop_sales_sync.sql',
        '018_billing_register.sql',
        '019_customer_product_sync.sql',
        '020_shop_business_records.sql',
    ];
    if (include021) migrations.push('021_shared_stock_accounts.sql');
    migrations.push('022_r2_file_storage.sql');
    for (const m of migrations) {
        await db.exec(await sql('migrations/' + m));
    }
    return db;
}

test('migration 022 applies cleanly without 021 (matches current live Supabase state)', async () => {
    const db = await setupDatabase(false);
    try {
        const priv = (await db.query("SELECT has_table_privilege('anon','file_objects','SELECT') AS a, has_table_privilege('authenticated','file_objects','SELECT') AS b")).rows[0];
        assert.equal(priv.a, false);
        assert.equal(priv.b, false);
        const rpcPriv = (await db.query("SELECT has_function_privilege('anon','verify_desktop_device(uuid,text)','EXECUTE') AS a, has_function_privilege('service_role','verify_desktop_device(uuid,text)','EXECUTE') AS s")).rows[0];
        assert.equal(rpcPriv.a, false);
        assert.equal(rpcPriv.s, true);
    } finally {
        await db.close();
    }
});

test('R2 private upload, download, cross-shop denial, permissions, deduplication, checksum check, and legacy backup preservation', async () => {
    const mock = await startMockR2();
    const prevEnv = {
        CLOUDFLARE_R2_ACCOUNT_ID: process.env.CLOUDFLARE_R2_ACCOUNT_ID,
        CLOUDFLARE_R2_ACCESS_KEY_ID: process.env.CLOUDFLARE_R2_ACCESS_KEY_ID,
        CLOUDFLARE_R2_SECRET_ACCESS_KEY: process.env.CLOUDFLARE_R2_SECRET_ACCESS_KEY,
        CLOUDFLARE_R2_BUCKET_NAME: process.env.CLOUDFLARE_R2_BUCKET_NAME,
        CLOUDFLARE_R2_ENDPOINT: process.env.CLOUDFLARE_R2_ENDPOINT,
    };
    process.env.CLOUDFLARE_R2_ACCOUNT_ID = 'local';
    process.env.CLOUDFLARE_R2_ACCESS_KEY_ID = 'TEST_KEY';
    process.env.CLOUDFLARE_R2_SECRET_ACCESS_KEY = 'TEST_SECRET';
    process.env.CLOUDFLARE_R2_BUCKET_NAME = 'gnapika-private-test';
    process.env.CLOUDFLARE_R2_ENDPOINT = `http://127.0.0.1:${mock.port}`;
    assert.equal(getR2Config().configured, true);

    const db = await setupDatabase(true);
    const adapter = makePgAdapter(db);
    try {
        const orgA = (await db.query("INSERT INTO organizations(name) VALUES ('Shop A') RETURNING id")).rows[0].id;
        const orgB = (await db.query("INSERT INTO organizations(name) VALUES ('Shop B') RETURNING id")).rows[0].id;
        const userA = (await db.query("INSERT INTO user_profiles(organization_id,email,full_name) VALUES ($1,'a@test.invalid','Owner A') RETURNING id", [orgA])).rows[0].id;
        const custA = (await db.query("INSERT INTO customers(organization_id,customer_name) VALUES ($1,'Buyer A') RETURNING id", [orgA])).rows[0].id;
        const prodA = (await db.query("INSERT INTO products(organization_id,sku,name) VALUES ($1,'SKU-A','Laptop') RETURNING id", [orgA])).rows[0].id;

        const invA = (await db.query(
            "SELECT (commit_pos_invoice($1,$2,$3,$4,NULL,'2026-12-28T10:00:00.000Z',$5,'Paid')).*",
            [crypto.randomUUID(), orgA, userA, custA, JSON.stringify({ items: [{ product_id: prodA, quantity: 1, unit_price: 50000, discount: 0 }], service_charge: 0, payment_method: 'Cash', amount_paid: 59000 })]
        )).rows[0].id;

        // 1. Direct unsigned GET to private bucket is denied.
        const unsignedRes = await fetch(`http://127.0.0.1:${mock.port}/gnapika-private-test/org/${orgA}/secret.pdf`);
        assert.equal(unsignedRes.status, 403);

        // 2. Sales invoice PDF storage is disabled by default (regenerate on demand).
        const pdfBytes = Buffer.from('%PDF-1.4\nGnapika supplier bill test\n%%EOF');
        const pdfSha = computeSha256Hex(pdfBytes);
        await assert.rejects(
            () => initiateFileUpload({
                db: adapter,
                storage: mock.storage,
                organizationId: orgA,
                uploadedBy: userA,
                input: {
                    category: 'invoice_pdf',
                    entityType: 'invoice',
                    entityId: invA,
                    filename: 'invoice-1.pdf',
                    mimeType: 'application/pdf',
                    sizeBytes: pdfBytes.length,
                    sha256: pdfSha,
                    idempotencyKey: `invoice_pdf:${invA}:${pdfSha}`,
                },
            }),
            (err) => err instanceof StorageError && err.status === 403 && err.code === 'CATEGORY_DISABLED'
        );

        // 2b. Create a purchase receipt and run upload -> PUT via short-lived presigned URL -> complete -> download.
        const supA = (await db.query(
            "INSERT INTO suppliers(organization_id,name) VALUES ($1,'Test Distributor') RETURNING id",
            [orgA]
        )).rows[0].id;
        const purA = (await db.query(
            "INSERT INTO purchase_receipts(organization_id,supplier_id,branch_id,receipt_number,receipt_date,status) VALUES ($1,$2,(SELECT id FROM branches WHERE organization_id=$1 LIMIT 1),'PUR-1','2026-12-28','RECEIVED') RETURNING id",
            [orgA, supA]
        )).rows[0].id;
        const init = await initiateFileUpload({
            db: adapter,
            storage: mock.storage,
            organizationId: orgA,
            uploadedBy: userA,
            input: {
                category: 'purchase_attachment',
                entityType: 'purchase_receipt',
                entityId: purA,
                filename: 'vendor-bill-1.pdf',
                mimeType: 'application/pdf',
                sizeBytes: pdfBytes.length,
                sha256: pdfSha,
                idempotencyKey: `purchase_attachment:${purA}:${pdfSha}`,
            },
        });
        assert.equal(init.duplicate, false);
        assert.ok(init.expiresInSeconds <= 300);

        const putRes = await fetch(init.uploadUrl, { method: 'PUT', headers: init.headers, body: pdfBytes });
        assert.equal(putRes.status, 200);

        const done = await completeFileUpload({
            db: adapter,
            storage: mock.storage,
            organizationId: orgA,
            fileId: init.file.id,
        });
        assert.equal(done.file.status, 'ready');
        assert.ok(done.file.verifiedAt);

        const dl = await authorizeFileDownload({
            db: adapter,
            storage: mock.storage,
            organizationId: orgA,
            fileId: init.file.id,
            userContext: { organization_id: orgA, isOwner: true, permissions: ['*'] },
        });
        assert.ok(dl.expiresInSeconds <= 120);
        const fetched = Buffer.from(await (await fetch(dl.downloadUrl)).arrayBuffer());
        assert.deepEqual(fetched, pdfBytes);

        // 3. Duplicate retry returns duplicate:true without creating a second row or object.
        const retry = await initiateFileUpload({
            db: adapter,
            storage: mock.storage,
            organizationId: orgA,
            uploadedBy: userA,
            input: {
                category: 'purchase_attachment',
                entityType: 'purchase_receipt',
                entityId: purA,
                filename: 'vendor-bill-1.pdf',
                mimeType: 'application/pdf',
                sizeBytes: pdfBytes.length,
                sha256: pdfSha,
                idempotencyKey: `purchase_attachment:${purA}:${pdfSha}`,
            },
        });
        assert.equal(retry.duplicate, true);
        assert.equal(retry.file.id, init.file.id);
        assert.equal(mock.objects.size, 1);

        // 4. Conflicting payload under same idempotencyKey fails 409.
        await assert.rejects(
            () => initiateFileUpload({
                db: adapter,
                storage: mock.storage,
                organizationId: orgA,
                uploadedBy: userA,
                input: {
                    category: 'purchase_attachment',
                    entityType: 'purchase_receipt',
                    entityId: purA,
                    filename: 'other.pdf',
                    mimeType: 'application/pdf',
                    sizeBytes: 99,
                    sha256: 'a'.repeat(64),
                    idempotencyKey: `purchase_attachment:${purA}:${pdfSha}`,
                },
            }),
            (err) => err instanceof StorageError && err.status === 409
        );

        // 5. Cross-shop access denial (Shop B cannot attach, download, or delete Shop A's files).
        await assert.rejects(
            () => initiateFileUpload({
                db: adapter,
                storage: mock.storage,
                organizationId: orgB,
                input: {
                    category: 'purchase_attachment',
                    entityType: 'purchase_receipt',
                    entityId: purA,
                    filename: 'evil.pdf',
                    mimeType: 'application/pdf',
                    sizeBytes: pdfBytes.length,
                    sha256: pdfSha,
                    idempotencyKey: 'cross-shop-attempt',
                },
            }),
            (err) => err instanceof StorageError && err.status === 404
        );
        await assert.rejects(
            () => authorizeFileDownload({
                db: adapter,
                storage: mock.storage,
                organizationId: orgB,
                fileId: init.file.id,
                userContext: { organization_id: orgB, isOwner: true, permissions: ['*'] },
            }),
            (err) => err instanceof StorageError && err.status === 404
        );
        await assert.rejects(
            () => authorizeFileDownload({
                db: adapter,
                storage: mock.storage,
                organizationId: orgA,
                fileId: init.file.id,
                userContext: { organization_id: orgA, isOwner: false, permissions: ['services'] },
            }),
            (err) => err instanceof StorageError && err.status === 403
        );
        await assert.rejects(
            () => deleteAuthorizedFile({
                db: adapter,
                storage: mock.storage,
                organizationId: orgB,
                fileId: init.file.id,
                userContext: { organization_id: orgB, isOwner: true, permissions: ['*'] },
            }),
            (err) => err instanceof StorageError && err.status === 404
        );

        // 6. Corrupt upload checksum rejection deletes corrupt object.
        const badBytes = Buffer.from('corrupt-body');
        const badInit = await initiateFileUpload({
            db: adapter,
            storage: mock.storage,
            organizationId: orgA,
            uploadedBy: userA,
            input: {
                category: 'purchase_attachment',
                entityType: 'purchase_receipt',
                entityId: purA,
                filename: 'bad.pdf',
                mimeType: 'application/pdf',
                sizeBytes: badBytes.length,
                sha256: 'f'.repeat(64),
                idempotencyKey: 'bad-checksum-test',
            },
        });
        await fetch(badInit.uploadUrl, { method: 'PUT', headers: badInit.headers, body: badBytes });
        await assert.rejects(
            () => completeFileUpload({ db: adapter, storage: mock.storage, organizationId: orgA, fileId: badInit.file.id }),
            (err) => err instanceof StorageError && err.code === 'CHECKSUM_MISMATCH'
        );
        assert.equal(mock.objects.size, 1);

        // 7. Device pairing verification & revoked device denial + backup SQLite verification.
        const token = 'z'.repeat(43);
        const deviceId = (await db.query(
            "INSERT INTO desktop_backup_devices(organization_id,label,token_hash) VALUES ($1,'Counter PC',sha256(convert_to($2,'UTF8'))) RETURNING id",
            [orgA, token]
        )).rows[0].id;
        assert.equal((await db.query('SELECT verify_desktop_device($1,$2) AS org', [deviceId, token])).rows[0].org, orgA);
        await assert.rejects(() => db.query('SELECT verify_desktop_device($1,$2)', [deviceId, 'w'.repeat(43)]), { code: '42501' });

        // Legacy backup preserved untouched while R2 backup verifies valid SQLite gzip header.
        const fakeSqlite = Buffer.concat([Buffer.from('SQLite format 3\0'), Buffer.alloc(64)]);
        const gz = gzipSync(fakeSqlite);
        await db.query('SELECT save_desktop_backup($1,$2,$3,$4)', [deviceId, token, 5, gz.toString('base64')]);
        const gzSha = computeSha256Hex(gz);
        const bkInit = await initiateFileUpload({
            db: adapter,
            storage: mock.storage,
            organizationId: orgA,
            deviceId,
            backupVersion: 6,
            skipEntityCheck: true,
            input: {
                category: 'desktop_backup',
                entityType: 'desktop_backup_device',
                entityId: deviceId,
                filename: 'gnapika-backup-v6.sqlite.gz',
                mimeType: 'application/gzip',
                sizeBytes: gz.length,
                sha256: gzSha,
                idempotencyKey: `desktop-backup:${deviceId}:6`,
            },
        });
        await fetch(bkInit.uploadUrl, { method: 'PUT', headers: bkInit.headers, body: gz });
        const bkDone = await completeFileUpload({ db: adapter, storage: mock.storage, organizationId: orgA, fileId: bkInit.file.id, expectedDeviceId: deviceId });
        assert.equal(bkDone.file.status, 'ready');
        const legacyCount = Number((await db.query('SELECT count(*) AS c FROM desktop_backup_snapshots WHERE device_id=$1', [deviceId])).rows[0].c);
        assert.equal(legacyCount, 1);
        assert.deepEqual(gunzipSync(await mock.storage.getBuffer(bkDone.rawRow.object_key).then((r) => r.buffer)), fakeSqlite);

        // Revoked device denied immediately.
        await db.query('UPDATE desktop_backup_devices SET revoked_at=now() WHERE id=$1', [deviceId]);
        await assert.rejects(() => db.query('SELECT verify_desktop_device($1,$2)', [deviceId, token]), { code: '42501' });

        // Delete authorized file removes object and marks row deleted.
        await deleteAuthorizedFile({
            db: adapter,
            storage: mock.storage,
            organizationId: orgA,
            fileId: init.file.id,
            userContext: { organization_id: orgA, isOwner: true, permissions: ['*'] },
        });
        await assert.rejects(
            () => authorizeFileDownload({
                db: adapter,
                storage: mock.storage,
                organizationId: orgA,
                fileId: init.file.id,
                userContext: { organization_id: orgA, isOwner: true, permissions: ['*'] },
            }),
            (err) => err instanceof StorageError && err.status === 404
        );
    } finally {
        await db.close();
        mock.server.close();
        for (const [k, v] of Object.entries(prevEnv)) {
            if (v === undefined) delete process.env[k];
            else process.env[k] = v;
        }
    }
});
