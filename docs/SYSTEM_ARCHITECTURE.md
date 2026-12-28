# System architecture

The Electron main process owns the local SQLite database and runs desktop business transactions. The isolated renderer uses the preload's named IPC calls. The local password gate is checked in the main process before business reads, writes and printing.

The Next.js server uses Supabase Auth and PostgreSQL. The React website and Expo customer app access approved routes. Public clients use the public Supabase key and the server uses a separate service-role key. The website's IndexedDB register has an existing browser-to-cloud invoice queue. The desktop outbox is a separate local queue.

The shared JavaScript core currently owns tax-component rounding and fiscal series rules used in both JavaScript billing paths. Website invoice and service slip templates are reused by Electron. The existing browser, website SQL, and desktop models remain separately persisted.

The next integration will pair a desktop device to an organization and branch. Inventory authority remains with the branch, so offline and cloud transactions cannot independently claim the same units. Future online sales must be staged or use separately allocated stock. The implemented system currently operates in single-computer mode. LAN mode and durable cloud hosting are pending.
