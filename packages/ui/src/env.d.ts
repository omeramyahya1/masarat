/// <reference types="vite/client" />

// Each web app's .env (see its .env.example); the defaults suit local development
interface ImportMetaEnv {
  // https://api.masarat.com
  readonly VITE_API_URL?: string
  // https://masarat.com, where users log in
  readonly VITE_SITE_URL?: string
  // https://owner.masarat.com and https://govt.masarat.com
  readonly VITE_OWNER_URL?: string
  readonly VITE_GOVT_URL?: string
  // https://ops.masarat.com, the platform operators' dashboard
  readonly VITE_OPS_URL?: string
  // Grafana, linked from the developer's status page (ops.masarat.com); hidden when unset
  readonly VITE_GRAFANA_URL?: string
  // .masarat.com, so the sites share the language cookie; unset locally
  readonly VITE_COOKIE_DOMAIN?: string
}
