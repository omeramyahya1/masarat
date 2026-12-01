// Prometheus metrics, for Grafana (deploy/monitoring/): what each process does, scraped from an
// internal port of its own (METRICS_PORT), never the public one. With REUSE_PORT several API
// processes share the public port, so a scrape there would reach a random one; each process gets
// its own METRICS_PORT instead (deploy/monitoring/README.md). Unset, nothing is served, but the
// counters still count (cheaply), so the code paths are the same everywhere.
//
// Labels stay few and bounded: the declared route (/trips/:id, not the id), the method, the status.
import { Counter, Gauge, Histogram, Registry, collectDefaultMetrics } from 'prom-client'
import { config } from './config'
import { log } from './log'

export const registry = new Registry()

// Which program: the API or the export worker (set once at startup)
export function setProcessRole(role: 'api' | 'exports'): void {
  registry.setDefaultLabels({ role })
}

// The process's own: CPU, memory, handles, event loop lag (prom-client's defaults)
try {
  collectDefaultMetrics({ register: registry, prefix: 'masarat_' })
} catch (err) {
  // Some of them may not exist on every runtime; the others still count
  log.warn('Some default process metrics are unavailable', err)
}

export const httpRequests = new Counter({
  name: 'masarat_http_requests_total',
  help: 'Requests answered, by route, method and status',
  labelNames: ['route', 'method', 'status'] as const,
  registers: [registry]
})

export const httpDuration = new Histogram({
  name: 'masarat_http_request_duration_seconds',
  help: 'How long requests took, by route and method',
  labelNames: ['route', 'method'] as const,
  // From a cached read to a long export download
  buckets: [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30],
  registers: [registry]
})

export const loadShed = new Counter({
  name: 'masarat_load_shed_total',
  help: 'Requests refused with 503 server_busy because MAX_IN_FLIGHT were already running',
  registers: [registry]
})

// Set from the load shedder's own count when scraped (http/loadShed.ts registers it)
export const inFlight = new Gauge({
  name: 'masarat_http_in_flight',
  help: 'Requests being handled right now by this process',
  registers: [registry]
})

// The background job is `task`: Prometheus keeps `job` for its scrape job, and would rename ours
export const jobLastSuccess = new Gauge({
  name: 'masarat_job_last_success_timestamp_seconds',
  help: 'When each background job last succeeded on this process (Unix time)',
  labelNames: ['task'] as const,
  registers: [registry]
})

export const jobFailures = new Counter({
  name: 'masarat_job_failures_total',
  help: 'Background job runs that failed on this process',
  labelNames: ['task'] as const,
  registers: [registry]
})

export const exportsFinished = new Counter({
  name: 'masarat_exports_total',
  help: 'Exports and statements the worker finished, by type and outcome',
  labelNames: ['type', 'outcome'] as const,
  registers: [registry]
})

export const exportDuration = new Histogram({
  name: 'masarat_export_duration_seconds',
  help: 'How long the worker took to build an export or statement, by type',
  labelNames: ['type'] as const,
  buckets: [1, 5, 15, 30, 60, 120, 180, 300, 600],
  registers: [registry]
})

// The export queue as the worker sees it (the worker sets a collector for them)
export const exportQueueDepth = new Gauge({
  name: 'masarat_export_queue_depth',
  help: 'Exports and statements waiting in the queue',
  registers: [registry]
})
export const exportsRunning = new Gauge({
  name: 'masarat_exports_running',
  help: 'Exports and statements being prepared, across every worker',
  registers: [registry]
})

// Serves GET /metrics on METRICS_HOST:METRICS_PORT when it's set; returns the server to stop
export function serveMetrics(): { stop: () => void } | null {
  if (config.metricsPort === null) return null
  const server = Bun.serve({
    port: config.metricsPort,
    hostname: config.metricsHost,
    async fetch(request) {
      if (new URL(request.url).pathname !== '/metrics') return new Response(null, { status: 404 })
      return new Response(await registry.metrics(), {
        headers: { 'Content-Type': registry.contentType }
      })
    }
  })
  log.info('Metrics served', { host: config.metricsHost, port: server.port })
  return { stop: () => void server.stop(true) }
}
