// Where the desktop serves the API and the four web apps, on this machine only. The web apps are
// built with these URLs (scripts/build-web.ts), as `bun run dev` serves them on its own ports: a
// host-only cookie on localhost is sent to every port, so login and sessions work as on the web.
export const PORTS = {
  api: 47300,
  site: 47301,
  owner: 47302,
  govt: 47303,
  ops: 47304
} as const

export type WebApp = 'site' | 'owner' | 'govt' | 'ops'

export const urlOf = (port: number): string => `http://localhost:${port}`

export const URLS = {
  api: urlOf(PORTS.api),
  site: urlOf(PORTS.site),
  owner: urlOf(PORTS.owner),
  govt: urlOf(PORTS.govt),
  ops: urlOf(PORTS.ops)
} as const

// Each web app's folder under apps/
export const WEB_APP_FOLDERS: Record<WebApp, string> = {
  site: 'site',
  owner: 'owner-portal',
  govt: 'govt-portal',
  ops: 'ops-portal'
}
