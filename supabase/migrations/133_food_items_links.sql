-- ============================================================
-- Migration 133: a link on a food (Links PR-07, CUL-3188)
-- See: docs/nyx-links-requirements.md §2.2, §7.4 (spec v1.4);
--      rulings D-L1 (the food library takes a link), D-L4 (a removed link
--      leaves no address, title or label on the server, and the server does it
--      itself), T-9 (one link per food, as columns on the food's own row, never
--      a phone clip).
-- ============================================================
--
-- WHAT THIS ADDS
-- ------------------------------------------------------------
-- Five nullable columns on food_items, the food's own web page:
--   link_url             the address, exactly as the owner gave it (after the
--                        field adds https:// to a bare host). The one address
--                        pattern of lib/linkAddress.ts as a CHECK, verbatim,
--                        under `~`, with the 2,048 cap (criterion 7;
--                        guards/linkAddressPattern.test.ts holds the two equal).
--   link_title           the title the adding phone's preview read, ≤ 200.
--   link_site_name       the page's own site name, ≤ 200. Never shown as the
--                        host (T-5); the host comes from the address.
--   link_preview_status  ok · private · none · pending, as event_links (132).
--   link_added_at        when the link was added, UTC; the phone resets it on
--                        Replace (§7.4).
-- Caps and the status set match 132's event_links, so one preview reader
-- (lib/linkPreview.ts) writes both.
--
-- REMOVE (D-L4): a food has no soft delete for its link; Remove sets link_url
-- to NULL. The server then empties the other four itself
-- (trg_food_items_zz_link_scrub), whatever the client sent, so a Remove that
-- names only link_url, or a stale write carrying an old title, lands clean
-- and is never refused (a refusal would wedge the food's push). Replace is a
-- removal of the old page too: when the address changes, a title or site name
-- equal to the stored one is emptied, and a write that moves the address but
-- keeps the old date gets the host card (`none`) dated now. The
-- food_items_link_needs_address CHECK backs the trigger up: no title, site,
-- status or date is ever stored without an address, whichever role wrote it
-- and whatever trigger is off.
--
-- WHO READS IT: nothing new. 033's four food_items policies are owner-only
-- (created_by_user_id = auth.uid()) and row-level, so they cover these
-- columns with no change. No Edge Function selects `*` from food_items; every
-- server read names its columns, so no engine, report or AI prompt receives an
-- address (spec §6). No column here reads the `links` flag (T-7: the flag
-- gates the door, PR-08, never the data).
--
-- ACCOUNT DELETION: 033's FK (created_by_user_id -> auth.users ON DELETE
-- CASCADE) removes the account's foods, and their links with them. 106's
-- AFTER DELETE ledger (food_item_retired_ids) records the id and owner only.
-- scripts/probes/food-links-133 asserts no address survives anywhere in
-- public.
--
-- ------------------------------------------------------------
-- Migration Safety Pre-flight
-- ------------------------------------------------------------
--   Destructive y/n:  n. Five nullable columns, two CHECKs every existing row
--                     passes (all five are NULL), one INVOKER trigger.
--   Affected tables:  food_items (every row gains five NULLs).
--   Backfill:         N/A.
--   Rollback plan:
--     DROP TRIGGER IF EXISTS trg_food_items_zz_link_scrub ON public.food_items;
--     DROP FUNCTION IF EXISTS public.food_items_link_scrub();
--     ALTER TABLE public.food_items
--       DROP CONSTRAINT IF EXISTS food_items_link_needs_address,
--       DROP CONSTRAINT IF EXISTS food_items_link_address,
--       DROP COLUMN IF EXISTS link_added_at,
--       DROP COLUMN IF EXISTS link_preview_status,
--       DROP COLUMN IF EXISTS link_site_name,
--       DROP COLUMN IF EXISTS link_title,
--       DROP COLUMN IF EXISTS link_url;
--
-- STATED BLIND SPOTS:
--   · Backups hold a removed address until they age out (BKL-1, spec §7.3).
--   · A superuser can disable the trigger; the CHECK still refuses a title
--     without an address, so the row cannot hold one.
--   · The phone's cache and sync (PR-08) are not here; until then no build
--     writes these columns.
-- ============================================================

ALTER TABLE public.food_items
  ADD COLUMN link_url            TEXT,
  ADD COLUMN link_title          TEXT CHECK (char_length(link_title) <= 200),
  ADD COLUMN link_site_name      TEXT CHECK (char_length(link_site_name) <= 200),
  ADD COLUMN link_preview_status TEXT CHECK (link_preview_status IN ('ok', 'private', 'none', 'pending')),
  ADD COLUMN link_added_at       TIMESTAMPTZ;

-- The one address rule (lib/linkAddress.ts LINK_ADDRESS_PATTERN, verbatim).
ALTER TABLE public.food_items
  ADD CONSTRAINT food_items_link_address CHECK (
    link_url IS NULL OR (
      char_length(link_url) <= 2048
      AND link_url ~ '^[Hh][Tt][Tt][Pp]([Ss])?://[^ \t\r\n/?#@:\\]+(:[0-9]{1,5})?([/?#][^ \t\r\n]*)?$'
    )
  );

-- Belt and braces for the scrub trigger: nothing about a link without one.
ALTER TABLE public.food_items
  ADD CONSTRAINT food_items_link_needs_address CHECK (
    link_url IS NOT NULL
    OR (link_title IS NULL AND link_site_name IS NULL
        AND link_preview_status IS NULL AND link_added_at IS NULL)
  );

COMMENT ON COLUMN public.food_items.link_url IS
  'Links PR-07 (133, CUL-3188): the food''s one web link (T-9), exactly as the owner gave it. The pattern is the one lib/linkAddress.ts applies (criterion 7). NULL when the food has none; clearing it clears the other four link columns (D-L4). Never sent to analytics, logs, crash reports, engines or the vet report.';
COMMENT ON COLUMN public.food_items.link_title IS
  'Links PR-07 (133): the title the adding phone''s preview read from the page, at most 200 characters. Marked "From the page:" wherever shown (T-14, P4). NULL whenever link_url is.';
COMMENT ON COLUMN public.food_items.link_site_name IS
  'Links PR-07 (133): the page''s own site name, at most 200 characters; never shown as the host (T-5). NULL whenever link_url is.';
COMMENT ON COLUMN public.food_items.link_preview_status IS
  'Links PR-07 (133): ok · private · none · pending, as event_links.preview_status (spec §4.1). NULL whenever link_url is.';
COMMENT ON COLUMN public.food_items.link_added_at IS
  'Links PR-07 (133): when the link was added (UTC), reset by the phone on Replace (§7.4). NULL whenever link_url is.';


-- INVOKER: it reads no other row and raises nothing, so it needs no rights
-- beyond the writer's own. `zz` so it runs after every other BEFORE row
-- trigger on food_items (106's guard included) and sees the final NEW.
CREATE OR REPLACE FUNCTION public.food_items_link_scrub()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF NEW.link_url IS NULL THEN
    NEW.link_title          := NULL;
    NEW.link_site_name      := NULL;
    NEW.link_preview_status := NULL;
    NEW.link_added_at       := NULL;
  ELSIF TG_OP = 'UPDATE' AND NEW.link_url IS DISTINCT FROM OLD.link_url THEN
    -- Replace: the old page's title and site leave with its address (D-L4).
    -- A value equal to the stored one came from the old page, or is the same
    -- text again; either way dropping it costs only the host card.
    IF NEW.link_title IS NOT DISTINCT FROM OLD.link_title THEN
      NEW.link_title := NULL;
    END IF;
    IF NEW.link_site_name IS NOT DISTINCT FROM OLD.link_site_name THEN
      NEW.link_site_name := NULL;
    END IF;
    -- A Replace resets the date (§7.4). A write that moved the address but
    -- kept the old date did not carry a preview for the new page: the host
    -- card, dated now.
    IF NEW.link_added_at IS NOT DISTINCT FROM OLD.link_added_at THEN
      NEW.link_preview_status := 'none';
      NEW.link_added_at       := now();
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.food_items_link_scrub() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.food_items_link_scrub() FROM anon;
REVOKE ALL ON FUNCTION public.food_items_link_scrub() FROM authenticated;

COMMENT ON FUNCTION public.food_items_link_scrub() IS
  'CUL-3188 (133), D-L4: BEFORE INSERT OR UPDATE on food_items, last. With link_url NULL, empties link_title, link_site_name, link_preview_status and link_added_at, whatever the client sent. On an UPDATE that changes link_url, empties a title or site name equal to the stored one, and when link_added_at is unchanged sets the status to none and the date to now(). Never refuses. The food_items_link_needs_address CHECK backs up the first rule.';

CREATE TRIGGER trg_food_items_zz_link_scrub
  BEFORE INSERT OR UPDATE ON public.food_items
  FOR EACH ROW EXECUTE FUNCTION public.food_items_link_scrub();
