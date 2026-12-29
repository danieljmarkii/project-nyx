#!/usr/bin/env bash
# Two real sessions at once for 138 (CUL-3499), called by run.sh with the probe
# database after cases.sql. A started first, B second. The first session named
# holds its transaction open; the second arrives while it does.
set -euo pipefail
db="$1"
A="aaaaaaaa-0000-4000-8000-000000000001"; P="aaaaaaaa-0000-4000-8000-0000000000a1"
q() { psql -X -q -At -v ON_ERROR_STOP=1 -d "$db" -c "$1"; }
as_owner() { echo "BEGIN; SET LOCAL statement_timeout = '8s'; SELECT set_config('request.jwt.claim.sub', '$A', true); SET LOCAL ROLE authenticated; $1 COMMIT;"; }
stamp() { [ "$1" = A ] && echo "'2026-01-01 10:00Z'" || echo "'2026-01-01 10:01Z'"; }
warn='[{"finding":{"type":"x","priorityClass":"safety"}}]'
save() { echo "SELECT public.save_ai_signal('$P', $(stamp "$1"), '$1', false, '${2:-[]}', '[]', NULL, NULL, NULL);"; }
put()  { echo "INSERT INTO public.ai_signals (pet_id, signal_text, generated_at, findings) VALUES ('$P', '$1', $(stamp "$1"), '${2:-[]}');"; }
gone="DELETE FROM public.ai_signals WHERE pet_id = '$P';"
hold="SELECT pg_sleep(0.7);"
bad=0
say() { if [ "$2" = "$3" ]; then echo "race pass: $1"; else echo "race FAIL: $1: want [$3] got [$2]"; bad=1; fi; }
rows() { q "SELECT coalesce(string_agg(signal_text, ',' ORDER BY signal_text), 'none') FROM public.ai_signals WHERE pet_id = '$P'"; }
reset() { q "DELETE FROM public.ai_signals WHERE pet_id = '$P'; ${1:-}"; }
race() {  # name, first (holds), second, want
  local ok=1 first
  psql -X -q -At -v ON_ERROR_STOP=1 -d "$db" -c "$(as_owner "$2 $hold")" >/dev/null 2>&1 & first=$!
  sleep 0.3
  q "$(as_owner "$3")" >/dev/null 2>&1 || ok=0
  wait "$first" || ok=0
  say "$1" "$ok $(rows)" "1 $4"
}

# The done when: two overlapping saves, either order, over a row and over none.
for seed in "" "INSERT INTO public.ai_signals (pet_id, signal_text, generated_at) VALUES ('$P', 'old', '2026-01-01 09:00Z');"; do
  over="${seed:+ over a row}"
  reset "$seed"; race "save A then B$over" "$(save A)" "$(save B)" B
  reset "$seed"; race "save B then A$over" "$(save B)" "$(save A)" B
done
# The old code: both deleted, the inserts overlap.
reset; race "old inserts A then B, level"            "$(put A)"         "$(put B)"         B
reset; race "old inserts B then A, level"            "$(put B)"         "$(put A)"         B
reset; race "old inserts A then B, A warns"          "$(put A "$warn")" "$(put B)"         A
reset; race "old inserts B then A, A warns"          "$(put B)"         "$(put A "$warn")" A
# Old code beside new, while the deploy rolls out.
reset; race "a save B, then an old insert A"         "$(save B)"        "$(put A)"         B
reset; race "an old insert A, then a save B"         "$(put A)"         "$(save B)"        B
seed="INSERT INTO public.ai_signals (pet_id, signal_text, generated_at) VALUES ('$P', 'old', '2026-01-01 09:00Z');"
reset "$seed"; race "a save B, and an old delete during it" "$(save B)" "$gone" B
reset "$seed"; race "an old delete, and a save B during it" "$gone"     "$(save B)" B

# A reader during a save finds the old row, at once.
reset "$seed"
q "$(as_owner "$(save B) $hold")" >/dev/null & w=$!
sleep 0.3; seen="$(rows)"; wait $w
say "a reader during a save, then after" "$seen,$(rows)" "old,B"

# An ordinary log for the pet is not held up by a save.
reset
q "$(as_owner "$(save B) $hold")" >/dev/null & w=$!
sleep 0.3
got="$(q "SET lock_timeout = '100ms'; INSERT INTO public.events (pet_id) VALUES ('$P') RETURNING 'logged'" 2>&1 || true)"; wait $w
say "a log during a save does not wait" "$got" logged

# The row the save reads is stamped after the save began to wait: still newer.
reset
q "$(as_owner "SELECT pg_sleep(0.6); SELECT public.save_ai_signal('$P', clock_timestamp(), 'B', false, '[]', '[]', NULL, NULL, NULL); $hold")" >/dev/null & w=$!
sleep 0.2
q "$(as_owner "SELECT pg_sleep(0.7); $(save A)")" >/dev/null; wait $w
say "a queued save sees a start later than its own transaction" "$(rows)" B

# A pet deleted while a save is between its locks and its insert, both ways. The
# pause widens the gap a deadlock would need (137 R1).
q "CREATE FUNCTION public.probe_pause() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN PERFORM pg_sleep(0.7); RETURN NEW; END';
   CREATE TRIGGER zz_pause BEFORE INSERT ON public.ai_signals FOR EACH ROW EXECUTE FUNCTION public.probe_pause();" 
for how in save put; do
  reset "SET session_replication_role = replica; $seed"
  ok=1; q "$(as_owner "$($how B)")" >/dev/null 2>&1 & w=$!
  sleep 0.3; q "BEGIN; DELETE FROM public.pets WHERE id = '$P'; COMMIT;" >/dev/null 2>&1 || ok=0
  wait $w || ok=0
  say "a pet deleted during a $how" "$ok $(rows)" "1 none"
  q "INSERT INTO public.pets (id, user_id, name) VALUES ('$P', '$A', 'A1');"
done
reset "$seed"
q "BEGIN; DELETE FROM public.pets WHERE id = '$P'; $hold COMMIT;" >/dev/null & w=$!
sleep 0.3; got="$(q "$(as_owner "$(save B)")" 2>&1 | grep -o 'no such pet' || true)"; wait $w
say "a save during a pet's deletion is refused" "$got $(rows)" "no such pet none"
exit $bad
