#!/usr/bin/env bash
# The food link's write contract against migration 133 (Links PR-08, CUL-3189;
# CUL-3239 fix shape 1). LOCAL scratch Postgres only; never point this at production.
#   PGHOST=/tmp/pgfl PGPORT=54134 PGUSER=postgres scripts/probes/food-link-writes-133/run.sh
# Reuses food-links-133's bootstrap, replays 106 and 133 verbatim, then runs the
# exact UPDATE PostgREST builds from lib/foodLink.ts's writeFoodLink (all five
# columns, WHERE id = … AND link_added_at = <baseline> | IS NULL) for CUL-3239's
# instances A2 to A5. CAS=off replays each case without the compare and set, the
# mutant: A2, A3 and A4 must then show the harm. Exits non-zero on any mismatch.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
db="probe_food_link_writes"
case "${PGHOST:-}" in
  /tmp/*) ;;
  *) echo "refusing: PGHOST must be a scratch server's socket directory under /tmp" >&2; exit 2 ;;
esac
psql -X -q -d postgres -c "DROP DATABASE IF EXISTS $db"
psql -X -q -d postgres -c "CREATE DATABASE $db"
psql -X -q -d postgres -c "DO \$\$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    DROP OWNED BY anon, authenticated, service_role CASCADE;
    DROP ROLE anon; DROP ROLE authenticated; DROP ROLE service_role;
  END IF; END \$\$" 2>/dev/null || true
run() { psql -X -q -v ON_ERROR_STOP=1 -d "$db" -f "$1"; }
run "$root/scripts/probes/food-links-133/bootstrap.sql"
run "$root/supabase/migrations/106_food_item_ids_never_reused.sql"
run "$root/supabase/migrations/133_food_items_links.sql"
psql -X -q -v ON_ERROR_STOP=1 -v cas="${CAS:-on}" -d "$db" -P pager=off -f "$here/cases.sql"
