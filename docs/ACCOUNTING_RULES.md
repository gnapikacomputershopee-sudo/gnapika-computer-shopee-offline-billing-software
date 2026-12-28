# Accounting rules in the development build

- New sales debit receivables and credit sales and output GST. Collections debit the payment account and credit receivables.
- Purchase invoices debit purchases and input GST and credit supplier payables. Supplier payments debit payables and credit cash or bank.
- A payment record remains separate from the invoice or purchase amount. Collections and supplier payments cannot exceed the current balance.
- Purchase lines store GST components and round each component to paise. Use either CGST/SGST or IGST on a line.
- Posted stock movements and payment records are created in the same transaction as their originating changes. A failed purchase, sale or payment leaves no partial postings.
- Opening balances drawn from older versions retain the recorded amount. Missing transaction references are reviewed in migration rather than filled from assumptions.

The current journal uses paired postings and a fixed chart. Period locks, immutable accounting corrections, general payment allocations, refund workflows, valuation, profit and loss, and balance sheets remain to be implemented or verified.
