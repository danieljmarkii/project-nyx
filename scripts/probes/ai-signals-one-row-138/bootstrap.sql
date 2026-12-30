-- Probe bootstrap for migration 138 (CUL-3499). LOCAL scratch Postgres only.
-- Stubs what ai_signals touches; run.sh then replays 005, 015, 017, 018, 075's
-- ai_signals columns and 138 verbatim. How it differs from production:
--   * roles, auth.uid() and default privileges as Supabase sets them (anon gets
--     every verb and EXECUTE, so 138's own REVOKEs are what the cases test);
--   * pets has only its keys, name and production's three policies (select,
--     insert, update; no delete), read 2026-12-29. 115's owner rule is left out,
--     so a case can move a pet and prove the old owner is refused anyway;
--   * events is one child table with a foreign key, for the lock case.
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE SCHEMA auth;
CREATE TABLE auth.users (id uuid PRIMARY KEY);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth, public TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;

CREATE TABLE public.pets (
  id      uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name    text
);
REVOKE DELETE ON public.pets FROM anon, authenticated;
ALTER TABLE public.pets ENABLE ROW LEVEL SECURITY;
CREATE POLICY pets_owner_select ON public.pets FOR SELECT USING (user_id = (select auth.uid()));
CREATE POLICY pets_owner_insert ON public.pets FOR INSERT WITH CHECK (user_id = (select auth.uid()));
CREATE POLICY pets_owner_update ON public.pets FOR UPDATE USING (user_id = (select auth.uid())) WITH CHECK (user_id = (select auth.uid()));
CREATE TABLE public.events (
  id     uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  pet_id uuid NOT NULL REFERENCES public.pets(id) ON DELETE CASCADE
);
