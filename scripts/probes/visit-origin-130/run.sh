#!/usr/bin/env bash
# Replays migration 130 on a LOCAL scratch Postgres and runs its behaviour probe
# (CUL-3035). Never point this at production.
#   PGHOST=/tmp/pg130 PGPORT=54130 PGUSER=postgres scripts/probes/visit-origin-130/run.sh
# Builds the same tables and BEFORE triggers 128's probe does (113's and 128's
# bootstrap, 124, 109 bound under production's trigger names, 107's updated_at
# stamps, 125, 128), then 130, then cases.sql. So 130's trigger meets the
# neighbours it meets in production, in the same name order, with one stated
# exception: diet_trials' 069 initial-window ratchet is absent (it neither
# reads nor writes vet_visit_id or visit_origin; reasoned, not run).
# MIGRATION_130=<file> replays a mutated copy instead. Exits non-zero on any
# case whose result differs from the one it wants.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
p128="$root/scripts/probes/vet-visit-links-128"
db="probe_visit_origin_130"
case "${PGHOST:-}" in
  /tmp/*) ;;
  *) echo "refusing: PGHOST must be a scratch server's socket directory under /tmp" >&2; exit 2 ;;
esac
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
run "$p128/bootstrap.sql"
run "$root/supabase/migrations/110_vet_reports_policy_rewrite.sql"
run "$root/supabase/migrations/113_vet_report_saved_copies.sql"
run "$root/supabase/migrations/124_vet_visits_questions.sql"
run "$root/supabase/migrations/109_vet_visit_guards_caller_arm.sql"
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
psql -X -q -v ON_ERROR_STOP=1 -d "$db" -c "GRANT ALL ON ALL TABLES IN SCHEMA public TO authenticated, service_role, anon" \
  -c "REVOKE ALL ON TABLE public.vet_appointments, public.medications, public.diet_trials, public.vet_documents FROM anon"
run "$root/supabase/migrations/125_vet_appointments_stale_write_guards.sql"
run "$root/supabase/migrations/128_vet_visit_links_deleted_visit_guard.sql"
run "${MIGRATION_130:-$root/supabase/migrations/130_visit_origin_marker.sql}"
psql -X -q -v ON_ERROR_STOP=1 -d "$db" -P pager=off -f "$here/cases.sql"
