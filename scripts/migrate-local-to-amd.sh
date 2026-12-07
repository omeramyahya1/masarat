#!/usr/bin/env bash
# One-off, development only: moves a local stack from the Masarat names to the AMD ones, keeping
# its data. Run it once from the repo root, after pulling the rename:
#
#   scripts/migrate-local-to-amd.sh
#
# What it does (podman, or docker):
# 1. Stops the old compose project ("masarat") and copies its volumes into the new project's
#    (masarat_masarat-pg → amd_amd-pg, masarat_masarat-minio → amd_amd-minio). The old volumes stay,
#    so nothing is lost; remove them yourself once everything works.
# 2. In Postgres, renames the owner masarat → amd (password amd) and the databases masarat → amd,
#    masarat_test → amd_test and masarat_e2e → amd_e2e.
# 3. In MinIO, copies the buckets masarat-documents, masarat-test and masarat-load into amd-*.
# 4. Rewrites apps/api/.env with the new names (a copy is kept as apps/api/.env.masarat).
# 5. Runs `bun run db:migrate` (migration 0022 renames masarat_app → amd_app and the search-key
#    function) and renames the demo platform accounts masarat.admin / masarat.dev to amd.admin /
#    amd.dev with the password amd2026.
# 6. With --load, also copies the load-test volume masarat-load-pg → amd-load-pg and renames its
#    owner and database (masarat_load → amd_load). It is big: about 18 GB.
#
# It can run again: every step skips what is already done.
set -euo pipefail
cd "$(dirname "$0")/.."

if command -v podman >/dev/null 2>&1; then RT=podman; else RT=docker; fi
PG_IMAGE=public.ecr.aws/docker/library/postgres:18
MC_IMAGE=cgr.dev/chainguard/minio-client:latest
WITH_LOAD=false
[[ ${1:-} == --load ]] && WITH_LOAD=true

step() { printf '\n== %s\n' "$*"; }
has_volume() { $RT volume inspect "$1" >/dev/null 2>&1; }

# A volume this script creates carries the label amd-migrate, and a marker file once its copy is
# complete. A labelled volume without the marker is a copy that was interrupted: it is made again.
# A volume without the label is someone else's (a stack already started under the new names) and
# is never touched.
COPY_MARKER=.amd-migrate-complete
copy_volume() {
  local from=$1 to=$2
  if ! has_volume "$from"; then echo "No volume $from: nothing to copy"; return; fi
  if has_volume "$to"; then
    if [[ -z $($RT volume inspect -f '{{index .Labels "amd-migrate"}}' "$to") ]]; then
      echo "$to already exists: kept as it is"
      return
    fi
    # test answers 0 (the marker is there) or 1 (it isn't); anything else is the probe failing to
    # run, and then the volume is left alone
    local probe=0
    $RT run --rm -v "$to:/to:ro" --entrypoint test "$PG_IMAGE" -e "/to/$COPY_MARKER" || probe=$?
    case $probe in
      0)
        echo "$to already copied"
        return
        ;;
      1) echo "$to is an interrupted copy: copying again" ;;
      *)
        echo "Couldn't check $to (exit $probe); nothing changed" >&2
        exit 1
        ;;
    esac
    $RT volume rm "$to" >/dev/null
  fi
  $RT volume create --label amd-migrate=1 "$to" >/dev/null
  # The Postgres image is already here, and has cp
  $RT run --rm -v "$from:/from:ro" -v "$to:/to" --entrypoint sh "$PG_IMAGE" -c \
    "cp -a /from/. /to/ && touch /to/$COPY_MARKER"
  echo "Copied $from → $to"
}

# Stops a compose project's containers, or exits: a volume is only copied while nothing writes to it
stop_containers() {
  local pattern=$1
  if [[ -n $($RT ps -q --filter "name=$pattern") ]]; then
    echo "Containers matching $pattern still run; stop them, then run this again" >&2
    exit 1
  fi
}

# Renames the owner role and the databases in a Postgres container whose data still has the old
# names. The owner can't rename itself, so a temporary superuser does it.
rename_postgres() {
  local container=$1 old_user=$2
  shift 2
  local renames=("$@")
  if ! $RT exec "$container" psql -U "$old_user" -d postgres -tAc 'SELECT 1' >/dev/null 2>&1; then
    # An earlier run may have stopped before dropping its temporary role
    $RT exec "$container" psql -U amd -d postgres -qc "DROP ROLE IF EXISTS amd_rename" \
      >/dev/null 2>&1 || true
    echo "No role $old_user in $container: already renamed"
    return
  fi
  $RT exec "$container" psql -v ON_ERROR_STOP=1 -U "$old_user" -d postgres -qc \
    "DROP ROLE IF EXISTS amd_rename; CREATE ROLE amd_rename SUPERUSER LOGIN"
  local sql=""
  for pair in "${renames[@]}"; do
    local from=${pair%%:*} to=${pair##*:}
    sql+="DO \$\$ BEGIN
      IF EXISTS (SELECT 1 FROM pg_database WHERE datname = '$from')
         AND NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = '$to') THEN
        PERFORM pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '$from';
        EXECUTE 'ALTER DATABASE $from RENAME TO $to';
      END IF;
    END \$\$;"
  done
  sql+="ALTER ROLE $old_user RENAME TO amd; ALTER ROLE amd PASSWORD 'amd';"
  $RT exec "$container" psql -v ON_ERROR_STOP=1 -U amd_rename -d postgres -qc "$sql"
  $RT exec "$container" psql -v ON_ERROR_STOP=1 -U amd -d postgres -qc "DROP ROLE amd_rename"
  echo "Renamed the owner $old_user → amd and the databases (${renames[*]})"
}

wait_for_postgres() {
  local container=$1
  for _ in $(seq 60); do
    $RT exec "$container" pg_isready -q >/dev/null 2>&1 && return
    sleep 1
  done
  echo "Postgres in $container didn't start" >&2
  exit 1
}

step "Stopping the old stack and copying its volumes"
# An absent or stopped stack is fine; one that still runs isn't
$RT compose -p masarat down >/dev/null 2>&1 || true
stop_containers '^masarat_(postgres|minio|redis)'
copy_volume masarat_masarat-pg amd_amd-pg
copy_volume masarat_masarat-minio amd_amd-minio

step "Starting the new stack"
$RT compose up -d >/dev/null
PG=$($RT ps --filter name=amd_postgres --format '{{.Names}}' | head -1)
wait_for_postgres "$PG"

step "Renaming in Postgres"
rename_postgres "$PG" masarat masarat:amd masarat_test:amd_test masarat_e2e:amd_e2e

step "Copying the MinIO buckets"
minio_up=false
for _ in $(seq 30); do
  if curl -sf --max-time 2 http://localhost:9000/minio/health/live >/dev/null; then
    minio_up=true
    break
  fi
  sleep 1
done
if ! $minio_up; then
  echo "MinIO didn't answer on localhost:9000; start it, then run this again" >&2
  exit 1
fi
for bucket in documents test load; do
  # A bucket that doesn't exist is skipped; any other error (connection, credentials) stops
  if ! out=$($RT run --rm --network host -e MC_HOST_local=http://amd:amd-dev-secret@localhost:9000 \
    "$MC_IMAGE" ls "local/masarat-$bucket" 2>&1); then
    if grep -qiE 'does not exist|NoSuchBucket' <<<"$out"; then
      echo "No bucket masarat-$bucket: nothing to copy"
      continue
    fi
    echo "Couldn't read the bucket masarat-$bucket: $out" >&2
    exit 1
  fi
  $RT run --rm --network host -e MC_HOST_local=http://amd:amd-dev-secret@localhost:9000 \
    "$MC_IMAGE" mb --ignore-existing "local/amd-$bucket" >/dev/null
  $RT run --rm --network host -e MC_HOST_local=http://amd:amd-dev-secret@localhost:9000 \
    "$MC_IMAGE" mirror --overwrite --quiet "local/masarat-$bucket" "local/amd-$bucket" >/dev/null
  echo "Copied masarat-$bucket → amd-$bucket"
done

step "Rewriting apps/api/.env"
ENV=apps/api/.env
if [[ -f $ENV ]] && grep -q masarat "$ENV"; then
  cp "$ENV" "$ENV.masarat"
  sed -i -e 's/masarat\.com/amd.gov.sd/g' -e 's/masarat_/amd_/g' -e 's/masarat-/amd-/g' \
    -e 's/\bmasarat\b/amd/g' "$ENV"
  echo "Updated $ENV (the old one is $ENV.masarat)"
else
  echo "Nothing to change in $ENV"
fi

step "Migrating"
bun run db:migrate

step "Renaming the demo platform accounts"
HASH=$(bun -e 'console.log(await Bun.password.hash("amd2026"))')
$RT exec "$PG" psql -v ON_ERROR_STOP=1 -U amd -d amd -qc "
  UPDATE users SET username = 'amd.admin', password_hash = '$HASH'
    WHERE username = 'masarat.admin' AND is_demo
      AND NOT EXISTS (SELECT 1 FROM users WHERE username = 'amd.admin');
  UPDATE users SET username = 'amd.dev', password_hash = '$HASH'
    WHERE username = 'masarat.dev' AND is_demo
      AND NOT EXISTS (SELECT 1 FROM users WHERE username = 'amd.dev');"
echo "masarat.admin / masarat.dev are now amd.admin / amd.dev (amd2026)"

if $WITH_LOAD; then
  step "Load-test database"
  $RT rm -f masarat_load_db >/dev/null 2>&1 || true
  stop_containers '^masarat_load_db$'
  copy_volume masarat-load-pg amd-load-pg
  $RT run -d --name amd_load_migrate -v amd-load-pg:/var/lib/postgresql "$PG_IMAGE" >/dev/null
  wait_for_postgres amd_load_migrate
  rename_postgres amd_load_migrate masarat masarat_load:amd_load
  $RT rm -f amd_load_migrate >/dev/null
  echo "Start it again with loadtest/stack.sh; its next migration renames masarat_app there too"
fi

step "Done"
echo "Everyone is signed out once (the session cookie is now amd_session)."
echo "The old volumes (masarat_masarat-pg, masarat_masarat-minio$($WITH_LOAD && echo ', masarat-load-pg'))"
echo "and the old buckets are untouched; remove them once everything works."
