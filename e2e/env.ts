// Where the end-to-end stack runs: its own ports and database, next to (not instead of) the
// development one, so a run never touches development data
const API_PORT = 3200
export const URLS = {
  api: `http://localhost:${API_PORT}`,
  site: 'http://localhost:5275',
  owner: 'http://localhost:5273',
  govt: 'http://localhost:5274',
  ops: 'http://localhost:5276'
}

const databaseUrl = 'postgres://masarat_app:masarat_app@localhost:5433/masarat_e2e'
const migrationDatabaseUrl = 'postgres://masarat:masarat@localhost:5433/masarat_e2e'
// Its own Redis database: on the development one (index 0), a development export worker running
// alongside would take the e2e exports and write them to its own bucket
const redisUrl = 'redis://localhost:6380/3'

export const E2E = {
  databaseUrl,
  migrationDatabaseUrl,
  redisUrl,
  // The API's environment (apps/api/.env doesn't apply: these come first)
  apiEnv: {
    APP_ENV: 'development',
    PORT: String(API_PORT),
    DATABASE_URL: databaseUrl,
    MIGRATION_DATABASE_URL: migrationDatabaseUrl,
    REDIS_URL: redisUrl,
    DEMO_MODE: 'true',
    SITE_URL: URLS.site,
    OWNER_URL: URLS.owner,
    GOVT_URL: URLS.govt,
    OPS_URL: URLS.ops,
    COOKIE_DOMAIN: '',
    S3_BUCKET: 'masarat-test',
    STORAGE_DIR: new URL('./.storage', import.meta.url).pathname,
    LOG_DIR: '',
    LOG_PRETTY: 'false',
    LOG_LEVEL: 'warn',
    TRUST_PROXY: 'false'
  },
  // Each web app's environment
  webEnv: {
    VITE_API_URL: URLS.api,
    VITE_SITE_URL: URLS.site,
    VITE_OWNER_URL: URLS.owner,
    VITE_GOVT_URL: URLS.govt,
    VITE_OPS_URL: URLS.ops,
    VITE_COOKIE_DOMAIN: ''
  }
}
