const { createHash, randomUUID } = require('node:crypto');
const { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { basename, extname, join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const MIME_BY_EXT = {
  '.pdf': 'application/pdf',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.webm': 'audio/webm',
  '.mp3': 'audio/mpeg',
  '.gz': 'application/gzip',
};

function guessMime(filePath) {
  return MIME_BY_EXT[extname(filePath).toLowerCase()] || 'application/octet-stream';
}

function sha256Hex(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

/**
 * Persistent SQLite-backed upload queue for desktop invoice PDFs, purchase/repair
 * attachments, and desktop backup snapshots. Survives offline restarts and retries
 * idempotently via (organization_id, idempotency_key) + SHA-256 verification.
 */
function makeFileQueue(folder, getDevice, getApiUrl, changed = () => {}, request = fetch) {
  const spoolDir = join(folder, 'r2-upload-spool');
  mkdirSync(spoolDir, { recursive: true });
  const db = new DatabaseSync(join(folder, 'r2-upload-queue.sqlite'));
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS upload_queue (
      id TEXT PRIMARY KEY,
      device_id TEXT NOT NULL,
      category TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      backup_version INTEGER,
      filename TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      sha256 TEXT NOT NULL,
      idempotency_key TEXT NOT NULL,
      spool_path TEXT NOT NULL,
      remote_file_id TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      attempts INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      created_at TEXT NOT NULL,
      uploaded_at TEXT,
      UNIQUE(device_id, idempotency_key)
    );
    CREATE INDEX IF NOT EXISTS upload_queue_status_idx ON upload_queue(device_id, status, created_at);
  `);

  const insertItem = db.prepare(`
    INSERT INTO upload_queue (
      id, device_id, category, entity_type, entity_id, backup_version,
      filename, mime_type, size_bytes, sha256, idempotency_key, spool_path,
      status, attempts, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0, ?)
    ON CONFLICT(device_id, idempotency_key) DO NOTHING
  `);
  const listPending = db.prepare(`
    SELECT * FROM upload_queue WHERE device_id = ? AND status = 'pending' ORDER BY created_at ASC LIMIT 20
  `);
  const getByKey = db.prepare(`SELECT * FROM upload_queue WHERE device_id = ? AND idempotency_key = ?`);
  const getById = db.prepare(`SELECT * FROM upload_queue WHERE id = ?`);
  const markRemoteId = db.prepare(`UPDATE upload_queue SET remote_file_id = ? WHERE id = ?`);
  const markDone = db.prepare(`
    UPDATE upload_queue SET status = 'uploaded', remote_file_id = COALESCE(?, remote_file_id), uploaded_at = ?, last_error = NULL WHERE id = ?
  `);
  const markRetry = db.prepare(`
    UPDATE upload_queue SET attempts = attempts + 1, last_error = ? WHERE id = ?
  `);
  const countPending = db.prepare(`SELECT count(*) AS count FROM upload_queue WHERE device_id = ? AND status = 'pending'`);
  const countUploaded = db.prepare(`SELECT count(*) AS count FROM upload_queue WHERE device_id = ? AND status = 'uploaded'`);
  const listRecent = db.prepare(`
    SELECT id, category, entity_type, entity_id, backup_version, filename, size_bytes, status, attempts, last_error, created_at, uploaded_at
    FROM upload_queue WHERE device_id = ? ORDER BY created_at DESC LIMIT 30
  `);

  let closed = false;
  let running;
  let lastMessage = 'Ready';

  function status() {
    const device = getDevice();
    if (!device) return { configured: false, pending: 0, uploaded: 0, message: 'Not paired', items: [] };
    return {
      configured: true,
      pending: Number(countPending.get(device.device)?.count || 0),
      uploaded: Number(countUploaded.get(device.device)?.count || 0),
      message: lastMessage,
      items: listRecent.all(device.device),
    };
  }

  function notify(msg) {
    if (msg) lastMessage = msg;
    changed(status());
  }

  function enqueueBuffer({ category, entityType, entityId, filename, mimeType, buffer, idempotencyKey, backupVersion = null }) {
    const device = getDevice();
    if (!device) throw new Error('Pair this desktop with the cloud first.');
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) throw new Error('Cannot queue an empty file.');
    const sha256 = sha256Hex(buffer);
    const safeName = basename(String(filename || 'file.bin')).replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 120) || 'file.bin';
    const key = idempotencyKey || `${category}:${entityType}:${entityId}:${sha256}`;
    const existing = getByKey.get(device.device, key);
    if (existing) {
      if (existing.sha256 !== sha256) throw new Error('Upload key conflict with different file contents.');
      return { duplicate: true, item: existing };
    }
    const id = randomUUID();
    const spoolPath = join(spoolDir, `${id}-${safeName}`);
    writeFileSync(spoolPath, buffer, { mode: 0o600 });
    insertItem.run(
      id,
      device.device,
      category,
      entityType,
      String(entityId),
      backupVersion,
      safeName,
      mimeType || guessMime(safeName),
      buffer.length,
      sha256,
      key,
      spoolPath,
      new Date().toISOString()
    );
    notify('Queued for upload');
    return { duplicate: false, item: getById.get(id) };
  }

  function enqueueFile({ category, entityType, entityId, sourcePath, mimeType, idempotencyKey }) {
    const device = getDevice();
    if (!device) throw new Error('Pair this desktop with the cloud first.');
    const data = readFileSync(sourcePath);
    const result = enqueueBuffer({
      category,
      entityType,
      entityId,
      filename: basename(sourcePath),
      mimeType: mimeType || guessMime(sourcePath),
      buffer: data,
      idempotencyKey,
    });
    return result;
  }

  function cleanupSpool(spoolPath) {
    try {
      if (spoolPath && existsSync(spoolPath)) rmSync(spoolPath, { force: true });
    } catch {}
  }

  async function uploadSingleItem(item, device, apiUrl) {
    if (!existsSync(item.spool_path)) {
      markRetry.run('Queued file missing on disk', item.id);
      return { ok: false, transient: false };
    }
    const buffer = readFileSync(item.spool_path);
    const endpoint = `${apiUrl.replace(/\/$/, '')}/api/desktop-backups/upload`;

    const initRes = await request(endpoint, {
      method: 'POST',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(15_000),
      body: JSON.stringify({
        action: 'init',
        device: device.device,
        token: device.token,
        category: item.category,
        entityType: item.entity_type,
        entityId: item.entity_id,
        version: item.backup_version ?? undefined,
        filename: item.filename,
        mimeType: item.mime_type,
        sizeBytes: item.size_bytes,
        sha256: item.sha256,
        idempotencyKey: item.idempotency_key,
      }),
    });

    if (initRes.status === 503 || initRes.status === 404) {
      return { ok: false, unavailable: true };
    }
    if (!initRes.ok) {
      markRetry.run(`Init failed (${initRes.status})`, item.id);
      return { ok: false, transient: initRes.status >= 500 || initRes.status === 429 };
    }
    const initData = await initRes.json();
    if (initData.duplicate) {
      markDone.run(initData.file?.id || null, initData.file?.verifiedAt || new Date().toISOString(), item.id);
      cleanupSpool(item.spool_path);
      return { ok: true, duplicate: true, acceptedAt: initData.file?.verifiedAt || null };
    }

    const remoteFileId = initData.file?.id;
    if (!remoteFileId || !initData.uploadUrl) {
      markRetry.run('Invalid upload response', item.id);
      return { ok: false, transient: true };
    }
    markRemoteId.run(remoteFileId, item.id);

    const putRes = await request(initData.uploadUrl, {
      method: initData.method || 'PUT',
      headers: initData.headers || { 'Content-Type': item.mime_type },
      signal: AbortSignal.timeout(60_000),
      body: buffer,
    });
    if (!putRes.ok) {
      markRetry.run(`R2 upload failed (${putRes.status})`, item.id);
      return { ok: false, transient: true };
    }

    const doneRes = await request(endpoint, {
      method: 'POST',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(20_000),
      body: JSON.stringify({
        action: 'complete',
        device: device.device,
        token: device.token,
        fileId: remoteFileId,
      }),
    });
    if (!doneRes.ok) {
      markRetry.run(`Verification failed (${doneRes.status})`, item.id);
      return { ok: false, transient: doneRes.status >= 500 };
    }
    const doneData = await doneRes.json();
    const acceptedAt = doneData.acceptedAt || new Date().toISOString();
    markDone.run(remoteFileId, acceptedAt, item.id);
    cleanupSpool(item.spool_path);
    return { ok: true, duplicate: Boolean(doneData.duplicate), acceptedAt, file: doneData.file };
  }

  async function flush() {
    if (closed) return { uploaded: 0, unavailable: false };
    const device = getDevice();
    const apiUrl = getApiUrl?.();
    if (!device || !apiUrl) return { uploaded: 0, unavailable: true };
    const pending = listPending.all(device.device);
    if (!pending.length) {
      if (lastMessage !== 'All files synced') notify('All files synced');
      return { uploaded: 0, unavailable: false };
    }
    notify(`Uploading ${pending.length} queued file(s)...`);
    let uploaded = 0;
    let lastBackup = null;
    for (const item of pending) {
      if (closed) break;
      try {
        const res = await uploadSingleItem(item, device, apiUrl);
        if (res.unavailable) {
          notify('Cloudflare R2 not configured yet (kept queued)');
          return { uploaded, unavailable: true };
        }
        if (res.ok) {
          uploaded++;
          if (item.category === 'desktop_backup' && res.acceptedAt) {
            lastBackup = { version: item.backup_version, acceptedAt: res.acceptedAt };
          }
        }
      } catch {
        markRetry.run('Offline — waiting to retry', item.id);
        notify('Waiting to retry');
        return { uploaded, unavailable: false, offline: true };
      }
    }
    const remaining = Number(countPending.get(device.device)?.count || 0);
    notify(remaining === 0 ? 'All files synced' : `${remaining} file(s) waiting to retry`);
    return { uploaded, unavailable: false, lastBackup };
  }

  function run() {
    if (!running && !closed) {
      running = flush().finally(() => {
        running = undefined;
      });
    }
    return running;
  }

  const interval = setInterval(() => void run(), 20_000);

  return {
    status,
    enqueueBuffer,
    enqueueFile,
    run,
    close() {
      closed = true;
      clearInterval(interval);
      db.close();
    },
  };
}

module.exports = { makeFileQueue, guessMime, sha256Hex, copyFileSync };
