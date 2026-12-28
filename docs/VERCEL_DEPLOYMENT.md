# Vercel deployment

The Next.js application is rooted at `billing-software/`. Choose that root directory, the Next.js framework preset, and Node.js 24. The project uses the standard `npm ci` and `npm run build` commands. Keep SSR and route handlers enabled.

Configure a separate Supabase staging project using the existing migration guide. Set the keys from [the environment example](../billing-software/.env.example) in Vercel's environment settings. Keep the service-role key and R2 credentials server-side. Keep bootstrap credentials out of permanent deployment settings after creating the authorized account.

Test staff sign-in, organization boundaries, the offline web register, and invoice viewing on staging with the test database. Existing media access requires hardening before storing private customer files. The staged desktop migration and live sync remain separate release gates.

Vercel Hobby is restricted to personal or non-commercial use. Choose an eligible plan before deploying the live shop. [Vercel Terms of Service](https://vercel.com/legal/terms)

The Next.js build and a loopback instance were tested locally. No Vercel deployment was made.
