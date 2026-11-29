# Masarat desktop demo

The whole Masarat system in one app, for demonstrations: the landing page and login, the Company
portal, the Government portal and the API. It runs on one machine with no server, database or
internet connection (an embedded Postgres, PGlite, keeps the data). It's built from the current
code: the real API and the real web apps.

From the repo root:

```bash
bun install
bun run dev:demo
```

On Linux, if Electron stops with "The SUID sandbox helper binary was found, but is not configured
correctly", run `ELECTRON_DISABLE_SANDBOX=1 bun run dev:demo`.

The first start prepares the demo data (about 10 seconds). The login page lists the demo accounts
(e.g. `ministry.demo` / `govt2026`, `nile.transport` / `nile2026`).

How it works and how to release it: see `CLAUDE.md` in this folder.
