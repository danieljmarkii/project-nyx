#!/usr/bin/env bash
# Replays migration 129 on a LOCAL scratch Postgres and runs its behaviour probe
# (CUL-3023). Never point this at production.
#   PGHOST=/tmp/pg129 PGPORT=54129 PGUSER=postgres scripts/probes/visit-summaries-129/run.sh
# Tables: 113's probe bootstrap (pets, vet_visits, vet_appointments), 128's
# (vet_documents), this folder's (notes, booking questions, app_config). Then
# 124 (visit questions, deleted stays deleted), 100 and 112 (ai_consent and its
# scope swap) verbatim, then 129. Not replayed: the same-pet guards (109) and
# 128's tombstone guards; 129 reads none of their state, and its write guard
# refuses a foreign file by itself, which cases.sql proves.
# MIGRATION_129=<file> replays a mutated copy instead. Exits non-zero on any
# case whose result differs from the one it wants.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
db="probe_visit_summaries_129"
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
run "$root/scripts/probes/vet-report-113/bootstrap.sql"
run "$root/scripts/probes/vet-visit-links-128/bootstrap.sql"
run "$here/bootstrap.sql"
run "$root/supabase/migrations/124_vet_visits_questions.sql"
run "$root/supabase/migrations/100_ai_consent.sql"
run "$root/supabase/migrations/112_report_summary_consent.sql"
run "${MIGRATION_129:-$root/supabase/migrations/129_vet_visit_summaries.sql}"
run "$here/cases.sql"
"$here/race.sh" "$db"
