# AMD desktop demo

The whole current system in one Electron app, for demonstrations: the site (landing page, login,
sign-up, verify page), the Company portal, the Government portal, the Ops portal and the API, all running on one
machine without Postgres, Redis or MinIO. It **is not a copy**: it bundles the real
`apps/api/src` and serves the real built web apps, so it always matches the code it's built from.
Don't add features here; change the web system, and the next build carries it.

It's a root workspace (`amd-mvp`). Run its scripts with `bun run --filter amd-mvp …` or from
this folder. Use bun, not npm. 1.x was the old Electron MVP (SQLite, its own copy of the rules);
2.0 replaced it. 3.0 is the first AMD version: a new app, not an update of the Masarat demos (see
_Releasing_).

## How it works

- **Main process** (`src/main`): `index.ts` (app lifecycle, splash), `updater.ts` (updates), `runtime.ts`
  (imported first: the API's environment and a small `globalThis.Bun` shim), `startup.ts` (what
  `apps/api/src/index.ts` and the export worker do on a server: migrate, seed the demo data,
  schedule the jobs, run the export worker, serve), `windows.ts`, `print.ts`, `ports.ts`.
- **Ports** (`ports.ts`): API `47300`, site `47301`, Company portal `47302`, Government portal
  `47303`, Ops portal `47304`, all on localhost, as `bun run dev` serves them. A host-only cookie on localhost is sent
  to every port, so login, sessions, CORS and the CSRF origin check work unchanged.
- **Overrides** (`src/main/overrides`, swapped in at build time by `electron.vite.config.ts`'s
  `apiOverrides`, which matches resolved paths so every importer gets the replacement). Each one
  keeps the production module's exports.

  | Production module         | Desktop version                                                                                                                                                                      |
  | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
  | `db/client.ts`            | PGlite (Postgres in WASM), with the same migrations                                                                                                                                  |
  | `services/redis.ts`       | in memory                                                                                                                                                                            |
  | `services/storage.ts`     | files under `<userData>/storage/objects`                                                                                                                                             |
  | `services/exportQueue.ts` | an in-memory queue; the real `exportWorker.ts` runs in-process every second                                                                                                          |
  | `log.ts`                  | pino to a daily file, no pino-roll                                                                                                                                                   |
  | `services/opsSystem.ts`   | the developer's System page with **simulated** figures (no deployment to show): the real page's fields, plausible values that follow the time of day and drift from minute to minute |

  `hono/bun`'s `getConnInfo` becomes `@hono/node-server`'s.

- **PGlite vs postgres.js** (`overrides/db.ts`):
  - `execute()` returns a row array, as postgres.js does.
  - int8 values stay strings.
  - Inside a transaction, `getDb()` answers that transaction. PGlite has one connection, so a
    query outside an open transaction would wait for it for ever.
  - PGlite isn't bundled: its `dist` is copied to `out/pglite`, where its `.wasm`, `.data` and
    `pg_trgm` files load next to it.
- **Data**: `<userData>` is `~/.config/amd-mvp` on Linux and `%APPDATA%\amd-mvp` on
  Windows. It holds `pgdata`, `storage` and `logs`. A clean first start migrates and seeds a year
  of demo data in about 10 s; later starts take about 2 s. A database that fails to open or
  migrate is deleted and reseeded.
- **Sessions**: closing the app ends the session (its cookie lasts the browser session), as
  closing the browser does on the web.
- **Printing**: Electron has no print preview. So the preload (`src/preload`) replaces
  `window.print()`, and `print.ts` offers _Save as PDF_ (`printToPDF` with the page's A4 print
  styles, named after the title `printDocument` set) or _Print_.
  - In development, `AMD_PRINT_TO=<file.pdf>` saves without the dialogs, to check the output.
- **Downloads** (exports, attachments) open a save dialog with the page's file name.
- **Navigation**: only the four web apps open in the window; other links go to the system
  browser.
- **The ops portal** is the real one. Its two accounts are demo accounts (`amd.admin` and
  `amd.dev`, `amd2026`, from `DEMO_OPS_ACCOUNTS`), listed on the login page with the others,
  so no `ops:create-user` is needed. The platform admin's figures, map, fee and statements run on the
  demo's data; only the developer's System page is simulated (the override above).
- **QR codes** point to `http://localhost:47301/verify/<token>`. The page opens in the app, but a
  phone can't reach it.

## Developing

- `bun run dev:demo` (root) builds the web apps into `out/web`, then runs `electron-vite dev`.
- `bun run build:desktop` runs typecheck, `scripts/build-web.ts` (the web apps with the desktop's
  URLs, plus `apps/api/drizzle` → `out/drizzle`) and `electron-vite build`.
- `build:unpack` / `build:linux` / `build:win` package locally into `dist/`.
- On Linux, if Electron stops with "The SUID sandbox helper binary was found, but is not configured
  correctly", run with `ELECTRON_DISABLE_SANDBOX=1`.

## Releasing

- Packaging config lives only in `electron-builder.yml`. Don't add a `build` key to
  `package.json`: electron-builder would read that instead and silently ignore the yml.
  - It packages `out/**` only. Nothing comes from `node_modules`, and there are no native modules
    to rebuild.
- **The names**: `productName` `AMD MVP`, `appId` `com.amd.alpha`, executable `amd`, package
  `amd-mvp` (the release files' names and `<userData>`, since the packaged `package.json` has no
  `productName`). Releases still go to the repo `omeramyahya1/masarat`.
- **The Masarat demos (2.x) never update to AMD.** AMD's releases use the update channel `amd`
  (`publish.channel`): their update files are `amd.yml` / `amd-linux.yml`. A 2.x install looks for
  `latest.yml` / `latest-linux.yml` in the newest release, doesn't find it, and its _Check for
  updates_ shows "Update check failed" for a few seconds; nothing downloads. Keep the channel. A
  2.x install stays as it is (on Windows next to the new app, its data in `masarat-mvp`) until it's
  uninstalled by hand.
- **Releasing 3.0.0 without a Slack post** (once): the GitHub app for Slack posts when the release
  is published. Before `bun run release`, run `/github unsubscribe omeramyahya1/masarat releases`
  in the channel, and `/github subscribe omeramyahya1/masarat releases` once the release is
  published (missed events aren't posted later).
- **To release**: commit everything, run `bun pm version patch` here (not for 3.0.0, which
  `package.json` already has) and `git push`, then
  `bun run release`. `scripts/tag-release.mjs` pushes the `v<version>` tag for the current
  commit. Nothing is built locally.
- **The tag starts `.github/workflows/release.yml`**:
  1. _prepare_ creates the release as a **draft**.
  2. _build_ installs at the root, runs `build:desktop` here, then builds the Linux AppImage
     (ubuntu) and the Windows installer and portable `.exe` (windows) in parallel.
     electron-builder uploads them into the draft (`releaseType: draft`).
  3. _publish_ checks that all 5 files are attached (`amd-mvp-<version>.AppImage`, `amd-linux.yml`,
     `-setup.exe`, `-portable.exe`, `amd.yml`), then publishes.

  Publishing is what triggers the release notification (Slack), so it only goes out once every
  download exists. Don't publish the draft by hand.

- **If a run fails**: fix the problem, then Actions → _Release_ → _Run workflow_ with the tag. It
  reuses the draft. If the fix needs new code, bump the version instead.
- **Updates** (`src/main/updater.ts`): electron-updater reads `amd-linux.yml` / `amd.yml` (the
  channel) from the latest published release, at start and whenever the user presses _Check for updates_.
  It downloads in the background; when it's done the page asks to restart (or it installs when
  the app closes).
  - The control is the web apps' own header (`UpdateControl` in `packages/ui`, next to the
    language switch), through the preload's `amdDesktop.updater` (`state`, `check`,
    `install`, `onStatus`). In a browser that bridge doesn't exist and the control renders
    nothing. The window moves between the web apps, so each page asks the main process for the
    current state when it loads.
  - Only the installed Windows app and the AppImage update. The portable `.exe` and an unpacked
    build answer "Updates work in the installed app only".
  - The header badge shows the desktop's version: `build-web.ts` builds the web apps with
    `VITE_APP_VERSION` set to this package's version.
