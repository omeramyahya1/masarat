# The reverse proxy: TLS with post-quantum key exchange

AMD runs on a local server at the Taxation Authority. `nginx.conf` is the proxy in front of it:

- TLS for `amd.gov.sd`, `owner.`, `govt.`, `ops.` and `api.`, with HTTP redirected to HTTPS
- the web apps as static files, with their security headers
- the API spread over its instances

## Post-quantum key exchange

Traffic recorded today could be decrypted by a future quantum computer: passwords, passengers'
IDs, tax records. So production offers the **hybrid** key exchange `X25519MLKEM768` first:
classical X25519 and post-quantum ML-KEM together, secure while either one holds. Plain `X25519`
stays as the fallback for clients that don't have it (decision 96,
`docs/system_docs/08-security.md`).

- **What it needs**: nginx 1.25.1 or later (`http2 on`), built against **OpenSSL 3.5 or later**.
  `nginx -V` shows which OpenSSL it was built with. Debian 13 and Ubuntu 25.04 or later ship it;
  older distributions need nginx from a repository built against 3.5. With an older OpenSSL,
  `nginx -t` refuses the `ssl_ecdh_curve` line.
- **Certificates stay classical** (RSA or ECDSA) until browsers accept post-quantum ones. Plan to
  rotate when they do.
- **Check it** after every change to the proxy or its OpenSSL:
  ```sh
  deploy/proxy/check-pqc.sh                       # the five production hosts
  CONNECT=10.10.0.5:443 deploy/proxy/check-pqc.sh # the names through one address, before DNS
  deploy/proxy/check-pqc.sh localhost:8443        # a test proxy
  ```
  It fails (exit 1) when a host doesn't negotiate `X25519MLKEM768` with a client that offers it,
  or doesn't serve a client that only has `X25519`. It needs OpenSSL 3.5+ on the machine that runs
  it. In a current Chrome, DevTools → Security shows the key exchange too.
- **Internal links**: the API and the export worker reach Postgres, Redis and MinIO on the
  private network. Where they cross a network you don't control, use TLS with the same groups:
  - Postgres 18 built against OpenSSL 3.5: `ssl = on`, `ssl_groups = 'X25519MLKEM768:X25519'`
  - MinIO behind this proxy, or with its own TLS (a Go 1.24+ build offers the hybrid group by
    default)
  - Redis with `tls-port` and an OpenSSL 3.5 build
- **E-Sali**: ask whether its API offers the hybrid group. Once its address is known, check what
  the API's outgoing connections negotiate with it (`check-pqc.sh <host>` shows what E-Sali
  offers).

## Installing

1. Each web app's build (`bun run build`, with the production `VITE_*` URLs) goes to
   `/srv/amd/<host>/`: `apps/site/dist` → `/srv/amd/amd.gov.sd`, `apps/owner-portal/dist` →
   `/srv/amd/owner.amd.gov.sd`, and so on.
2. The certificate (one for the five names, or a wildcard plus the bare domain) in
   `/etc/ssl/amd/`.
3. The API instances' private addresses in `upstream amd_api`.
4. Run `nginx -t`, reload, then `deploy/proxy/check-pqc.sh`.

## Notes

- **Health checks**: open-source nginx only checks passively (`max_fails`). The orchestrator
  restarts an instance whose `GET /health/ready` answers 503. For active checks, put HAProxy in
  front or use nginx Plus.
- **Body size**: 41 MB on `api.`. A company's verification sends two files of up to 20 MB each,
  and the API applies its own limit per route.
- **`TRUST_PROXY=true`** on the API, so the per-IP limits (login, the verify page, the checkpoint)
  see the client's address from `X-Forwarded-For`.
- **`ops.amd.gov.sd`** has no network restriction: its two accounts sign in with a password,
  like everyone else (the product owner's decision, December 2026).
- **`/metrics`** is refused on the public host. Prometheus scrapes each process's own
  `METRICS_PORT` on the private network (`deploy/monitoring`).
