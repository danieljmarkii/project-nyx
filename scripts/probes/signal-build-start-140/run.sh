#!/usr/bin/env bash
# Replays migration 140 over 138 and 139 on a LOCAL scratch Postgres and runs its
# probe (CUL-3535). Never point this at production.
#   PGHOST=/tmp/pg140 PGPORT=54140 PGUSER=postgres scripts/probes/signal-build-start-140/run.sh
#   cases    what it is, who may call it, the issue's instances against the real save
#   race     builds at once, each started here and landing in any order
#   undone   140 changes nothing else, and dropping it leaves the save as it was
# MIGRATION_140=<file> replays a mutated copy. Exits non-zero on any difference.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
before="$here/../ai-signals-one-row-138"
m140="${MIGRATION_140:-$root/supabase/migrations/140_signal_build_start.sql}"
db="probe_as140_${PROBE_TAG:-main}"
A="aaaaaaaa-0000-4000-8000-000000000001"; P="aaaaaaaa-0000-4000-8000-0000000000a1"
case "${PGHOST:-}" in /tmp/*) ;; *) echo "refusing: PGHOST must be a scratch server's socket directory under /tmp" >&2; exit 2 ;; esac
sql() { psql -X -q -At -v ON_ERROR_STOP=1 -d "$1" -c "$2"; }
one() { psql -X -q -v ON_ERROR_STOP=1 -1 -d "$1" -f "$2"; }   # one transaction, as apply_migration runs it
say() { if [ "$2" = "$3" ]; then echo "$1 pass"; else echo "$1 FAIL: want [$3] got [$2]"; bad=1; fi; }
bad=0

[ -n "${PROBE_BASE_READY:-}" ] || "$before/run.sh" base
[ "${1:-}" = base ] && exit 0
sql postgres "CREATE DATABASE $db TEMPLATE probe_as138_base"
one "$db" "$root/supabase/migrations/138_ai_signals_one_row.sql"
one "$db" "$root/supabase/migrations/139_ai_signals_one_per_pet.sql"

# Everything in public but 140's own function: functions, tables, triggers, policies,
# rules, rows, and the grants on each, on the schema and by default.
shape() { sql "$db" "SELECT md5(string_agg(x, E'\n' ORDER BY x)) FROM (
  SELECT pg_get_functiondef(oid) || coalesce(proacl::text, '') || coalesce(obj_description(oid), '') FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname <> 'signal_build_start'
  UNION ALL SELECT relname || relrowsecurity || coalesce(relacl::text, '') FROM pg_class WHERE relnamespace = 'public'::regnamespace
  UNION ALL SELECT to_jsonb(p)::text FROM pg_policies p UNION ALL SELECT conname || pg_get_constraintdef(oid) FROM pg_constraint
  UNION ALL SELECT pg_get_triggerdef(oid) FROM pg_trigger WHERE NOT tgisinternal
  UNION ALL SELECT nspname || coalesce(nspacl::text, '') FROM pg_namespace WHERE nspname = 'public' UNION ALL SELECT to_jsonb(d)::text FROM pg_default_acl d
  UNION ALL SELECT to_jsonb(s)::text FROM public.ai_signals s) t(x)"; }
was="$(shape)"
one "$db" "$m140"; echo "applied: 140"
say "undone: 140 changes nothing else" "$(shape)" "$was"

# race: eight sessions, 40 builds each. A build asks for its start, waits, then saves.
# Two can share a microsecond (one pair in 320 builds, in one of the first runs). Neither is older, so either may stand.
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
for s in $(seq 8); do
  { echo "SELECT set_config('request.jwt.claim.sub', '$A', false) \\g /dev/null"; echo "SET ROLE authenticated;"
    for i in $(seq 40); do
      echo "SELECT public.signal_build_start() AS at \\gset"; echo "\\echo start :at"
      echo "SELECT pg_sleep(random() * 0.02) \\g /dev/null"
      echo "SELECT 'answer ' || public.save_ai_signal('$P', :'at', :'at', false, '[]', '[]', NULL, NULL, NULL);"
    done; } | psql -X -q -At -v ON_ERROR_STOP=1 -d "$db" >"$tmp/$s" 2>&1 &
done; wait
say "race: 320 builds landing in any order leave the last to start" "$(sql "$db" "SELECT count(*) || ' ' || max(signal_text COLLATE \"C\") FROM public.ai_signals WHERE pet_id = '$P'")" "1 $(sed -n 's/^start //p' "$tmp"/* | LC_ALL=C sort | tail -1)"
say "race: every build is answered, and an older one was refused" "$(cat "$tmp"/* | grep -cE '^answer (saved|newer_kept)$') $([ -n "$(grep -h newer_kept "$tmp"/*)" ] && echo yes)" "320 yes"
sql "$db" "DELETE FROM public.ai_signals WHERE pet_id = '$P'"

# 138's helpers, without its cases.
sed '/^\\o \/dev\/null/,$d' "$before/cases.sql" | psql -X -q -v ON_ERROR_STOP=1 -d "$db"
sql postgres "DO \$\$ BEGIN CREATE ROLE probe_nobody NOLOGIN; EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL; END \$\$"
sql "$db" "GRANT USAGE ON SCHEMA public TO probe_nobody"
psql -X -q -v ON_ERROR_STOP=1 -d "$db" -f "$here/cases.sql" || bad=1

# undone: the file's own rollback line, then a build on its server's clock still saves.
eval "$(sed -n 's/^--   Rollback: *\(DROP .*\)$/undo="\1"/p' "$m140")"
sql "$db" "$undo"
say "undone: the function is gone and a build still saves" "$(sql "$db" "SELECT count(*) FROM pg_proc WHERE proname = 'signal_build_start'") $(psql -X -q -At -v ON_ERROR_STOP=1 -d "$db" <<SQL | tail -1
SELECT set_config('request.jwt.claim.sub', '$A', false); SET ROLE authenticated;
SELECT public.save_ai_signal('$P', clock_timestamp(), 'own clock', false, '[]', '[]', NULL, NULL, NULL);
SQL
)" "0 saved"
exit $bad
