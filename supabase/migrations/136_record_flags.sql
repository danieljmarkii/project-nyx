-- ============================================================
-- Migration 136: seed the two Record flags, off for everyone
-- See: CUL-3324 (its plan comment, PM go 2026-12-28); docs/nyx-record-requirements.md
--      §0.4 T-1; 132_event_links.sql §5 (the seed this copies).
-- ============================================================
--
-- WHAT THE TWO FLAGS ARE (spec T-1: two, so the page never waits on the AI)
-- ------------------------------------------------------------
--   record      The page: History and Patterns as one tab. Off is today's History and
--               Patterns, exactly.
--   record_ai   The AI trial on that page (the written summary, chapter names, notes on
--               the chart). Off leaves no trace of it and makes no call.
--
-- SHIP-DARK: {"enabled": false, "allowlist": []} is off for every account, and nothing
-- reads either key when this lands. An account joins by a later, recorded UPDATE, never
-- this seed. Allowlist values are readable by every signed-in client.
--
-- No new table, column, policy or function: app_config (030) keeps its
-- read-only-to-authenticated RLS, which these rows inherit unchanged.
--
-- ------------------------------------------------------------
-- Migration Safety Pre-flight
-- ------------------------------------------------------------
--   Destructive:  n (two config rows inserted).
--   Rollback:     while nothing reads the keys:
--                   DELETE FROM public.app_config WHERE key IN ('record', 'record_ai');
--                 once something does:
--                   UPDATE public.app_config
--                      SET value = '{"enabled": false, "allowlist": []}'::jsonb
--                    WHERE key IN ('record', 'record_ai');
--   Backfill:     N/A.
--   Affected tables: app_config (INSERT only). Check before applying:
--     SELECT key, value FROM public.app_config WHERE key IN ('record', 'record_ai');
--     -- no rows
-- ============================================================

-- ON CONFLICT DO NOTHING: a re-apply never resets a live allowlist.
INSERT INTO public.app_config (key, value) VALUES
  ('record',    '{"enabled": false, "allowlist": []}'::jsonb),
  ('record_ai', '{"enabled": false, "allowlist": []}'::jsonb)
ON CONFLICT (key) DO NOTHING;


-- ------------------------------------------------------------
-- VERIFY (run after applying; read-only)
-- ------------------------------------------------------------
--   SELECT key, value FROM public.app_config WHERE key IN ('record', 'record_ai') ORDER BY key;
--     -- record    | {"enabled": false, "allowlist": []}
--     -- record_ai | {"enabled": false, "allowlist": []}
