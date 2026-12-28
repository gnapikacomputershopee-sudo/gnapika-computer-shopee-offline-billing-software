const { DatabaseSync,backup } = require('node:sqlite')
const { mkdtempSync,rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { createHash } = require('node:crypto')
const { openStore } = require('../store.cjs')

const legacyTables = [
  'products','invoices','invoice_sequences','postings','receipts','staff','staff_attendance','expenses','directory','customers',
]

function verify(db) {
  if (db.prepare('PRAGMA integrity_check').get().integrity_check!=='ok') throw new Error('SQLite integrity check failed.')
  if (db.prepare('PRAGMA foreign_key_check').get()) throw new Error('The database contains a foreign key violation.')
}

function summarize(db) {
  const known = db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?")
  return Object.fromEntries(legacyTables.map(table=>{
    if (!known.get(table)) return [table,null]
    const checksum = createHash('sha256')
    let count = 0
    for (const row of db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).iterate()) {
      checksum.update(JSON.stringify(row)+'\n')
      count++
    }
    return [table,{count,digest:checksum.digest('hex')}]
  }))
}

async function dryRun(source) {
  if (!source) throw new Error('Usage: node desktop-windows/scripts/check-migration.cjs PATH_TO_BACKUP')
  const scratch = mkdtempSync(join(tmpdir(),'gnapika-migration-'))
  const clone = join(scratch,'accounts.sqlite')
  try {
    const input = new DatabaseSync(source,{readOnly:true})
    let before
    try {
      verify(input)
      before = summarize(input)
      await backup(input,clone)
    } finally { input.close() }
    openStore(clone).close()
    const output = new DatabaseSync(clone,{readOnly:true})
    try {
      verify(output)
      const after = summarize(output)
      const historicalChanges = legacyTables.filter(table=>table!=='customers' &&
        before[table] && before[table].digest!==after[table]?.digest)
      const warnings = [
        'Historical inventory quantities are retained as opening stock. No historical stock movements were inferred.',
        'Historical paid totals are retained. Legacy payment records and allocations were not inferred.',
      ]
      const negativeStock = output.prepare('SELECT COUNT(*) AS count FROM products WHERE stock<0').get().count
      if (negativeStock) warnings.push(`${negativeStock} products have negative opening stock and need review.`)
      const counts = Object.fromEntries(legacyTables.map(table=>[table,{before:before[table]?.count ?? 0,after:after[table]?.count ?? 0}]))
      const versions = output.prepare('SELECT version,description FROM schema_migrations ORDER BY version').all()
      console.log(JSON.stringify({integrity:'ok',counts,versions,historicalChanges,warnings},null,2))
      if (historicalChanges.length) throw new Error('Stored historical rows changed')
    } finally { output.close() }
  } finally { rmSync(scratch,{recursive:true,force:true}) }
}

dryRun(process.argv[2]).catch(error=>{console.error(error.message);process.exitCode=1})
