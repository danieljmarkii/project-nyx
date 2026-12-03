#!/usr/bin/env bash
# Replays migration 128 on a LOCAL scratch Postgres and runs its behaviour probe
# (CUL-2968). Never point this at production.
#   PGHOST=/tmp/pg128 PGPORT=54128 PGUSER=postgres scripts/probes/vet-visit-links-128/run.sh
# Tables: 113's probe bootstrap (pets, vet_visits, vet_appointments) plus this
# folder's bootstrap.sql (medications, diet_trials, vet_documents). Then 124
# (a deleted visit stays deleted), 109 verbatim (both same-pet guards with the
# caller arm) bound under production's trigger names, and 125 (the booking's
# stale-write guards), so each table carries the triggers 128 runs beside in
# production. What it does not replay: the three tables' own DDL (020, 044,
# 069). bootstrap.sql builds them with only the columns the guards read, so
# their other triggers (diet_trials' 069 initial-window ratchet) are absent; the
# updated_at stamps are bound above. None of those reads or writes vet_visit_id; that is
# reasoned from the files, not run. MIGRATION_128=<file> replays a mutated copy instead. Exits
# non-zero on any case whose result differs from the one it wants.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
# One run at a time per server: the database name is fixed and the three roles
# are cluster-wide.
db="probe_vet_visit_links_128"
# A socket under /tmp only. localhost is refused: a local Supabase stack or a
# tunnel answers there too, and the role reset below would run against it.
case "${PGHOST:-}" in
  /tmp/*) ;;
  *) echo "refusing: PGHOST must be a scratch server's socket directory under /tmp" >&2; exit 2 ;;
esac
# The roles hold grants in whichever probe database ran last, so every probe_*
# database goes before the roles can be dropped.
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
run "$root/scripts/probes/vet-report-113/bootstrap.sql"
run "$here/bootstrap.sql"
run "$root/supabase/migrations/110_vet_reports_policy_rewrite.sql"
run "$root/supabase/migrations/113_vet_report_saved_copies.sql"
run "$root/supabase/migrations/124_vet_visits_questions.sql"
run "$root/supabase/migrations/109_vet_visit_guards_caller_arm.sql"
# Production's trigger names (066, 044), which fix the firing order 128 relies on,
# and 107's updated_at stamps (BEFORE INSERT OR UPDATE, as production holds them).
psql -X -q -v ON_ERROR_STOP=1 -d "$db" \
  -c "CREATE TRIGGER trg_medications_visit_same_pet BEFORE INSERT OR UPDATE ON public.medications FOR EACH ROW EXECUTE FUNCTION public.enforce_vet_visit_link_same_pet()" \
  -c "CREATE TRIGGER trg_diet_trials_visit_same_pet BEFORE INSERT OR UPDATE ON public.diet_trials FOR EACH ROW EXECUTE FUNCTION public.enforce_vet_visit_link_same_pet()" \
  -c "CREATE TRIGGER trg_vet_documents_pet_scope BEFORE INSERT OR UPDATE ON public.vet_documents FOR EACH ROW EXECUTE FUNCTION public.enforce_vet_document_pet_scope()" \
  -c "DO \$\$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_vet_appointments_visit_same_pet') THEN
    CREATE TRIGGER trg_vet_appointments_visit_same_pet BEFORE INSERT OR UPDATE ON public.vet_appointments
      FOR EACH ROW EXECUTE FUNCTION public.enforce_vet_visit_link_same_pet();
  END IF; END \$\$" \
  -c "DROP TRIGGER IF EXISTS trg_vet_appointments_updated_at ON public.vet_appointments" \
  -c "CREATE TRIGGER trg_vet_appointments_updated_at BEFORE INSERT OR UPDATE ON public.vet_appointments FOR EACH ROW EXECUTE FUNCTION public.set_updated_at()" \
  -c "CREATE TRIGGER trg_medications_updated_at BEFORE INSERT OR UPDATE ON public.medications FOR EACH ROW EXECUTE FUNCTION public.set_updated_at()" \
  -c "CREATE TRIGGER trg_diet_trials_updated_at BEFORE INSERT OR UPDATE ON public.diet_trials FOR EACH ROW EXECUTE FUNCTION public.set_updated_at()" \
  -c "CREATE TRIGGER trg_vet_documents_updated_at BEFORE INSERT OR UPDATE ON public.vet_documents FOR EACH ROW EXECUTE FUNCTION public.set_updated_at()"
# 124 added a column after the grants; 109 took anon's grants on the four tables.
psql -X -q -v ON_ERROR_STOP=1 -d "$db" -c "GRANT ALL ON ALL TABLES IN SCHEMA public TO authenticated, service_role, anon" \
  -c "REVOKE ALL ON TABLE public.vet_appointments, public.medications, public.diet_trials, public.vet_documents FROM anon"
run "$root/supabase/migrations/125_vet_appointments_stale_write_guards.sql"
run "${MIGRATION_128:-$root/supabase/migrations/128_vet_visit_links_deleted_visit_guard.sql}"
psql -X -q -v ON_ERROR_STOP=1 -d "$db" -P pager=off -f "$here/cases.sql"
