-- Probe bootstrap for migration 127 (CUL-2960). LOCAL scratch Postgres only.
--
-- Stands up the part of Supabase whose grants 127 changes. What is stubbed,
-- and how it differs from production:
--   * roles anon / authenticated / service_role (service_role BYPASSRLS) and
--     supabase_admin, as in Supabase. PostgREST's SET ROLE is simulated with
--     SET LOCAL ROLE; auth.uid() reads request.jwt.claim.sub.
--   * BOTH default ACLs production holds in public, copied from its catalog
--     (2026-12-02): postgres's and supabase_admin's each hand anon,
--     authenticated and service_role arwdDxtm on every new table.
--   * Tables carry only the columns the cases read, and are created AFTER the
--     default ACLs, so they get their grants the way a migration's tables do.
--     They are the shapes 127 meets in production: a table 116 already closed
--     (pets: no client DELETE or TRUNCATE), a server-only table with every
--     grant revoked (114's and 116's reservations), and default-grant tables
--     with a FK chain, so TRUNCATE ... CASCADE has something to empty.

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'supabase_admin') THEN
    CREATE ROLE supabase_admin NOLOGIN;
  END IF;
END $$;
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
GRANT CREATE, USAGE ON SCHEMA public TO supabase_admin;

CREATE SCHEMA auth;
CREATE TABLE auth.users (id uuid PRIMARY KEY);
CREATE FUNCTION auth.uid() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

-- Production's two default ACLs in public (pg_default_acl, 2026-12-02).
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  GRANT ALL ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public
  GRANT ALL ON TABLES TO postgres, anon, authenticated, service_role;

-- 116's state: pets keeps the default grants minus DELETE and TRUNCATE.
CREATE TABLE public.pets (
  id      uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE
);
ALTER TABLE public.pets ENABLE ROW LEVEL SECURITY;
CREATE POLICY "pets_owner_select" ON public.pets FOR SELECT USING (auth.uid() = user_id);
REVOKE DELETE, TRUNCATE ON public.pets FROM anon, authenticated;

-- 126's state: no DELETE policy.
CREATE TABLE public.vet_visits (
  id         uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  pet_id     uuid NOT NULL REFERENCES public.pets(id) ON DELETE CASCADE,
  notes      text,
  deleted_at timestamptz
);
ALTER TABLE public.vet_visits ENABLE ROW LEVEL SECURITY;
CREATE POLICY "vet_visits_owner_select" ON public.vet_visits FOR SELECT
  USING (pet_id IN (SELECT id FROM public.pets WHERE user_id = (select auth.uid())));
CREATE POLICY "vet_visits_owner_insert" ON public.vet_visits FOR INSERT
  WITH CHECK (pet_id IN (SELECT id FROM public.pets WHERE user_id = (select auth.uid())));
CREATE POLICY "vet_visits_owner_update" ON public.vet_visits FOR UPDATE
  USING (pet_id IN (SELECT id FROM public.pets WHERE user_id = (select auth.uid())))
  WITH CHECK (pet_id IN (SELECT id FROM public.pets WHERE user_id = (select auth.uid())));

-- References vet_visits, as seven production tables do.
CREATE TABLE public.vet_appointments (
  id           uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  pet_id       uuid NOT NULL REFERENCES public.pets(id) ON DELETE CASCADE,
  vet_visit_id uuid REFERENCES public.vet_visits(id) ON DELETE SET NULL
);
ALTER TABLE public.vet_appointments ENABLE ROW LEVEL SECURITY;
CREATE POLICY "vet_appointments_owner_select" ON public.vet_appointments FOR SELECT
  USING (pet_id IN (SELECT id FROM public.pets WHERE user_id = (select auth.uid())));

-- 001's FOR ALL owner policy: clients keep DELETE here, and must after 127.
CREATE TABLE public.events (
  id     uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  pet_id uuid NOT NULL REFERENCES public.pets(id) ON DELETE CASCADE
);
ALTER TABLE public.events ENABLE ROW LEVEL SECURITY;
CREATE POLICY "events_owner" ON public.events FOR ALL
  USING (pet_id IN (SELECT id FROM public.pets WHERE user_id = (select auth.uid())));

-- Global config: read by everyone, as app_config is.
CREATE TABLE public.app_config (key text PRIMARY KEY, value text);
ALTER TABLE public.app_config ENABLE ROW LEVEL SECURITY;
CREATE POLICY "app_config_read" ON public.app_config FOR SELECT USING (true);

-- 114/116's server-only shape: every grant revoked, service_role included.
CREATE TABLE public.ids_retired (id uuid PRIMARY KEY);
REVOKE ALL ON public.ids_retired FROM anon, authenticated, service_role;
