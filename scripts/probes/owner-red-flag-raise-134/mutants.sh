#!/usr/bin/env bash
# Mutation proof for the 134 probe (C-18): each mutant is migration 134 with one
# part weakened, and the probe must FAIL on every one. The real file must pass.
#   PGHOST=/tmp/pg134 PGPORT=54134 PGUSER=postgres scripts/probes/owner-red-flag-raise-134/mutants.sh
# Mutants run four at a time, each in its own database.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
src="$root/supabase/migrations/134_owner_red_flag_raise.sql"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT

# name|perl substitution (each must change the SQL, or the mutant is vacuous).
mutants=(
  'server writes raised too|s/IF current_user NOT IN \(.*?\) THEN/IF false THEN/'
  'edited_at does not count|s/NEW\.edited_at +IS DISTINCT FROM OLD\.edited_at/false/'
  'a blood move does not count|s/OR NEW\.blood_present +IS DISTINCT FROM OLD\.blood_present//'
  'a stool blood move does not count|s/OR NEW\.stool_blood_present +IS DISTINCT FROM OLD\.stool_blood_present//'
  'a foreign move does not count|s/OR NEW\.foreign_material_present +IS DISTINCT FROM OLD\.foreign_material_present//'
  'any write counts as an edit|s/IF NOT \(NEW\.edited_at.*?\) THEN/IF false THEN/s'
  'fresh red dropped|s/\(\x27fresh_red\x27, \x27coffee_ground\x27\)/(\x27coffee_ground\x27)/'
  'coffee ground dropped|s/\(\x27fresh_red\x27, \x27coffee_ground\x27\)/(\x27fresh_red\x27)/'
  'unsure blood raises|s/\(\x27fresh_red\x27, \x27coffee_ground\x27\)/(\x27fresh_red\x27, \x27coffee_ground\x27, \x27unsure\x27)/'
  'stool blood dropped|s/\n +OR NEW\.stool_blood_present::text = \x27yes\x27//'
  'unsure stool blood raises|s/NEW\.stool_blood_present::text = \x27yes\x27/NEW.stool_blood_present::text <> \x27no\x27/'
  'foreign material dropped|s/\n +OR NEW\.foreign_material_present::text = \x27yes\x27//'
  'unsure foreign material raises|s/NEW\.foreign_material_present::text = \x27yes\x27/NEW.foreign_material_present::text <> \x27no\x27/'
  'stool blood raises only when newly added|s/NEW\.stool_blood_present::text = \x27yes\x27/(NEW.stool_blood_present::text = \x27yes\x27 AND NEW.stool_blood_present IS DISTINCT FROM OLD.stool_blood_present)/'
  'foreign material raises only when newly added|s/NEW\.foreign_material_present::text = \x27yes\x27/(NEW.foreign_material_present::text = \x27yes\x27 AND NEW.foreign_material_present IS DISTINCT FROM OLD.foreign_material_present)/'
  'vomit blood counts on vomit rows only|s/IF NEW\.blood_present::text IN/IF NEW.incident_type::text = \x27vomit\x27 AND NEW.blood_present::text IN/'
  'the raise clears a Hide|s/NEW\.recommendation := \x27worth_a_call\x27;/NEW.recommendation := \x27worth_a_call\x27; NEW.dismissed_at := NULL;/'
  'recommendation not written|s/NEW\.recommendation := \x27worth_a_call\x27;//'
  'tier not written|s/NEW\.tier := \x27call_today\x27;/NULL;/'
  'a NULL tier not lifted|s/NEW\.tier IS NULL OR //'
  'logged not lifted|s/\(\x27logged\x27, \x27not_enough_to_say\x27\)/(\x27not_enough_to_say\x27)/'
  'not_enough_to_say not lifted|s/\(\x27logged\x27, \x27not_enough_to_say\x27\)/(\x27logged\x27)/'
  'call_now lowered|s/IF NEW\.tier IS NULL OR NEW\.tier IN \(.*?\) THEN/IF true THEN/'
  'clearing a flag lowers|s/  END IF;\n  RETURN NEW;\nEND;/  ELSE NEW.recommendation := \x27monitor\x27; END IF;\n  RETURN NEW;\nEND;/'
  'fires before the freeze|s/stamps_owner_raise/stamps_a_owner_raise/g'
  'fires after the said-at stamp|s/stamps_owner_raise/stamps_z_owner_raise/g'
  'definer|s/LANGUAGE plpgsql\n/LANGUAGE plpgsql SECURITY DEFINER\n/'
  'search_path not pinned|s/SET search_path = pg_catalog, pg_temp\n//'
  'execute left open|s/REVOKE ALL.*?;\n//g'
  'no trigger|s/CREATE TRIGGER.*?;\n//s'
)

if ! PROBE_DB=probe_134_real "$here/run.sh" >"$tmp/real.log" 2>&1; then
  echo "the real file fails its probe:"; tail -20 "$tmp/real.log"; exit 1
fi
echo "real file: pass"

one() {
  local i="$1" name="${mutants[$1]%%|*}" sub="${mutants[$1]#*|}" db="probe_134_m$1"
  # Mutate the SQL, never the header comment.
  perl -0pe 's/^--.*\n//mg' "$src" >"$tmp/base$i.sql"
  perl -0pe "$sub" "$tmp/base$i.sql" >"$tmp/m$i.sql"
  if cmp -s "$tmp/base$i.sql" "$tmp/m$i.sql"; then echo "VACUOUS: $name" >"$tmp/r$i"
  elif MIGRATION_134="$tmp/m$i.sql" PROBE_DB="$db" "$here/run.sh" >"$tmp/m$i.log" 2>&1; then echo "SURVIVED: $name" >"$tmp/r$i"
  # Only a differing case is a kill: a mutant that fails to load proves nothing.
  elif grep -q 'cases differ' "$tmp/m$i.log"; then echo "killed: $name" >"$tmp/r$i"
  else { echo "BROKEN: $name"; tail -3 "$tmp/m$i.log"; } >"$tmp/r$i"; fi
  psql -X -q -d postgres -c "DROP DATABASE IF EXISTS $db" 2>/dev/null || true
}
for i in "${!mutants[@]}"; do
  one "$i" &
  while [ "$(jobs -rp | wc -l)" -ge 4 ]; do wait -n || true; done
done
wait
psql -X -q -d postgres -c "DROP DATABASE IF EXISTS probe_134_real"
for i in "${!mutants[@]}"; do cat "$tmp/r$i"; done
bad=$(for i in "${!mutants[@]}"; do cat "$tmp/r$i"; done | grep -vc '^killed: ' || true)
[ "$bad" -eq 0 ] || { echo "mutants not killed: $bad"; exit 1; }
echo "all ${#mutants[@]} mutants killed"
