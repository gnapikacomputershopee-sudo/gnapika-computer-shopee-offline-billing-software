const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { makeBookingSync } = require('../booking-sync.cjs');

test('booking sync pulls idempotently, survives offline restart, and pushes sanitized status updates', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'gnapika-booking-sync-'));
  const syncKey = 'k'.repeat(32);
  let online = false;
  let remote = [
    {
      id: 'b-1',
      request_code: 'GCS-26-A7K9',
      service_id: 'srv-laptop-repair',
      erp_category_key: 'LAPTOP_REPAIR',
      service_type: 'store',
      customer_name: 'Ravi Kumar',
      phone: '+919493471414',
      phone_last4: '1414',
      device_brand_model: 'HP Pavilion',
      issue_summary: 'Battery not charging',
      preferred_date: '2026-12-30',
      address: null,
      status: 'RECEIVED',
      public_note: null,
      sync_state: 'PENDING',
      created_at: '2026-12-29T01:00:00.000Z',
      updated_at: '2026-12-29T01:00:00.000Z',
    },
  ];
  const pushedPayloads = [];

  const mockFetch = async (url, opts = {}) => {
    if (!online) throw new Error('Offline');
    if (opts.headers['X-Gnapika-Sync-Key'] !== syncKey) {
      return Response.json({ error: 'Unauthorized' }, { status: 401 });
    }
    if (String(url).includes('/api/v1/sync/service-requests')) {
      return Response.json({ bookings: remote.filter((b) => b.sync_state === 'PENDING') });
    }
    if (String(url).includes('/api/v1/sync/service-status')) {
      const body = JSON.parse(opts.body);
      pushedPayloads.push(body);
      for (const u of body.updates) {
        const row = remote.find((b) => b.request_code === u.requestCode);
        if (row) {
          row.sync_state = 'ACKED';
          if (!u.ackOnly) {
            row.status = u.status;
            row.public_note = u.publicNote;
          }
        }
      }
      return Response.json({ ok: true, updated: body.updates.length });
    }
    throw new Error('Unexpected URL ' + url);
  };

  let sync1 = makeBookingSync(folder, mockFetch);
  try {
    sync1.configure({ apiOrigin: 'https://gnapikacomputershopee.in', syncKey });
    const offlineAttempt = await sync1.syncOnce();
    assert.equal(offlineAttempt.offline, true);
    assert.equal(sync1.list().length, 0);

    online = true;
    const pulled = await sync1.syncOnce();
    assert.equal(pulled.pulled, 1);
    assert.equal(pulled.pushed, 1);
    assert.equal(sync1.list().length, 1);
    assert.equal(remote[0].sync_state, 'ACKED');

    // Update status while offline, close (simulate restart), then reconnect.
    online = false;
    sync1.setStatus('GCS-26-A7K9', 'READY', 'Replaced charging port — ready for pickup.');
    const retryOff = await sync1.syncOnce();
    assert.equal(retryOff.offline, true);
  } finally {
    sync1.close();
  }

  const sync2 = makeBookingSync(folder, mockFetch);
  try {
    assert.equal(sync2.status().pendingAckOrPush, 1);
    online = true;
    const pushed = await sync2.syncOnce();
    assert.equal(pushed.ok, true);
    assert.equal(pushed.pushed, 1);
    assert.equal(remote[0].status, 'READY');
    assert.equal(remote[0].public_note, 'Replaced charging port — ready for pickup.');
    assert.equal(sync2.status().pendingAckOrPush, 0);
  } finally {
    sync2.close();
    rmSync(folder, { recursive: true, force: true });
  }
});
