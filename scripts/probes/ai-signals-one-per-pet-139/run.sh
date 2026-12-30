#!/usr/bin/env bash
# Replays migration 139 over 138 on a LOCAL scratch Postgres and runs its probe
# (CUL-3520). Never point this at production.
#   PGHOST=/tmp/pg139 PGPORT=54139 PGUSER=postgres scripts/probes/ai-signals-one-per-pet-139/run.sh [handler]
# The parts run side by side, each in its own database:
#   main     the clean up, the cases, the races
#   apply    139 meeting a write that is under way
#   again    138's whole probe under the rule; every difference is in changed-from-138.txt
#   dropped  138's races with the rule dropped, which is the rollback, and saves while it goes and comes
#   handler  (asked for) the real generate-signal handler against 139; needs deno and the network
# MIGRATION_139=<file> replays a mutated copy. Exits non-zero on any difference.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
before="$here/../ai-signals-one-row-138"
m138="$root/supabase/migrations/138_ai_signals_one_row.sql"
m139="${MIGRATION_139:-$root/supabase/migrations/139_ai_signals_one_per_pet.sql}"
tag="${PROBE_TAG:-main}"
case "${PGHOST:-}" in /tmp/*) ;; *) echo "refusing: PGHOST must be a scratch server's socket directory under /tmp" >&2; exit 2 ;; esac

[ -n "${PROBE_BASE_READY:-}" ] || "$before/run.sh" base
case "${1:-}" in base) exit 0 ;; ""|handler) ;; *) echo "unknown part: $1" >&2; exit 2 ;; esac
fresh() { psql -X -q -v ON_ERROR_STOP=1 -d postgres -c "CREATE DATABASE $1 TEMPLATE probe_as138_base"; one "$1" "$m138"; }
one() { psql -X -q -v ON_ERROR_STOP=1 -1 -d "$1" -f "$2"; }   # one transaction, as apply_migration runs it
sql() { psql -X -q -At -v ON_ERROR_STOP=1 -d "$1" -c "$2"; }
P1="aaaaaaaa-0000-4000-8000-0000000000a1"

main() {
  local db="probe_as139_${tag}_main"; fresh "$db"
  # 138's helpers, without its cases.
  sed '/^\\o \/dev\/null/,$d' "$before/cases.sql" | psql -X -q -v ON_ERROR_STOP=1 -d "$db"
  psql -X -q -v ON_ERROR_STOP=1 -d "$db" >/dev/null <<'SQL'
INSERT INTO public.pets (id, user_id, name) SELECT ('aaaaaaaa-0000-4000-8000-0000000000c' || n)::uuid, a(), 'C' || n FROM generate_series(1, 8) n;
CREATE FUNCTION seed(n int, t text, starts interval, lasts interval DEFAULT '24 h', f jsonb DEFAULT '[]') RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.ai_signals (pet_id, signal_text, generated_at, expires_at, findings) VALUES (('aaaaaaaa-0000-4000-8000-0000000000c' || n)::uuid, t, now() + starts, now() + lasts, f) $$;
BEGIN;
SELECT seed(1, 'early', '-9 min', '48 h', w(3)), seed(1, 'late', '-5 min', '1 h', w(1));
SELECT seed(2, 'far', '1 day'), seed(2, 'real', '-5 min', '1 h');
SELECT seed(3, 'far', '1 day'), seed(3, 'further', '2 days');
SELECT seed(4, 'long', '-5 min', '9 h'), seed(4, 'short', '-5 min', '1 h');
SELECT seed(5, 'real', '-5 min', '48 h'), seed(5, 'ahead', '4 min');
SELECT seed(6, 'ahead', '6 min'), seed(6, 'real', '-5 min', '1 h');
SELECT seed(7, 'first', '-9 min'), seed(7, 'third', '-3 min', '1 h'), seed(7, 'second', '-6 min');
INSERT INTO public.ai_signals (id, pet_id, signal_text) VALUES ('88888888-0000-4000-8000-000000000008', 'aaaaaaaa-0000-4000-8000-0000000000c8', 'only');
COMMIT;
SQL
  one "$db" "$m139"
  psql -X -q -v ON_ERROR_STOP=1 -d "$db" -f "$here/cases.sql"
  "$here/race.sh" "$db"
}

apply() {
  local db="probe_as139_${tag}_apply" w ok=1 got; fresh "$db"
  # A second row is landing as 139 arrives: the lock waits for it, and the clean up sees it.
  sql "$db" "INSERT INTO public.ai_signals (pet_id, signal_text, generated_at) VALUES ('$P1', 'early', now() - interval '9 min')"
  sql "$db" "BEGIN; INSERT INTO public.ai_signals (pet_id, signal_text, generated_at) VALUES ('$P1', 'late', now() - interval '5 min'); SELECT pg_sleep(1); COMMIT;" >/dev/null & w=$!
  sleep 0.4; one "$db" "$m139" 2>/dev/null || ok=0; wait $w
  got="$ok $(sql "$db" "SELECT string_agg(signal_text, ',') FROM public.ai_signals WHERE pet_id = '$P1'")"
  [ "$got" = "1 late" ] && echo "apply pass: a second row landing as it applies is cleaned up" || { echo "apply FAIL: a second row landing: got [$got]"; return 1; }
  # The table is held for longer than it will wait: it gives up, and nothing has changed.
  db="probe_as139_${tag}_busy"; fresh "$db"
  sql "$db" "BEGIN; LOCK TABLE public.ai_signals IN ROW EXCLUSIVE MODE; SELECT pg_sleep(7); COMMIT;" >/dev/null & w=$!
  sleep 0.4; got="$(one "$db" "$m139" 2>&1 | grep -o 'due to lock timeout' || true) $(sql "$db" "SELECT (SELECT count(*) FROM pg_constraint WHERE conname = 'ai_signals_one_per_pet') || ' ' || (SELECT count(*) FROM pg_proc WHERE prosrc LIKE '%ON CONFLICT%')")"; wait $w
  [ "$got" = "due to lock timeout 0 0" ] && echo "apply pass: a busy table stops it, and nothing has changed" || { echo "apply FAIL: a busy table: got [$got]"; return 1; }
}

again() {
  local cases="probe_as139_${tag}_c138" races="probe_as139_${tag}_r138" tmp; tmp="$(mktemp -d)"
  for d in "$cases" "$races"; do fresh "$d"; one "$d" "$m139"; done
  psql -X -q -v ON_ERROR_STOP=1 -d "$cases" -f "$before/cases.sql" >"$tmp/c" 2>/dev/null || true
  # 138's races stop at the first setup the rule refuses, so this copy carries on past it.
  sed 's/^set -euo pipefail/set -uo pipefail/' "$before/race.sh" >"$tmp/race.sh"
  bash "$tmp/race.sh" "$races" >"$tmp/r" 2>/dev/null || true
  { echo "138 ran: $(grep -cE '^ (pass|FAIL) \|' "$tmp/c") cases, $(grep -cE '^race (pass|FAIL)' "$tmp/r") races"
    grep '^ FAIL' "$tmp/c" | tr -s ' ' | sed 's/^ //'; grep '^race FAIL' "$tmp/r"; } >"$tmp/got" || true
  if diff <(grep -v '^#' "$here/changed-from-138.txt") "$tmp/got" >"$tmp/d"; then echo "again pass: 138's probe differs only where changed-from-138.txt says"
  else echo "again FAIL: 138's probe differs from changed-from-138.txt"; cat "$tmp/d"; return 1; fi
  rm -rf "$tmp"
}

dropped() {
  local db="probe_as139_${tag}_dropped" tmp n pids=() s got; fresh "$db"; one "$db" "$m139"
  # Six sessions of 150 saves, the starts all different, while the rule goes and comes back.
  tmp="$(mktemp -d)"
  for s in 1 2 3 4 5 6; do
    { echo "SELECT set_config('request.jwt.claim.sub', 'aaaaaaaa-0000-4000-8000-000000000001', false); SET ROLE authenticated; SET statement_timeout = '8s';"
      for n in $(seq 150); do echo "SELECT public.save_ai_signal('$P1', '2026-01-01Z'::timestamptz + interval '1 s' * $(((n * 6 + s) * 7919 % 100003)), 'save', false, '[]', '[]', NULL, NULL, NULL);"; done
    } | psql -X -q -At -d "$db" >"$tmp/$s" 2>&1 & pids+=($!)
  done
  for n in $(seq 10); do
    sql "$db" "ALTER TABLE public.ai_signals DROP CONSTRAINT IF EXISTS ai_signals_one_per_pet;"
    sql "$db" "ALTER TABLE public.ai_signals ADD CONSTRAINT ai_signals_one_per_pet UNIQUE (pet_id);"
  done
  wait "${pids[@]}"
  n="$(for s in 1 2 3 4 5 6; do for n in $(seq 150); do echo $(((n * 6 + s) * 7919 % 100003)); done; done | sort -n | tail -1)"
  got="$(cat "$tmp"/* | grep -cE '^(saved|newer_kept)$') $(sql "$db" "SELECT count(*) || ' ' || extract(epoch FROM max(generated_at) - '2026-01-01Z')::int FROM public.ai_signals WHERE pet_id = '$P1'")"
  rm -rf "$tmp"
  [ "$got" = "900 1 $n" ] && echo "dropped pass: 900 saves while the rule goes and comes back leave the latest start" || { echo "dropped FAIL: saves while the rule moves: want [900 1 $n] got [$got]"; return 1; }
  sql "$db" "ALTER TABLE public.ai_signals DROP CONSTRAINT IF EXISTS ai_signals_one_per_pet;"
  tmp="$("$before/race.sh" "$db" 2>&1)" && [ "$(grep -c 'race pass' <<<"$tmp")" = 20 ] && echo "dropped pass: 138's 20 races hold with the rule dropped" || { echo "dropped FAIL:"; grep -v pass <<<"$tmp"; return 1; }
}

handler() {
  local db="probe_as139_${tag}_handler"; fresh "$db"; one "$db" "$m139"
  deno run --no-lock --allow-read="$root" --allow-env --allow-run=psql "$before/overlap.deno.ts" "$db"
}

parts="${PROBE_PARTS:-main apply again dropped}"; [ "${1:-}" = handler ] && parts="$parts handler"
logs="$(mktemp -d)"; trap 'rm -rf "$logs"' EXIT; pids=()
for part in $parts; do "$part" >"$logs/$part" 2>&1 & pids+=($!); done
bad=0; i=0
for part in $parts; do wait "${pids[$i]}" || { bad=1; echo "FAIL: part $part"; }; cat "$logs/$part"; i=$((i + 1)); done
exit $bad
