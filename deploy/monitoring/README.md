# Monitoring: Prometheus, Grafana and the alerts

Masarat's monitoring before go-live (`docs/deployment/predeployment-checklist.md`, section 6). Prometheus
collects numbers from every part every 15 s, evaluates the alerts and sends them to Alertmanager; Grafana
draws them. The developer's status page in the ops portal (ops.masarat.com → System) is a quick look at
the present and links here for the history (`VITE_GRAFANA_URL`).

| File                                              | What it is                                                                           |
| ------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `prometheus/prometheus.yml`                       | What Prometheus scrapes. The hosts are examples: put the servers' private addresses  |
| `prometheus/alerts.yml`                           | The alerts (below)                                                                   |
| `grafana/provisioning/datasources/prometheus.yml` | Grafana's data source (uid `prometheus`)                                             |
| `grafana/provisioning/dashboards/masarat.yml`     | Loads the dashboards from `/var/lib/grafana/dashboards`                              |
| `grafana/dashboards/masarat.json`                 | The **Masarat** dashboard: API, jobs and exports, Postgres, Redis and MinIO, servers |

## What Masarat itself exports

Each API process and each export worker serves `GET /metrics` on an internal port of its own,
`METRICS_PORT`, bound to `METRICS_HOST` (`127.0.0.1` unless set; give it the server's private address
when Prometheus runs elsewhere). Never expose it publicly, and don't route it through the load balancer.

A server runs one API process per CPU on the shared public port (`REUSE_PORT=true`), so a scrape of the
public port would reach a random process. Give each process its own `METRICS_PORT` instead (for example
9101, 9102, … with a systemd template unit `masarat-api@1` … that sets `METRICS_PORT=910%i`) and list each
port in `prometheus.yml`.

| Metric                                                  | Labels                      | From                                 |
| ------------------------------------------------------- | --------------------------- | ------------------------------------ |
| `masarat_http_requests_total`                           | `route`, `method`, `status` | every request but `/health`          |
| `masarat_http_request_duration_seconds` (histogram)     | `route`, `method`           | the same                             |
| `masarat_http_in_flight`                                |                             | the overload guard                   |
| `masarat_load_shed_total`                               |                             | requests refused with `server_busy`  |
| `masarat_job_last_success_timestamp_seconds`            | `job`                       | each background job                  |
| `masarat_job_failures_total`                            | `job`                       | the same                             |
| `masarat_export_queue_depth`, `masarat_exports_running` |                             | the export worker, every 15 s        |
| `masarat_exports_total`                                 | `type`, `outcome`           | each export or statement             |
| `masarat_export_duration_seconds` (histogram)           | `type`                      | the same                             |
| `masarat_process_*`, `masarat_nodejs_*`                 | `role` (`api` / `exports`)  | the process (prom-client's defaults) |

`route` is the route as declared (`/trips/:id`), never a path with ids, and every unknown path counts as
`unmatched`, so the series stay few.

## The other exporters

Run next to what they watch, reachable only from Prometheus:

- **postgres_exporter** on the primary and the replica (connections, replication lag, size, transactions).
  Turn on `pg_stat_statements` for the slowest statements.
- **redis_exporter** (up, memory).
- **MinIO**'s own endpoint, `/minio/v2/metrics/cluster`, with a bearer token from
  `mc admin prometheus generate` saved as `minio.token` next to `prometheus.yml`.
- **node_exporter** on every server (CPU, memory, disks).
- **blackbox_exporter** for `GET /health/ready` on each API server (what the load balancer sees) and the
  public sites' TLS certificates.

## The alerts

| Alert                                                    | When                                                                                          |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `InstanceNotReady`, `MetricsTargetDown`                  | an API server not ready, or a process not answering, for 2 minutes                            |
| `HighErrorRate`                                          | more than 1% of requests answer 5xx for 5 minutes                                             |
| `LoadShedding`                                           | requests refused with `server_busy` for 5 minutes: add capacity                               |
| `SlowReads`, `SlowWrites`, `SlowVerify`, `SlowDashboard` | p95 over the load test's targets (500 ms, 1 s, 300 ms, 3 s) for 10 minutes                    |
| `JobNotSucceeding`                                       | a nightly job (archive, upload sweep, aggregates, session purge) hasn't succeeded in 26 hours |
| `JobFailing`, `ExportBacklog`                            | a job failing repeatedly; exports or statements waiting over 30 minutes                       |
| `PostgresDown`, `ReplicationLag`, `RedisDown`            | the data stores                                                                               |
| `DiskAlmostFull`                                         | a disk over 80%                                                                               |
| `TlsCertificateExpiring`, `TlsCertificateExpired`        | a certificate with under 14 days left, or expired                                             |

Check the files with `promtool check config prometheus/prometheus.yml` before deploying them.

## Running Grafana

Mount `grafana/provisioning` as `/etc/grafana/provisioning` and `grafana/dashboards` as
`/var/lib/grafana/dashboards`. Give it its own admin password and put it behind the operators' VPN or an
IP allowlist; then set `VITE_GRAFANA_URL` in the ops portal's build so the developer's status page links
to it.
