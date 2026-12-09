#!/usr/bin/env bash
# The restore drill: restores AMD's database from a pgBackRest repository into a scratch directory
# on a drill machine, starts it on a spare port, checks what came back, and times the whole
# recovery against the 2-hour RTO. Run it before go-live, then every quarter, and write the time
# down (docs/deployment/db-administration.md).
#
#   deploy/backup/restore-drill.sh                       # the latest backup and WAL, repository 1
#   deploy/backup/restore-drill.sh --repo 2              # from the second location
#   deploy/backup/restore-drill.sh --target "2026-12-09 10:30:00+02"   # a point in time
#   deploy/backup/restore-drill.sh --keep                # leave the restored server running
#
# Runs as the postgres user on a machine with pgBackRest configured for the stanza (read access to
# the repository is enough). Never on the production server's data directory: it refuses a
# directory that isn't empty.
set -euo pipefail

STANZA=amd
REPO=1
TARGET=""
DATA_DIR=/var/lib/postgresql/restore-drill
PORT=5499
PG_BIN=${PG_BIN:-/usr/lib/postgresql/18/bin}
RTO_SECONDS=$((2 * 60 * 60))
KEEP=0

while [ $# -gt 0 ]; do
  case $1 in
    --repo) REPO=$2; shift 2 ;;
    --target) TARGET=$2; shift 2 ;;
    --data-dir) DATA_DIR=$2; shift 2 ;;
    --port) PORT=$2; shift 2 ;;
    --keep) KEEP=1; shift ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
done

if [ -e "$DATA_DIR" ] && [ -n "$(ls -A "$DATA_DIR" 2>/dev/null)" ]; then
  echo "$DATA_DIR isn't empty: give an empty --data-dir (a drill never restores over data)." >&2
  exit 2
fi
mkdir -p "$DATA_DIR"
chmod 700 "$DATA_DIR"

started=$(date +%s)
step() { printf '[%5ss] %s\n' "$(($(date +%s) - started))" "$*"; }

step "Restoring stanza $STANZA from repository $REPO into $DATA_DIR${TARGET:+ (to $TARGET)}"
restore_args=(--stanza="$STANZA" --repo="$REPO" --pg1-path="$DATA_DIR" --delta)
if [ -n "$TARGET" ]; then
  restore_args+=(--type=time --target="$TARGET" --target-action=promote)
else
  restore_args+=(--type=default)
fi
pgbackrest "${restore_args[@]}" restore

step "Starting Postgres on port $PORT (archiving off: a drill never writes to the repository)"
"$PG_BIN/pg_ctl" -D "$DATA_DIR" -l "$DATA_DIR/drill.log" -w -t 3600 \
  -o "-p $PORT -c archive_mode=off -c listen_addresses=localhost" start

psql_drill() { psql -X -A -t -h localhost -p "$PORT" -d amd -v ON_ERROR_STOP=1 -c "$1"; }

step "Waiting for the WAL to be replayed"
until [ "$(psql -X -A -t -h localhost -p "$PORT" -d postgres -c 'select pg_is_in_recovery()')" = "f" ]; do
  sleep 5
done

step "Checking what came back"
echo "  migrations applied: $(psql_drill 'select count(*) from drizzle.__drizzle_migrations')"
echo "  companies:          $(psql_drill 'select count(*) from companies')"
echo "  live trips:         $(psql_drill 'select count(*) from manifests')"
echo "  archived trips:     $(psql_drill 'select count(*) from archive.manifests')"
echo "  paid bills:         $(psql_drill "select count(*) from all_payments where status = 'paid'")"
echo "  certificates:       $(psql_drill 'select count(*) from all_certificates')"
echo "  latest payment:     $(psql_drill "select coalesce(max(paid_at)::text, '-') from payments where status = 'paid'")"
echo "  latest trip booked: $(psql_drill "select coalesce(max(created_at)::text, '-') from manifests")"
# A query through the archive views, as the verify page reads them
psql_drill "select count(*) from all_certificates c join all_payments p on p.manifest_id = c.manifest_id and p.status = 'paid' where c.valid_until > now() - interval '1 day'" >/dev/null

elapsed=$(($(date +%s) - started))
step "Recovered in ${elapsed}s (target: under ${RTO_SECONDS}s)"
echo "Compare the latest payment and trip with production's at the time the backup was taken:"
echo "their gap is the data a real restore would have lost (the RPO)."

if [ $KEEP -eq 0 ]; then
  "$PG_BIN/pg_ctl" -D "$DATA_DIR" -m fast -w stop >/dev/null
  step "Stopped the drill server. Remove $DATA_DIR when the results are written down."
else
  step "The restored server is still running on port $PORT (pg_ctl -D $DATA_DIR stop)"
fi

if [ "$elapsed" -gt "$RTO_SECONDS" ]; then
  echo "The recovery took longer than the 2-hour RTO." >&2
  exit 1
fi
