-- Probe bootstrap for migration 128 (CUL-2968). LOCAL scratch Postgres only.
-- Runs after 113's bootstrap.sql (roles, auth.uid(), pets, vet_visits,
-- vet_appointments). Adds the three other tables that link a visit, with only
-- the columns the guards read plus one free column to edit, and production's
-- owner policies (044's three-policy shape; no client DELETE). run.sh then
-- replays 109 verbatim, which rewrites both same-pet guard functions, and binds
-- them under production's trigger names, so 128's triggers meet the same
-- neighbours, in the same name order, as in production.

CREATE TABLE public.medications (
  id           uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  pet_id       uuid NOT NULL REFERENCES public.pets(id) ON DELETE CASCADE,
  name         text,
  vet_visit_id uuid REFERENCES public.vet_visits(id) ON DELETE SET NULL,
  updated_at   timestamptz NOT NULL DEFAULT NOW()
);
CREATE TABLE public.diet_trials (
  id           uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  pet_id       uuid NOT NULL REFERENCES public.pets(id) ON DELETE CASCADE,
  name         text,
  vet_visit_id uuid REFERENCES public.vet_visits(id) ON DELETE SET NULL,
  updated_at   timestamptz NOT NULL DEFAULT NOW()
);
CREATE TABLE public.vet_documents (
  id                uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  pet_id            uuid NOT NULL REFERENCES public.pets(id) ON DELETE CASCADE,
  vet_visit_id      uuid REFERENCES public.vet_visits(id) ON DELETE SET NULL,
  document_group_id uuid NOT NULL,
  title             text,
  storage_path      text NOT NULL,
  deleted_at        timestamptz,
  updated_at        timestamptz NOT NULL DEFAULT NOW()
);

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['medications', 'diet_trials', 'vet_documents'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT USING (pet_id IN (SELECT id FROM public.pets WHERE user_id = (select auth.uid())))', t || '_owner_select', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR INSERT WITH CHECK (pet_id IN (SELECT id FROM public.pets WHERE user_id = (select auth.uid())))', t || '_owner_insert', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR UPDATE USING (pet_id IN (SELECT id FROM public.pets WHERE user_id = (select auth.uid()))) WITH CHECK (pet_id IN (SELECT id FROM public.pets WHERE user_id = (select auth.uid())))', t || '_owner_update', t);
  END LOOP;
END $$;

-- 109 references this function by name before rewriting it; give it a body.
CREATE FUNCTION public.enforce_vet_document_pet_scope() RETURNS trigger
LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END; $$;

GRANT ALL ON ALL TABLES IN SCHEMA public TO anon, authenticated, service_role;
