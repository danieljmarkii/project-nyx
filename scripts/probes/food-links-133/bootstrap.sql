-- Probe bootstrap for migration 133 (CUL-3188). LOCAL scratch Postgres only.
--
-- Stands up the part of Supabase food_items lives in, then run.sh replays 106
-- and 133 VERBATIM from supabase/migrations/. What is stubbed, and how it
-- differs from production:
--   * roles anon / authenticated / service_role (service_role BYPASSRLS), as
--     in Supabase. PostgREST's SET ROLE is simulated with SET LOCAL ROLE;
--     auth.uid() reads request.jwt.claim.sub.
--   * food_items carries 001's columns with 033's ownership (NOT NULL,
--     DEFAULT auth.uid(), FK ON DELETE CASCADE) and 035's archived_at; the
--     columns later migrations added (photo_paths, proteins, food_type and the
--     rest) are absent: 133 neither reads nor writes them.
--   * 001's trg_food_items_updated_at is bound under its production name, so
--     the order case (S1) sees every BEFORE row trigger production has.
--   * Its four policies are 033's, copied. Grants are production's default
--     ACL: every client role holds every table privilege, so RLS is the only
--     boundary, as in production.
--   * Production's default ACL on functions (127's catalog read, 2026-12-02):
--     anon, authenticated and service_role each get EXECUTE on a new function
--     by name, so revoking from PUBLIC alone leaves them able to call it.
--   * storage.objects and storage.foldername are stubs with the columns 106
--     reads, so 106's guard and ledger run as in production.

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
GRANT ALL ON auth.users TO service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;

CREATE SCHEMA storage;
CREATE TABLE storage.objects (
  id        uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  bucket_id text,
  name      text,
  owner     uuid,
  owner_id  text
);
CREATE FUNCTION storage.foldername(name text) RETURNS text[]
LANGUAGE sql IMMUTABLE AS $$
  SELECT (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1]
$$;
GRANT USAGE ON SCHEMA storage TO anon, authenticated, service_role;

CREATE TYPE food_format AS ENUM ('dry', 'wet', 'raw', 'freeze_dried', 'treat', 'supplement', 'other');

CREATE TABLE public.food_items (
  id                    UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  brand                 TEXT NOT NULL,
  product_name          TEXT NOT NULL,
  format                food_format NOT NULL,
  primary_protein       TEXT,
  is_novel_protein      BOOLEAN NOT NULL DEFAULT FALSE,
  is_grain_free         BOOLEAN NOT NULL DEFAULT FALSE,
  is_prescription       BOOLEAN NOT NULL DEFAULT FALSE,
  ingredients_notes     TEXT,
  created_by_user_id    UUID NOT NULL DEFAULT auth.uid()
                          REFERENCES auth.users(id) ON DELETE CASCADE,
  archived_at           TIMESTAMPTZ,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE FUNCTION public.set_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$ BEGIN NEW.updated_at = NOW(); RETURN NEW; END; $$;
CREATE TRIGGER trg_food_items_updated_at
  BEFORE UPDATE ON public.food_items
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.food_items ENABLE ROW LEVEL SECURITY;
CREATE POLICY "food_items_read" ON public.food_items
  FOR SELECT USING (created_by_user_id = auth.uid());
CREATE POLICY "food_items_insert" ON public.food_items
  FOR INSERT WITH CHECK (created_by_user_id = auth.uid());
CREATE POLICY "food_items_update" ON public.food_items
  FOR UPDATE USING (created_by_user_id = auth.uid())
             WITH CHECK (created_by_user_id = auth.uid());
CREATE POLICY "food_items_delete" ON public.food_items
  FOR DELETE USING (created_by_user_id = auth.uid());

GRANT ALL ON public.food_items TO anon, authenticated, service_role;
