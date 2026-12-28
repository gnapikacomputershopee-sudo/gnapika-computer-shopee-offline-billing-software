# Cloud cost estimation

Checked on 26 December 2026.

| Component | What to budget |
| --- | --- |
| Web hosting | Vercel Hobby excludes commercial operation. Netlify's credit-based Free plan has a 300-credit monthly hard cap. Estimate credits from production deploys, requests, bandwidth and function compute using the selected provider's terms. [Vercel terms](https://vercel.com/legal/terms) · [Netlify credit plans](https://docs.netlify.com/manage/billing/billing-for-credit-based-plans/credit-based-pricing-plans/) |
| Database and authentication | Supabase Free has 500 MB of database storage per project and can pause after low activity. Estimate database growth from invoices, indexes and retention, and separately account for authentication and egress. [Supabase pricing overview](https://supabase.com/kb/faqs/platform/database-only-cost) |
| Media | R2 Standard has monthly free allowances for 10 GB-month of storage, 1 million Class A operations and 10 million Class B operations. Estimate retained attachment bytes and operations separately. [R2 pricing](https://developers.cloudflare.com/r2/pricing/) |

No production usage or invoices were measured, so there is no confirmed monthly cost. Use observed staging workload before selecting or approving a paid plan.
