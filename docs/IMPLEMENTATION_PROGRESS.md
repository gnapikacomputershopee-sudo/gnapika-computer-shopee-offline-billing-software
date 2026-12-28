# ERP implementation progress

## Phase 0 — baseline

- Project inventory, operational paths and integrity risks are recorded in [Existing system audit](EXISTING_SYSTEM_AUDIT.md).
- Requirement groups and completion evidence are tracked in [Requirements traceability](REQUIREMENTS_TRACEABILITY.md).
- Created a read-only verified backup and a separate writable development snapshot using SQLite's online backup API. Both passed integrity and foreign-key checks and returned matching table counts. The artifacts are under the private `~/.local/share/gnapika-erp-development/` directory. No production database migration was run.
- Desktop and website automated suites passed in their baseline state. See [Test report](TEST_REPORT.md).
- Existing 1.2.0 installers remain available. New work is in the project sources.

## Implemented increments

- Phase 1 converted 159 application files across the website and Expo project, removed TypeScript build configuration, and changed desktop template packaging to copy JavaScript directly. Website and Android bundle builds passed. The Next.js dependency upgrade passed a local authenticated smoke test and cleared the reported package advisories. ESLint still has 21 errors and 12 warnings.
- Phase 2 added transactional SQLite migration versions and extracted tax-component rounding and fiscal-year series rules into the shared business core. Existing cloud SQL still calculates its own invoice totals.
- Phase 3 implemented desktop multi-line purchases, supplier payment history, stock movements, tracked serial sales, repair intake, status history, intake slips and service invoicing. Added an isolated migration check and paginated desktop ledger.
- Phase 4 groundwork added a persistent desktop outbox and transactional save-request replay checks. Cloud push/pull, device registration, conflict handling and reconciliation remain open.

## Next implementation phase

Phase 4 continues with an authenticated branch-scoped PostgreSQL inbox and commit-safe change log, followed by the desktop transport and integration tests. Reconcile the two negative opening-stock balances before production migration. Approval is required before changing the installed database, deploying a public site, or incurring hosting costs.
