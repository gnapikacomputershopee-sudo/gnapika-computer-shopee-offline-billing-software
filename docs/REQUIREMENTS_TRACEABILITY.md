# ERP requirements traceability

| Brief sections | Baseline | Completion evidence required |
| --- | --- | --- |
| 1–6, 39–44. Architecture, audit, constraints and delivery | Existing Electron, Supabase/Next, Expo. Audit and baseline established. | Verified JavaScript builds, shared rules, phase reports and all release checks. |
| 7, 28, 35. Database, numbering and migration | SQLite snapshots and independent desktop/web numbering. | Transactional migrations, dry-run reconciliation, tested uniqueness across devices, explicit production approval. |
| 8, 9, 30, 34. Sync, conflicts, centre and scheduling | Desktop snapshot upload and separate IndexedDB invoice replay. | Durable, tested outbox/inbox, authenticated endpoints, safe cursors, conflict resolution, retries and reconciliation. |
| 10. Sales and POS | Desktop and web invoice creation, print, collections and search. | Complete sales documents, tender allocation, stock authority, reversals, discounts, thermal and audit tests. |
| 11–12. Purchases and inventory | Legacy desktop receipts, web purchase terminal, experimental desktop purchase and serial code. | Tested multi-line receipt and stock movement ledger, payables and supplier payments, returns, valuation, reservations and transfers. |
| 13–14, 20. Repair, recovery, warranty and field services | Desktop summary repairs, web service workflows and AMC. | Status history, parts and invoice tests, recoveries, RMA, warranty and field workflow acceptance. |
| 15–16, 21. Accounting, payments, cash and expenses | Trial balance, simple postings, collections, cloud vouchers and expense screens. | Immutable balanced journals, period locks, full allocation, reversals, cash/bank and verified financial statements. |
| 17. GST | Existing receipt and invoice tax fields. | Configurable component rates, correct rounding, reconciliations and verified integration boundaries. |
| 18–19, 22–24. Staff, CRM, refurbished, documents and mobile | Portal modules and partially overlapping desktop modules. | Payroll, CRM sync, buyback/stock lifecycle, file access and mobile-to-local request tests. |
| 25, 31–32. Reports, UI and navigation | Existing dashboard, ledger, invoice layout and keyboard shortcuts. | Functional authorized screen coverage and audited report totals. |
| 26–27. Security, authentication, organization and branches | Local app password, web staff auth and org membership. | Offline multi-user roles, revocable devices, isolation tests, protected local data and LAN authentication. |
| 29. Backup and recovery | Consistent SQLite snapshots and download. | Authorization, encryption, restore into isolated copy, recovery validation and replay tests. |
| 33. Cloud and cost | Temporary protected tunnel, Supabase configuration, R2 helpers. | Authorized durable deployment, deployment tests and verified commercial terms. |
| 36–38. Testing, performance, packaging | Baseline tests and installed 1.2.0 release. | Expanded test suite, measured representative dataset, upgrade and real OS installer verification. |

## Current verified increments

- The website and Expo source use JavaScript and JSX. Website build and Android bundle export passed.
- Desktop purchasing, supplier payments, repair intake, intake slips and invoice linkage work in the isolated development build.
- New payment and stock movement records are transactional. Local save replay and the durable outbox were tested across restarts.
- The migration dry run preserves history. Production data and published installers have not been migrated to this source build.
