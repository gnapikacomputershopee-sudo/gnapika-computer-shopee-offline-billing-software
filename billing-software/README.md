# Gnapika Desk

Gnapika Desk is a computer shop billing and accounts application with an offline Windows register and a responsive cloud workspace.

| Workspace | What it handles |
|---|---|
| Billing register | Product and barcode lookup, serial numbers, service charges, cash and credit sales, local printing and reprints, pending sync |
| Shop dashboard | Invoices and collections, inventory and transfers, suppliers and purchases, customers and CRM, quotations, services and repairs, staff and expenses |
| Accounts | Day book, account ledgers, trial balance, journal, receipt, payment and contra vouchers |
| Customer app | The separate Expo booking, quotation request and chat app from the original project |

## Install the billing register on Windows

In the running billing workspace, sign in as an owner or staff member with billing access. Open **Billing register**, then select **Enable offline billing** on a trusted Windows profile. Pairing downloads the product catalogue and reserves a terminal invoice series. Install the register through **Install app**, or use Edge or Chrome’s **Install this site as an app** command. Use the same origin and Windows browser profile when reopening it.

Use **F2** for customer, **F4** for barcode or product search and **F8** to save. The register saves the invoice, number and sync record together before attempting upload. The local sales register supports reprints. Once paired and left unlocked, the register can reopen, issue invoices and print even if the connection is down. The desktop keeps its assigned invoice number when the cloud acknowledges the bill.

The register retries as soon as it can and every five seconds while open. Supported browsers can also attempt background sync when the register is closed. If background sync is unavailable, the queue resumes when the dashboard or register reopens. Sync uses the account that saved the bill. Pending transactions remain visible and server rejections can be reviewed from the register or dashboard. Refresh the catalogue while online to download recent product changes.

Offline billing is confined to the sales register. Other admin workflows use the cloud connection. A device can sell from its cached catalogue during an outage, so inventory changes made at other counters are reflected after sync. Do not clear browser data or remove the browser profile while transactions are pending.

## Run or host the source

This build needs a PostgreSQL and Auth backend compatible with Supabase. The application has no licence fee. The cloud host and database are provided separately and can be self-hosted.

1. Install Node.js 24 or later and run `npm ci` in this folder.
2. Copy `.env.example` to `.env.local` and configure the Supabase URL, public key, and server-only service-role key.
3. Set up a fresh test database or migrate a copy of the old shop database using the [deployment guide](docs/deployment-instructions.md).
4. Run `npm run build`. Run `npm start` for standard self-hosting, or open [Start-Windows.cmd](Start-Windows.cmd) for a local Windows server at `http://127.0.0.1:8787/terminal`. For cloud access on phones and tablets, serve the same build over HTTPS.
5. Sign in, add a sample product, pair the register, and test a sale while connected and another during an outage.

The PDF layout keeps the shop’s invoice details and paper design. Tax handling follows the existing single-rate POS rules. The Accounts page includes the posted operational records and vouchers. Historical opening balances and inventory valuation require shop data and review. The build has no automated statutory filing.

## Verify the source

```sh
npm test
npx tsc --noEmit
npm run build
```

A deployment acceptance check should confirm Windows print alignment, the shop's invoice details, staff permissions, the existing data, and visibility from a separate phone or tablet. Test against a separate backend before switching from the existing billing site.
