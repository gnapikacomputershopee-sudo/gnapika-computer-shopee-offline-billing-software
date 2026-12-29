const { existsSync, readFileSync, renameSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');

/**
 * Outbound-only sync bridge connecting Gnapika Desk (offline-first SQLite)
 * to the public Cloudflare Worker + D1 booking/tracking queue at
 * https://gnapikacomputershopee.in/api/v1/sync/*.
 *
 * The shop PC initiates every HTTPS request outward — neither the local SQLite
 * database nor Supabase Postgres is ever exposed to public browsers.
 */
function makeBookingSync(folder, request = fetch, changed = () => {}) {
  const settingsPath = join(folder, 'booking-sync.json');
  const db = new DatabaseSync(join(folder, 'online-bookings.sqlite'));
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS bookings (
      request_code TEXT PRIMARY KEY,
      id TEXT NOT NULL,
      service_id TEXT NOT NULL,
      erp_category_key TEXT NOT NULL,
      service_type TEXT NOT NULL,
      customer_name TEXT NOT NULL,
      phone TEXT NOT NULL,
      phone_last4 TEXT NOT NULL,
      device_brand_model TEXT,
      issue_summary TEXT NOT NULL,
      preferred_date TEXT,
      address TEXT,
      status TEXT NOT NULL,
      public_note TEXT,
      ack_pending INTEGER NOT NULL DEFAULT 1,
      status_dirty INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS bookings_dirty_idx ON bookings(status_dirty, ack_pending);
  `);

  const upsertBooking = db.prepare(`
    INSERT INTO bookings (
      request_code, id, service_id, erp_category_key, service_type,
      customer_name, phone, phone_last4, device_brand_model, issue_summary,
      preferred_date, address, status, public_note, ack_pending, status_dirty,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?)
    ON CONFLICT(request_code) DO NOTHING
  `);
  const listPendingOut = db.prepare(`SELECT * FROM bookings WHERE ack_pending = 1 OR status_dirty = 1 LIMIT 50`);
  const markSynced = db.prepare(`UPDATE bookings SET ack_pending = 0, status_dirty = 0 WHERE request_code = ? AND updated_at = ?`);
  const updateLocalStatus = db.prepare(`
    UPDATE bookings SET status = ?, public_note = ?, status_dirty = 1, updated_at = ? WHERE request_code = ?
  `);
  const listAll = db.prepare(`SELECT * FROM bookings ORDER BY created_at DESC LIMIT 200`);

  let config = null;
  let lastMessage = 'Not configured';
  if (existsSync(settingsPath)) {
    try {
      const parsed = JSON.parse(readFileSync(settingsPath, 'utf8'));
      if (parsed?.apiOrigin && parsed?.syncKey) {
        config = { apiOrigin: String(parsed.apiOrigin).replace(/\/$/, ''), syncKey: String(parsed.syncKey) };
        lastMessage = 'Ready';
      }
    } catch {}
  }

  function configure({ apiOrigin, syncKey }) {
    const cleanOrigin = String(apiOrigin || '').trim().replace(/\/$/, '');
    const cleanKey = String(syncKey || '').trim();
    if (!/^https:\/\/[a-z0-9.-]+$/i.test(cleanOrigin) && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(cleanOrigin)) {
      throw new Error('Provide a valid HTTPS website origin.');
    }
    if (cleanKey.length < 24) {
      throw new Error('Sync key must be at least 24 characters.');
    }
    const next = { apiOrigin: cleanOrigin, syncKey: cleanKey };
    writeFileSync(settingsPath + '.next', JSON.stringify(next), { mode: 0o600 });
    renameSync(settingsPath + '.next', settingsPath);
    config = next;
    lastMessage = 'Ready';
    changed(status());
  }

  function status() {
    const pendingCount = listPendingOut.all().length;
    return { configured: Boolean(config), pendingAckOrPush: pendingCount, message: lastMessage };
  }

  function setStatus(requestCode, nextStatus, publicNote = '') {
    const now = new Date().toISOString();
    const res = updateLocalStatus.run(nextStatus, String(publicNote || '').slice(0, 240), now, requestCode);
    if (!res.changes) throw new Error('Booking not found locally.');
    changed(status());
  }

  async function syncOnce() {
    if (!config) return { pulled: 0, pushed: 0, configured: false };
    const headers = {
      'X-Gnapika-Sync-Key': config.syncKey,
      'Content-Type': 'application/json',
    };
    let pulled = 0;
    let pushed = 0;

    try {
      // 1. Pull newly submitted online bookings into local SQLite.
      const pullRes = await request(`${config.apiOrigin}/api/v1/sync/service-requests?limit=50`, {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(15_000),
      });
      if (!pullRes.ok) {
        lastMessage = pullRes.status === 401 ? 'Sync key rejected' : `Waiting to retry (${pullRes.status})`;
        changed(status());
        return { pulled, pushed, ok: false };
      }
      const data = await pullRes.json();
      for (const b of data.bookings || []) {
        const r = upsertBooking.run(
          b.request_code,
          b.id,
          b.service_id,
          b.erp_category_key,
          b.service_type,
          b.customer_name,
          b.phone,
          b.phone_last4,
          b.device_brand_model || null,
          b.issue_summary,
          b.preferred_date || null,
          b.address || null,
          b.status || 'RECEIVED',
          b.public_note || null,
          b.created_at,
          b.updated_at
        );
        if (r.changes) pulled++;
      }

      // 2. Push ACKs and sanitized status updates outward to Cloudflare D1.
      const outgoing = listPendingOut.all();
      if (outgoing.length > 0) {
        const updates = outgoing.map((row) =>
          row.status_dirty
            ? { requestCode: row.request_code, status: row.status, publicNote: row.public_note || '' }
            : { requestCode: row.request_code, ackOnly: true }
        );
        const pushRes = await request(`${config.apiOrigin}/api/v1/sync/service-status`, {
          method: 'POST',
          headers,
          signal: AbortSignal.timeout(15_000),
          body: JSON.stringify({ updates }),
        });
        if (!pushRes.ok) {
          lastMessage = `Status push waiting (${pushRes.status})`;
          changed(status());
          return { pulled, pushed, ok: false };
        }
        for (const row of outgoing) {
          markSynced.run(row.request_code, row.updated_at);
          pushed++;
        }
      }

      lastMessage = 'Synced';
      changed(status());
      return { pulled, pushed, ok: true };
    } catch {
      lastMessage = 'Offline — waiting to retry';
      changed(status());
      return { pulled, pushed, ok: false, offline: true };
    }
  }

  return {
    configure,
    status,
    syncOnce,
    setStatus,
    list: () => listAll.all(),
    close: () => db.close(),
  };
}

module.exports = { makeBookingSync };
