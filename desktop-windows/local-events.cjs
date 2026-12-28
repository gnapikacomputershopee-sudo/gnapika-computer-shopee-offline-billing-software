const { createHash,randomUUID } = require('node:crypto')

function fingerprint(value) {
  const payload = JSON.stringify(value,(key,item)=>{
    if (!item || typeof item!=='object' || Array.isArray(item)) return item
    return Object.fromEntries(Object.entries(item).sort(([left],[right])=>left<right ? -1 : Number(left>right)))
  })
  return createHash('sha256').update(payload).digest('hex')
}

function localEvents(db) {
  const find = db.prepare('SELECT operation,digest,result FROM business_requests WHERE request_id=?')
  const save = db.prepare('INSERT INTO business_requests VALUES (?,?,?,?,?)')
  const add = db.prepare(`INSERT INTO sync_outbox(event_id,event_type,schema_version,entity_id,payload,created_at)
    VALUES (?, ?, 1, ?, ?, ?)`)
  const waiting = db.prepare('SELECT count(*) AS count FROM sync_outbox WHERE acknowledged_at IS NULL')

  function once(operation,input,write) {
    const { requestId,...details } = input
    if (requestId===undefined) return write()
    if (typeof requestId!=='string' || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(requestId)) {
      throw new Error('Invalid save request identifier.')
    }
    const key = requestId.toLowerCase()
    const digest = fingerprint(details)
    const recorded = find.get(key)
    if (recorded) {
      if (recorded.operation!==operation || recorded.digest!==digest) throw new Error('That save request already has a different committed transaction.')
      return JSON.parse(recorded.result)
    }
    const result = write()
    save.run(key,operation,digest,JSON.stringify(result),new Date().toISOString())
    return result
  }

  return {
    once,
    enqueue(eventType,entityId,payload) {
      add.run(randomUUID(),eventType,entityId,JSON.stringify(payload),new Date().toISOString())
    },
    pendingCount:()=>waiting.get().count,
  }
}

module.exports = { localEvents }
