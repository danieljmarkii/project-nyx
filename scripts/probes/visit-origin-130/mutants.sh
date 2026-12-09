#!/usr/bin/env bash
# Mutation proof for the 130 probe (C-18): each mutant is migration 130 with one
# part weakened, and the probe must FAIL on every one. The real file must pass.
#   PGHOST=/tmp/pg130 PGPORT=54130 PGUSER=postgres scripts/probes/visit-origin-130/mutants.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
src="$root/supabase/migrations/130_visit_origin_marker.sql"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT

# name|perl substitution (each must change the file, or the mutant is vacuous).
mutants=(
  'no link leaves the origin standing|s/^  IF NEW\.vet_visit_id IS NULL THEN\n    NEW\.visit_origin := NULL;\n/  IF false THEN\n/m'
  'a moved link keeps the origin|s/^  IF TG_OP = \x27UPDATE\x27\n/  IF false\n/m'
  'a moved link clears even an origin sent with it|s/\n     AND NEW\.visit_origin IS NOT DISTINCT FROM OLD\.visit_origin THEN/ THEN/'
  'the trigger fires before the others|s/_zz_visit_origin/_aa_visit_origin/g'
  'the trigger is UPDATE only|s/BEFORE INSERT OR UPDATE ON public\.(\w+)/BEFORE UPDATE ON public.$1/g'
  'the trigger is INSERT only|s/BEFORE INSERT OR UPDATE ON public\.(\w+)/BEFORE INSERT ON public.$1/g'
  'an origin is dropped when the link stays and none is sent|s/NEW\.visit_origin := OLD\.visit_origin;/NULL;/'
  'no trigger on medications|s/CREATE TRIGGER trg_medications_zz_visit_origin.*?;\n//s'
  'no trigger on diet_trials|s/CREATE TRIGGER trg_diet_trials_zz_visit_origin.*?;\n//s'
  'no needs-link CHECK|s/\n  ADD CONSTRAINT \w+_visit_origin_needs_link\n    CHECK \(visit_origin IS NULL OR vet_visit_id IS NOT NULL\)//g'
  'no value CHECK|s/\n    CONSTRAINT \w+_visit_origin_value\n      CHECK \(visit_origin IN \(\x27summary_made\x27, \x27summary_added\x27\)\)//g'
)

if ! "$here/run.sh" >"$tmp/real.log" 2>&1; then
  echo "the real file fails its probe:"; tail -20 "$tmp/real.log"; exit 1
fi
echo "real file: pass"

survivors=0
for m in "${mutants[@]}"; do
  name="${m%%|*}"; sub="${m#*|}"
  perl -0pe "$sub" "$src" >"$tmp/m.sql"
  if cmp -s "$src" "$tmp/m.sql"; then echo "VACUOUS: $name"; survivors=$((survivors+1)); continue; fi
  if MIGRATION_130="$tmp/m.sql" "$here/run.sh" >"$tmp/m.log" 2>&1; then
    echo "SURVIVED: $name"; survivors=$((survivors+1))
  else
    echo "killed: $name"
  fi
done
[ "$survivors" -eq 0 ] || { echo "$survivors mutant(s) not killed"; exit 1; }
echo "all ${#mutants[@]} mutants killed"
