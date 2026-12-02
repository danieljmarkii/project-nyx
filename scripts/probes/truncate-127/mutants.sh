#!/usr/bin/env bash
# Mutation proof for the 127 probe (C-18): each mutant is migration 127 with one
# clause weakened or widened, and the probe must FAIL on every one. The real
# file must pass.
#   PGHOST=/tmp/pg127 PGPORT=54127 PGUSER=postgres scripts/probes/truncate-127/mutants.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
src="$root/supabase/migrations/127_revoke_client_truncate.sql"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT

# name|perl substitution (each must change the file, or the mutant is vacuous).
# Not listed, because it is equivalent here: dropping "FOR ROLE postgres" from
# the default-privileges line, since the file is applied as postgres (in this
# probe and in production) and the clause then defaults to the current role.
mutants=(
  'no table revoke|s/^REVOKE TRUNCATE ON ALL TABLES IN SCHEMA public FROM anon, authenticated;\n//m'
  'no default-privileges revoke|s/^ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public\n  REVOKE TRUNCATE ON TABLES FROM anon, authenticated;\n//m'
  'table revoke spares anon|s/^(REVOKE TRUNCATE ON ALL TABLES IN SCHEMA public FROM) anon, authenticated;/$1 authenticated;/m'
  'table revoke spares authenticated|s/^(REVOKE TRUNCATE ON ALL TABLES IN SCHEMA public FROM) anon, authenticated;/$1 anon;/m'
  'default revoke spares anon|s/(REVOKE TRUNCATE ON TABLES FROM) anon, authenticated;/$1 authenticated;/'
  'default revoke spares authenticated|s/(REVOKE TRUNCATE ON TABLES FROM) anon, authenticated;/$1 anon;/'
  'table revoke takes everything|s/^REVOKE TRUNCATE ON ALL TABLES/REVOKE ALL ON ALL TABLES/m'
  'default revoke takes everything|s/REVOKE TRUNCATE ON TABLES/REVOKE ALL ON TABLES/'
  'table revoke takes DELETE too|s/^REVOKE TRUNCATE ON ALL TABLES/REVOKE DELETE, TRUNCATE ON ALL TABLES/m'
  'service_role loses it too|s/^(REVOKE TRUNCATE ON ALL TABLES IN SCHEMA public FROM anon, authenticated)/$1, service_role/m'
  'default revoke aimed at the wrong schema|s/^(ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA) public$/$1 auth/m'
  'one table only|s/^REVOKE TRUNCATE ON ALL TABLES IN SCHEMA public FROM/REVOKE TRUNCATE ON public.vet_visits FROM/m'
)

bad=0
MIGRATION_127="$src" "$here/run.sh" >/dev/null 2>&1 || { echo "FAIL: the real migration does not pass"; exit 1; }
echo "pass: the real migration"
for m in "${mutants[@]}"; do
  name="${m%%|*}"; sub="${m#*|}"
  perl -0pe "$sub" "$src" > "$tmp/m.sql"
  if cmp -s "$src" "$tmp/m.sql"; then echo "FAIL: mutant changed nothing: $name"; bad=1; continue; fi
  if MIGRATION_127="$tmp/m.sql" "$here/run.sh" >/dev/null 2>&1; then
    echo "FAIL: the probe passed a mutant: $name"; bad=1
  else
    echo "pass: probe caught: $name"
  fi
done
exit $bad
