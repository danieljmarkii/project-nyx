#!/usr/bin/env bash
# Replays migration 125 on a LOCAL scratch Postgres and runs its behaviour probe
# (CUL-2939). Never point this at production.
#   PGHOST=/tmp/pg125 PGPORT=54125 PGUSER=postgres scripts/probes/vet-appointments-125/run.sh
# The tables are 113's probe bootstrap (pets, vet_visits and vet_appointments
# with production's policies and only the columns the guards read), then 110,
# 113 and 124 verbatim, so the booking carries every trigger production does:
# 066's same-pet link guard, 113's immutable pet, 124's deleted visit.
# MIGRATION_125=<file> replays a mutated copy instead. Exits non-zero on any
# case whose result differs from the one it wants.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
# One run at a time per server: the database name is fixed and the three roles are
# cluster-wide, so a second run (mutants.sh, a reviewer) rebuilds both under the first.
db="probe_vet_appointments_125"
case "${PGHOST:-}" in
  /tmp/*|localhost|127.0.0.1) ;;
  *) echo "refusing: PGHOST must be a local scratch server" >&2; exit 2 ;;
esac
psql -X -q -d postgres -c "DROP DATABASE IF EXISTS $db" -c "CREATE DATABASE $db"
# Roles are cluster-wide; tolerate a re-run.
psql -X -q -d postgres -c "DO \$\$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    DROP OWNED BY anon, authenticated, service_role CASCADE;
    DROP ROLE anon; DROP ROLE authenticated; DROP ROLE service_role;
  END IF; END \$\$" 2>/dev/null || true
run() { psql -X -q -v ON_ERROR_STOP=1 -d "$db" -f "$1"; }
run "$root/scripts/probes/vet-report-113/bootstrap.sql"
run "$root/supabase/migrations/110_vet_reports_policy_rewrite.sql"
run "$root/supabase/migrations/113_vet_report_saved_copies.sql"
run "$root/supabase/migrations/124_vet_visits_questions.sql"
# 066's trigger on the booking's link and its updated_at stamp, which the
# bootstrap defines the functions for but may not bind.
psql -X -q -v ON_ERROR_STOP=1 -d "$db" -c "DO \$\$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_vet_appointments_visit_same_pet') THEN
    CREATE TRIGGER trg_vet_appointments_visit_same_pet
      BEFORE INSERT OR UPDATE ON public.vet_appointments
      FOR EACH ROW EXECUTE FUNCTION public.enforce_vet_visit_link_same_pet();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_vet_appointments_updated_at') THEN
    CREATE TRIGGER trg_vet_appointments_updated_at
      BEFORE UPDATE ON public.vet_appointments
      FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
  END IF; END \$\$"
# 124 added a column after the bootstrap's grants; 109 took anon's grant on bookings away.
psql -X -q -v ON_ERROR_STOP=1 -d "$db" -c "GRANT ALL ON ALL TABLES IN SCHEMA public TO authenticated, service_role, anon" \
  -c "REVOKE ALL ON TABLE public.vet_appointments FROM anon"
run "${MIGRATION_125:-$root/supabase/migrations/125_vet_appointments_stale_write_guards.sql}"
psql -X -q -v ON_ERROR_STOP=1 -d "$db" -P pager=off -f "$here/cases.sql"
