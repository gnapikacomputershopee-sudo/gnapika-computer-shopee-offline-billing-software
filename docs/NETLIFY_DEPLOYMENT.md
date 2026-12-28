# Netlify deployment

Set the base directory to `billing-software/`. Use its `netlify.toml` build settings with the maintained Next.js adapter. The adapter handles App Router pages and API handlers. [Netlify's Next.js guide](https://docs.netlify.com/build/frameworks/framework-setup-guides/nextjs/overview/)

Configure a dedicated staging Supabase project and add its settings from [the environment example](../billing-software/.env.example). Scope the service-role key and R2 credentials to server use. Test sign-in, middleware redirects, protected route handlers, and invoice printing in an approved staging deployment before promoting a site.

Free has a hard limit of 300 credits per month under the current credit-based plan. Check the account's applicable agreement, plan availability and expected traffic before using it for the shop. [Netlify credit plans](https://docs.netlify.com/manage/billing/billing-for-credit-based-plans/credit-based-pricing-plans/) · [Netlify agreement](https://www.netlify.com/pdf/self-serve-subscription-agreement.pdf)

The project has a build configuration for Netlify. It has not been deployed or tested on Netlify.
