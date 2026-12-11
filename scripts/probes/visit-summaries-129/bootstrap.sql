-- Probe bootstrap for migration 129 (CUL-3023). LOCAL scratch Postgres only.
-- Runs after 113's bootstrap.sql (roles, auth.uid(), pets, vet_visits,
-- vet_appointments) and 128's (vet_documents and two other link tables).
-- Adds only what 129 reads that those leave out:
--   * vet_visits.notes (001) — run.sh then replays 124, which adds questions;
--   * vet_appointments.questions (066);
--   * app_config (030), key and value only, for 112's and 129's seeds.
-- run.sh replays 100 and 112 verbatim, so the scope swap meets production's
-- CHECK names, grants and triggers.

-- Supabase's default privileges: every table created later grants every verb
-- to the three API roles, so 129's own REVOKEs are what the probe tests.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;

ALTER TABLE public.vet_visits ADD COLUMN notes text;
ALTER TABLE public.vet_appointments ADD COLUMN questions jsonb;

CREATE TABLE public.app_config (
  key   text PRIMARY KEY,
  value jsonb NOT NULL
);
GRANT SELECT ON public.app_config TO anon, authenticated;
GRANT ALL ON public.app_config TO service_role;
