#!/usr/bin/env bash
# Mutation proof for the 138 probe (C-18): each mutant is migration 138 with one
# part weakened, and the probe must FAIL on every one. The real file must pass.
#   PGHOST=/tmp/pg138 PGPORT=54138 PGUSER=postgres scripts/probes/ai-signals-one-row-138/mutants.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
src="$root/supabase/migrations/138_ai_signals_one_row.sql"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
mutants=(
  'REAL|s/^//'
  'the save always replaces|s/RETURN \x27newer_kept\x27;/NULL;/'
  'the save sweeps every row|s/\n     AND \(s\.generated_at <= p_generated_at OR s\.generated_at > v_latest_real\);/;/'
  'the save sweeps no row|s/  DELETE FROM public\.ai_signals s\n.*?;\n//s'
  'the save refuses a tie|s/s\.generated_at <= p_generated_at OR/s.generated_at < p_generated_at OR/'
  'the save sweeps every pet|s/WHERE s\.pet_id = p_pet_id\n     AND \(/WHERE true\n     AND (/'
  'a future date is never swept|s/ OR s\.generated_at > v_latest_real\)/)/'
  'the save trusts a future date|s/\n +AND s\.generated_at <= v_latest_real//g'
  'no room for the server clock|s/INTERVAL \x275 minutes\x27/INTERVAL \x270 minutes\x27/'
  'too much room for a future date|s/INTERVAL \x275 minutes\x27/INTERVAL \x276 minutes\x27/'
  'any row left counts as later|s/\n +AND s\.generated_at > p_generated_at\n/\n/g'
  'a later row is trusted unlocked|s/\n +FOR UPDATE SKIP LOCKED//'
  'one held later row is enough|s/v_held = v_later/v_held > 0/'
  'the held count is ignored|s/ AND v_held = v_later//'
  'a later row is waited for|s/FOR UPDATE SKIP LOCKED/FOR UPDATE/'
  'the line is drawn before the wait|s/v_latest_real := clock_timestamp\(\)/v_latest_real := now()/'
  'any of the owner pets later row counts|s/WHERE s\.pet_id = p_pet_id\n( +)AND s\.generated_at > p/WHERE true\n$1AND s.generated_at > p/g'
  'the save does not queue|s/(p_pet_id) FOR NO KEY UPDATE;/$1;/'
  'the save blocks every log|s/(p_pet_id) FOR NO KEY UPDATE;/$1 FOR UPDATE;/'
  'the save skips the pet check|s/  IF NOT FOUND THEN\n    RAISE EXCEPTION \x27save_ai_signal: no such pet\x27.*?END IF;\n//s'
  'the save drops the expiry|s/coalesce\(p_expires_at, now\(\)/coalesce(NULL, now()/'
  'the save has its own default life|s/INTERVAL \x2724 hours\x27/INTERVAL \x2723 hours\x27/'
  'no start time is let through|s/IF p_generated_at IS NULL THEN/IF false THEN/'
  'the refusal names the pet|s/save_ai_signal: no such pet\x27/save_ai_signal: no such pet %\x27, p_pet_id/'
  'the save runs as its maker|s/SECURITY INVOKER\n/SECURITY DEFINER\n/'
  'the search path is the caller|s/SET search_path = \x27\x27\n//'
  'signed out may call the save|s/FROM PUBLIC, anon, authenticated, service_role;/FROM PUBLIC, authenticated, service_role;/'
  'the service role may call the save|s/FROM PUBLIC, anon, authenticated, service_role;/FROM PUBLIC, anon, authenticated;/'
  'the owner may not call the save|s/GRANT EXECUTE ON FUNCTION.*?;\n//s'
)
"$here/run.sh" base >/dev/null 2>&1 || { echo "FAIL: the base does not build"; exit 1; }
export PROBE_BASE_READY=1 here src tmp
one() {
  local i="$1" m name
  m="$(cat "$tmp/$i.m")"; name="${m%%|*}"
  perl -0pe "${m#*|}" "$src" > "$tmp/$i.sql"
  if [ "$name" != REAL ] && cmp -s "$src" "$tmp/$i.sql"; then echo "FAIL: mutant changed nothing: $name"; return; fi
  if PROBE_TAG="m$i" MIGRATION_138="$tmp/$i.sql" "$here/run.sh" >"$tmp/$i.log" 2>&1; then
    [ "$name" = REAL ] && echo "pass: the real migration" || echo "FAIL: the probe passed a mutant: $name"
  elif [ "$name" = REAL ]; then echo "FAIL: the real migration does not pass"; grep FAIL "$tmp/$i.log" || true
  else echo "pass: probe caught: $name ($(grep -m1 -E 'FAIL|ERROR: ' "$tmp/$i.log" | tr -s ' ' | cut -c1-110))"; fi
}
export -f one
for i in "${!mutants[@]}"; do printf '%s' "${mutants[$i]}" > "$tmp/$i.m"; done
printf '%s\n' "${!mutants[@]}" | xargs -P 4 -I{} bash -c 'one {}' | tee "$tmp/out"
! grep -q '^FAIL' "$tmp/out"
