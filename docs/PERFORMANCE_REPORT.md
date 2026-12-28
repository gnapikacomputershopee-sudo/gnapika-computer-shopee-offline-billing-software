# Desktop performance report

Measured on Ubuntu x64 with an Intel Core i7-10870H and Node.js 22.23.3 in a temporary database. The generated fixture has 10,000 customers, 10,000 products, 50,000 invoices, 100,000 invoice items, 100,000 payments, 200,000 postings and 10,000 service jobs. No production records were used.

| Operation | Median | P95 |
| --- | ---: | ---: |
| Customer lookup | 8.99 ms | 9.47 ms |
| Filter loaded product list | 2.67 ms | 8.72 ms |
| Offline sale transaction | 0.59 ms | 0.83 ms |
| Invoice HTML rendering | 1.32 ms | 3.46 ms |
| Sales register query | 171.43 ms | 211.73 ms |
| Ledger and first 100 activity rows | 432.12 ms | 500.70 ms |

Database size was 74.47 MiB. SQLite store open took 1.87 ms and process RSS after the benchmark was 306 MiB. The previous full ledger benchmark returned all 200,000 activity rows and took 1,191.24 ms median. This measurement compares the old full query with the new paginated workflow. It includes SQL totals and page retrieval.

Full Electron startup, print spooling, PDF generation, network synchronization throughput, and report rendering were not measured. The register query still returns the entire result. Test pagination and search before scaling up the register UI.

```bash
node desktop-windows/scripts/build-invoice.cjs
node desktop-windows/scripts/benchmark.cjs
```
