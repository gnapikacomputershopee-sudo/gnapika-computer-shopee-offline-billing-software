# Existing system audit

Baseline for the ERP remodelling. The installed Ubuntu package and existing release artifacts are version 1.2.0. This audit distinguishes the installed release from unshipped work in the project directory.

## Desktop

| Area | Verified code path and storage | Baseline disposition |
| --- | --- | --- |
| Application and local access | Electron main owns SQLite. The preload limits IPC to named operations. The unlock page uses a local verifier with salted scrypt, attempt throttling and an explicit lock. | Retain. Add user identities, permissions, device enrollment, and audit history. Review lifecycle and offline authorization. |
| Sales and print | Sales entry calls `sell`. The SQLite transaction updates `invoices`, `invoice_sequences`, `products`, `postings` and the customer book. The invoice snapshot renders through the website's tax print template. | Retain snapshot and print layout. Separate payments, allocations and stock movements. Introduce fixed precision rules and inventory ownership before posting across devices. |
| Customers | Sales autocomplete and the customer directory call `customers`. The `saveCustomer` operation writes `customers`. A startup upgrade reads older directory and invoice contacts. | Retain fields and invoice snapshots. Add versioned edits, conflict review and explicit merges. |
| Stock and purchases | Product editor and stock receipts use `products` and `receipts`. Legacy receipt posting debits purchases and credits supplier payables. The worktree also has a purchase register with `suppliers`, `purchase_bills` and `stock_serials`. | Keep the legacy history readable. Complete and verify the unshipped purchase workflow. Existing sales can decrement stock without checking sufficiency. |
| Payments and accounting | Payment collection increments `invoices.paid` and posts to `postings`. Voucher entry uses a fixed chart. The ledger calculates opening and period balances from postings. | Keep historic postings. Add immutable payment records, allocations, period locks, and complete accounting reports. |
| Services and quotations | The release stores summary repair and quotation records in `directory`. The worktree adds `service_details` and a service-to-invoice link. | Complete repair intake UI and status history. No existing desktop equivalents found for parts consumption, data recovery, warranty, RMA, AMC, or field services. |
| Staff and expenses | Staff, attendance and expense views call `staff`, `recordAttendance`, and `expense` against `staff`, `staff_attendance`, and `expenses`. Expenses create a posting. | Retain. Add identity mapping, corrections, payroll, and operational reports. |
| Backups | `VACUUM INTO` takes a consistent local snapshot. The paired desktop sends compressed copies to the Supabase backup RPC, tracks a revision and retries. | Keep backups separately. This path has no record-level merge or receiving side. Add restore, encryption and retention. |
| Desktop packaging | Electron Builder targets Ubuntu amd64 DEB and Windows x64 NSIS. User data is outside the application directory. | Preserve 1.2.0 artifacts. Test upgrades on a copy before any production migration. |

The unshipped desktop HTML references a missing operations script. The published 1.2.0 packages predate that change.

## Website

| Area | Verified code path and storage | Baseline disposition |
| --- | --- | --- |
| Authentication and access | Staff form uses Supabase Auth. Dashboard and server routes resolve `user_profiles`, `organizations`, and `organization_memberships`. Branch scoping also uses `branches` and `branch_memberships`. | Keep cloud identity. Audit organization and branch scope for every mutation before sharing a backend with desktops. |
| POS and offline register | The browser stores pending bills in IndexedDB. The service worker and client replay bills through the terminal API. Supabase functions record `pos_terminals`, `invoices`, `invoice_items`, `payments`, and stock effects atomically for the tested POS path. | Keep replay protection and series rules. This browser queue does not connect to the Electron database. |
| Billing register and collections | The invoice pages and payment form call billing and payments routes. SQL migrations implement payment collection and derive balances from cloud records. | Retain history. Unify financial rules and inventory claims across channels. |
| Purchase, products, suppliers, inventory and transfers | Purchase terminal calls purchases, suppliers and serial-check routes. Uses `suppliers`, `purchase_receipts`, `purchase_receipt_items`, `products`, `product_barcodes`, `product_categories`, `branch_products`, `inventory_balances`, `stock_movements`, `stock_transfers` and `stock_transfer_items`. | Retain search and field structure. Review multi-call mutations and decimal conversions for atomicity. Never import stock totals as movements. |
| Service management | Service booking reaches the services route and writes `service_jobs`, with separate status, parts and billing routes. Related rows use `service_status_history`, `service_job_parts` and customers. | Preserve web workflows. Verify cancellations, parts, posting, and duplicate billing on every surface. |
| Customers, CRM and AMC | Customer screens and lookup use `customers` and related addresses. CRM routes use `crm_leads`, `crm_activities`, `customer_devices`, and `amc_contracts`. | Keep website features. Reconcile with desktop master data before syncing. Warranty and RMA parity is open. |
| Quotations and incoming requests | Quotation and request routes use `quotations`, `customer_quotation_requests`, `customer_service_requests`, and `service_request_messages`. Staff can reply, change status, and convert requests. | Preserve submissions. Add authorized cloud-to-desktop delivery and idempotent conversion. |
| Attendance, staff, expenses and audit | Dashboard routes read or mutate `staff_attendance`, `daily_expenses`, memberships and `audit_logs`. | Preserve existing records. Complete immutable attendance corrections, payroll and audit coverage. |
| Accounts and reports | Accounts page calls the voucher route and accounting SQL functions. Reports aggregate invoices, payments and purchase or service data. | Keep tested collections, ledger and trial balance. Profit and loss, balance sheet and full stock valuation need verification or implementation. |
| Documents and media | Local browser printing uses invoice, purchase, quotation and service-slip templates. Customer uploads reach R2 helpers through a public route. Database includes `stored_documents`. | Preserve branding. Harden the upload boundary and implement private device attachment upload queues and scoped downloads. |
| Desktop backup page | Owner-only pairing issues a device token. RPC writes `desktop_backup_devices` and `desktop_backup_snapshots`. The owner page downloads the selected database. | Keep separate from transactional sync. The current preview tunnel and local web process are not durable cloud hosting. |

## Mobile and shared code

The Expo app has service booking, quotation request, booking history, chat, media capture, and upload screens. It calls the website's public routes through its API service. The desktop currently reuses the site's invoice template through a build-time conversion. Sales calculation logic is separate between the browser POS, desktop store, and cloud SQL.

## Data and security gates

- Desktop startup already sets WAL, foreign keys, synchronous writes, and a busy timeout. Schema creation is ad hoc and needs an explicit migration ledger.
- The desktop tax calculation, browser POS, and hosted SQL must be reconciled before exchanging posted records. Legacy amounts and document numbers must remain frozen.
- Product quantities and cumulative invoice payments currently have writable aggregate fields. Record-level ownership and idempotent underlying transactions are prerequisites for two-way sync.
- Add role and branch assertions to each privileged path. Existing local unlock controls IPC access. Disk and backup protection require separate controls.
- The browser and cloud environment keys are loaded from configuration. Do not include live keys in installers, logs, or source snapshots.
- No local LAN host, transactional desktop inbox or outbox, commit-safe shared cursor, protected backup restore wizard, or full GST filing integration was verified in the baseline.
