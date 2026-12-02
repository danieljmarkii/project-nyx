#!/usr/bin/env bash
# Replays migration 126 on a LOCAL scratch Postgres and runs its behaviour probe
# (CUL-2933). Never point this at production.
#   PGHOST=/tmp/pg126 PGPORT=54126 PGUSER=postgres scripts/probes/vet-visits-126/run.sh
# The tables are 113's probe bootstrap (pets, vet_visits and vet_appointments with
# only the columns the guards read; vet_visits carries 001's FOR ALL policy, the
# state 126 is written against), then 124 verbatim, so the visit carries the
# guard 126 closes the door beside. The bootstrap's pets policy is 001's, which
# still lets an owner delete a pet: the probe uses that to show the cascade does
# not pass through vet_visits' policies. MIGRATION_126=<file> replays a mutated
# copy instead. Exits non-zero on any case whose result differs from the one it
# wants.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
# One run at a time per server: the database name is fixed and the three roles
# are cluster-wide.
db="probe_vet_visits_126"
# A socket under /tmp only. localhost is refused: a local Supabase stack or a
# tunnel answers there too, and the role reset below would run against it.
case "${PGHOST:-}" in
  /tmp/*) ;;
  *) echo "refusing: PGHOST must be a scratch server's socket directory under /tmp" >&2; exit 2 ;;
esac
# The three roles are cluster-wide and hold grants in whichever probe database ran
# last, so every probe_* database goes before the roles can be dropped.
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
run "$root/scripts/probes/vet-report-113/bootstrap.sql"
run "$root/supabase/migrations/124_vet_visits_questions.sql"
# 124 added a column after the bootstrap's grants. Clients keep every table
# grant, DELETE and TRUNCATE included, as in production: the policy is the gate.
psql -X -q -v ON_ERROR_STOP=1 -d "$db" -c "GRANT ALL ON ALL TABLES IN SCHEMA public TO authenticated, service_role, anon"
run "${MIGRATION_126:-$root/supabase/migrations/126_vet_visits_no_client_delete.sql}"
psql -X -q -v ON_ERROR_STOP=1 -d "$db" -P pager=off -f "$here/cases.sql"
