# SQLite schema changes

| Version | Purpose |
| --- | --- |
| 1 | Records the existing customers, products, invoices, invoice series, postings, stock receipts, staff, attendance, expenses and directory schema. |
| 2 | Adds `suppliers`, `purchase_bills`, `stock_serials` and `service_details`. |
| 3 | Adds `payment_records`, `stock_movements` and `service_history` for new transactions. |
| 4 | Adds `business_requests` for idempotent local saves and `sync_outbox` for durable pending events. |
| 5 | Adds `quotation_details` with itemized quotation documents linked to the original directory records. |

The invoice view and purchase register keep cached cumulative paid amounts. New receipts and supplier payments update those amounts and post accounting entries in the same transaction that inserts their payment records. Runtime stock checks use the opening quantities held by the existing product table and update those quantities alongside movement records. Historical balances are preserved pending reconciliation. The schema does not reconstruct missing legacy events.
