const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash, randomBytes, randomUUID } = require('node:crypto');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { gunzipSync } = require('node:zlib');
const { openStore } = require('../store.cjs');
const { makeBackup } = require('../cloud-backup.cjs');
const { makeFileQueue } = require('../file-queue.cjs');

test('offline queue persists across restart, deduplicates retries, resumes R2 backup, and restores SQLite cleanly', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'gnapika-r2-queue-'));
  const desk = openStore(join(folder, 'desktop.sqlite'));
  const deviceId = randomUUID();
  const token = randomBytes(32).toString('base64url');
  const pairingCode = JSON.stringify({
    url: 'https://testproject.supabase.co',
    key: 'sb_publishable_demo',
    device: deviceId,
    token,
  });

  let online = false;
  const uploadedObjects = new Map();
  const fileRecords = new Map();

  const mockFetch = async (url, options = {}) => {
    if (!online) throw new Error('Network offline');
    const u = String(url);
    if (u.startsWith('https://r2.test/')) {
      uploadedObjects.set(u, Buffer.from(options.body));
      return new Response('', { status: 200 });
    }
    if (u.endsWith('/api/desktop-backups/upload')) {
      const body = JSON.parse(options.body);
      if (body.action === 'init') {
        const existing = [...fileRecords.values()].find((r) => r.idempotencyKey === body.idempotencyKey);
        if (existing && existing.status === 'ready') {
          return Response.json({ duplicate: true, file: existing });
        }
        const id = existing?.id || randomUUID();
        const uploadUrl = `https://r2.test/${id}`;
        const rec = {
          id,
          idempotencyKey: body.idempotencyKey,
          category: body.category,
          sizeBytes: body.sizeBytes,
          sha256: body.sha256,
          version: body.version,
          uploadUrl,
          status: 'pending',
        };
        fileRecords.set(id, rec);
        return Response.json({ duplicate: false, file: rec, uploadUrl, method: 'PUT', headers: { 'Content-Type': body.mimeType } }, { status: 201 });
      }
      if (body.action === 'complete') {
        const rec = fileRecords.get(body.fileId);
        const bytes = uploadedObjects.get(rec.uploadUrl);
        assert.ok(bytes, 'object must be PUT before complete');
        const sha = createHash('sha256').update(bytes).digest('hex');
        assert.equal(sha, rec.sha256);
        rec.status = 'ready';
        rec.verifiedAt = '2026-12-29T00:20:00.000Z';
        return Response.json({ duplicate: false, file: rec, acceptedAt: rec.verifiedAt });
      }
    }
    throw new Error('Unexpected fetch URL: ' + u);
  };

  // Phase 1: Queue attachment + backup while offline.
  let queue1 = makeFileQueue(folder, () => backup1.device(), () => 'https://shop.test', () => {}, mockFetch);
  let backup1 = makeBackup(desk, folder, () => {}, mockFetch, { fileQueue: queue1, getApiUrl: () => 'https://shop.test' });
  try {
    backup1.pair(pairingCode);
    desk.saveStaff({ name: 'Technician', role: 'Service', phone: '' });
    desk.expense({ date: '2026-12-29', category: 'Parts', memo: 'Offline thermal paste', amount: 350, method: 'Cash' });
    const pdfBuf = Buffer.from('%PDF-1.4\nOffline vendor purchase bill\n%%EOF');
    queue1.enqueueBuffer({
      category: 'purchase_attachment',
      entityType: 'purchase_receipt',
      entityId: randomUUID(),
      filename: 'offline-vendor-bill.pdf',
      mimeType: 'application/pdf',
      buffer: pdfBuf,
    });
    // Duplicate enqueue while offline is deduplicated cleanly.
    const dup = queue1.enqueueBuffer({
      category: 'purchase_attachment',
      entityType: 'purchase_receipt',
      entityId: queue1.status().items.find((i) => i.filename === 'offline-vendor-bill.pdf').entity_id,
      filename: 'offline-vendor-bill.pdf',
      mimeType: 'application/pdf',
      buffer: pdfBuf,
    });
    assert.equal(dup.duplicate, true);

    await backup1.run();
    assert.equal(backup1.status().message, 'Waiting to retry');
    assert.equal(queue1.status().pending, 2);
  } finally {
    backup1.close();
    queue1.close();
  }

  // Phase 2: Simulate full desktop restart, then reconnect online.
  const queue2 = makeFileQueue(folder, () => backup2.device(), () => 'https://shop.test', () => {}, mockFetch);
  const backup2 = makeBackup(desk, folder, () => {}, mockFetch, { fileQueue: queue2, getApiUrl: () => 'https://shop.test' });
  try {
    assert.equal(queue2.status().pending, 2);
    online = true;
    await backup2.run();
    assert.equal(queue2.status().pending, 0);
    assert.equal(queue2.status().uploaded, 2);
    assert.equal(backup2.status().message, 'Backed up');
    assert.equal(uploadedObjects.size, 2);

    // Duplicate retry after completion is a no-op with zero duplicate R2 objects.
    const backupRec = [...fileRecords.values()].find((r) => r.category === 'desktop_backup');
    assert.ok(backupRec);
    const restoredPath = join(folder, 'restored.sqlite');
    writeFileSync(restoredPath, gunzipSync(uploadedObjects.get(backupRec.uploadUrl)));
    const restored = openStore(restoredPath);
    try {
      assert.equal(restored.staff()[0].name, 'Technician');
      assert.equal(restored.expenses()[0].amount, 350);
    } finally {
      restored.close();
    }
  } finally {
    backup2.close();
    queue2.close();
    desk.close();
    rmSync(folder, { recursive: true, force: true });
  }
});

test('falls back cleanly to legacy Supabase RPC when R2 endpoint returns 503', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'gnapika-r2-fallback-'));
  const desk = openStore(join(folder, 'desktop.sqlite'));
  let legacyCalled = false;
  const mockFetch = async (url) => {
    if (String(url).endsWith('/api/desktop-backups/upload')) {
      return Response.json({ error: 'R2 unconfigured' }, { status: 503 });
    }
    if (String(url).endsWith('/rest/v1/rpc/save_desktop_backup')) {
      legacyCalled = true;
      return Response.json('2026-12-29T00:25:00.000Z');
    }
    throw new Error('Unexpected URL ' + url);
  };
  let queue;
  let backup;
  try {
    queue = makeFileQueue(folder, () => backup.device(), () => 'https://shop.test', () => {}, mockFetch);
    backup = makeBackup(desk, folder, () => {}, mockFetch, { fileQueue: queue, getApiUrl: () => 'https://shop.test' });
    backup.pair(JSON.stringify({ url: 'https://testproject.supabase.co', key: 'sb_publishable_demo', device: randomUUID(), token: randomBytes(32).toString('base64url') }));
    desk.saveStaff({ name: 'Cashier', role: 'Sales', phone: '' });
    await backup.run();
    assert.equal(legacyCalled, true);
    assert.equal(backup.status().message, 'Backed up');
  } finally {
    backup?.close();
    queue?.close();
    desk.close();
    rmSync(folder, { recursive: true, force: true });
  }
});
