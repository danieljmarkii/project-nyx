-- ============================================================
-- Migration 135: the opening goes live for the PM's account
-- See: CUL-3390; components/motion/Opening.tsx (the row's only reader); lib/opening.ts
--      (what the phone remembers of it); 102_engines_v3_rest_pm_seed.sql (the shape this copies).
-- ============================================================
--
-- WHAT IT DOES
-- ------------------------------------------------------------
-- Adds one row, `opening_film`, with `enabled` false and the PM's uid alone on the
-- allowlist: the opening is on for that account and off for every other. Read on the
-- phone only; no Edge Function resolves this key.
--
-- WHEN IT SHOWS: the phone remembers the answer for its NEXT launch (lib/opening.ts), so
-- one signed in, online open reads the row and the cold start after it plays the opening.
-- The memory is the phone's, not the account's: on a phone the PM has used, it holds after
-- sign out, until the next account to sign in has its own answer read.
--
-- WHY THE UID IS LOOKED UP, NOT WRITTEN: 098's ruling B. Exactly one match or nothing is
-- written (C-27). The closing check RAISEs unless the row is off for everyone and lists
-- the PM and nobody else, so a row that was already there with other contents (the insert
-- is ON CONFLICT DO NOTHING) stops the apply and is left as it was.
--
-- RE-APPLY: a no-op while the row is as written here. Once the row has been changed on
-- purpose (rolled back, or on for everyone) a re-apply RAISEs and changes nothing.
--
-- ------------------------------------------------------------
-- Migration Safety Pre-flight
-- ------------------------------------------------------------
--   Destructive:  n (one config row inserted).
--   Rollback:     UPDATE public.app_config
--                    SET value = '{"enabled": false, "allowlist": []}'::jsonb
--                  WHERE key = 'opening_film';
--                 NEVER a DELETE: the app reads a missing row as no answer and keeps the
--                 last one it was given, so the opening would stay on. Like the switch
--                 on, it reaches the launch after the signed in one that reads it.
--   Backfill:     N/A.
--   Affected tables: app_config. Check before applying:
--     SELECT key, value FROM public.app_config WHERE key = 'opening_film';
--     -- no rows
-- ============================================================

DO $$
DECLARE
  n   integer;
  uid uuid;
BEGIN
  SELECT count(*), min(id::text)::uuid INTO n, uid
    FROM auth.users
   WHERE email = 'danieljmarkii@gmail.com';
  IF n <> 1 THEN
    RAISE EXCEPTION 'opening_film PM seed: expected one owner account, found %', n;
  END IF;

  INSERT INTO public.app_config (key, value) VALUES
    ('opening_film', jsonb_build_object('enabled', false, 'allowlist', jsonb_build_array(uid::text)))
  ON CONFLICT (key) DO NOTHING;

  IF NOT EXISTS (
    SELECT 1 FROM public.app_config
     WHERE key = 'opening_film'
       AND value = jsonb_build_object('enabled', false, 'allowlist', jsonb_build_array(uid::text))
  ) THEN
    RAISE EXCEPTION 'opening_film PM seed: the row is not off for everyone and on for the owner alone';
  END IF;
END $$;


-- ------------------------------------------------------------
-- VERIFY (run after applying; read-only)
-- ------------------------------------------------------------
--   SELECT value->'enabled' AS enabled,
--          value->'allowlist' ? (SELECT id::text FROM auth.users
--                                 WHERE email = 'danieljmarkii@gmail.com') AS has_pm,
--          jsonb_array_length(value->'allowlist') AS n
--     FROM public.app_config WHERE key = 'opening_film';
--     -- false | true | 1
