/// <reference types="vite/client" />

// Each web app's .env (see its .env.example); the defaults suit local development
interface ImportMetaEnv {
  // https://api.amd.gov.sd
  readonly VITE_API_URL?: string
  // https://amd.gov.sd, where users log in
  readonly VITE_SITE_URL?: string
  // https://owner.amd.gov.sd and https://govt.amd.gov.sd
  readonly VITE_OWNER_URL?: string
  readonly VITE_GOVT_URL?: string
  // https://ops.amd.gov.sd, the platform operators' dashboard
  readonly VITE_OPS_URL?: string
  // Grafana, linked from the developer's status page (ops.amd.gov.sd); hidden when unset
  readonly VITE_GRAFANA_URL?: string
  // .amd.gov.sd, so the sites share the language cookie; unset locally
  readonly VITE_COOKIE_DOMAIN?: string
}
