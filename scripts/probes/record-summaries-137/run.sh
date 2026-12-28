#!/usr/bin/env bash
# Replays migration 137 on a LOCAL scratch Postgres and runs its behaviour probe
# (CUL-3337). Never point this at production.
#   PGHOST=/tmp/pg137 PGPORT=54137 PGUSER=postgres scripts/probes/record-summaries-137/run.sh
# Replayed verbatim: 124, 100, 112, 129, then 137, so the scope swap meets
# production's CHECK names, grants and triggers. Not replayed: 118's withdrawal
# clear (it needs pg_cron); it touches vet_reports only.
# MIGRATION_137=<file> replays a mutated copy instead. Exits non-zero on any
# case whose result differs from the one it wants.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
case "${PGHOST:-}" in
  /tmp/*) ;;
  *) echo "refusing: PGHOST must be a scratch server's socket directory under /tmp" >&2; exit 2 ;;
esac
base="probe_rs137_base"
sql() { psql -X -q -v ON_ERROR_STOP=1 -d postgres -c "$1"; }
run() { psql -X -q -v ON_ERROR_STOP=1 -d "$1" -f "$2"; }

# Everything before 137, built once; mutants.sh sets PROBE_BASE_READY to reuse it.
if [ -z "${PROBE_BASE_READY:-}" ]; then
  for d in $(psql -X -q -At -d postgres -c "SELECT datname FROM pg_database WHERE datname LIKE 'probe\_%'"); do
    sql "DROP DATABASE IF EXISTS \"$d\""
  done
  sql "CREATE DATABASE $base"
  psql -X -q -d postgres -c "DO \$\$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
      DROP OWNED BY anon, authenticated, service_role CASCADE;
      DROP ROLE anon; DROP ROLE authenticated; DROP ROLE service_role;
    END IF; END \$\$" 2>/dev/null || true
  run "$base" "$root/scripts/probes/vet-report-113/bootstrap.sql"
  run "$base" "$root/scripts/probes/vet-visit-links-128/bootstrap.sql"
  run "$base" "$root/scripts/probes/visit-summaries-129/bootstrap.sql"
  run "$base" "$here/bootstrap.sql"
  for m in 124_vet_visits_questions 100_ai_consent 112_report_summary_consent 129_vet_visit_summaries; do
    run "$base" "$root/supabase/migrations/$m.sql"
  done
fi
[ "${1:-}" = base ] && exit 0

db="probe_rs137_${PROBE_TAG:-main}"
sql "CREATE DATABASE $db TEMPLATE $base"
run "$db" "${MIGRATION_137:-$root/supabase/migrations/137_record_summaries.sql}"
run "$db" "$here/cases.sql"

# Each race on its own copy, side by side.
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
pids=()
for i in 0 1 2 3 4 5 6 7; do
  sql "CREATE DATABASE ${db}_r$i TEMPLATE $db"
done
for i in 0 1 2 3 4 5 6 7; do
  "$here/race.sh" "${db}_r$i" "$i" >"$tmp/$i" 2>&1 & pids+=($!)
done
bad=0
for p in "${pids[@]}"; do wait "$p" || bad=1; done
cat "$tmp"/*
exit $bad
