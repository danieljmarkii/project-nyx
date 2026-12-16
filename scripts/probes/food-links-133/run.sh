#!/usr/bin/env bash
# Replays migration 133 on a LOCAL scratch Postgres and runs its behaviour probe
# (CUL-3188). Never point this at production.
#   PGHOST=/tmp/pg133 PGPORT=54133 PGUSER=postgres scripts/probes/food-links-133/run.sh
# Builds food_items as production holds it for these columns (bootstrap.sql
# says what is stubbed), replays 106 (the id guard and the retired-id ledger an
# account deletion writes to) and then 133, verbatim, then cases.sql.
# MIGRATION_133=<file> replays a mutated copy instead. Exits non-zero on any
# case whose result differs from the one it wants.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
db="probe_food_links_133"
case "${PGHOST:-}" in
  /tmp/*) ;;
  *) echo "refusing: PGHOST must be a scratch server's socket directory under /tmp" >&2; exit 2 ;;
esac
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
run "$root/supabase/migrations/106_food_item_ids_never_reused.sql"
run "${MIGRATION_133:-$root/supabase/migrations/133_food_items_links.sql}"
psql -X -q -v ON_ERROR_STOP=1 -d "$db" -P pager=off -f "$here/cases.sql"
