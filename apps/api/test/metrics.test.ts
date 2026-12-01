// The Prometheus metrics (src/metrics.ts): what requests, the overload guard and the jobs count,
// with bounded labels, and the internal endpoint that serves them.
import { describe, expect, test } from 'bun:test'
import { app } from '../src/app'
import { config } from '../src/config'
import { registry, serveMetrics } from '../src/metrics'
import { runJob } from '../src/services/jobs'
import { ORIGIN } from './helpers'

// One metric's line for these labels, as Prometheus would read it (or undefined)
async function sample(
  name: string,
  labels: Record<string, string> = {}
): Promise<number | undefined> {
  const metric = (await registry.getSingleMetric(name)?.get())?.values.find((v) =>
    Object.entries(labels).every(([key, value]) => String(v.labels[key]) === value)
  )
  return metric?.value
}

describe('metrics', () => {
  test('requests count by declared route, method and status; health checks stay out', async () => {
    const before =
      (await sample('masarat_http_requests_total', { route: '/config', status: '200' })) ?? 0
    await app.request('/config', { headers: { Origin: ORIGIN } })
    await app.request('/config', { headers: { Origin: ORIGIN } })
    expect(
      await sample('masarat_http_requests_total', {
        route: '/config',
        method: 'GET',
        status: '200'
      })
    ).toBe(before + 2)
    // A trip's id doesn't become a label: the route as declared does
    await app.request('/trips/12345', { headers: { Origin: ORIGIN } })
    const text = await registry.metrics()
    expect(text).toContain('route="/trips/:id"')
    expect(text).not.toContain('12345')
    // Unknown paths share one label
    await app.request('/no/such/path/42', { headers: { Origin: ORIGIN } })
    expect(await sample('masarat_http_requests_total', { route: 'unmatched' })).toBeGreaterThan(0)
    const health = await sample('masarat_http_requests_total', { route: '/health' })
    await app.request('/health')
    expect(await sample('masarat_http_requests_total', { route: '/health' })).toBe(health)
  })

  test('refused requests are counted when MAX_IN_FLIGHT are running', async () => {
    const before = (await sample('masarat_load_shed_total')) ?? 0
    const limit = config.maxInFlight
    config.maxInFlight = 0
    try {
      expect((await app.request('/config', { headers: { Origin: ORIGIN } })).status).toBe(503)
    } finally {
      config.maxInFlight = limit
    }
    expect(await sample('masarat_load_shed_total')).toBe(before + 1)
  })

  test("a job's last success and its failures", async () => {
    const started = Date.now() / 1000
    await runJob({ name: 'metrics.ok', everyMs: 0, exclusive: false, run: async () => {} })
    expect(
      await sample('masarat_job_last_success_timestamp_seconds', { task: 'metrics.ok' })
    ).toBeGreaterThanOrEqual(Math.floor(started))
    await runJob({
      name: 'metrics.bad',
      everyMs: 0,
      exclusive: false,
      run: async () => {
        throw new Error('broken on purpose')
      }
    })
    expect(await sample('masarat_job_failures_total', { task: 'metrics.bad' })).toBe(1)
  })

  test('served on METRICS_PORT only, at /metrics', async () => {
    const before = config.metricsPort
    config.metricsPort = null
    expect(serveMetrics()).toBeNull()
    config.metricsPort = 39_191
    const server = serveMetrics()
    try {
      const res = await fetch('http://127.0.0.1:39191/metrics')
      expect(res.status).toBe(200)
      expect(res.headers.get('content-type')).toContain('text/plain')
      expect(await res.text()).toContain('masarat_http_requests_total')
      expect((await fetch('http://127.0.0.1:39191/')).status).toBe(404)
    } finally {
      server?.stop()
      config.metricsPort = before
    }
  })
})
