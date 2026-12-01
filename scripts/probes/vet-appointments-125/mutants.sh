#!/usr/bin/env bash
# Mutation proof for the 125 probe (C-18): each mutant is migration 125 with one
# guard weakened, and the probe must FAIL on every one. The real file must pass.
#   PGHOST=/tmp/pg125 PGPORT=54125 PGUSER=postgres scripts/probes/vet-appointments-125/mutants.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
src="$root/supabase/migrations/125_vet_appointments_stale_write_guards.sql"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT

# name|perl substitution (each must change the file, or the mutant is vacuous).
# Not listed, because it is equivalent: dropping `OLD.vet_visit_id IS NOT NULL` from
# guard 2's WHEN changes nothing a caller can see (the lookup matches no visit on a
# NULL link); that conjunct only saves the function call on a booking never logged.
mutants=(
  'guard 1 never fires|s/WHEN \(OLD\.deleted_at IS NOT NULL AND NEW\.deleted_at IS NULL\)/WHEN (false)/'
  'guard 2 refuses a clear but not a re-point|s/NEW\.vet_visit_id IS DISTINCT FROM OLD\.vet_visit_id/NEW.vet_visit_id IS NULL/'
  'guard 2 loses its tombstone arm|s/OR \(OLD\.deleted_at IS NULL AND NEW\.deleted_at IS NOT NULL\)/OR false/'
  'guard 2 ignores the visit being deleted|s/^\s+AND v\.deleted_at IS NULL\n//m'
  'guard 2 re-validates every write|s/NEW\.vet_visit_id IS DISTINCT FROM OLD\.vet_visit_id/true/'
  'guard 2 runs as invoker|s/^SECURITY DEFINER$/SECURITY INVOKER/m'
  'guard 2 keeps client EXECUTE|s/^REVOKE ALL ON FUNCTION public\.vet_appointments_logged_keeps_visit\(\) FROM .*\n//mg'
  'guard 1 fires on a live row too|s/WHEN \(OLD\.deleted_at IS NOT NULL AND NEW\.deleted_at IS NULL\)/WHEN (NEW.deleted_at IS NULL)/'
  'guard 1 keeps client EXECUTE|s/^REVOKE ALL ON FUNCTION public\.vet_appointments_deleted_stays_deleted\(\) FROM .*\n//mg'
  'guard 1 names the row in its message|s/RAISE EXCEPTION \x27vet_appointments: a deleted booking is not restored\x27/RAISE EXCEPTION \x27vet_appointments: a deleted booking is not restored (%)\x27, OLD.id/'
)

bad=0
MIGRATION_125="$src" "$here/run.sh" >/dev/null 2>&1 || { echo "FAIL: the real migration does not pass"; exit 1; }
echo "pass: the real migration"
for m in "${mutants[@]}"; do
  name="${m%%|*}"; sub="${m#*|}"
  perl -0pe "$sub" "$src" > "$tmp/m.sql"
  if cmp -s "$src" "$tmp/m.sql"; then echo "FAIL: mutant changed nothing: $name"; bad=1; continue; fi
  if MIGRATION_125="$tmp/m.sql" "$here/run.sh" >/dev/null 2>&1; then
    echo "FAIL: the probe passed a mutant: $name"; bad=1
  else
    echo "pass: probe caught: $name"
  fi
done
exit $bad
