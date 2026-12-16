-- Probe bootstrap for migration 132 (Links PR-01, CUL-3179). LOCAL scratch
-- Postgres only.
--
-- Stubs the parts of Supabase that event_links touches, then run.sh replays 132
-- VERBATIM from supabase/migrations/. What is stubbed, and how it differs from
-- production:
--   * roles anon / authenticated / service_role (service_role BYPASSRLS, as in
--     Supabase). PostgREST's SET ROLE is simulated with SET LOCAL ROLE.
--   * auth.uid() reads request.jwt.claim.sub, the GUC PostgREST sets.
--   * auth.users carries only id; pets cascade from it as in production (001),
--     which is the path delete-account's auth.admin.deleteUser takes.
--   * events carries only the columns 132 reads (id, pet_id, deleted_at) plus
--     event_type and updated_at. Its RLS is 001's owner policy. Production's
--     other events triggers (085/089/090's may_wait sweeps) are absent; none of
--     them reads or writes event_links, which is reasoned from the files, not run.
--   * app_config is 030's shape.
--   * Supabase's default privileges are simulated by run.sh granting ALL on the
--     new table to the three roles BEFORE 132 is replayed, via a default
--     privilege, so 132's own REVOKEs are what the cases test.

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;

CREATE SCHEMA auth;
CREATE TABLE auth.users (id uuid PRIMARY KEY);
CREATE FUNCTION auth.uid() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated, service_role;

CREATE FUNCTION public.set_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$ BEGIN NEW.updated_at = NOW(); RETURN NEW; END; $$;

CREATE TABLE public.pets (
  id      uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE
);
ALTER TABLE public.pets ENABLE ROW LEVEL SECURITY;
CREATE POLICY "pets_owner" ON public.pets FOR ALL USING (auth.uid() = user_id);

CREATE TABLE public.events (
  id          uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  pet_id      uuid NOT NULL REFERENCES public.pets(id) ON DELETE CASCADE,
  event_type  text NOT NULL DEFAULT 'vomit',
  deleted_at  timestamptz,
  updated_at  timestamptz NOT NULL DEFAULT NOW()
);
ALTER TABLE public.events ENABLE ROW LEVEL SECURITY;
CREATE POLICY "events_owner" ON public.events FOR ALL
  USING (pet_id IN (SELECT id FROM public.pets WHERE user_id = auth.uid()));

CREATE TABLE public.app_config (
  key         text PRIMARY KEY,
  value       jsonb NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT NOW()
);

GRANT ALL ON ALL TABLES IN SCHEMA public TO anon, authenticated, service_role;
GRANT ALL ON auth.users TO service_role;
-- Supabase's default privileges: every new table hands every verb to the three
-- roles at CREATE time. 132 must take them back itself.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
