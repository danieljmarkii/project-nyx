-- Probe bootstrap for migration 137 (CUL-3337). LOCAL scratch Postgres only.
-- Runs after 113's bootstrap (roles, auth.uid(), pets) and 129's (default
-- privileges, app_config). Adds what 137 reads that those leave out:
--   * events: 001's columns that matter here, 001's owner policy (every verb,
--     as in production) and its updated_at stamp;
--   * pets.is_active, for the archive case.
ALTER TABLE public.pets ADD COLUMN is_active boolean NOT NULL DEFAULT true;
CREATE TABLE public.events (
  id          uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  pet_id      uuid NOT NULL REFERENCES public.pets(id) ON DELETE CASCADE,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  notes       text,
  deleted_at  timestamptz,
  updated_at  timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.events ENABLE ROW LEVEL SECURITY;
CREATE POLICY "events_owner" ON public.events FOR ALL
  USING (pet_id IN (SELECT id FROM public.pets WHERE user_id = auth.uid()));
CREATE TRIGGER trg_events_updated_at BEFORE INSERT OR UPDATE ON public.events
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
