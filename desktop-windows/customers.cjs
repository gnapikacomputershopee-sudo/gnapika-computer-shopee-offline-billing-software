const { randomUUID } = require('node:crypto')

const customerColumns = [
  'name','phone','altPhone','email','address','gstin','company','type','contact','notes',
  'creditLimit','creditDays','phoneKey','altPhoneKey','emailKey',
]
const profileFields = customerColumns.slice(0, 12)
const billingFields = profileFields.slice(0, 6)

function contactNumber(value) {
  const compact = value.replace(/[\s().-]/g,'')
  const digits = compact.replace(/^\+/, '')
  if (!/^\d+$/.test(digits)) return compact.toLowerCase()
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2)
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1)
  return digits
}

function isWalkIn(name) {
  return /^(walk[ -]?in|counter|cash)(?: customer)?$/i.test(name)
}

function createCustomerBook(db, text, integer, transaction) {
  const query = sql => db.prepare(sql)
  const read = query('SELECT * FROM customers WHERE id=?')
  const put = query(`INSERT INTO customers (id,${customerColumns.join(',')})
    VALUES (?${',?'.repeat(customerColumns.length)})
    ON CONFLICT(id) DO UPDATE SET ${customerColumns.map(key=>`${key}=excluded.${key}`).join(',')}`)
  const lookupContact = query(`SELECT * FROM customers WHERE
    (phoneKey <> '' AND (phoneKey = ? OR phoneKey = ?)) OR
    (altPhoneKey <> '' AND (altPhoneKey = ? OR altPhoneKey = ?)) OR
    (emailKey <> '' AND emailKey = ?)
    ORDER BY name COLLATE NOCASE LIMIT 2`)

  function fields(input) {
    const name = text(input.name,'Customer name')
    const phone = text(input.phone,'Phone',40,true)
    const altPhone = text(input.altPhone,'Alternate phone',40,true)
    const email = text(input.email,'Email',160,true)
    const gstin = text(input.gstin,'GSTIN',30,true).toUpperCase()
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Enter a valid customer email.')
    return {
      name,phone,altPhone,email,gstin,
      address:text(input.address,'Address',500,true),
      company:text(input.company,'Company name',150,true),
      type:text(input.type,'Customer type',80,true),
      contact:text(input.contact,'Primary contact',150,true),
      notes:text(input.notes,'Notes',2000,true),
      creditLimit:integer(input.creditLimit ?? 0,'Credit limit',0,1_000_000_000_000),
      creditDays:integer(input.creditDays ?? 0,'Credit period',0,3650),
      phoneKey:contactNumber(phone),altPhoneKey:contactNumber(altPhone),emailKey:email.toLowerCase(),
    }
  }

  function candidates(value) {
    return lookupContact.all(value.phoneKey,value.altPhoneKey,value.phoneKey,value.altPhoneKey,value.emailKey)
  }

  function write(id,value) {
    put.run(id,...customerColumns.map(key=>value[key]))
    return read.get(id)
  }

  function save(input) {
    const value = fields(input)
    if (input.id && !read.get(input.id)) throw new Error('Saved customer not found.')
    if (candidates(value).some(match=>match.id!==input.id)) {
      throw new Error('That phone number or email is already assigned to a saved customer.')
    }
    return write(input.id || randomUUID(),value)
  }

  function forSale(input) {
    const value = fields({ ...input,name:input.customer })
    const draft = Object.fromEntries(billingFields.map(key=>[key,value[key]]))
    let current
    if (input.customerId) {
      current = read.get(input.customerId)
      if (!current) throw new Error('Saved customer not found.')
      const existingPhones = [current.phoneKey,current.altPhoneKey]
      const introduced = {
        phoneKey:existingPhones.includes(value.phoneKey) ? '' : value.phoneKey,
        altPhoneKey:existingPhones.includes(value.altPhoneKey) ? '' : value.altPhoneKey,
        emailKey:value.emailKey===current.emailKey ? '' : value.emailKey,
      }
      if (candidates(introduced).some(match=>match.id!==current.id)) {
        throw new Error('The new phone or email belongs to a different saved customer.')
      }
      // Preserve master-only fields and any contact details left blank at the counter.
      const update = { ...current }
      for (const key of billingFields) if (value[key]) update[key] = value[key]
      const normalized = fields(update)
      if (profileFields.some(key=>normalized[key]!==current[key])) current=write(current.id,normalized)
    } else if (!isWalkIn(value.name) || value.phoneKey || value.altPhoneKey || value.emailKey || value.gstin) {
      const matches = candidates(value)
      if (matches.length > 1) throw new Error('Choose the saved customer. These contact details match multiple records.')
      if (matches.length) {
        current=matches[0]
        const merged = { ...current }
        for (const key of billingFields) if (!current[key] && value[key]) merged[key]=value[key]
        if (profileFields.some(key=>merged[key]!==current[key])) current=write(current.id,fields(merged))
      } else if (!value.phoneKey && !value.altPhoneKey && !value.emailKey) {
        const byName = query('SELECT * FROM customers WHERE name=? COLLATE NOCASE LIMIT 2').all(value.name)
        current = byName.length===1 && !byName[0].phoneKey && !byName[0].altPhoneKey && !byName[0].emailKey &&
          billingFields.every(key=>!value[key] || value[key]===byName[0][key]) ? byName[0] : write(randomUUID(),value)
      } else {
        current=write(randomUUID(),value)
      }
    }
    if (current) {
      for (const key of billingFields) if (!draft[key] || (key==='name' && isWalkIn(draft.name))) draft[key]=current[key]
    }
    return { ...draft,customerId:current?.id }
  }

  function search(value='') {
    const term=text(value,'Search',160,true).toLowerCase()
    const number=contactNumber(term)
    const numeric= /^\d+$/.test(number) ? number : ''
    return query(`SELECT *, CASE WHEN
        (phoneKey<>'' AND phoneKey=?1) OR (altPhoneKey<>'' AND altPhoneKey=?1) OR
        (emailKey<>'' AND emailKey=?2) OR (gstin<>'' AND lower(gstin)=?2) THEN 1 ELSE 0 END AS exact
      FROM customers WHERE ?2='' OR instr(lower(name),?2)>0 OR instr(lower(company),?2)>0
        OR instr(lower(phone),?2)>0 OR instr(lower(altPhone),?2)>0
        OR instr(emailKey,?2)>0 OR instr(lower(gstin),?2)>0
        OR (?1<>'' AND (instr(phoneKey,?1)>0 OR instr(altPhoneKey,?1)>0))
      ORDER BY exact DESC,name COLLATE NOCASE,id LIMIT 100`).all({1:numeric,2:term})
  }

  function upgrade() {
    transaction(()=>{
      if (query("SELECT 1 FROM settings WHERE key='customer_book_v1'").get()) return
      const legacy=query("SELECT id,name,phone,details FROM directory WHERE kind='customers' ORDER BY date,rowid").iterate()
      for (const row of legacy) {
        const value=fields({ name:row.name,phone:row.phone,notes:row.details })
        write(row.id,value)
      }
      // Learn contacts from older saved bills without rewriting the invoice snapshots.
      const bills=query('SELECT customer,details FROM invoices ORDER BY date DESC,rowid DESC').iterate()
      for (const bill of bills) {
        const snapshot=JSON.parse(bill.details)
        if (isWalkIn(bill.customer) && !snapshot.phone && !snapshot.email && !snapshot.gstin) continue
        let value
        try { value=fields({ ...snapshot,name:bill.customer }) }
        catch { continue }
        const match=candidates(value)
        if (match.length===1) {
          const merged={...match[0]}
          for (const key of billingFields) if (!merged[key] && value[key]) merged[key]=value[key]
          if (profileFields.some(key=>merged[key]!==match[0][key])) write(merged.id,fields(merged))
        } else if (!match.length) {
          const named=query('SELECT * FROM customers WHERE name=? COLLATE NOCASE LIMIT 2').all(value.name)
          if (named.length===1 && !named[0].phoneKey && !named[0].altPhoneKey && !named[0].emailKey) {
            const merged={...named[0]}
            for (const key of billingFields) if (!merged[key] && value[key]) merged[key]=value[key]
            if (profileFields.some(key=>merged[key]!==named[0][key])) write(merged.id,fields(merged))
          } else if (!named.length || value.phoneKey || value.altPhoneKey || value.emailKey) {
            write(randomUUID(),value)
          }
        }
      }
      query("INSERT INTO settings VALUES('customer_book_v1','1')").run()
    })
  }
  return { search,save,forSale,upgrade, get:id=>read.get(id) }
}

module.exports = { createCustomerBook, contactNumber }
