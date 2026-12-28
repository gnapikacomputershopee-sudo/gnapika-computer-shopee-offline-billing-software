# Current release limitations

- Ubuntu production remains on version 1.2.0. Windows installers have not been rebuilt or exercised for the ERP development build.
- Two legacy products have negative opening stock. Review the private inventory report, reconcile quantities, and obtain production-migration approval before upgrading the shop's database.
- The desktop queue persists approved local writes. Device enrollment, cloud application, incremental pull, acknowledgements and conflict review remain pending.
- The website and mobile app still use their own cloud records. Public hosting and commercial costs require separate approval.
- The desktop purchase and service upgrades are suitable for testing with an isolated database. Returns, advances, inventory reservations, multi-user offline authorization, LAN mode, full accounting statements, GST filing and most extended ERP modules are still pending.
- The current baseline backup format is a SQLite snapshot. An encrypted automated backup and a restore wizard are not part of this build.
