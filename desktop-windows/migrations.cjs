const {installSharedFinance}=require('./shared-finance.cjs')
const {installBusinessJournal}=require('./business-sync.cjs')
const {fields}=require('./catalog-sync.cjs')

const revisions = [
  { description:'Baseline billing and customer tables',sql:`    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS invoice_sequences (year TEXT PRIMARY KEY, value INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS products (
      id TEXT PRIMARY KEY, sku TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL,
      barcode TEXT UNIQUE COLLATE NOCASE, price INTEGER NOT NULL, tax INTEGER NOT NULL, stock INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS invoices (
      id TEXT PRIMARY KEY, number TEXT NOT NULL UNIQUE, date TEXT NOT NULL, customer TEXT NOT NULL,
      subtotal INTEGER NOT NULL, tax INTEGER NOT NULL, total INTEGER NOT NULL, paid INTEGER NOT NULL,
      details TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS postings (
      id INTEGER PRIMARY KEY, date TEXT NOT NULL, kind TEXT NOT NULL, reference TEXT NOT NULL,
      memo TEXT NOT NULL, debit TEXT NOT NULL, credit TEXT NOT NULL, amount INTEGER NOT NULL CHECK (amount > 0)
    );
    CREATE TABLE IF NOT EXISTS receipts (
      id TEXT PRIMARY KEY, date TEXT NOT NULL, reference TEXT NOT NULL, supplier TEXT NOT NULL,
      product_id TEXT NOT NULL REFERENCES products(id), quantity INTEGER NOT NULL, unit_cost INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS invoice_date ON invoices (date DESC);
    CREATE INDEX IF NOT EXISTS posting_date ON postings (date DESC);
    CREATE TABLE IF NOT EXISTS staff (id TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL, phone TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS staff_attendance (
      staff_id TEXT NOT NULL REFERENCES staff(id), date TEXT NOT NULL, status TEXT NOT NULL, notes TEXT NOT NULL,
      PRIMARY KEY(staff_id,date)
    );
    CREATE TABLE IF NOT EXISTS expenses (id TEXT PRIMARY KEY, date TEXT NOT NULL, category TEXT NOT NULL,
      memo TEXT NOT NULL, method TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount>0));
    CREATE TABLE IF NOT EXISTS directory (id TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL, phone TEXT NOT NULL,
      details TEXT NOT NULL, date TEXT NOT NULL, status TEXT NOT NULL, amount INTEGER NOT NULL, reference TEXT NOT NULL);
    INSERT OR IGNORE INTO settings VALUES('backup_revision','0');
    CREATE TABLE IF NOT EXISTS customers (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, phone TEXT NOT NULL, altPhone TEXT NOT NULL,
      email TEXT NOT NULL, address TEXT NOT NULL, gstin TEXT NOT NULL, company TEXT NOT NULL,
      type TEXT NOT NULL, contact TEXT NOT NULL, notes TEXT NOT NULL,
      creditLimit INTEGER NOT NULL, creditDays INTEGER NOT NULL,
      phoneKey TEXT NOT NULL, altPhoneKey TEXT NOT NULL, emailKey TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS customers_phone_key ON customers(phoneKey);
    CREATE INDEX IF NOT EXISTS customers_alt_phone_key ON customers(altPhoneKey);
    CREATE INDEX IF NOT EXISTS customers_email_key ON customers(emailKey);
  ` },
  { description:'Purchase register and structured service jobs',sql:`    CREATE TABLE IF NOT EXISTS service_details (
      id TEXT PRIMARY KEY REFERENCES directory(id), data TEXT NOT NULL,
      invoice_id TEXT UNIQUE REFERENCES invoices(id)
    );
    CREATE TABLE IF NOT EXISTS suppliers (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, gstin TEXT NOT NULL, phone TEXT NOT NULL, address TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS purchase_bills (
      id TEXT PRIMARY KEY, date TEXT NOT NULL, supplier_id TEXT NOT NULL REFERENCES suppliers(id),
      reference TEXT NOT NULL COLLATE NOCASE, supplier TEXT NOT NULL, subtotal INTEGER NOT NULL,
      tax INTEGER NOT NULL, total INTEGER NOT NULL, paid INTEGER NOT NULL, details TEXT NOT NULL,
      UNIQUE (supplier_id,reference)
    );
    CREATE TABLE IF NOT EXISTS stock_serials (
      serial TEXT PRIMARY KEY COLLATE NOCASE, product_id TEXT NOT NULL REFERENCES products(id),
      purchase_id TEXT NOT NULL REFERENCES purchase_bills(id), sale_id TEXT REFERENCES invoices(id)
    );
  ` },
  { description:'Payment records, stock movements and service history',sql:`
    CREATE TABLE IF NOT EXISTS payment_records (
      id TEXT PRIMARY KEY, date TEXT NOT NULL, method TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount>0),
      invoice_id TEXT REFERENCES invoices(id), purchase_id TEXT REFERENCES purchase_bills(id),
      CHECK ((invoice_id IS NOT NULL) <> (purchase_id IS NOT NULL))
    );
    CREATE INDEX IF NOT EXISTS payment_invoice ON payment_records(invoice_id);
    CREATE INDEX IF NOT EXISTS payment_purchase ON payment_records(purchase_id);
    CREATE TABLE IF NOT EXISTS stock_movements (
      id TEXT PRIMARY KEY, product_id TEXT NOT NULL REFERENCES products(id), date TEXT NOT NULL,
      source_type TEXT NOT NULL CHECK(source_type IN ('sale','purchase','receipt')), source_id TEXT NOT NULL,
      line_index INTEGER NOT NULL CHECK(line_index>=0), quantity INTEGER NOT NULL CHECK(quantity<>0),
      UNIQUE(source_type,source_id,line_index)
    );
    CREATE INDEX IF NOT EXISTS stock_movement_product ON stock_movements(product_id,date);
    CREATE INDEX IF NOT EXISTS available_stock_serial ON stock_serials(product_id) WHERE sale_id IS NULL;
    CREATE TABLE IF NOT EXISTS service_history (
      id TEXT PRIMARY KEY, job_id TEXT NOT NULL REFERENCES directory(id),
      previous_status TEXT, status TEXT NOT NULL, recorded_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS service_job_history ON service_history(job_id,recorded_at);
  ` },
  { description:'Local idempotency keys and durable change queue',sql:`
    CREATE TABLE IF NOT EXISTS business_requests (
      request_id TEXT PRIMARY KEY, operation TEXT NOT NULL, digest TEXT NOT NULL,
      result TEXT NOT NULL, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sync_outbox (
      sequence INTEGER PRIMARY KEY AUTOINCREMENT, event_id TEXT NOT NULL UNIQUE,
      event_type TEXT NOT NULL, schema_version INTEGER NOT NULL CHECK(schema_version>0),
      entity_id TEXT NOT NULL, payload TEXT NOT NULL, created_at TEXT NOT NULL,
      acknowledged_at TEXT
    );
    CREATE INDEX IF NOT EXISTS unacknowledged_outbox ON sync_outbox(sequence) WHERE acknowledged_at IS NULL;
  ` },
  { description:'Structured quotation documents',sql:`
    CREATE TABLE IF NOT EXISTS quotation_details (
      id TEXT PRIMARY KEY REFERENCES directory(id), data TEXT NOT NULL CHECK(json_valid(data))
    );
    CREATE INDEX IF NOT EXISTS quotation_directory_reference ON directory(reference COLLATE NOCASE) WHERE kind='quotations';
  ` },
  { description:'Manual stock movements',sql:`
    CREATE TABLE stock_movements_new (
      id TEXT PRIMARY KEY, product_id TEXT NOT NULL REFERENCES products(id), date TEXT NOT NULL,
      source_type TEXT NOT NULL CHECK(source_type IN ('sale','purchase','receipt','manual')), source_id TEXT NOT NULL,
      line_index INTEGER NOT NULL CHECK(line_index>=0), quantity INTEGER NOT NULL CHECK(quantity<>0),
      UNIQUE(source_type,source_id,line_index)
    );
    INSERT INTO stock_movements_new SELECT * FROM stock_movements ORDER BY rowid;
    DROP TABLE stock_movements;
    ALTER TABLE stock_movements_new RENAME TO stock_movements;
    CREATE INDEX stock_movement_product ON stock_movements(product_id,date);
  ` },
  { description:'Reusable product HSN codes',sql:`
    ALTER TABLE products ADD COLUMN hsn TEXT NOT NULL DEFAULT '';
    WITH latest AS (
      SELECT line.value->>'productId' AS product_id,line.value->>'hsn' AS hsn,
        ROW_NUMBER() OVER (PARTITION BY line.value->>'productId' ORDER BY bill.date DESC,bill.rowid DESC,line.key DESC) AS position
      FROM purchase_bills bill, json_each(bill.details,'$.lines') line
      WHERE length(line.value->>'hsn') BETWEEN 4 AND 8 AND line.value->>'hsn' NOT GLOB '*[^0-9]*'
    )
    UPDATE products SET hsn=latest.hsn FROM latest WHERE latest.product_id=products.id AND latest.position=1;
  ` },
  { description:'Separate D-Bill register',sql:`
    CREATE TABLE d_bills (
      id TEXT PRIMARY KEY, number TEXT NOT NULL UNIQUE, date TEXT NOT NULL,
      customer TEXT NOT NULL, total INTEGER NOT NULL CHECK(total>=0), details TEXT NOT NULL CHECK(json_valid(details))
    );
    CREATE INDEX d_bill_date ON d_bills(date DESC);
  ` },
  { description:'Product catalogue and warranty details',sql:`
    ALTER TABLE products ADD COLUMN brand TEXT NOT NULL DEFAULT '';
    ALTER TABLE products ADD COLUMN model TEXT NOT NULL DEFAULT '';
    ALTER TABLE products ADD COLUMN category TEXT NOT NULL DEFAULT '';
    ALTER TABLE products ADD COLUMN unit TEXT NOT NULL DEFAULT 'NOS';
    ALTER TABLE products ADD COLUMN description TEXT NOT NULL DEFAULT '';
    ALTER TABLE products ADD COLUMN purchaseCost INTEGER CHECK(purchaseCost>=0);
    ALTER TABLE products ADD COLUMN warrantyProvider TEXT NOT NULL DEFAULT '';
    ALTER TABLE products ADD COLUMN warrantyMonths INTEGER NOT NULL DEFAULT 0 CHECK(warrantyMonths BETWEEN 0 AND 120);
    ALTER TABLE products ADD COLUMN warrantyTerms TEXT NOT NULL DEFAULT '';
  ` },
  { description:'Revision tracking for desktop sales sync',sql:`
    CREATE TABLE desktop_sales_changes (
      invoice_id TEXT PRIMARY KEY REFERENCES invoices(id),
      revision INTEGER NOT NULL
    );
    CREATE INDEX desktop_sales_revision ON desktop_sales_changes(revision);
    CREATE TABLE desktop_sales_cursors (device TEXT PRIMARY KEY, revision INTEGER NOT NULL);
    INSERT INTO desktop_sales_changes SELECT id,row_number() OVER (ORDER BY date,rowid) FROM invoices;
    INSERT INTO settings VALUES ('desktop_sales_revision',(SELECT COALESCE(MAX(revision),0) FROM desktop_sales_changes));
    CREATE TRIGGER desktop_sales_insert AFTER INSERT ON invoices BEGIN
      UPDATE settings SET value=CAST(value AS INTEGER)+1 WHERE key='desktop_sales_revision';
      INSERT INTO desktop_sales_changes SELECT NEW.id,CAST(value AS INTEGER) FROM settings WHERE key='desktop_sales_revision';
    END;
    CREATE TRIGGER desktop_sales_update AFTER UPDATE ON invoices BEGIN
      UPDATE settings SET value=CAST(value AS INTEGER)+1 WHERE key='desktop_sales_revision';
      UPDATE desktop_sales_changes SET revision=(SELECT CAST(value AS INTEGER) FROM settings WHERE key='desktop_sales_revision')
        WHERE invoice_id=NEW.id;
    END;
  ` },
  { description:'Track customer and product catalog changes',sql:`
    INSERT INTO settings VALUES ('catalog_revision','1'),('catalog_applying','0');
    CREATE TABLE desktop_catalog_changes (
      kind TEXT NOT NULL,id TEXT NOT NULL,revision INTEGER NOT NULL,PRIMARY KEY(kind,id));
    CREATE INDEX desktop_catalog_revision ON desktop_catalog_changes(revision);
    CREATE TABLE desktop_catalog_sent (
      device TEXT NOT NULL,kind TEXT NOT NULL,id TEXT NOT NULL,revision INTEGER NOT NULL,conflict INTEGER NOT NULL,PRIMARY KEY(device,kind,id));
    CREATE TABLE desktop_catalog_incoming (
      device TEXT NOT NULL,kind TEXT NOT NULL,cloud_id TEXT NOT NULL,id TEXT NOT NULL,PRIMARY KEY(device,kind,cloud_id));
    CREATE TABLE desktop_catalog_conflicts (
      device TEXT NOT NULL,kind TEXT NOT NULL,cloud_id TEXT NOT NULL,PRIMARY KEY(device,kind,cloud_id));
    CREATE TABLE desktop_catalog_cursor (device TEXT PRIMARY KEY,revision INTEGER NOT NULL);
    ${Object.entries(fields).map(([kind,columns])=>`
      INSERT INTO desktop_catalog_changes SELECT '${kind}',id,1 FROM ${kind};
      ${['INSERT','UPDATE OF '+columns.join(',')].map((op,index)=>`
        CREATE TRIGGER catalog_${kind}_${index} AFTER ${op} ON ${kind}
        WHEN (SELECT value FROM settings WHERE key='catalog_applying')='0'
        BEGIN
          UPDATE settings SET value=CAST(value AS INTEGER)+1 WHERE key='catalog_revision';
          INSERT INTO desktop_catalog_changes VALUES ('${kind}',NEW.id,(SELECT CAST(value AS INTEGER) FROM settings WHERE key='catalog_revision'))
          ON CONFLICT(kind,id) DO UPDATE SET revision=excluded.revision;
        END;
      `).join('')}
    `).join('')}
  ` },

  { description:'Journal for shop-wide record sync',apply:installBusinessJournal },
  { description:'Shared inventory and voucher changes',apply:installSharedFinance },
  { description:'Allow serial numbers on manual stock adjustments',sql:`
    CREATE TABLE stock_serials_new (
      serial TEXT PRIMARY KEY COLLATE NOCASE, product_id TEXT NOT NULL REFERENCES products(id),
      purchase_id TEXT REFERENCES purchase_bills(id), sale_id TEXT REFERENCES invoices(id)
    );
    INSERT INTO stock_serials_new(serial,product_id,purchase_id,sale_id)
      SELECT serial,product_id,purchase_id,sale_id FROM stock_serials;
    DROP TABLE stock_serials;
    ALTER TABLE stock_serials_new RENAME TO stock_serials;
    CREATE INDEX IF NOT EXISTS available_stock_serial ON stock_serials(product_id) WHERE sale_id IS NULL;
  ` },
  { description:'Allow repeated barcodes in stock serials',sql:`
    CREATE TABLE stock_serials_multi (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      serial TEXT NOT NULL COLLATE NOCASE,
      product_id TEXT NOT NULL REFERENCES products(id),
      purchase_id TEXT REFERENCES purchase_bills(id),
      sale_id TEXT REFERENCES invoices(id)
    );
    INSERT INTO stock_serials_multi(serial,product_id,purchase_id,sale_id)
      SELECT serial,product_id,purchase_id,sale_id FROM stock_serials;
    DROP TABLE stock_serials;
    ALTER TABLE stock_serials_multi RENAME TO stock_serials;
    CREATE INDEX IF NOT EXISTS stock_serial_lookup ON stock_serials(serial COLLATE NOCASE);
    CREATE INDEX IF NOT EXISTS available_stock_serial ON stock_serials(product_id) WHERE sale_id IS NULL;
  ` },
]

function migrateSchema(db,transaction) {
  transaction(()=>{
    db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY, description TEXT NOT NULL, applied_at TEXT NOT NULL
    )`)
    const installed = db.prepare('SELECT version,description FROM schema_migrations ORDER BY version').all()
    if (installed.some((entry,index)=>entry.version!==index+1 || entry.description!==revisions[index]?.description)) {
      throw new Error('This database schema is newer or does not match this version of Gnapika Desk.')
    }
    const save = db.prepare('INSERT INTO schema_migrations VALUES (?,?,?)')
    for (const [index,revision] of revisions.entries()) {
      if (index<installed.length) continue
      if (revision.apply) revision.apply(db)
      else db.exec(revision.sql)
      save.run(index+1,revision.description,new Date().toISOString())
    }
  })
}

module.exports = { migrateSchema }
