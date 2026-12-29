#!/usr/bin/env bash
# Mutation proof for the 138 probe (C-18): each mutant is migration 138 with one
# part weakened, and the probe must FAIL on every one. The real file must pass.
#   PGHOST=/tmp/pg138 PGPORT=54138 PGUSER=postgres scripts/probes/ai-signals-one-row-138/mutants.sh
# Not listed, because no case can tell them apart: §1's LOCK TABLE (needs an
# insert inside the migration's own milliseconds).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
src="$root/supabase/migrations/138_ai_signals_one_row.sql"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
mutants=(
  'REAL|s/^//'
  'no clean up|s/DELETE FROM public\.ai_signals s\n USING.*?;\n//s'
  'the clean up keeps the last to start|s/ORDER BY expires_at DESC, generated_at DESC/ORDER BY generated_at DESC/'
  'the clean up breaks a tie anyhow|s/expires_at DESC, generated_at DESC, id/expires_at DESC, generated_at ASC, id/'
  'no unique rule|s/ALTER TABLE public\.ai_signals\n  ADD CONSTRAINT.*?;\n//s'
  'the save always replaces|s/RETURN \x27newer_kept\x27;/NULL;/'
  'the save refuses a tie|s/IF v_started > p_generated_at/IF v_started >= p_generated_at/'
  'the save trusts a future date|s/ AND v_started <= clock_timestamp\(\)//'
  'the save reads the transaction clock|s/v_started <= clock_timestamp\(\)/v_started <= now()/'
  'the save does not queue|s/(p_pet_id) FOR NO KEY UPDATE;/$1;/'
  'the save blocks every log|s/(p_pet_id) FOR NO KEY UPDATE;/$1 FOR UPDATE;/'
  'the save skips the pet check|s/  IF NOT FOUND THEN\n    RAISE EXCEPTION \x27save_ai_signal: no such pet\x27.*?END IF;\n//s'
  'the save leaves the choice to the guard|s/  DELETE FROM public\.ai_signals s WHERE s\.pet_id = p_pet_id;\n//'
  'the save drops the expiry|s/coalesce\(p_expires_at, now\(\)/coalesce(NULL, now()/'
  'the save has its own default life|s/INTERVAL \x2724 hours\x27/INTERVAL \x2723 hours\x27/'
  'no start time is let through|s/IF p_generated_at IS NULL THEN/IF false THEN/'
  'the refusal names the pet|s/save_ai_signal: no such pet\x27/save_ai_signal: no such pet %\x27, p_pet_id/'
  'the save runs as its maker|s/(RETURNS TEXT\nLANGUAGE plpgsql\n)SECURITY INVOKER/$1SECURITY DEFINER/'
  'the guard runs as its maker|s/(RETURNS trigger\nLANGUAGE plpgsql\n)SECURITY INVOKER/$1SECURITY DEFINER/'
  'signed out may call the save|s/FROM PUBLIC, anon, authenticated, service_role;\nGRANT/FROM PUBLIC, authenticated, service_role;\nGRANT/'
  'the service role may call the save|s/FROM PUBLIC, anon, authenticated, service_role;\nGRANT/FROM PUBLIC, anon, authenticated;\nGRANT/'
  'the owner may not call the save|s/GRANT EXECUTE ON FUNCTION.*?;\n//s'
  'the guard may be called|s/^REVOKE ALL ON FUNCTION public\.ai_signals_one_row.*?\n//m'
  'no guard|s/CREATE TRIGGER trg_ai_signals_one_row.*?;\n//s'
  'the guard does not queue|s/(NEW\.pet_id) FOR NO KEY UPDATE;/$1;/'
  'the guard always replaces|s/RETURN NULL;/NULL;/'
  'the guard always keeps|s/  DELETE FROM public\.ai_signals s WHERE s\.id = v_old\.id;\n  RETURN NEW;/  RETURN NULL;/'
  'the guard goes by start alone|s/IF v_more > 0\n     OR \(v_more = 0\n         AND/IF (true AND/'
  'the guard ignores start|s/v_old\.generated_at > NEW\.generated_at/false/'
  'the guard trusts a future date|s/\n         AND v_old\.generated_at <= clock_timestamp\(\)//'
  'the guard counts cards|s/WHERE \(entry -> \x27finding\x27 ->> \x27priorityClass\x27\) IS DISTINCT FROM \x27insight\x27/WHERE true/'
  'an unknown class is calm|s/IS DISTINCT FROM \x27insight\x27/= \x27safety\x27/'
  'a shortening gap is calm|s/\x27gap_shortening\x27, //'
  'a weight loss by type is calm|s/, \x27weight_loss\x27//'
  'a rise in the trial is calm|s/\n      OR \(\(entry.*?more_during_trial\x27\)//s'
  'any trial line is a warning|s/\n          AND \(entry[^\n]*more_during_trial\x27\)/)/'
  'an unreadable list is calm|s/\x27\[null\]\x27/\x27[]\x27/'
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
