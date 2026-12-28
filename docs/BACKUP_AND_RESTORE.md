# Backup and restore

In the installed desktop app, **Local backup** creates a consistent SQLite snapshot. **Cloud backup** can upload a compressed database copy once the device is paired. The owner can download the snapshot under the website's **Desktop backups** page.

For migration testing, use the read-only backup workflow in [Database migration](DATABASE_MIGRATION.md). It checks a temporary clone and preserves business records in the source snapshot. Check access permissions before storing backups on shared devices.

Production restore is a separate action that requires explicit authorization. The current build has no encrypted backup rotation or restore wizard. The development migration utility never replaces the live database.
