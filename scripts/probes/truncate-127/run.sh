#!/usr/bin/env bash
# Replays migration 127 on a LOCAL scratch Postgres and runs its probe
# (CUL-2960). Never point this at production; production's read-only check is
# catalog.sql beside this file.
#   PGHOST=/tmp/pg127 PGPORT=54127 PGUSER=postgres scripts/probes/truncate-127/run.sh
# bootstrap.sql stands up production's grant state (both default ACLs in
# public, a 116-closed table, a server-only table, default-grant tables with a
# FK chain). Before 127 runs, every (role, table, privilege) the three client
# roles hold is snapshotted, so the cases can prove TRUNCATE for anon and
# authenticated is the only thing that moved. MIGRATION_127=<file> replays a
# mutated copy instead. Exits non-zero on any case whose result differs from
# the one it wants.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
db="probe_truncate_127"
# A socket under /tmp only. localhost is refused: a local Supabase stack or a
# tunnel answers there too, and the role reset below would run against it.
case "${PGHOST:-}" in
  /tmp/*) ;;
  *) echo "refusing: PGHOST must be a scratch server's socket directory under /tmp" >&2; exit 2 ;;
esac
# The roles are cluster-wide and hold grants in whichever probe database ran
# last, so every probe_* database goes before the roles can be dropped.
for d in $(psql -X -q -At -d postgres -c "SELECT datname FROM pg_database WHERE datname LIKE 'probe\_%'"); do
  psql -X -q -d postgres -c "DROP DATABASE IF EXISTS \"$d\""
done
psql -X -q -d postgres -c "CREATE DATABASE $db"
psql -X -q -d postgres -c "DO \$\$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    DROP OWNED BY anon, authenticated, service_role CASCADE;
    DROP ROLE anon; DROP ROLE authenticated; DROP ROLE service_role;
  END IF; END \$\$" 2>/dev/null || true
run() { psql -X -q -v ON_ERROR_STOP=1 -d "$db" -f "$1"; }
run "$here/bootstrap.sql"
psql -X -q -v ON_ERROR_STOP=1 -d "$db" -c "
  CREATE SCHEMA probe;
  CREATE TABLE probe.before AS
  SELECT r.role, c.relname, p.priv, has_table_privilege(r.role, c.oid, p.priv) AS held
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   CROSS JOIN (VALUES ('anon'),('authenticated'),('service_role')) r(role)
   CROSS JOIN (VALUES ('SELECT'),('INSERT'),('UPDATE'),('DELETE'),('TRUNCATE'),('REFERENCES'),('TRIGGER')) p(priv)
   WHERE n.nspname = 'public' AND c.relkind IN ('r','p','v','m','f');
"
run "${MIGRATION_127:-$root/supabase/migrations/127_revoke_client_truncate.sql}"
psql -X -q -v ON_ERROR_STOP=1 -d "$db" -P pager=off -f "$here/cases.sql"
