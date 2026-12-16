#!/usr/bin/env bash
# Replays migration 132 on a LOCAL scratch Postgres and runs its attack cases
# (Links PR-01, CUL-3179). Never point this at production.
#   PGHOST=/tmp/pg132 PGPORT=54132 PGUSER=postgres scripts/probes/event-links-132/run.sh
# MIGRATION_132=<file> replays a mutated copy instead (mutants.sh). Exits
# non-zero on any case whose result differs from the one it wants.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
db="probe_event_links_132"
# A socket under /tmp only. localhost is refused: a local Supabase stack or a
# tunnel answers there too, and the role reset below would run against it.
case "${PGHOST:-}" in
  /tmp/*) ;;
  *) echo "refusing: PGHOST must be a scratch server's socket directory under /tmp" >&2; exit 2 ;;
esac
# The roles hold grants in whichever probe database ran last, so every probe_*
# database goes before the roles can be dropped.
for d in $(psql -X -q -At -d postgres -c "SELECT datname FROM pg_database WHERE datname LIKE 'probe\_%'"); do
  psql -X -q -d postgres -c "DROP DATABASE IF EXISTS \"$d\""
done
psql -X -q -d postgres -c "CREATE DATABASE $db"
psql -X -q -d postgres -c "DO \$\$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    DROP OWNED BY anon, authenticated, service_role CASCADE;
    DROP ROLE anon; DROP ROLE authenticated; DROP ROLE service_role;
  END IF; END \$\$" 2>/dev/null || true
run() { psql -X -q -v ON_ERROR_STOP=1 -d "$db" -f "$1"; }
run "$here/bootstrap.sql"
run "${MIGRATION_132:-$root/supabase/migrations/132_event_links.sql}"
psql -X -q -v ON_ERROR_STOP=1 -d "$db" -P pager=off -f "$here/cases.sql"
"$here/race.sh" "$db"
