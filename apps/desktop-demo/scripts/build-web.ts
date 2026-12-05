// Builds what the desktop app serves into out/: the four web apps (apps/site and the three portals),
// exactly as they are, but pointed at the desktop's localhost ports (src/main/ports.ts), and the
// API's migrations, which the app applies to its database on startup.
import { cpSync, readFileSync, rmSync } from 'fs'
import { resolve } from 'path'
import { URLS, WEB_APP_FOLDERS, type WebApp } from '../src/main/ports'

const desktop = resolve(import.meta.dir, '..')
const apps = resolve(desktop, '..')
const { version } = JSON.parse(readFileSync(resolve(desktop, 'package.json'), 'utf8'))

const env = {
  ...process.env,
  VITE_API_URL: URLS.api,
  VITE_SITE_URL: URLS.site,
  VITE_OWNER_URL: URLS.owner,
  VITE_GOVT_URL: URLS.govt,
  VITE_OPS_URL: URLS.ops,
  // Host-only cookies on localhost, shared by every port
  VITE_COOKIE_DOMAIN: '',
  // The header badge shows the desktop release, not the web system's version
  VITE_APP_VERSION: version
}

for (const [web, folder] of Object.entries(WEB_APP_FOLDERS) as [WebApp, string][]) {
  const outDir = resolve(desktop, 'out/web', web)
  console.log(`Building ${folder} → out/web/${web}`)
  const result = Bun.spawnSync(
    ['bun', 'x', 'vite', 'build', '--outDir', outDir, '--emptyOutDir', '--logLevel', 'warn'],
    { cwd: resolve(apps, folder), env, stdout: 'inherit', stderr: 'inherit' }
  )
  if (result.exitCode !== 0) process.exit(result.exitCode ?? 1)
}

const drizzle = resolve(desktop, 'out/drizzle')
rmSync(drizzle, { recursive: true, force: true })
cpSync(resolve(apps, 'api/drizzle'), drizzle, { recursive: true })
console.log('Copied the migrations → out/drizzle')
