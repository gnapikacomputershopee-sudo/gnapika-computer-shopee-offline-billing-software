# Deployment

Use a test project first. Keep database backups and server secrets outside the source folder.

## Prepare the database

- **Fresh database.** Apply `db/schema.sql`, then apply every file in `db/migrations` in numerical order, from 002 through 015. Use the SQL editor or a PostgreSQL migration runner. Copy each complete file so its function bodies run intact.
- **Existing database.** Restore a backup into a separate test project first. Compare its migrations with the source and apply missing files in order. Test the account and opening balances before moving live billing.
- Keep public staff registrations disabled in Supabase Auth. Authorize users through the owner setup script and **Staff & Roles**.
- For a fresh installation, set the `GNAPIKA_OWNER_` values in `.env.local` and run `node --env-file=.env.local scripts/create_owner.mjs`. The script creates a new owner profile and uses the supplied password without printing it. Use `GNAPIKA_ORGANIZATION_ID` if more than one organization exists.
- On a restored database, confirm the owner's Auth ID matches its profile and organization membership. Review existing staff permissions in **Staff & Roles**. Legacy permissions previously stored in editable user metadata need to be reassigned through the owner controls.
- Apply the original object storage settings only if you use attachment upload. The customer companion is configured separately in `customer-app`.

## Publish the cloud workspace

Set the environment variables from `.env.example` in the hosting environment. Use `npm ci`, `npm run build`, and `npm start` for the Node service, or use a Next.js-compatible host. Expose the application over HTTPS. Keep the Supabase service-role key server-side.

Use the same HTTPS origin on Windows, tablets and phones. Cloud pages open under `/dashboard`; the installable sales register opens under `/terminal`. A windows-only build can use `Start-Windows.cmd` on the PC. Browser storage is separate for each origin, so sync any pending bills before changing the terminal’s address.

## Check before switching

1. Add a sample supplier, product and customer. Pair the Windows register while connected.
2. Create a sample sale online. Open the invoice on a second device and confirm its payment and inventory movement.
3. Disconnect the terminal, close and reopen the register, save and print a sample invoice, then reconnect. Confirm the same invoice number and one posting in the cloud, even after retrying.
4. Post a test voucher and a partial payment. Compare the sales register, journal, ledgers and trial balance. Reconcile restored historical balances with the shop's records.
5. Configure database backups and verify the shop's physical printer. The terminal's local storage holds unsynced sales until the cloud confirms them.
