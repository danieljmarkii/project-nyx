#!/usr/bin/env bash
# Replays migration 124 on a LOCAL scratch Postgres and runs its behaviour probe
# (CUL-2931). Never point this at production.
#   PGHOST=/tmp/pg124 PGPORT=54124 PGUSER=postgres scripts/probes/vet-visits-124/run.sh
# The tables are 113's probe bootstrap (pets and vet_visits with production's
# policies and only the columns the guards read). MIGRATION_124=<file> replays
# a mutated copy instead. Exits non-zero on any case whose result differs from
# the one it wants.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
db="probe_vet_visits_124"
case "${PGHOST:-}" in
  /tmp/*|localhost|127.0.0.1) ;;
  *) echo "refusing: PGHOST must be a local scratch server" >&2; exit 2 ;;
esac
psql -X -q -d postgres -c "DROP DATABASE IF EXISTS $db" -c "CREATE DATABASE $db"
psql -X -q -d postgres -c "DO \$\$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    DROP OWNED BY anon, authenticated, service_role CASCADE;
    DROP ROLE anon; DROP ROLE authenticated; DROP ROLE service_role;
  END IF; END \$\$" 2>/dev/null || true
run() { psql -X -q -v ON_ERROR_STOP=1 -d "$db" -f "$1"; }
run "$root/scripts/probes/vet-report-113/bootstrap.sql"
psql -X -q -v ON_ERROR_STOP=1 -d "$db" -c "GRANT ALL ON public.pets, public.vet_visits TO authenticated, service_role, anon"
run "${MIGRATION_124:-$root/supabase/migrations/124_vet_visits_questions.sql}"
psql -X -q -v ON_ERROR_STOP=1 -d "$db" -P pager=off -f "$here/cases.sql"
