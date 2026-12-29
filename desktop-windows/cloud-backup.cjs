const { readFileSync, writeFileSync, mkdtempSync, rmSync, renameSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { gzipSync } = require('node:zlib')

function pairingFrom(code) {
  let config
  try { config = JSON.parse(code) } catch { throw new Error('Paste the pairing code from the website.') }
  if (!config || !/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(config.url) ||
      !/^(sb_publishable_[\w-]+|eyJ[\w.-]+)$/.test(config.key) ||
      !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(config.device) ||
      !/^[A-Za-z0-9_-]{43}$/.test(config.token)) {
    throw new Error('The desktop backup code is invalid.')
  }
  return { url:config.url,key:config.key,device:config.device,token:config.token }
}

function makeBackup(store, folder, changed, request = fetch, options = {}) {
  const settings = join(folder,'cloud-backup.json')
  const fileQueue = options.fileQueue || null
  const getApiUrl = options.getApiUrl || null
  let config
  let state
  let job
  let timer
  let generation = 0
  try {
    const saved = JSON.parse(readFileSync(settings,'utf8'))
    config = { ...pairingFrom(JSON.stringify(saved)), version: saved.version ?? -1, last: saved.last ?? null }
  } catch {}
  const status = () => ({ configured:!!config, last:config?.last || null, message:state || (config ? 'Ready' : 'Not paired') })
  const update = message => { state = message; changed(status()) }
  const persist = saved => {
    writeFileSync(settings+'.next',JSON.stringify(saved),{mode:0o600})
    renameSync(settings+'.next',settings)
  }
  async function uploadLegacy(active, selected, revision, compressed) {
    const response = await request(active.url+'/rest/v1/rpc/save_desktop_backup',{
      method:'POST', redirect:'error',headers:{apikey:active.key,'Content-Type':'application/json'},
      signal:AbortSignal.timeout(12_000),
      body:JSON.stringify({p_device_id:active.device,p_token:active.token,p_version:revision,p_payload:compressed.toString('base64')}),
    })
    if (selected !== generation) return
    if (!response.ok) {
      update([401,403,409].includes(response.status) ? 'Cloud pairing needs attention' : 'Waiting to retry')
      return
    }
    const acceptedAt = await response.json()
    if (typeof acceptedAt !== 'string' || !Number.isFinite(Date.parse(acceptedAt))) throw new Error('Invalid backup response.')
    const saved = { ...active,version:revision,last:acceptedAt }
    persist(saved)
    config = saved
    update('Backed up')
  }
  async function upload() {
    const active = config
    const selected = generation
    if (!active) return
    const revision = store.revision()
    const apiUrl = getApiUrl?.()
    if (revision === active.version) {
      // Flush any previously queued offline backups/files even when no new local write happened.
      if (fileQueue && apiUrl) {
        const flushed = await fileQueue.run()
        if (selected === generation && flushed?.lastBackup && flushed.lastBackup.version >= active.version) {
          const saved = { ...active, version: flushed.lastBackup.version, last: flushed.lastBackup.acceptedAt }
          persist(saved)
          config = saved
          update('Backed up')
        }
      }
      return
    }
    update('Uploading')
    let directory
    try {
      directory = mkdtempSync(join(tmpdir(),'gnapika-backup-'))
      const snapshot = join(directory,'accounts.sqlite')
      store.backup(snapshot)
      const raw = readFileSync(snapshot)
      if (raw.length > 64 * 1024 * 1024) {
        update('Too large for automatic upload. Use a local backup.')
        return
      }
      const compressed = gzipSync(raw)
      if (compressed.length > 64 * 1024 * 1024) {
        update('Too large for automatic upload. Use a local backup.')
        return
      }
      // Prefer private Cloudflare R2 via persistent queue when configured; fall back seamlessly to legacy RPC if R2 returns 503/404.
      if (fileQueue && apiUrl) {
        fileQueue.enqueueBuffer({
          category: 'desktop_backup',
          entityType: 'desktop_backup_device',
          entityId: active.device,
          backupVersion: revision,
          filename: `gnapika-backup-v${revision}.sqlite.gz`,
          mimeType: 'application/gzip',
          buffer: compressed,
          idempotencyKey: `desktop-backup:${active.device}:${revision}`,
        })
        const result = await fileQueue.run()
        if (selected !== generation) return
        if (result?.lastBackup && result.lastBackup.version === revision) {
          const saved = { ...active, version: revision, last: result.lastBackup.acceptedAt }
          persist(saved)
          config = saved
          update('Backed up')
          return
        }
        if (result?.unavailable) {
          if (compressed.length <= 6 * 1024 * 1024) {
            await uploadLegacy(active, selected, revision, compressed)
          } else {
            update('R2 unavailable — backup queued locally')
          }
          return
        }
        update('Waiting to retry')
        return
      }
      if (compressed.length > 6 * 1024 * 1024) {
        update('Too large for automatic upload. Use a local backup.')
        return
      }
      await uploadLegacy(active, selected, revision, compressed)
    } catch {
      if (selected === generation) update('Waiting to retry')
    } finally {
      if (directory) rmSync(directory,{recursive:true,force:true})
    }
  }
  function run() {
    if (job) return job
    job = upload().finally(()=>{job=undefined})
    return job
  }
  function schedule() {
    if (!config) return
    clearTimeout(timer)
    timer = setTimeout(()=>void run(),750)
  }
  const interval = setInterval(()=>void run(),20_000)
  return {
    status,run,schedule,device:()=>config,
    pair(code) {
      const proposed = { ...pairingFrom(code),version:-1,last:null }
      if (config && config.device === proposed.device && config.token === proposed.token) {
        schedule()
        return status()
      }
      persist(proposed)
      generation++
      config = proposed
      update('Waiting to upload')
      schedule()
      return status()
    },
    close() { clearInterval(interval); clearTimeout(timer); generation++ },
  }
}

module.exports = { makeBackup }
