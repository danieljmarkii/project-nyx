#!/usr/bin/env bash
# Replays migration 134 (CUL-3318) on a LOCAL scratch Postgres and runs its
# behaviour probe. Never point this at production.
#   PGHOST=/tmp/pg134 PGPORT=54134 PGUSER=postgres scripts/probes/owner-red-flag-raise-134/run.sh
# Every migration that defines event_ai_analysis or a trigger on it is replayed
# VERBATIM, in order, with the tables they need (001's schema and the few after
# it), so 134's trigger meets production's neighbours in production's name order.
# Stubbed: the roles, auth.users / auth.uid() / auth.role() and the realtime
# publication. PostgREST's SET ROLE is SET LOCAL ROLE.
# MIGRATION_134=<file> replays a mutated copy; PROBE_DB names the database, so
# mutants can run side by side. Exits non-zero on any case that differs.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
db="${PROBE_DB:-probe_owner_raise_134}"
case "${PGHOST:-}" in
  /tmp/*) ;;
  *) echo "refusing: PGHOST must be a scratch server's socket directory under /tmp" >&2; exit 2 ;;
esac
case "$db" in probe_*) ;; *) echo "refusing: PROBE_DB must start with probe_" >&2; exit 2 ;; esac
export PGOPTIONS="-c client_min_messages=error"
for r in anon authenticated "service_role BYPASSRLS"; do
  psql -X -q -d postgres -c "CREATE ROLE ${r%% *} NOLOGIN ${r#"${r%% *}"}" 2>/dev/null || true
done
psql -X -q -d postgres -c "DROP DATABASE IF EXISTS $db" -c "CREATE DATABASE $db"
psql -X -q -v ON_ERROR_STOP=1 -d "$db" <<'SQL'
CREATE EXTENSION "uuid-ossp";
CREATE SCHEMA auth;
CREATE TABLE auth.users (id uuid PRIMARY KEY);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
  $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT current_user::text $$;
GRANT USAGE ON SCHEMA auth, public TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
CREATE PUBLICATION supabase_realtime;
SQL
files=()
for n in 001 003 005 011 012 013 016 030 034 059 062 074 075 079 085 086 087 088 089 090 092 094 099; do
  files+=(-f "$(ls "$root"/supabase/migrations/"${n}"_*.sql)")
done
psql -X -q -v ON_ERROR_STOP=1 -d "$db" "${files[@]}" \
  -f "${MIGRATION_134:-$root/supabase/migrations/134_owner_red_flag_raise.sql}" >/dev/null
psql -X -q -v ON_ERROR_STOP=1 -d "$db" -P pager=off -f "$here/cases.sql"
