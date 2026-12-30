#!/usr/bin/env bash
# Mutation proof for the 139 probe (C-18): each mutant is migration 139 with one part
# weakened, and the probe must FAIL on every one. The real file must pass. What 139 keeps
# of 138 is 138's own mutants.sh, and guards/aiSignalsOneRow.test.ts holds the two equal.
#   PGHOST=/tmp/pg139 PGPORT=54139 PGUSER=postgres scripts/probes/ai-signals-one-per-pet-139/mutants.sh
# Each line: name | the parts of run.sh that should catch it | the change.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
src="$(cd "$here/../../.." && pwd)/supabase/migrations/139_ai_signals_one_per_pet.sql"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
mutants=(
  'REAL|main apply again dropped|s/^//'
  'no rule|main|s/ALTER TABLE public\.ai_signals ADD CONSTRAINT.*?;\n.*?COMMENT ON CONSTRAINT.*?;\n//s'
  'the rule waits for commit|main|s/UNIQUE \(pet_id\);/UNIQUE (pet_id) DEFERRABLE INITIALLY DEFERRED;/'
  'the rule is on more than the pet|main|s/UNIQUE \(pet_id\);/UNIQUE (pet_id, generated_at);/'
  'no clean up|main|s/DELETE FROM public\.ai_signals s\n USING.*?;\n//s'
  'the clean up keeps the last to expire|main|s/generated_at DESC, expires_at DESC, id/expires_at DESC, generated_at DESC, id/'
  'the clean up keeps the first to start|main|s/generated_at DESC, expires_at DESC, id/generated_at, expires_at DESC, id/'
  'the clean up trusts a future date|main|s/\(generated_at <= clock_timestamp\(\) \+ INTERVAL \x275 minutes\x27\) DESC,\s*//'
  'the clean up has no room for the server clock|main|s/(ORDER BY \(generated_at <= clock_timestamp\(\)) \+ INTERVAL \x275 minutes\x27/$1/'
  'the clean up has too much room|main|s/(ORDER BY \(generated_at <= clock_timestamp\(\) \+ INTERVAL) \x275/$1 \x277/'
  'the clean up ignores a tie|main|s/generated_at DESC, expires_at DESC, id/generated_at DESC, expires_at, id/'
  'the clean up counts across pets|main|s/PARTITION BY pet_id\n\s*//'
  'the clean up removes a far future row that is alone|main|s/AND r\.place > 1;/AND (r.place > 1 OR s.generated_at > now() + INTERVAL \x275 minutes\x27);/'
  'no lock first|apply|s/LOCK TABLE public\.ai_signals.*?;\n//'
  'it waits for ever|apply|s/SET LOCAL lock_timeout = \x275s\x27;//'
  'the save fails on another row|main|s/\n\s*ON CONFLICT DO NOTHING;/;/'
  'the save does not try again|main|s/IN 1\.\.5 LOOP/IN 1..1 LOOP/'
  'the save tries once less|main|s/IN 1\.\.5 LOOP/IN 1..4 LOOP/'
  'the save tries once more|main|s/IN 1\.\.5 LOOP/IN 1..6 LOOP/'
  'the save does not wait for the row in its way|main|s/ {4}PERFORM 1 FROM public\.ai_signals s WHERE s\.pet_id = p_pet_id FOR UPDATE;\n//'
  'the save says saved when nothing was|main|s/IF FOUND THEN\n\s*RETURN \x27saved\x27;\n\s*END IF;/RETURN \x27saved\x27;/'
  'it gives up with an answer|main|s/  RAISE EXCEPTION \x27save_ai_signal: other writes.*?;\n/  RETURN \x27newer_kept\x27;\n/s'
  'giving up names the pet|main|s/getting in the way\x27/getting in the way %\x27, p_pet_id/'
  'the save writes over whatever is there|main|s/ON CONFLICT DO NOTHING;/ON CONFLICT (pet_id) DO UPDATE SET signal_text = EXCLUDED.signal_text, generated_at = EXCLUDED.generated_at;/'
  'the save needs the rule|dropped|s/ON CONFLICT DO NOTHING;/ON CONFLICT (pet_id) DO NOTHING;/'
  'the save runs as its maker|main again|s/SECURITY INVOKER\n/SECURITY DEFINER\n/'
  'signed out may call the save|main|s/\z/GRANT EXECUTE ON FUNCTION public.save_ai_signal(uuid, timestamptz, text, boolean, jsonb, jsonb, jsonb, text[], text, timestamptz) TO anon;\n/'
)
"$here/run.sh" base >/dev/null 2>&1 || { echo "FAIL: the base does not build"; exit 1; }
export PROBE_BASE_READY=1 here src tmp
one() {
  local i="$1" m name rest parts
  m="$(cat "$tmp/$i.m")"; name="${m%%|*}"; rest="${m#*|}"; parts="${rest%%|*}"
  perl -0pe "${rest#*|}" "$src" > "$tmp/$i.sql" || { echo "FAIL: the change does not run: $name"; return; }
  if [ "$name" != REAL ] && cmp -s "$src" "$tmp/$i.sql"; then echo "FAIL: mutant changed nothing: $name"; return; fi
  if PROBE_PARTS="$parts" PROBE_TAG="m$i" MIGRATION_139="$tmp/$i.sql" "$here/run.sh" >"$tmp/$i.log" 2>&1; then
    [ "$name" = REAL ] && echo "pass: the real migration" || echo "FAIL: the probe passed a mutant: $name"
  elif [ "$name" = REAL ]; then echo "FAIL: the real migration does not pass"; grep FAIL "$tmp/$i.log" || true
  elif grep -q 'syntax error' "$tmp/$i.log"; then echo "FAIL: mutant is not SQL: $name"
  else echo "pass: probe caught: $name ($(grep -E 'FAIL|ERROR: ' "$tmp/$i.log" | grep -v '^FAIL: part' | head -1 | tr -s ' ' | cut -c1-120))"; fi
}
export -f one
for i in "${!mutants[@]}"; do printf '%s' "${mutants[$i]}" > "$tmp/$i.m"; done
printf '%s\n' "${!mutants[@]}" | xargs -P 6 -I{} bash -c 'one {}' | tee "$tmp/out"
! grep -q '^FAIL' "$tmp/out"
