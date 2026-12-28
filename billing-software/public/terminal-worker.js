/* This worker caches the public billing shell and immutable assets. Account and
   sales API responses belong in their authenticated flow and never enter the cache. */
const SHELL = 'gnapika-terminal-shell-v1'
const ASSETS = 'gnapika-terminal-assets-v1'
let shellRefreshedAt = 0

async function prepareShell() {
  const response = await fetch('/terminal', { cache: 'reload' })
  if (!response.ok || response.redirected) throw new Error('Could not download the register shell.')
  const html = await response.clone().text()
  const dependencyPaths = [...new Set(Array.from(
    html.matchAll(/(?:src|href)="(\/_next\/static\/[^"#?]+)"/g), match => match[1],
  ))]
  const assets = await caches.open(ASSETS)
  await Promise.all(dependencyPaths.map(async path => {
    if (await assets.match(path)) return
    const asset = await fetch(path)
    if (!asset.ok) throw new Error('Could not download a register asset.')
    await assets.put(path, asset)
  }))
  const shell = await caches.open(SHELL)
  await shell.put('/terminal', response.clone())
  shellRefreshedAt = Date.now()
  return response
}

self.addEventListener('install', event => {
  event.waitUntil(prepareShell().then(() => self.skipWaiting()))
})

self.addEventListener('activate', event => {
  event.waitUntil(self.clients.claim())
})

self.addEventListener('message', event => {
  if (event.data !== 'prepare-register' || !event.ports[0]) return
  const port = event.ports[0]
  event.waitUntil(prepareShell().then(() => port.postMessage(true), () => port.postMessage(false)))
})

self.addEventListener('fetch', event => {
  const url = new URL(event.request.url)
  if (url.origin !== self.location.origin || event.request.method !== 'GET') return
  if (event.request.mode === 'navigate' && url.pathname === '/terminal') {
    if (Date.now() - shellRefreshedAt > 5 * 60 * 1000) {
      shellRefreshedAt = Date.now()
      event.waitUntil(prepareShell().catch(() => {}))
    }
    event.respondWith((async () => {
      const cached = await (await caches.open(SHELL)).match('/terminal')
      if (cached) {
        return cached
      }
      return prepareShell()
    })())
  } else if (url.pathname.startsWith('/_next/static/')) {
    event.respondWith((async () => {
      const cache = await caches.open(ASSETS)
      const cached = await cache.match(event.request)
      if (cached) return cached
      const response = await fetch(event.request)
      if (response.ok) await cache.put(event.request, response.clone())
      return response
    })())
  }
})

// Installed Chromium browsers may run this when the register is closed.
const BACKGROUND_SYNC = 'gnapika-upload-invoices'

function openRegisterDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('gnapika-billing-outbox')
    request.onupgradeneeded = () => request.transaction.abort()
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

function readRegisterValue(db, store, read) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store)
    const request = read(tx.objectStore(store))
    tx.oncomplete = () => resolve(request.result)
    tx.onabort = () => reject(tx.error)
  })
}

function updateUpload(db, bill, error) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['invoices', 'receipts'], 'readwrite', { durability: 'strict' })
    const queue = tx.objectStore('invoices')
    const receipts = tx.objectStore('receipts')
    if (error) {
      const saved = queue.get(bill.request_id)
      saved.onsuccess = () => {
        if (saved.result) queue.put({ ...saved.result, issue: error })
      }
    } else {
      const saved = receipts.get(bill.request_id)
      saved.onsuccess = () => {
        if (saved.result) receipts.put({ ...saved.result, synced: true })
      }
      queue.delete(bill.request_id)
    }
    tx.oncomplete = resolve
    tx.onabort = () => reject(tx.error)
  })
}

async function sendBackgroundBills() {
  const db = await openRegisterDatabase()
  try {
    if (!db.objectStoreNames.contains('terminal')) return
    const register = await readRegisterValue(db, 'terminal', store => store.get('register'))
    if (!register?.unlocked) return
    const scope = [register.organization_id, register.staff_id]
    const upload = async () => {
      const bills = await readRegisterValue(db, 'invoices', store => store.index('shop_staff').getAll(IDBKeyRange.only(scope)))
      for (const bill of bills.sort((a, b) => a.issued_at.localeCompare(b.issued_at))) {
        if (bill.issue || !bill.terminal_id) continue
        const active = await readRegisterValue(db, 'terminal', store => store.get('register'))
        if (!active?.unlocked || active.id !== register.id) return
        const response = await fetch('/api/billing/create', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(6000),
          body: JSON.stringify(bill),
        })
        if (response.status === 401 || response.status === 403) return
        if (response.status === 429 || response.status >= 500) throw new Error('Cloud billing is temporarily unavailable.')
        const result = await response.json().catch(() => null)
        if (response.ok && result?.invoice?.id === bill.request_id && result.invoice_number === bill.invoice_number) {
          await updateUpload(db, bill)
        } else if (!response.ok) {
          await updateUpload(db, bill, result?.error || 'The billing server rejected this invoice.')
        } else {
          throw new Error('Cloud billing did not confirm the saved invoice.')
        }
      }
    }
    if (self.navigator.locks) await self.navigator.locks.request('gnapika-billing-' + scope.join(':'), upload)
    else await upload()
  } finally {
    db.close()
    const pages = await self.clients.matchAll({ type: 'window' })
    for (const page of pages) page.postMessage('register-sync-complete')
  }
}

self.addEventListener('sync', event => {
  if (event.tag === BACKGROUND_SYNC) event.waitUntil(sendBackgroundBills())
})
