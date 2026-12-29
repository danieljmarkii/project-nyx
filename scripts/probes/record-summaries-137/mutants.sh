#!/usr/bin/env bash
# Mutation proof for the 137 probe (C-18): each mutant is migration 137 with one
# part weakened, and the probe must FAIL on every one. The real file must pass.
#   PGHOST=/tmp/pg137 PGPORT=54137 PGUSER=postgres scripts/probes/record-summaries-137/mutants.sh
#
# Not listed, because equivalent under the cases a client can reach: the guard
# as DEFINER (only the service role reaches it, and it holds every read).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
src="$root/supabase/migrations/137_record_summaries.sql"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT

# name|perl substitution (each must change the file, or the mutant is vacuous).
mutants=(
  'the guard skips consent|s/IF v_yes <> 2 THEN/IF false THEN/'
  'one yes is enough|s/IF v_yes <> 2 THEN/IF v_yes < 1 THEN/'
  'a no counts as a yes|s/\n             AND c\.granted\n/\n/'
  'any wording counts|s/ AND c\.copy_version = NEW\.copy_version\)/)/'
  'anyone'"'"'s yes counts|s/c\.user_id = \(SELECT p\.user_id FROM public\.pets p WHERE p\.id = NEW\.pet_id\)/true/'
  'the consent rows are not locked|s/FOR SHARE SKIP LOCKED\) yes/) yes/'
  'the consent lock waits|s/FOR SHARE SKIP LOCKED\) yes/FOR SHARE) yes/'
  'the entries are not locked|s/FOR SHARE SKIP LOCKED\) live/) live/'
  'the entry lock waits|s/FOR SHARE SKIP LOCKED\) live/FOR SHARE) live/'
  'the guard skips the quotes|s/IF v_live <> cardinality\(NEW\.quoted_event_ids\) THEN/IF false THEN/'
  'a deleted entry may be quoted|s/\n             AND e\.deleted_at IS NULL//'
  'another pet'"'"'s entry may be quoted|s/\n             AND e\.pet_id = NEW\.pet_id//'
  'the words are not checked|s/AND strpos\(coalesce\(e\.notes, \x27\x27\), q ->> \x27quote\x27\) = 0/AND false/'
  'the writer names the quoted entries|s/NEW\.quoted_event_ids := ARRAY\(/NEW.quoted_event_ids := NEW.quoted_event_ids || ARRAY(/'
  'a quote may carry any key|s/WHEN q - \x27event_id\x27 - \x27quote\x27 <> \x27\{\}\x27::jsonb THEN true\n//'
  'a bad id reaches the cast|s/WHEN \(q ->> \x27event_id\x27\) !~ .*? THEN true\n//'
  'a blank quote passes|s/length\(btrim\(q ->> \x27quote\x27\)\) = 0 OR //'
  'the pet is not locked first|s/  PERFORM 1 FROM public\.pets p WHERE p\.id = NEW\.pet_id FOR KEY SHARE SKIP LOCKED;\n  IF NOT FOUND THEN.*?END IF;\n//s'
  'the pet is checked but not locked|s/ FOR KEY SHARE SKIP LOCKED;/;/'
  'the shape is left to the CHECKs|s/\) IS NOT TRUE THEN/) IS NULL AND false THEN/'
  'a missing value slips past the shape test|s/\) IS NOT TRUE THEN/) = false THEN/'
  'a stuck entry clear waits forever|s/SET lock_timeout = \x27250ms\x27\n//'
  'the pet may move|s/IF TG_OP = \x27UPDATE\x27 AND NEW\.pet_id IS DISTINCT FROM OLD\.pet_id THEN/IF false THEN/'
  'the writer sets the time|s/  NEW\.written_at := now\(\);\n//'
  'no withdrawal trigger|s/CREATE TRIGGER trg_ai_consent_clear_record_summary.*?;\n//s'
  'withdrawal ignores ai_boundary|s/NEW\.scope IN \(\x27ai_boundary\x27, \x27record_reading\x27\)\)/NEW.scope = \x27record_reading\x27)/'
  'withdrawal ignores record_reading|s/NEW\.scope IN \(\x27ai_boundary\x27, \x27record_reading\x27\)\)/NEW.scope = \x27ai_boundary\x27)/'
  'any no withdraws|s/ AND NEW\.scope IN \(\x27ai_boundary\x27, \x27record_reading\x27\)\)/)/'
  'a yes withdraws|s/WHEN \(NEW\.granted = false AND /WHEN (/'
  'withdrawal clears every account|s/\n       AND p\.user_id = NEW\.user_id;/;/'
  'withdrawal runs as invoker|s/(clear_record_summary_on_withdrawal\(\)\nRETURNS trigger\nLANGUAGE plpgsql\n)SECURITY DEFINER/$1SECURITY INVOKER/'
  'a stuck withdrawal clear waits forever|s/(clear_record_summary_on_withdrawal\(\)\nRETURNS trigger\nLANGUAGE plpgsql\nSECURITY DEFINER\nSET search_path = \x27\x27\n)SET lock_timeout = \x272s\x27\n/$1/'
  'a failed withdrawal clear refuses the no|s/RAISE WARNING \x27ai_consent: /RAISE EXCEPTION \x27ai_consent: /'
  'a failed entry clear refuses the save|s/RAISE WARNING \x27events: /RAISE EXCEPTION \x27events: /'
  'the entry clear runs as invoker|s/(record_summaries_on_event_change\(\)\nRETURNS trigger\nLANGUAGE plpgsql\n)SECURITY DEFINER/$1SECURITY INVOKER/'
  'the entry clear ignores which entry|s/\n       AND OLD\.id = ANY \(s\.quoted_event_ids\);/;/'
  'the entry trigger ignores the tombstone|s/WHEN \(\(OLD\.deleted_at IS NULL AND NEW\.deleted_at IS NOT NULL\)\n     OR /WHEN (/'
  'the entry trigger ignores the note|s/\n     OR NEW\.notes  IS DISTINCT FROM OLD\.notes//'
  'the entry trigger ignores the pet|s/\n     OR NEW\.pet_id IS DISTINCT FROM OLD\.pet_id\n     OR NEW\.id/\n     OR NEW.id/'
  'the entry trigger ignores the id|s/\n     OR NEW\.id     IS DISTINCT FROM OLD\.id\)/)/'
  'no entry delete trigger|s/CREATE TRIGGER trg_events_record_summary_removal_delete.*?;\n//s'
  'RLS left off|s/^ALTER TABLE public\.record_summaries ENABLE ROW LEVEL SECURITY;\n//m'
  'the read policy admits everyone|s/USING \(pet_id IN \(SELECT id FROM public\.pets WHERE user_id = \(select auth\.uid\(\)\)\)\)/USING (true)/'
  'the client keeps every verb|s/^REVOKE ALL ON public\.record_summaries FROM authenticated;\n//m'
  'anon keeps every verb|s/^REVOKE ALL ON public\.record_summaries FROM anon;\n//m'
  'the service role keeps TRUNCATE|s/^REVOKE TRUNCATE.*\n//m'
  'the row outlives its pet|s/ REFERENCES public\.pets\(id\) ON DELETE CASCADE//'
  'the history scope is not widened|s/(ai_consent_events_scope_check CHECK \(scope IN \(.*?), \x27record_reading\x27/$1/'
  'a refusal names the pet|s/record_summaries: no_consent\x27/record_summaries: no_consent %\x27, NEW.pet_id/'
)

export PROBE_BASE_READY=
"$here/run.sh" base >/dev/null 2>&1 || { echo "FAIL: the base does not build"; exit 1; }
export PROBE_BASE_READY=1 here src tmp
one() {
  local i="$1" m name
  m="$(cat "$tmp/$i.m")"; name="${m%%|*}"
  perl -0pe "${m#*|}" "$src" > "$tmp/$i.sql"
  if [ "$name" != REAL ] && cmp -s "$src" "$tmp/$i.sql"; then echo "FAIL: mutant changed nothing: $name"; return; fi
  if PROBE_TAG="m$i" MIGRATION_137="$tmp/$i.sql" "$here/run.sh" >"$tmp/$i.log" 2>&1; then
    [ "$name" = REAL ] && echo "pass: the real migration" || echo "FAIL: the probe passed a mutant: $name"
  elif [ "$name" = REAL ]; then echo "FAIL: the real migration does not pass"; grep FAIL "$tmp/$i.log" || true
  else echo "pass: probe caught: $name ($(grep -m1 -oE 'FAIL.*|[0-9]+ of [0-9]+ probe cases failed|ERROR: .*' "$tmp/$i.log" | cut -c1-90))"; fi
}
export -f one
mutants=('REAL|s/^//' "${mutants[@]}")
for i in "${!mutants[@]}"; do printf '%s' "${mutants[$i]}" > "$tmp/$i.m"; done
# Side by side, each on its own databases.
printf '%s\n' "${!mutants[@]}" | xargs -P 6 -I{} bash -c 'one {}' | tee "$tmp/out"
! grep -q '^FAIL' "$tmp/out"
