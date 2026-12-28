# Gnapika Desk Offline

The desktop app includes its runtime and opens without Node.js, a browser, a cloud account or an internet connection.

- **Ubuntu x64:** Install `Gnapika-Desk-Offline-Ubuntu-amd64.deb` from **Ubuntu release**, then open **Gnapika Desk Offline** from Applications. To install from a terminal, run `sudo apt install ./Gnapika-Desk-Offline-Ubuntu-amd64.deb` from the package's directory.
- **Windows x64:** Run the setup executable in **Windows release**, then open the desktop shortcut.

Start in **Products & stock** to add items and barcodes, or select **Add service / manual line** in **Sales entry**. Use **Stock receipts** to receive purchases. To bill, add items, enter the customer and payment, and press **F8**. A saved bill can be printed or exported as a PDF. Use **Sales register** for older invoices and payment collections, and **Accounts** for the day book, trial balance and vouchers.

The data is stored as `accounts.sqlite` in the current user's application-data folder. On Ubuntu the default folder is `~/.config/gnapika-desk-offline/`. **Back up data** creates a consistent local copy. This offline desktop edition keeps its own records. The existing Supabase test website uses its separate database.

Run development checks from this directory with `npm test`. After `npm ci`, use `npm run build:ubuntu` to package Ubuntu or `npm run build:windows` to package Windows.

## ERP development build

From the project root, run `npm --prefix desktop-windows start`. On Ubuntu the source build uses `~/.config/gnapika-desk-offline-development/`. It creates and migrates its own database. The installed 1.2.0 app uses the production data directory.

In the source build, **Purchases** supports multiple lines, supplier details, purchase tax, serials, and later supplier payments. **Services** supports detailed intake, status history, intake slips, and billing the job. The migration dry run and production gates are documented in [Database migration](../docs/DATABASE_MIGRATION.md).

The **Sales counter** keeps customer details, the item grid, tax totals and payment on one screen. Press **F9** to scan or find an item, use the arrow keys to choose, and press **Enter** to add it. The serial picker shows available serials and their purchase references. Press **Alt+P** for payment and **F8** to save.

## Shortcuts and cloud backup

Press **F1** for shortcuts. **Enter** advances to the next field, **Shift+Enter** moves back, and **F8** saves. The desktop prints from the same tax invoice template as the web app.

On the website open **Settings → Desktop backups**, create a pairing code, and paste it in the desktop's **Cloud backup** panel. The app uploads a complete SQLite snapshot automatically after local changes and retries while open. The owner can download the latest snapshot from the same page. This is a restorable backup of desktop records. Web dashboards use their own records, so the backup does not enter invoices, expenses or staff records into the website's registers. Printed PDFs saved elsewhere are separate files.

**Website** opens the online workspace with the original modules. The desktop has local customer, repair, quotation, staff, attendance and expense screens. Website roles, request chat, CRM/AMC, stock transfers and detailed reports still run on the website.

## Customer book and app password

Search from the customer fields while entering a sale, or open **Customers**. Select a result to fill in the saved billing details. A new customer's details are saved with the invoice. The customer book includes earlier named customers and records billing details from existing invoices where available. Updates to customer profiles leave historical invoice details intact.

Set a local app password at first launch. Use **Lock** or **Ctrl+L** to lock the desk and **Password** to change the password. This password is separate from the website login. It protects access through the desktop app. SQLite files and backup copies rely on the computer's file permissions and disk encryption for protection at rest. There is no cloud password reset for the local app.

## Automatic online records

The **Online records** workspace downloads sales bills, payments, customers, products, suppliers, purchases, repairs, quotations, expenses, attendance, vouchers and stock transfers from the connected website's Supabase project. The desktop keeps a local cache and resumes from its last committed sync position when it reconnects. The view is read-only and keeps these online records separate from the desktop sales, inventory and accounting registers.

The website and the desktop must use the same Supabase project. Apply [016_online_records.sql](../billing-software/db/migrations/016_online_records.sql) after the desktop device pairing migration, then deploy the updated website. The script seeds existing scoped records and adds the change capture and device read function. After the site's owner pairs a desktop under **Settings → Desktop backups**, that same pairing supplies automatic downloads and the existing automatic desktop snapshots.
