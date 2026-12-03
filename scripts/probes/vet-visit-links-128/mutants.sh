#!/usr/bin/env bash
# Mutation proof for the 128 probe (C-18): each mutant is migration 128 with one
# part weakened, and the probe must FAIL on every one. The real file must pass.
#   PGHOST=/tmp/pg128 PGPORT=54128 PGUSER=postgres scripts/probes/vet-visit-links-128/mutants.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
src="$root/supabase/migrations/128_vet_visit_links_deleted_visit_guard.sql"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT

# name|perl substitution (each must change the file, or the mutant is vacuous).
# A substitution without /g changes the first match only: the booking guard,
# which the file defines first.
# Not listed, because it is equivalent: dropping `AND vet_visit_id = $2` from the
# booking guard's INSERT arm lets an upsert onto a booking stored with a DIFFERENT
# link through that arm, but the conflict's UPDATE arm then sees the change and
# refuses with the same sentence; a plain INSERT under a stored id fails on the
# primary key either way. The predicate only saves that second pass.
# Also equivalent: dropping the release's own "unchanged UPDATE" early return.
# An unchanged link to a deleted visit then reaches `NEW.vet_visit_id :=
# OLD.vet_visit_id`, which writes the same value; the return only saves the
# lookup. The booking guard's early return is not equivalent and is listed.
mutants=(
  'the booking guard ignores deleted_at|s/AND v\.deleted_at IS NOT NULL/AND true/'
  'the booking guard refuses live visits too|s/AND v\.deleted_at IS NOT NULL/AND v.deleted_at IS NULL/'
  'the release ignores deleted_at|s/(release_link_to_deleted_visit\(\)\nRETURNS.*?)AND v\.deleted_at IS NOT NULL/$1AND true/s'
  'the release keeps nothing (lets the stale link land)|s/^\s+NEW\.vet_visit_id := OLD\.vet_visit_id;\n//m; s/^\s+NEW\.vet_visit_id := NULL;\n//m'
  'the release clears the stored link on UPDATE|s/NEW\.vet_visit_id := OLD\.vet_visit_id;/NEW.vet_visit_id := NULL;/'
  'the release clears every upsert on INSERT|s/IF NOT stored THEN/IF true THEN/'
  'the release refuses instead|s/-- The visit is deleted\. Keep the write; drop the stale link\./RAISE EXCEPTION \x27vet_visit_id: a deleted visit cannot be linked\x27 USING ERRCODE = \x27check_violation\x27;/'
  'an unchanged booking UPDATE is re-validated|s/NEW\.vet_visit_id IS NOT DISTINCT FROM OLD\.vet_visit_id/false/'
  'the upsert of an unchanged booking is refused|s/IF already_linked THEN/IF false THEN/'
  'the booking INSERT arm lets every upsert through|s/WHERE id = \$1 AND vet_visit_id = \$2/WHERE true/'
  'the guards are UPDATE only|s/BEFORE INSERT OR UPDATE ON public\.(\w+)/BEFORE UPDATE ON public.$1/g'
  'the guards are INSERT only|s/BEFORE INSERT OR UPDATE ON public\.(\w+)/BEFORE INSERT ON public.$1/g'
  'no guard on medications|s/CREATE TRIGGER trg_medications_visit_tombstone_guard.*?;\n//s'
  'no guard on diet_trials|s/CREATE TRIGGER trg_diet_trials_visit_tombstone_guard.*?;\n//s'
  'no guard on vet_documents|s/CREATE TRIGGER trg_vet_documents_visit_tombstone_guard.*?;\n//s'
  'no guard on vet_appointments|s/CREATE TRIGGER trg_vet_appointments_visit_tombstone_guard.*?;\n//s'
  'bookings released instead of refused|s/(CREATE TRIGGER trg_vet_appointments_visit_tombstone_guard.*?)refuse_link_to_deleted_visit/$1release_link_to_deleted_visit/s'
  'the guards fire before the same-pet guard|s/_visit_tombstone_guard/_visit_aa_tombstone_guard/g; s/trg_vet_documents_visit_aa_tombstone_guard/trg_vet_documents_aa_tombstone_guard/g'
  'the booking guard runs as invoker|s/^SECURITY DEFINER$/SECURITY INVOKER/m'
  'the release runs as invoker|s/(release_link_to_deleted_visit\(\)\nRETURNS trigger\nLANGUAGE plpgsql\n)SECURITY DEFINER/$1SECURITY INVOKER/'
  'the booking guard keeps client EXECUTE|s/^REVOKE ALL ON FUNCTION public\.refuse_link_to_deleted_visit\(\) FROM .*\n//mg'
  'the release keeps client EXECUTE|s/^REVOKE ALL ON FUNCTION public\.release_link_to_deleted_visit\(\) FROM .*\n//mg'
  'the message names the visit|s/RAISE EXCEPTION \x27vet_visit_id: a deleted visit cannot be linked\x27/RAISE EXCEPTION \x27vet_visit_id: a deleted visit cannot be linked (%)\x27, NEW.vet_visit_id/'
)

bad=0
MIGRATION_128="$src" "$here/run.sh" >/dev/null 2>&1 || { echo "FAIL: the real migration does not pass"; exit 1; }
echo "pass: the real migration"
for m in "${mutants[@]}"; do
  name="${m%%|*}"; sub="${m#*|}"
  perl -0pe "$sub" "$src" > "$tmp/m.sql"
  if cmp -s "$src" "$tmp/m.sql"; then echo "FAIL: mutant changed nothing: $name"; bad=1; continue; fi
  if MIGRATION_128="$tmp/m.sql" "$here/run.sh" >/dev/null 2>&1; then
    echo "FAIL: the probe passed a mutant: $name"; bad=1
  else
    echo "pass: probe caught: $name"
  fi
done
exit $bad
