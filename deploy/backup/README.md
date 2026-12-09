# Backups: daily, with the write-ahead log archived

The product owner's decision (December 2026):

- **RPO**: up to a day of data may be lost. With the WAL archived every few minutes, a restore
  usually loses minutes.
- **RTO**: 2 hours.
- **Daily backups with WAL archiving.**

The full plan, with the restore procedures and the roles, is in
`docs/deployment/db-administration.md`.

| File                          | What it is                                                                                                                                                  |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pgbackrest.conf`             | pgBackRest for the stanza `amd`: two encrypted repositories (this site's backup disk and a second location), zstd, async WAL push, 3 months of weekly fulls |
| `postgresql.auto.conf.sample` | The Postgres settings archiving needs (`archive_mode`, `archive_command`, `archive_timeout = 300`)                                                          |
| `amd-backup.timer.sample`     | systemd units: a full backup on Fridays at 02:00 and a differential the other nights, to both repositories                                                  |
| `restore-drill.sh`            | Restores into a scratch directory on a drill machine, checks the data, and times it against the 2-hour RTO                                                  |

## Setting it up

1. Install a current pgBackRest (one with SFTP repositories, for `repo2`) on the database server
   and the drill machine. Copy `pgbackrest.conf` to `/etc/pgbackrest/pgbackrest.conf`, with the real paths,
   hosts and the cipher passphrases from the secret store.
2. Apply `postgresql.auto.conf.sample` (`ALTER SYSTEM …`), then restart Postgres.
3. As `postgres`: `pgbackrest --stanza=amd stanza-create`, then `pgbackrest --stanza=amd check`.
   The check fails until a WAL segment reaches both repositories.
4. Take the first full backup by hand (`--type=full`, each repository), then enable the timers.
5. Run `restore-drill.sh` on the drill machine and write down the time.

## Attachments (MinIO)

The attachments, company documents and finished exports are in the bucket, not the database.
They are by far the largest data (see `docs/deployment/sizing.md`).

- **Versioning on** for the documents bucket, so a deletion can be undone:
  ```sh
  mc version enable amd/amd-documents
  ```
- **Replication to the second location**, continuously. A nightly `mc mirror` is the simpler
  fallback:
  ```sh
  mc replicate add amd/amd-documents --remote-bucket 'https://KEY:SECRET@minio.second-site.example/amd-documents' --priority 1
  # or, each night:
  mc mirror --overwrite --exclude 'exports/*' amd/amd-documents second/amd-documents
  ```
- `exports/` is left out: finished exports live an hour.

## What isn't backed up

- **Redis**: temporary data only (upload staging, rate limits, the export queue, caches).
- **The logs**: they go to the log platform, which keeps its own retention.
