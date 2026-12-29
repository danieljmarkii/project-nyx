#!/usr/bin/env bash
# Replays migration 138 on a LOCAL scratch Postgres and runs its probe
# (CUL-3499). Never point this at production.
#   PGHOST=/tmp/pg138 PGPORT=54138 PGUSER=postgres scripts/probes/ai-signals-one-row-138/run.sh
# MIGRATION_138=<file> replays a mutated copy instead. Exits non-zero on any
# case whose result differs from the one it wants.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
case "${PGHOST:-}" in
  /tmp/*) ;;
  *) echo "refusing: PGHOST must be a scratch server's socket directory under /tmp" >&2; exit 2 ;;
esac
base="probe_as138_base"
sql() { psql -X -q -v ON_ERROR_STOP=1 -d postgres -c "$1"; }
run() { psql -X -q -v ON_ERROR_STOP=1 -d "$1" -f "$2"; }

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
  run "$base" "$here/bootstrap.sql"
  for m in 005_ai_signals 015_ai_signals_findings 017_ai_signals_coverage 018_ai_signals_summary; do
    run "$base" "$root/supabase/migrations/$m.sql"
  done
  sed -n '/^ALTER TABLE public\.ai_signals/,/;$/p' "$root/supabase/migrations/075_engines_v3_stamps.sql" \
    | psql -X -q -v ON_ERROR_STOP=1 -d "$base"
  # Two accounts; the pets with two and three rows are what 138 §1 must handle.
  psql -X -q -v ON_ERROR_STOP=1 -d "$base" <<'SQL'
INSERT INTO auth.users VALUES ('aaaaaaaa-0000-4000-8000-000000000001'), ('bbbbbbbb-0000-4000-8000-000000000002');
INSERT INTO public.pets (id, user_id, name) VALUES
  ('aaaaaaaa-0000-4000-8000-0000000000a1', 'aaaaaaaa-0000-4000-8000-000000000001', 'A1'),
  ('aaaaaaaa-0000-4000-8000-0000000000a2', 'aaaaaaaa-0000-4000-8000-000000000001', 'A2'),
  ('aaaaaaaa-0000-4000-8000-0000000000a3', 'aaaaaaaa-0000-4000-8000-000000000001', 'A3'),
  ('bbbbbbbb-0000-4000-8000-0000000000b1', 'bbbbbbbb-0000-4000-8000-000000000002', 'B1');
INSERT INTO public.ai_signals (pet_id, signal_text, generated_at, expires_at) VALUES
  ('aaaaaaaa-0000-4000-8000-0000000000a2', 'starts last',  now() - interval '1 h', now() + interval '1 h'),
  ('aaaaaaaa-0000-4000-8000-0000000000a2', 'expires last', now() - interval '2 h', now() + interval '9 h'),
  ('aaaaaaaa-0000-4000-8000-0000000000a3', 'tie, older',   now() - interval '3 h', '2030-01-01Z'),
  ('aaaaaaaa-0000-4000-8000-0000000000a3', 'tie, newer',   now() - interval '1 h', '2030-01-01Z'),
  ('aaaaaaaa-0000-4000-8000-0000000000a3', 'short',        now(),                  now() + interval '1 h'),
  ('bbbbbbbb-0000-4000-8000-0000000000b1', 'B private',    now() - interval '1 h', now() + interval '9 h');
SQL
fi
[ "${1:-}" = base ] && exit 0

db="probe_as138_${PROBE_TAG:-main}"
sql "CREATE DATABASE $db TEMPLATE $base"
# One transaction, as apply_migration runs it.
psql -X -q -v ON_ERROR_STOP=1 -1 -d "$db" -f "${MIGRATION_138:-$root/supabase/migrations/138_ai_signals_one_row.sql}"
run "$db" "$here/cases.sql"
"$here/race.sh" "$db"
