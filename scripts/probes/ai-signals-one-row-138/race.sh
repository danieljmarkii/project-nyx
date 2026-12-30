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
save() { echo "SELECT public.save_ai_signal('$P', $(stamp "$1"), '$1', false, '[]', '[]', NULL, NULL, NULL);"; }
put()  { echo "INSERT INTO public.ai_signals (pet_id, signal_text, generated_at, findings) VALUES ('$P', '$1', $(stamp "$1"), '[]');"; }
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
# Old code beside new, while the deploy rolls out: never no row, and the later
# start is always there. An old insert may leave a second row, as today.
reset; race "a save B, then an old insert A"         "$(save B)"        "$(put A)"         A,B
reset; race "an old insert A, then a save B"         "$(put A)"         "$(save B)"        A,B
reset; race "an old insert B, then a save A"         "$(put B)"         "$(save A)"        A,B
seed="INSERT INTO public.ai_signals (pet_id, signal_text, generated_at) VALUES ('$P', 'old', '2026-01-01 09:00Z');"
reset "$seed"; race "a save B, and an old delete during it" "$(save B)" "$gone" B
reset "$seed"; race "an old delete, and a save B during it" "$gone"     "$(save B)" B
reset "$(put B)"; race "an old delete of a later row, and a save A during it" "$gone" "$(save A)" A

# A row lands while a save waits to sweep an older one the first session holds.
# A later one is never swept and stops the save; an older one, or one dated far
# ahead, must not pass for a later one.
landing() {  # name, the waiting save, the insert that lands, want
  reset "$seed"
  q "$(as_owner "UPDATE public.ai_signals SET signal_text = 'old' WHERE pet_id = '$P'; $hold")" >/dev/null & local w=$!
  sleep 0.2; q "$(as_owner "$2")" >/dev/null & local w2=$!
  sleep 0.2; q "$(as_owner "$3")" >/dev/null; wait $w $w2
  say "$1" "$(rows)" "$4"
}
landing "a later row lands while a save waits"  "$(save A)" "$(put B)" B
landing "an older row lands while a save waits" "$(save B)" "$(put A)" A,B
landing "a far future row lands while a save waits" "$(save B)" "INSERT INTO public.ai_signals (pet_id, signal_text, generated_at) VALUES ('$P', 'future', 'infinity');" B,future

# The five minute line is drawn after the wait: B lands 4 min 59 s ahead of the
# clock while an older save has been queued behind an edit of the pet for longer
# than the second that leaves.
reset
q "$(as_owner "UPDATE public.pets SET name = 'A1' WHERE id = '$P'; SELECT pg_sleep(2.2);")" >/dev/null & w=$!
sleep 0.3; q "$(as_owner "$(save A)")" >/dev/null & w2=$!
sleep 1.5; q "$(as_owner "INSERT INTO public.ai_signals (pet_id, signal_text, generated_at) VALUES ('$P', 'B', clock_timestamp() + interval '4 min 59 s');")" >/dev/null; wait $w $w2
say "a row just inside the line, landing while a save is queued, is kept" "$(rows)" B

# An old delete of two rows, the later first in the table, against a save that
# starts between them. The pause holds the old delete between the two rows.
reset "$(put B) $seed"
q "CREATE FUNCTION public.probe_slow() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN IF OLD.signal_text = ''B'' AND current_setting(''probe.slow'', true) = ''1'' THEN PERFORM pg_sleep(0.7); END IF; RETURN OLD; END';
   CREATE TRIGGER zz_slow BEFORE DELETE ON public.ai_signals FOR EACH ROW EXECUTE FUNCTION public.probe_slow();"
q "$(as_owner "SELECT set_config('probe.slow', '1', true); SELECT 1 FROM public.ai_signals WHERE pet_id = '$P' AND signal_text = 'B' FOR UPDATE; $gone")" >/dev/null 2>&1 & w=$!
sleep 0.3; ok=1; q "$(as_owner "$(save A)")" >/dev/null 2>&1 || ok=0; wait $w || ok=0
say "an old delete of two rows and a save between them: no deadlock" "$ok $(rows)" "1 A"

# The same delete over two LATER rows, holding the first: the save must not stand
# down for the second, which is about to go too.
reset "$(put B) INSERT INTO public.ai_signals (pet_id, signal_text, generated_at) VALUES ('$P', 'C', '2026-01-01 10:02Z');"
q "$(as_owner "SELECT set_config('probe.slow', '1', true); SELECT 1 FROM public.ai_signals WHERE pet_id = '$P' AND signal_text = 'B' FOR UPDATE; $gone")" >/dev/null 2>&1 & w=$!
sleep 0.3; ok=1; q "$(as_owner "$(save A)")" >/dev/null 2>&1 || ok=0; wait $w || ok=0
say "an old delete of two later rows and a save before them: the save stands" "$ok $(rows)" "1 A"
q "DROP TRIGGER zz_slow ON public.ai_signals;"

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

# A pet deleted while a save is between its locks and its insert, both ways. The
# pause widens the gap a deadlock would need (137 R1).
q "CREATE FUNCTION public.probe_pause() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN PERFORM pg_sleep(0.7); RETURN NEW; END';
   CREATE TRIGGER zz_pause BEFORE INSERT ON public.ai_signals FOR EACH ROW EXECUTE FUNCTION public.probe_pause();" 
  reset "SET session_replication_role = replica; $seed"
  ok=1; q "$(as_owner "$(save B)")" >/dev/null 2>&1 & w=$!
  sleep 0.3; q "BEGIN; DELETE FROM public.pets WHERE id = '$P'; COMMIT;" >/dev/null 2>&1 || ok=0
  wait $w || ok=0
  say "a pet deleted during a save" "$ok $(rows)" "1 none"
  q "INSERT INTO public.pets (id, user_id, name) VALUES ('$P', '$A', 'A1');"
reset "$seed"
q "BEGIN; DELETE FROM public.pets WHERE id = '$P'; $hold COMMIT;" >/dev/null & w=$!
sleep 0.3; got="$(q "$(as_owner "$(save B)")" 2>&1 | grep -o 'no such pet' || true)"; wait $w
say "a save during a pet's deletion is refused" "$got $(rows)" "no such pet none"
exit $bad
