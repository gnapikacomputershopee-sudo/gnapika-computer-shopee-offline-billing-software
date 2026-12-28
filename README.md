# Gnapika Desk

The billing application is in [billing-software](billing-software/README.md). It combines an installable offline sales register with a cloud dashboard for the shop's inventory, purchases, quotations, service jobs, customers, payments and accounts.

- [Windows and cloud setup](billing-software/README.md)
- [Database migration and deployment](billing-software/docs/deployment-instructions.md)

`Start-Gnapika.cmd` starts the locally configured production build on Windows. For the hosted app, open its `/terminal` address in Edge or Chrome and install **Gnapika Desk** after pairing the register.

For the standalone desktop app, see [Gnapika Desk Offline](desktop-windows/README.md). The Ubuntu package is in **Ubuntu release** and the Windows installer is in **Windows release**.

For local development, start the website on `http://127.0.0.1:8787`. Open **Settings → Desktop backups** to pair the separate snapshot backup. The previous phone preview was temporary. See the [ERP implementation progress](docs/IMPLEMENTATION_PROGRESS.md) and [Vercel deployment notes](docs/VERCEL_DEPLOYMENT.md).
