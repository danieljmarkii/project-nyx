#!/usr/bin/env bash
# Two-session races for 137 (CUL-3337): race.sh <db> <0-4 the change | 5 the stuck clear |
# 6 the pet, 7 the account deleted during a first write>,
# called by run.sh, one database copy each.
# For each owner change, both orders:
#   write-first  the server's write sleeps holding its locks; the owner's change
#                waits, commits, and must leave no row.
#   owner-first  the owner's change sleeps uncommitted; the server's write must be
#                refused AT ONCE (SKIP LOCKED), never wait.
# Then a rewrite of an existing row against each change, which a waiting lock
# would deadlock: the owner's change must commit and leave no row. Last, a "no"
# while something else holds the row past the timeout: the "no" must be saved.
set -euo pipefail
db="$1"; which="$2"
A="aaaaaaaa-0000-4000-8000-000000000001"; P="aaaaaaaa-0000-4000-8000-0000000000a1"
E="aaaaaaaa-1111-4000-8000-000000000001"
q() { psql -X -q -At -v ON_ERROR_STOP=1 -d "$db" -c "$1"; }
write_sql="SET LOCAL ROLE service_role;
INSERT INTO public.record_summaries (pet_id, facts_hash, answer, facts, note_quotes, model, copy_version)
VALUES ('$P', repeat('a', 64), '{}', '[]', '[{\"event_id\":\"$E\",\"quote\":\"on the rug\"}]', 'm', 'v1')
ON CONFLICT (pet_id) DO UPDATE SET answer = EXCLUDED.answer, note_quotes = EXCLUDED.note_quotes, copy_version = EXCLUDED.copy_version;"
owner() { echo "SELECT set_config('request.jwt.claim.sub', '$A', true); SET LOCAL ROLE authenticated; $1"; }
changes=(
  "no to record_reading|no_consent|$(owner "UPDATE public.ai_consent SET granted = false WHERE scope = 'record_reading';")"
  "no to ai_boundary|no_consent|$(owner "UPDATE public.ai_consent SET granted = false WHERE scope = 'ai_boundary';")"
  "quoted entry tombstoned|source_gone|$(owner "UPDATE public.events SET deleted_at = now() WHERE id = '$E';")"
  "quoted entry deleted|source_gone|$(owner "DELETE FROM public.events WHERE id = '$E';")"
  "quoted note rewritten|source_gone|$(owner "UPDATE public.events SET notes = 'x' WHERE id = '$E';")"
)
reset() {
  q "UPDATE public.ai_consent SET granted = true WHERE user_id = '$A';
     DELETE FROM public.events WHERE id = '$E';
     INSERT INTO public.events (id, pet_id, notes) VALUES ('$E', '$P', 'Threw up on the rug.');
     DELETE FROM public.record_summaries WHERE pet_id = '$P';"
}
left_on() { q "SELECT count(*) FROM public.record_summaries WHERE pet_id = '$P'"; }
bg() { psql -X -q -v ON_ERROR_STOP=1 -d "$db" -c "$1" >/dev/null 2>&1 & }
bad=0
if [ "$which" -lt 5 ]; then
  c="${changes[$which]}"
  name="${c%%|*}"; rest="${c#*|}"; code="${rest%%|*}"; src="${rest#*|}"
  for kind in write-first rewrite-first; do
    reset
    [ $kind = rewrite-first ] && q "BEGIN; $write_sql COMMIT;"
    bg "BEGIN; $write_sql SELECT pg_sleep(1); COMMIT;"; w=$!
    sleep 0.4
    bg "BEGIN; $src COMMIT;"; o=$!
    ok=1; wait $w || ok=0; wait $o || ok=0
    n="$(left_on)"
    if [ $ok = 1 ] && [ "$n" = 0 ]; then echo "pass: $kind, $name: no row left"; else echo "FAIL: $kind, $name: ok=$ok, $n row(s)"; bad=1; fi
  done
  for kind in owner-first owner-first-over-a-row; do
    reset
    [ $kind = owner-first-over-a-row ] && q "BEGIN; $write_sql COMMIT;"
    bg "BEGIN; $src SELECT pg_sleep(1.2); COMMIT;"; o=$!
    sleep 0.4
    out="$(psql -X -q -v ON_ERROR_STOP=1 -d "$db" -c "BEGIN; SET LOCAL statement_timeout = 300; $write_sql COMMIT;" 2>&1 || true)"
    wait $o || { echo "FAIL: $kind, $name: the owner's change failed"; bad=1; }
    n="$(left_on)"
    if [ "$n" = 0 ] && grep -q "record_summaries: $code" <<<"$out"; then echo "pass: $kind, $name: write refused ($code)"
    else echo "FAIL: $kind, $name: $n row(s); write said: $out"; bad=1; fi
  done
  exit $bad
fi
if [ "$which" -gt 5 ]; then
  # The gap between the guard and the foreign key's lock, widened so a deletion
  # can land inside it (rls-privacy-reviewer R1's deadlock).
  q "CREATE FUNCTION public.probe_pause() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN PERFORM pg_sleep(1); RETURN NULL; END';
     CREATE TRIGGER \"AAA_pause\" AFTER INSERT ON public.record_summaries FOR EACH ROW EXECUTE FUNCTION public.probe_pause();"
  del="DELETE FROM public.pets WHERE id = '$P';"; [ "$which" = 7 ] && del="DELETE FROM auth.users WHERE id = '$A';"
  reset
  bg "BEGIN; $write_sql COMMIT;"; w=$!
  sleep 0.4
  bg "BEGIN; SET LOCAL ROLE service_role; $del COMMIT;"; o=$!
  ok=1; wait $w || ok=0; wait $o || ok=0
  n="$(left_on)"
  if [ $ok = 1 ] && [ "$n" = 0 ]; then echo "pass: deletion during a first write: $del both landed, no row left"; else echo "FAIL: deletion during a first write: $del ok=$ok, $n row(s)"; exit 1; fi
  exit 0
fi
# The clear is stuck past its timeout: the owner's "no" and save still land.
reset; q "BEGIN; $write_sql COMMIT;"
bg "BEGIN; SELECT 1 FROM public.record_summaries WHERE pet_id = '$P' FOR UPDATE; SELECT pg_sleep(6); COMMIT;"; l=$!
sleep 0.4
out="$(psql -X -q -v ON_ERROR_STOP=1 -d "$db" -c "BEGIN; $(owner "UPDATE public.ai_consent SET granted = false WHERE scope = 'record_reading'; UPDATE public.events SET notes = 'x' WHERE id = '$E';") COMMIT;" 2>&1 || true)"
wait $l
s="$(q "SELECT (SELECT granted::text FROM public.ai_consent WHERE user_id = '$A' AND scope = 'record_reading') || ',' || (SELECT notes FROM public.events WHERE id = '$E')")"
if [ "$s" = "false,x" ] && [ "$(grep -c '55P03' <<<"$out")" = 2 ]; then echo "pass: a stuck clear refuses neither the no nor the save"
else echo "FAIL: a stuck clear: $s; $out"; bad=1; fi
reset
exit $bad
