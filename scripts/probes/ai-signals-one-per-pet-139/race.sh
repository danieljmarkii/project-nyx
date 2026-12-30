#!/usr/bin/env bash
# Real sessions at once for 139 (CUL-3520), called by run.sh with the probe database.
# A started first, B second. "Plain" is a write that skips the save step.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
case "${PGHOST:-}" in /tmp/*) ;; *) echo "refusing: PGHOST must be a scratch server's socket directory under /tmp" >&2; exit 2 ;; esac
# 138's helpers (q, as_owner, save, put, gone, say, rows, reset), without its races.
# shellcheck disable=SC1090
. <(sed -n '/^db=/,/^reset()/p' "$here/../ai-signals-one-row-138/race.sh")
bad=0
# meet <name> <row there first> <held write> <COMMIT|ROLLBACK> <what arrives> <want: answer, then rows>
# The held write stays open while the second arrives.
meet() {
  local w got
  reset "$2"
  q "BEGIN; SELECT set_config('request.jwt.claim.sub', '$A', true); SET LOCAL ROLE authenticated; $3 SELECT pg_sleep(0.6); $4;" >/dev/null 2>&1 & w=$!
  sleep 0.25
  got="$(q "$(as_owner "$5")" 2>&1 | grep -oE '^(saved|newer_kept)$|^ERROR: .*' | tr -s ' ' || true)"
  wait $w || got="$got, and the held write failed"
  say "$1" "$got | $(rows)" "$6"
}
far="INSERT INTO public.ai_signals (pet_id, signal_text, generated_at) VALUES ('$P', 'far', 'infinity');"
hold_b="SELECT 1 FROM public.ai_signals WHERE pet_id = '$P' FOR UPDATE;"
refused='ERROR: duplicate key value violates unique constraint "ai_signals_one_per_pet"'

meet "save A, then save B"                               ""          "$(save A)" COMMIT   "$(save B)" "saved | B"
meet "save B, then save A"                               ""          "$(save B)" COMMIT   "$(save A)" "newer_kept | B"
meet "save B, then a plain insert"                       ""          "$(save B)" COMMIT   "$(put A)"  "$refused | B"
meet "a plain insert of A, then save B"                  ""          "$(put A)"  COMMIT   "$(save B)" "saved | B"
meet "a plain insert of B, then save A"                  ""          "$(put B)"  COMMIT   "$(save A)" "newer_kept | B"
meet "a plain insert of B, cancelled, then save A"       ""          "$(put B)"  ROLLBACK "$(save A)" "saved | A"
meet "a plain insert dated far ahead, then save A"       ""          "$far"      COMMIT   "$(save A)" "saved | A"
meet "a delete of B, then save A"                        "$(put B)"  "$gone"     COMMIT   "$(save A)" "saved | A"
meet "a delete of B, cancelled, then save A"             "$(put B)"  "$gone"     ROLLBACK "$(save A)" "newer_kept | B"
meet "an edit of B, then save A"                         "$(put B)"  "UPDATE public.ai_signals SET signal_text = 'B2' WHERE pet_id = '$P';" COMMIT "$(save A)" "newer_kept | B2"
meet "B made older, then save A"                         "$(put B)"  "UPDATE public.ai_signals SET generated_at = '2026-01-01 09:00Z' WHERE pet_id = '$P';" COMMIT "$(save A)" "saved | A"
meet "B only locked, then save A"                        "$(put B)"  "$hold_b"   COMMIT   "$(save A)" "newer_kept | B"
meet "A only locked, then save B"                        "$(put A)"  "$hold_b"   COMMIT   "$(save B)" "saved | B"

# A delete that has locked B but not yet deleted it: DO NOTHING alone does not wait here.
q "CREATE FUNCTION public.probe_slow() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN IF current_setting(''probe.slow'', true) = ''1'' THEN PERFORM pg_sleep(0.6); END IF; RETURN OLD; END';
   CREATE TRIGGER zz_slow BEFORE DELETE ON public.ai_signals FOR EACH ROW EXECUTE FUNCTION public.probe_slow();"
meet "a slow delete of B, then save A" "$(put B)" "SELECT set_config('probe.slow', '1', true); $gone" COMMIT "$(save A)" "saved | A"
q "DROP TRIGGER zz_slow ON public.ai_signals;"

# Eight sessions, random starts. Saves alone end on the latest start; beside plain
# writes nothing but the rule's refusal is an error, and there is never a second row.
storm() {  # <sessions> <statements each> <mixed 0|1>
  local s i r stamp
  for s in $(seq "$1"); do
    ( RANDOM=$((s * 97 + $3)); echo "SELECT set_config('request.jwt.claim.sub', '$A', false); SET ROLE authenticated; SET statement_timeout = '8s';"
      for i in $(seq "$2"); do
        stamp="'2026-01-01Z'::timestamptz + interval '1 s' * $((RANDOM % 9000))"; r=$((RANDOM % 10))
        if [ "$3" = 0 ] || [ $r -lt 5 ]; then echo "SELECT 'answer ' || public.save_ai_signal('$P', $stamp, 'save', false, '[]', '[]', NULL, NULL, NULL);"
          [ "$3" = 0 ] && echo "SELECT 'start ' || extract(epoch FROM $stamp)::bigint;"
        elif [ $r -lt 7 ]; then echo "INSERT INTO public.ai_signals (pet_id, signal_text, generated_at) VALUES ('$P', 'plain', $stamp);"
        elif [ $r = 7 ]; then echo "UPDATE public.ai_signals SET generated_at = $stamp WHERE pet_id = '$P';"
        else echo "$gone"; fi
        echo "SELECT 'rows ' || count(*) FROM public.ai_signals WHERE pet_id = '$P';"
      done ) | psql -X -q -At -d "$db" 2>&1 &
  done; wait
}
reset
out="$(storm 8 60 0)"
say "480 saves at random: one row, the latest start" "$(q "SELECT count(*) || ' ' || extract(epoch FROM max(generated_at))::bigint FROM public.ai_signals WHERE pet_id = '$P'")" "1 $(sed -n 's/^start //p' <<<"$out" | sort -n | tail -1)"
say "480 saves at random: every one answered" "$(grep -cE '^answer (saved|newer_kept)$' <<<"$out") $(grep -c ERROR <<<"$out" || true)" "480 0"
reset
out="$(storm 8 60 1)"
say "saves beside plain writes: no error but the rule's" "$(grep ERROR <<<"$out" | grep -vc ai_signals_one_per_pet || true)" 0
say "saves beside plain writes: a refusal did happen, and never two rows" "$(grep -q ERROR <<<"$out" && echo yes) $(grep -cE '^rows ([2-9]|1[0-9])' <<<"$out" || true)" "yes 0"

# A pet deleted while a save is between its locks and its insert, and the reverse.
q "CREATE FUNCTION public.probe_pause() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN PERFORM pg_sleep(0.6); RETURN NEW; END';
   CREATE TRIGGER zz_pause BEFORE INSERT ON public.ai_signals FOR EACH ROW WHEN (NEW.signal_text = 'B') EXECUTE FUNCTION public.probe_pause();"
reset "$(put A)"
ok=1; q "$(as_owner "$(save B)")" >/dev/null 2>&1 & w=$!
sleep 0.25; q "DELETE FROM public.pets WHERE id = '$P';" >/dev/null 2>&1 || ok=0
wait $w || ok=0
say "a pet deleted during a save" "$ok $(rows)" "1 none"
q "INSERT INTO public.pets (id, user_id, name) VALUES ('$P', '$A', 'A1');"; reset "$(put A)"
q "BEGIN; DELETE FROM public.pets WHERE id = '$P'; SELECT pg_sleep(0.6); COMMIT;" >/dev/null & w=$!
sleep 0.25; got="$(q "$(as_owner "$(save B)")" 2>&1 | grep -o 'no such pet' || true)"; wait $w
say "a save during a pet's deletion is refused" "$got $(rows)" "no such pet none"
exit $bad
