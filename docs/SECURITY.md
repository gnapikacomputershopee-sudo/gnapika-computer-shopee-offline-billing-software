# Security status

The desktop uses an offline password gate, a salted verifier and throttled attempts. The production app and development run use different data directories. Preload exposes specified methods and the main process checks the calling renderer and lock state. This protects the app boundary. SQLite and backup files rely on OS access controls and encryption at rest.

The website uses authenticated sessions, organization membership checks and server-side database access. Maintain separate Supabase keys for public and service-role access. Device enrollment for live record sync, offline staff authorization, full branch-isolation coverage and signed private media downloads are pending.

The website production dependency audit found one critical and two high findings on the earlier dependency set. The tested Next.js 16, React 19 and Zod 4 upgrade cleared the reported findings in the workspace. Application authorization review and verification of the Expo and Electron release dependency trees remain separate checks.
