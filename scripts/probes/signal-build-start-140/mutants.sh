#!/usr/bin/env bash
# Mutation proof for the 140 probe (C-18): each mutant is migration 140 with one part
# weakened, and the probe must FAIL on every one. The real file must pass.
#   PGHOST=/tmp/pg140 PGPORT=54140 PGUSER=postgres scripts/probes/signal-build-start-140/mutants.sh
# Each line: name | the change.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
src="$(cd "$here/../../.." && pwd)/supabase/migrations/140_signal_build_start.sql"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
mutants=(
  'REAL|s/^//'
  'the start of the transaction|s/SELECT pg_catalog\.clock_timestamp\(\) \$\$/SELECT pg_catalog.now() \$\$/'
  'the start of the statement|s/SELECT pg_catalog\.clock_timestamp\(\) \$\$/SELECT pg_catalog.statement_timestamp() \$\$/'
  'rounded to a millisecond|s/SELECT pg_catalog\.clock_timestamp\(\) \$\$/SELECT pg_catalog.date_trunc(\x27milliseconds\x27, pg_catalog.clock_timestamp()) \$\$/'
  'a little ahead|s/SELECT pg_catalog\.clock_timestamp\(\) \$\$/SELECT pg_catalog.clock_timestamp() + interval \x271 second\x27 \$\$/'
  'a little behind|s/SELECT pg_catalog\.clock_timestamp\(\) \$\$/SELECT pg_catalog.clock_timestamp() - interval \x271 second\x27 \$\$/'
  'no time zone|s/RETURNS TIMESTAMPTZ/RETURNS TIMESTAMP/'
  'said to be stable|s/\nVOLATILE/\nSTABLE/'
  'runs as its maker|s/\nSECURITY INVOKER/\nSECURITY DEFINER/'
  'no search path|s/\nSET search_path = \x27\x27//'
  'signed out may call it|s/\z/GRANT EXECUTE ON FUNCTION public.signal_build_start() TO anon;\n/'
  'the service role may call it|s/authenticated, service_role;/authenticated;/'
  'anyone may call it|s/FROM PUBLIC, anon/FROM anon/'
  'nobody may call it|s/GRANT EXECUTE.*?;\n//'
  'it takes a pet|s/CREATE FUNCTION public\.signal_build_start\(\)/CREATE FUNCTION public.signal_build_start(p_pet_id uuid DEFAULT NULL)/; s/FUNCTION public\.signal_build_start\(\) (FROM|TO|IS)/FUNCTION public.signal_build_start(uuid) $1/g'
  'a caller may pass it on|s/TO authenticated;/TO authenticated WITH GRANT OPTION;/'
  'later functions are open to all|s/\z/ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO PUBLIC;\n/'
  'callers may create in public|s/\z/GRANT CREATE ON SCHEMA public TO authenticated;\n/'
  'it touches the save|s/\z/GRANT EXECUTE ON FUNCTION public.save_ai_signal(uuid, timestamptz, text, boolean, jsonb, jsonb, jsonb, text[], text, timestamptz) TO anon;\n/'
  'it turns row security off|s/\z/ALTER TABLE public.ai_signals DISABLE ROW LEVEL SECURITY;\n/'
)
"$here/run.sh" base >/dev/null 2>&1 || { echo "FAIL: the base does not build"; exit 1; }
export PROBE_BASE_READY=1 here src tmp
one() {
  local i="$1" m name
  m="$(cat "$tmp/$i.m")"; name="${m%%|*}"
  perl -0pe "${m#*|}" "$src" > "$tmp/$i.sql" || { echo "FAIL: the change does not run: $name"; return; }
  if [ "$name" != REAL ] && cmp -s "$src" "$tmp/$i.sql"; then echo "FAIL: mutant changed nothing: $name"; return; fi
  if PROBE_TAG="m$i" MIGRATION_140="$tmp/$i.sql" "$here/run.sh" >"$tmp/$i.log" 2>&1; then
    [ "$name" = REAL ] && echo "pass: the real migration" || echo "FAIL: the probe passed a mutant: $name"
  elif [ "$name" = REAL ]; then echo "FAIL: the real migration does not pass"; grep -E 'FAIL|ERROR' "$tmp/$i.log" || true
  elif ! grep -q '^applied: 140' "$tmp/$i.log"; then echo "FAIL: mutant does not apply: $name"
  else echo "pass: probe caught: $name ($(grep -E 'FAIL|ERROR: ' "$tmp/$i.log" | head -1 | tr -s ' ' | cut -c1-130))"; fi
}
export -f one
for i in "${!mutants[@]}"; do printf '%s' "${mutants[$i]}" > "$tmp/$i.m"; done
printf '%s\n' "${!mutants[@]}" | xargs -P 6 -I{} bash -c 'one {}' | tee "$tmp/out"
! grep -q '^FAIL' "$tmp/out"
