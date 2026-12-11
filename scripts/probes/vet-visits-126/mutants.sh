#!/usr/bin/env bash
# Mutation proof for the 126 probe (C-18): each mutant is migration 126 with one
# policy weakened, and the probe must FAIL on every one. The real file must pass.
#   PGHOST=/tmp/pg126 PGPORT=54126 PGUSER=postgres scripts/probes/vet-visits-126/mutants.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
src="$root/supabase/migrations/126_vet_visits_no_client_delete.sql"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT

# name|perl substitution (each must change the file, or the mutant is vacuous).
# Not listed, because it is equivalent: dropping the UPDATE policy's WITH CHECK
# changes nothing, since Postgres then reuses its USING as the check.
P='pet_id IN \(SELECT id FROM public\.pets WHERE user_id = \(select auth\.uid\(\)\)\)'
mutants=(
  '001 FOR ALL policy is left beside the three|s/^DROP POLICY "vet_visits_owner" ON public\.vet_visits;\n//m'
  'a DELETE policy is created too|s/^(DROP POLICY "vet_visits_owner")/CREATE POLICY "vet_visits_owner_delete" ON public.vet_visits FOR DELETE USING (pet_id IN (SELECT id FROM public.pets WHERE user_id = (select auth.uid())));\n$1/m'
  'the UPDATE policy is written FOR ALL|s/FOR UPDATE USING/FOR ALL USING/'
  'no SELECT policy|s/^CREATE POLICY "vet_visits_owner_select".*?\);\n//ms'
  'no INSERT policy|s/^CREATE POLICY "vet_visits_owner_insert".*?\);\n//ms'
  'no UPDATE policy|s/^CREATE POLICY "vet_visits_owner_update".*?\n  \);\n//ms'
  "SELECT is open to every account|s/(FOR SELECT USING \(\n\s+)$P/\${1}true/"
  "INSERT takes any pet|s/(FOR INSERT WITH CHECK \(\n\s+)$P/\${1}true/"
  "UPDATE reaches every account's rows|s/(FOR UPDATE USING \(\n\s+)$P/\${1}true/"
  "UPDATE lets a row become anyone's|s/(WITH CHECK \(\n\s+)$P(\n  \);\n\n-- DELETE)/\${1}true\${2}/"
  'the policies bind authenticated only|s/(ON public\.vet_visits\n  FOR (?:SELECT|INSERT|UPDATE))/$1 TO authenticated/g'
  'the function comment is left as 124 wrote it|s/^COMMENT ON FUNCTION.*?;\n//ms'
)

bad=0
MIGRATION_126="$src" "$here/run.sh" >/dev/null 2>&1 || { echo "FAIL: the real migration does not pass"; exit 1; }
echo "pass: the real migration"
for m in "${mutants[@]}"; do
  name="${m%%|*}"; sub="${m#*|}"
  perl -0pe "$sub" "$src" > "$tmp/m.sql"
  if cmp -s "$src" "$tmp/m.sql"; then echo "FAIL: mutant changed nothing: $name"; bad=1; continue; fi
  if MIGRATION_126="$tmp/m.sql" "$here/run.sh" >/dev/null 2>&1; then
    echo "FAIL: the probe passed a mutant: $name"; bad=1
  else
    echo "pass: probe caught: $name"
  fi
done
exit $bad
