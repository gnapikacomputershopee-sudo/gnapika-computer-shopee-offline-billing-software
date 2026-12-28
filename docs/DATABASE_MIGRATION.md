# Database migration

The desktop applies numbered schema changes in a SQLite transaction, records them in `schema_migrations`, and rejects unrecognized migration histories. The migration currently adds tables and indexes. It retains existing invoice and posting rows, invoice numbers, cumulative payment amounts, and opening stock.

Use a verified backup for the read-only dry run.

```bash
cd "/home/tejanvk/Desktop/Tally clone"
baseline=$(cat "$HOME/.local/share/gnapika-erp-development/latest-baseline")
node desktop-windows/scripts/check-migration.cjs "$baseline/production-baseline.sqlite"
```

The script makes a temporary SQLite backup, opens that clone with the new store, compares counts and row digests, and reports integrity and foreign key checks. Missing historical payment allocations and stock movements require reconciliation. The script leaves the source database untouched.

The current backup has two products with negative opening stock. Verify the physical counts and missing or duplicate entries before approving an inventory adjustment. Production migration also requires explicit approval and a fresh verified backup. Desktop and cloud invoice histories still require separate reconciliation before live synchronization.
