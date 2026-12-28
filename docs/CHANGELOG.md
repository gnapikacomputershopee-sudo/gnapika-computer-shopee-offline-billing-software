# Changelog

## ERP development work

- Converted the website and customer app source to JavaScript and JSX.
- Added desktop purchases, supplier balances and payments, tracked serials, service intake, history, and printable service slips.
- Added numbered desktop database migrations and a read-only migration dry run.
- Added local transaction replay protection and a durable outbox for new business events.
- Improved the desktop ledger by aggregating totals in SQLite and paging the activity view.
- Added offline itemized quotations with customer lookup, buyer and consignee fields, website-style PDF printing, and share drafts.

## 1.2.0 installed release

- Offline desktop billing with a saved customer book, automatic search and autofill, and local app password protection.
