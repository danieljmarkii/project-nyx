#!/usr/bin/env bash
# Mutation proof for the 128 probe (C-18): each mutant is migration 128 with one
# part weakened, and the probe must FAIL on every one. The real file must pass.
#   PGHOST=/tmp/pg128 PGPORT=54128 PGUSER=postgres scripts/probes/vet-visit-links-128/mutants.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
src="$root/supabase/migrations/128_vet_visit_links_refuse_deleted_visit.sql"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT

# name|perl substitution (each must change the file, or the mutant is vacuous).
mutants=(
  'the guard ignores deleted_at|s/AND v\.deleted_at IS NOT NULL/AND true/'
  'the guard refuses live visits too|s/AND v\.deleted_at IS NOT NULL/AND v.deleted_at IS NULL/'
  'an unchanged UPDATE is re-validated|s/NEW\.vet_visit_id IS NOT DISTINCT FROM OLD\.vet_visit_id/false/'
  'the upsert of an unchanged row is refused|s/IF already_linked THEN/IF false THEN/'
  'the INSERT arm lets every upsert through|s/WHERE id = \$1 AND vet_visit_id = \$2/WHERE true/'
  'the guard is UPDATE only|s/BEFORE INSERT OR UPDATE ON public\.(\w+)/BEFORE UPDATE ON public.$1/g'
  'the guard is INSERT only|s/BEFORE INSERT OR UPDATE ON public\.(\w+)/BEFORE INSERT ON public.$1/g'
  'no guard on medications|s/CREATE TRIGGER trg_medications_visit_tombstone_guard.*?;\n//s'
  'no guard on diet_trials|s/CREATE TRIGGER trg_diet_trials_visit_tombstone_guard.*?;\n//s'
  'no guard on vet_documents|s/CREATE TRIGGER trg_vet_documents_visit_tombstone_guard.*?;\n//s'
  'no guard on vet_appointments|s/CREATE TRIGGER trg_vet_appointments_visit_tombstone_guard.*?;\n//s'
  'the guard fires before the same-pet guard|s/_visit_tombstone_guard/_visit_aa_tombstone_guard/g; s/trg_vet_documents_visit_aa_tombstone_guard/trg_vet_documents_aa_tombstone_guard/g'
  'the guard runs as invoker|s/^SECURITY DEFINER$/SECURITY INVOKER/m'
  'the guard keeps client EXECUTE|s/^REVOKE ALL ON FUNCTION public\.refuse_link_to_deleted_visit\(\) FROM .*\n//mg'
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
