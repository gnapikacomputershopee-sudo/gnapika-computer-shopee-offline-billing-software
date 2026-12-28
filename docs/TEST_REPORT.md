# ERP test report

## Baseline

| Command or check | Result |
| --- | --- |
| `npm --prefix desktop-windows test` | Passed all four tests. Covers offline sales, receipts, collections, balanced postings, customer migration, password gate, and backup retry. |
| `npm --prefix billing-software test` | Passed both scripts. Covers IndexedDB invoice retry, numbering, and lock. Database checks cover atomic invoices and payments, duplicates, stock, rollback, grants, vouchers and ledger balances. |
| SQLite online backup verification | Passed `integrity_check`, `foreign_key_check` and compared table counts across the baseline and development copy. The production database connection was read-only. |

The baseline suite does not verify end-to-end desktop-to-cloud synchronization, installer upgrades, mobile runtime, or Tally feature parity.

## Remodelling work

| Check | Result |
| --- | --- |
| Desktop suite | Seven tests passed. The suite covers multi-item purchases, partial and final supplier payments, serialized stock, ledger paging, repair history, linked billing, rollback, and save-request replay across restarts. |
| Ubuntu desktop | Passed a disposable Electron GUI check for unlock, purchase entry, partial supplier payment, service intake and slip preview, job billing and invoice preview. |
| Desktop source launch | Confirmed the development launch wrote to its isolated data directory. |
| Website JS migration and dependency update | Passed the existing Node browser-register and PostgreSQL-compatible tests. Next.js 16.5.3 compiled on Node.js 24. A loopback check tested the anonymous redirect, staff sign-in, dashboard and authenticated purchase history. |
| Website production package audit | `npm audit --omit=dev` reported zero findings after updating Next.js, React and Zod in the workspace. |
| Website ESLint | Failed with 21 errors and 12 warnings. The remaining findings cover React state, effect and render patterns and image handling. |
| Expo JS migration | Android Expo export succeeded for 821 modules. No Android or iOS device run was performed. |
| Migration dry run | Four schema migrations passed integrity and foreign-key checks on a clone of the verified backup. Historical non-customer table digests matched. Two negative opening-stock balances require review. |
| Representative desktop benchmark | Completed against generated data. See [Performance report](PERFORMANCE_REPORT.md). |

Website hosting, scanner hardware, printer hardware and Windows runtime tests remain pending.
