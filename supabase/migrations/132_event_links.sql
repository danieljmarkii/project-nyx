-- ============================================================
-- Migration 132: event_links, the clips and links an owner attaches to a log
--   (Links PR-01, CUL-3179; spec docs/nyx-links-requirements.md §7.1, §7.3)
-- See: 105_meal_components.sql (the child-of-events shape: the guard, the
--      grants, RLS); 108 / 109 (the stored-row and caller arms); 128 (release,
--      never refuse, a write the server can make safe); 129 (the flag seed);
--      scripts/probes/event-links-132/ (the replay and its attack cases).
-- ============================================================
--
-- WHY
-- ------------------------------------------------------------
-- An owner can attach what a photo can't show to a symptom, an Other or a meal,
-- through two doors (D-V1): a pasted web link (a Drive, Dropbox, iCloud or
-- YouTube address), or a video copied from Photos onto this phone. One table
-- holds both (T-10). A link row holds its address; a phone clip's row is only a
-- marker (T-11) that says a video exists, how long it is, which kind of
-- device holds it, and which install holds it, by an opaque id (C1). The file itself never leaves the phone, and no row ever
-- carries a clip's address.
--
-- An address can be a key to the video, so this table holds only what the owner
-- put there, only for the owner, and lets go of it the moment the owner removes
-- it (D-L4): the server empties the address, title, label and site name
-- itself, whatever the phone sent. Removing the LOG does the same for every link
-- on it (G4), here on the server, so a phone that never synced cannot leave an
-- address behind.
--
-- Nothing reads this table but the app's own screens (spec §6: no engine, AI
-- read, Ask, recap, coverage line or report). Nothing here reads the `links`
-- flag either: the flag gates the doors on the phone, never the data (GAP-16).
--
-- WHAT THIS ADDS
-- ------------------------------------------------------------
--   §1  Table public.event_links, its CHECKs and two indexes.
--   §2  Three BEFORE INSERT OR UPDATE triggers on it, which fire in name order:
--         trg_event_links_guard       who may write it, and to which log
--         trg_event_links_scrub       a removed row holds no address
--         trg_event_links_updated_at  the server's time, on INSERT too (GAP-25)
--       A RENAME THAT PUTS scrub BEFORE guard IS A BUG: the guard can turn a
--       live write into a removal, and only a later scrub empties it. The
--       el_removed_is_empty CHECK still refuses such a row, so it fails loud.
--   §3  One AFTER UPDATE OF deleted_at trigger on public.events (G4).
--   §4  RLS (the pet's owner; no DELETE) and per-column grants.
--   §5  The `links` flag row in app_config, off for everyone.
-- No other table, column, policy or function changes.
--
-- THE ADDRESS PATTERN (spec §3.2; lib/linkAddress.ts, Links PR-03a, CUL-3181)
-- ------------------------------------------------------------
-- LINK_ADDRESS_PATTERN, carried VERBATIM under `~` with the 2,048-character
-- cap; guards/linkAddressPattern.test.ts (PR-03a) fails the build if the two
-- drift. In words: http or https in any case; an authority that is not empty
-- and holds no '@' (no user@ part), no ':' but a numeric port, no backslash, no
-- space, tab, CR or LF; then optionally a path, query or fragment holding no
-- space, tab, CR or LF. A bare host ("drive.google.com/...") is given https://
-- by the phone before it is stored; the database only ever holds the full
-- form. Change the pattern in lib/linkAddress.ts and here together.

-- THE GUARD (public.enforce_event_link_write, the 105 shape)
-- ------------------------------------------------------------
--   UPDATE  id, event_id, pet_id and source are frozen, compared with OLD before
--           anything is read; a changed identity is refused. Nothing is
--           re-judged on an ordinary write, so no stored row can be bricked
--           (C-38).
--   INSERT  For a signed-in caller, NEW.pet_id must be the caller's pet,
--           checked before anything else is read (109's caller arm). Then the
--           log must be that pet's, or this row must already be stored with the
--           same identity: the sync push is INSERT ... ON CONFLICT (id) DO
--           UPDATE, which fires this arm on every push, so without the
--           stored-row arm a log moved to another pet after the first push
--           would brick every later edit (108). Any event type passes: which
--           logs offer the doors is the phone's rule (spec §2.1), and a stored
--           item on a log that changed type stays stored and hidden (GAP-22).
--   Removed stays removed. A write that would bring a removed row back live
--           keeps it removed. RELEASED, never refused (128's answer): Undo
--           writes a NEW row (T-13), so only a stale phone ever sends this, and
--           refusing it would quarantine that phone's push for nothing.
--   A removed log. A live write whose log is removed lands as a removal: the
--           row is kept, removed and empty (team call on CUL-3179, 2026-12-16;
--           not taken, refusing it, which bricks the phone's row on a terminal
--           23514 and keeps nothing safer). This lookup only ever adds a
--           removal and never refuses, so it cannot brick a row, and a
--           removal is never judged against its log: a link's removal always
--           lands, before or after its log's.
--   Posture B-520: SECURITY DEFINER (under INVOKER the lookups are RLS-filtered
--           and a log the caller cannot see would read as absent), search_path
--           pinned, EXECUTE revoked from PUBLIC, anon and authenticated. One
--           RAISE, naming only NEW.* (C-31), one message for every cause, so
--           another account naming a victim's pet and log learns nothing: the
--           caller arm refuses it before either is read.
--
-- WHAT A REFUSED PHONE GETS
-- ------------------------------------------------------------
-- A 23514 with one sentence:
--   'event_links: pet_id % must be the caller''s pet and event_id % that pet''s
--    log; id, event_id, pet_id and source never change'
-- or a 23514 from a CHECK (a bad address, a clip carrying an address). The
-- sync drain (PR-02) settles a refused push by adopting the server's row
-- (spec §7.2).
--
-- BLIND SPOTS, stated (C-38)
-- ------------------------------------------------------------
--   * A log moved to another pet leaves its links' pet_id on the old pet
--     (pet_id is frozen). Both pets are the same owner's (events RLS), so no
--     one else gains a read. Readers scope by the LOG's pet (BKL-3); pet_id
--     serves RLS and the cascade only. Deleting the OLD pet then removes those
--     links with it (the pet_id cascade) though their log lives on: a loss of
--     a link, never an exposure. A new removal sent for such a link from a
--     phone that never pushed it is refused (the log is no longer that pet's),
--     and the server holds nothing for it, so nothing is left behind.
--   * A restored log does not restore its links: removed stays removed. No
--     surface restores a log today (lib/undoLog.ts is a one-way reversal).
--   * A new link and its log's removal, at once: closed for one log, in both
--     orders and through the upsert. The guard's INSERT arm locks the log
--     (FOR SHARE) before it asks whether the log is removed, so one waits for
--     the other (scripts/probes/event-links-132/race.sh). An UPDATE to a live
--     link racing its log's removal is covered by §3's sweep, which waits on
--     that link's row lock and re-checks it. The lock's cost, stated: one
--     request writing links on two or more logs while another removes or edits
--     those logs in the reverse order can deadlock (40P01). One side rolls
--     back whole, nothing is left half written, and the retry lands correctly
--     (removed, if its log is gone). A plain edit of a log also waits for a
--     link insert on it, for that one request.
--   * The address check is a shape, not a destination: a well-formed address
--     to any host is accepted. The shared pattern refuses space, tab, CR and LF
--     but not other control characters, Unicode spaces, invisible formatting
--     characters (U+202E, U+200B) or percent-encoding in the host. The card's
--     real host (T-5) is therefore never read by splitting this string by eye;
--     lib/linkAddress.ts owns how it is read (PR-03a). What a link opens is the host's business
--     (spec §5.4, G10); T-5 shows the real host on the card.
--   * The primary key is frozen, so a stale phone cannot rename a row; an id
--     another account already holds lands on that row's conflict, where RLS
--     refuses the UPDATE (42501) before any trigger reads.
--   * A caller who already knows another account's link id learns that it
--     exists: a plain INSERT under it meets the primary key (23505), an upsert
--     meets RLS (42501), DO NOTHING inserts 0 rows. Ids are random and never
--     shared. Nothing else of the row is returned.
--   * label is the owner's free text, on a clip too, so an owner may type an
--     address into it. "A phone clip never carries an address" is about url,
--     title and site_name; the phone never fills label from a file path (T-15).
--   * The service role has no caller, so the guard's caller arm skips it. Any
--     future server writer takes pet_id from the verified caller, never from a
--     request body (C-27). None exists today: nothing outside this file names
--     event_links.
--   * A removed row keeps kind, preview_status, duration_s and device_kind:
--     none is an address or a name.
--   * holder_id is the same value on every clip one install adds, so it ties
--     an owner's clips to one install. Among clients only the owner reads it
--     (RLS); the service role and operators can too. The server checks only
--     its version-4 shape: that it is random and never derived from a device
--     or account name (T-15) is the phone's promise, proven by the client PR's
--     test, not by this file. It is NULL on every link and every removed row,
--     named only when the row is made and frozen but for clearing (the guard). Deleting the app cannot clear
--     it: a marker can still name an install that is gone, and its card offers
--     Remove (the C1 residual, CUL-3232). Backups keep it until they age out,
--     as they keep a removed address (BKL-1). One id never spans two accounts
--     on one install: it is made per install and account (C7, CUL-3238), a
--     rule the phone keeps and this file cannot see.
--   * Backups hold a removed address until they age out (BKL-1).
--   * A hard DELETE: no role but the cascades holds the verb (§4).
--
-- MIGRATION SAFETY PRE-FLIGHT
-- ------------------------------------------------------------
--   Destructive:  n. A new table, three new functions, four triggers (one on
--                 events), one new app_config row. Nothing dropped, renamed or
--                 altered on an existing column.
--   Backfill:     N/A (a new, empty table).
--   Rollback:     UPDATE app_config SET value = '{"enabled": false, "allowlist": []}'::jsonb
--                   WHERE key = 'links';   -- the flag is off at seed already
--                 then, to remove the schema:
--                   DROP TRIGGER trg_events_links_removal ON public.events;
--                   DROP TABLE public.event_links;        -- drops its triggers
--                   DROP FUNCTION public.remove_links_of_removed_event();
--                   DROP FUNCTION public.event_links_scrub_removed();
--                   DROP FUNCTION public.enforce_event_link_write();
--                   DELETE FROM app_config WHERE key = 'links';
--   Touches:      events (one AFTER trigger, which writes only event_links);
--                 app_config (INSERT only). Check before applying:
--                   SELECT to_regclass('public.event_links');            -- expect NULL
--                   SELECT key FROM app_config WHERE key = 'links';      -- expect 0 rows
-- ============================================================


-- ============================================================
-- §1. The table
-- ============================================================
CREATE TABLE public.event_links (
  id              UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id        UUID         NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  pet_id          UUID         NOT NULL REFERENCES public.pets(id) ON DELETE CASCADE,
  source          TEXT         NOT NULL CHECK (source IN ('link', 'device')),
  url             TEXT,
  title           TEXT         CHECK (char_length(title) <= 200),
  label           TEXT         CHECK (char_length(label) <= 80),
  site_name       TEXT         CHECK (char_length(site_name) <= 200),
  kind            TEXT         CHECK (kind IN ('video', 'page', 'unknown')),
  preview_status  TEXT         CHECK (preview_status IN ('ok', 'private', 'none', 'pending')),
  duration_s      INTEGER      CHECK (duration_s >= 0),
  device_kind     TEXT         CHECK (device_kind IN ('iPhone', 'iPad', 'Android')),
  holder_id       UUID         CHECK (holder_id IS NULL OR substr(holder_id::text, 15, 1) = '4'),
  created_at      TIMESTAMPTZ  NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ  NOT NULL DEFAULT now(),
  deleted_at      TIMESTAMPTZ,

  -- A link: its address is present exactly when the row is live (D-L4, a
  -- biconditional), and is a web address (the one pattern, above).
  CONSTRAINT el_link_address CHECK (
    source <> 'link'
    OR (
      (url IS NOT NULL) = (deleted_at IS NULL)
      AND (url IS NULL OR (
        char_length(url) <= 2048
        AND url ~ '^[Hh][Tt][Tt][Pp]([Ss])?://[^ \t\r\n/?#@:\\]+(:[0-9]{1,5})?([/?#][^ \t\r\n]*)?$'
      ))
    )
  ),
  -- A phone clip never carries an address, a fetched title, a site or a
  -- preview: it was never on the web (T-11).
  CONSTRAINT el_device_has_no_address CHECK (
    source <> 'device'
    OR (url IS NULL AND title IS NULL AND site_name IS NULL AND preview_status IS NULL)
  ),
  -- A link has no length, no holding device and no holding install (C1).
  CONSTRAINT el_link_has_no_device CHECK (
    source <> 'link' OR (duration_s IS NULL AND device_kind IS NULL AND holder_id IS NULL)
  ),
  -- Belt and braces for the scrub trigger: a removed row holds none of the
  -- four, and names no holding install, whichever role wrote it and whatever
  -- trigger is disabled.
  CONSTRAINT el_removed_is_empty CHECK (
    deleted_at IS NULL
    OR (url IS NULL AND title IS NULL AND label IS NULL AND site_name IS NULL AND holder_id IS NULL)
  )
);

COMMENT ON TABLE public.event_links IS
  'Migration 132 (Links PR-01, CUL-3179; spec docs/nyx-links-requirements.md §7): the clips and links an owner attaches to a log, one row per item. source = link holds a web address; source = device is a marker for a video kept on a phone (never an address). Soft-deleted by deleted_at; a removed row holds no url, title, label or site_name (the server empties them, D-L4), and removing the log removes its links (G4). Readers scope by the LOG''s pet; pet_id serves RLS and the cascade only (BKL-3). Read by no engine, AI read, Ask, recap, coverage line or report (spec §6).';
COMMENT ON COLUMN public.event_links.url IS
  'A link''s address, exactly as the owner gave it after https:// is added to a bare host. Present exactly when the row is live; NULL on every phone clip. The pattern is the one lib/linkAddress.ts applies (criterion 7). Never sent to analytics, logs or crash reports.';
COMMENT ON COLUMN public.event_links.title IS
  'The title the adding phone''s preview read from the page, at most 200 characters. Never the card''s name unless it passes the file-name test (T-14).';
COMMENT ON COLUMN public.event_links.label IS
  'The owner''s own name for the item, at most 80 characters, optional and never asked for (D-L5).';
COMMENT ON COLUMN public.event_links.holder_id IS
  'C1 (PM, 2026-12-16; CUL-3232): which install holds a phone clip''s file, as an opaque random version-4 id made once per install and account (C7, CUL-3238), never derived from the device, its name or the account. NULL on every link, and once the holding install''s file goes (that install clears it; the server clears it on removal). Lets a card say "On your other iPhone" only when a live install other than this one is named.';
COMMENT ON COLUMN public.event_links.device_kind IS
  'Which kind of device holds a phone clip: iPhone, iPad or Android. Never the device''s given name, which often holds the owner''s (T-15).';

CREATE INDEX event_links_event_idx ON public.event_links (event_id);
CREATE INDEX event_links_pet_idx   ON public.event_links (pet_id);


-- ============================================================
-- §2. Triggers on event_links
-- ============================================================

CREATE OR REPLACE FUNCTION public.enforce_event_link_write()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  me  uuid := auth.uid();
  ok  boolean;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    -- Frozen identity. Reads nothing to decide, so an unchanged row is never
    -- re-judged against a log that moved.
    ok := NEW.id       IS NOT DISTINCT FROM OLD.id
      AND NEW.event_id IS NOT DISTINCT FROM OLD.event_id
      AND NEW.pet_id   IS NOT DISTINCT FROM OLD.pet_id
      AND NEW.source   IS NOT DISTINCT FROM OLD.source;
    -- Removed stays removed: released, never refused (128).
    IF ok AND OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS NULL THEN
      NEW.deleted_at := OLD.deleted_at;
    END IF;
    -- A holder is named when the row is made, and after that may only stay or
    -- let go, never come back or move (C1): only the holding install clears
    -- it, and a stale phone's whole row must not put back an install whose
    -- file is gone. Released, never refused.
    IF NEW.holder_id IS NOT NULL AND NEW.holder_id IS DISTINCT FROM OLD.holder_id THEN
      NEW.holder_id := OLD.holder_id;
    END IF;
  ELSE
    -- The caller's own pet first (when there is a caller); then that pet's log,
    -- or this row already stored with the same identity (the upsert's INSERT
    -- arm, 108). One EXISTS shape, so a missing log, another pet's log and
    -- another account's pet all land on the same RAISE. Fail closed.
    SELECT EXISTS (
      SELECT 1
        FROM public.pets p
       WHERE p.id = NEW.pet_id
         AND (me IS NULL OR p.user_id = me)
         AND (
           EXISTS (
             SELECT 1 FROM public.events e
              WHERE e.id = NEW.event_id
                AND e.pet_id = p.id
           )
           OR EXISTS (
             SELECT 1 FROM public.event_links el
              WHERE el.id = NEW.id
                AND el.pet_id = NEW.pet_id
                AND el.event_id = NEW.event_id
                AND el.source = NEW.source
           )
         )
    ) INTO ok;
  END IF;

  IF NOT ok THEN
    -- NEW.* only, one message for every cause (C-31). Never the log's pet,
    -- type or time: under DEFINER that is another tenant's data.
    RAISE EXCEPTION
      'event_links: pet_id % must be the caller''s pet and event_id % that pet''s log; id, event_id, pet_id and source never change',
      NEW.pet_id, NEW.event_id
      USING ERRCODE = 'check_violation';
  END IF;

  -- A new row locks its log before it asks whether the log is removed, so a
  -- removal of the log cannot commit between this check and the row's own
  -- commit (rls-privacy-reviewer on 132, B1): the removal waits, and §3's sweep
  -- then sees this row; or this write waits for the removal, and lands removed.
  -- FOR SHARE conflicts with the removal's row lock, not with other new links.
  -- INSERT only: the UPDATE arm already holds this row's lock, and taking the
  -- log's lock after it would invert §3's order (log, then links). Reached only
  -- past the caller arm, so it never waits on another account's log.
  IF TG_OP = 'INSERT' THEN
    PERFORM 1 FROM public.events e WHERE e.id = NEW.event_id FOR SHARE;
  END IF;

  -- A live write to a removed log lands as a removal (G4). Reached only past
  -- the caller arm on INSERT, and only on the caller's own row on UPDATE (RLS
  -- USING ran first), so it tells no one anything they cannot already read.
  -- It only ever adds a removal; it never refuses, so it never bricks a row.
  IF NEW.deleted_at IS NULL AND EXISTS (
    SELECT 1 FROM public.events e
     WHERE e.id = NEW.event_id
       AND e.deleted_at IS NOT NULL
  ) THEN
    NEW.deleted_at := now();
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_event_link_write() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.enforce_event_link_write() FROM anon;
REVOKE ALL ON FUNCTION public.enforce_event_link_write() FROM authenticated;

COMMENT ON FUNCTION public.enforce_event_link_write() IS
  'CUL-3179 (132) / B-520: BEFORE INSERT OR UPDATE on event_links. INSERT: for a signed-in caller NEW.pet_id must be the caller''s pet, then event_id must be that pet''s log or the row already stored with the same identity (108''s upsert arm). UPDATE: id, event_id, pet_id and source are frozen, compared before any read. A removed row stays removed and a live write to a removed log lands removed: both released, never refused (128). SECURITY DEFINER so the lookups are not RLS-filtered; search_path = pg_catalog, pg_temp; EXECUTE revoked from PUBLIC/anon/authenticated. One RAISE naming only NEW.* (C-31).';

CREATE TRIGGER trg_event_links_guard
  BEFORE INSERT OR UPDATE ON public.event_links
  FOR EACH ROW EXECUTE FUNCTION public.enforce_event_link_write();


-- The server empties a removed row itself, whatever the client sent (D-L4).
-- Runs after the guard (name order), so a removal the guard adds is emptied too.
-- Reads nothing; INVOKER is enough.
CREATE OR REPLACE FUNCTION public.event_links_scrub_removed()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF NEW.deleted_at IS NOT NULL THEN
    NEW.url       := NULL;
    NEW.title     := NULL;
    NEW.label     := NULL;
    NEW.site_name := NULL;
    NEW.holder_id := NULL;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.event_links_scrub_removed() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.event_links_scrub_removed() FROM anon;
REVOKE ALL ON FUNCTION public.event_links_scrub_removed() FROM authenticated;

COMMENT ON FUNCTION public.event_links_scrub_removed() IS
  'CUL-3179 (132): BEFORE INSERT OR UPDATE on event_links, after the guard. A row with deleted_at set holds no url, title, label, site_name or holder_id, whatever the client sent (D-L4, C1). The el_removed_is_empty CHECK backs it up.';

CREATE TRIGGER trg_event_links_scrub
  BEFORE INSERT OR UPDATE ON public.event_links
  FOR EACH ROW EXECUTE FUNCTION public.event_links_scrub_removed();

-- The server's time on INSERT as well as UPDATE (GAP-25), so a pull keyed on
-- updated_at never misses a row a phone stamped with a slow clock.
CREATE TRIGGER trg_event_links_updated_at
  BEFORE INSERT OR UPDATE ON public.event_links
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


-- ============================================================
-- §3. Removing a log removes its links (G4)
-- ============================================================
-- When a log's deleted_at goes from NULL to set, every live link on it is
-- removed in the same statement; §2's scrub empties each, and its updated_at
-- moves, so every phone pulls the removal. DEFINER so RLS cannot hide a link
-- from the sweep (a log moved between the owner's pets leaves its links on the
-- old pet; see the blind spots). It writes only event_links rows of NEW.id,
-- returns nothing and raises no message of its own.
CREATE OR REPLACE FUNCTION public.remove_links_of_removed_event()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  UPDATE public.event_links
     SET deleted_at = NEW.deleted_at
   WHERE event_id = NEW.id
     AND deleted_at IS NULL;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.remove_links_of_removed_event() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.remove_links_of_removed_event() FROM anon;
REVOKE ALL ON FUNCTION public.remove_links_of_removed_event() FROM authenticated;

COMMENT ON FUNCTION public.remove_links_of_removed_event() IS
  'CUL-3179 (132), G4: AFTER UPDATE OF deleted_at on events, when it goes from NULL to set. Removes every live event_links row of that log; the scrub trigger empties each. SECURITY DEFINER so RLS cannot hide a row from the sweep; search_path = pg_catalog, pg_temp; EXECUTE revoked from PUBLIC/anon/authenticated. Raises nothing of its own.';

CREATE TRIGGER trg_events_links_removal
  AFTER UPDATE OF deleted_at ON public.events
  FOR EACH ROW
  WHEN (OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL)
  EXECUTE FUNCTION public.remove_links_of_removed_event();


-- ============================================================
-- §4. RLS and grants
-- ============================================================
-- The owner of pet_id, every verb a client holds; default deny for everyone
-- else. No DELETE policy: soft delete only (CLAUDE.md).
ALTER TABLE public.event_links ENABLE ROW LEVEL SECURITY;

CREATE POLICY "event_links_read_own" ON public.event_links
  FOR SELECT TO authenticated
  USING (pet_id IN (SELECT id FROM public.pets WHERE user_id = (SELECT auth.uid())));
CREATE POLICY "event_links_insert_own" ON public.event_links
  FOR INSERT TO authenticated
  WITH CHECK (pet_id IN (SELECT id FROM public.pets WHERE user_id = (SELECT auth.uid())));
CREATE POLICY "event_links_update_own" ON public.event_links
  FOR UPDATE TO authenticated
  USING (pet_id IN (SELECT id FROM public.pets WHERE user_id = (SELECT auth.uid())))
  WITH CHECK (pet_id IN (SELECT id FROM public.pets WHERE user_id = (SELECT auth.uid())));

-- Supabase's default privileges hand anon, authenticated and service_role every
-- verb at CREATE time. Revoke them; give authenticated SELECT, and INSERT /
-- UPDATE on every column but created_at, which is the server's. The sync push
-- is an upsert, which needs both verbs on every column it names; the guard,
-- not the grant, freezes the identity columns. anon holds nothing: the guard's
-- caller arm cannot tell the anon key from the service role (109). service_role
-- keeps SELECT, INSERT and UPDATE and loses DELETE and TRUNCATE: the cascades
-- from pets and events are the only hard delete (they run as the table owner).
--
-- MAINTENANCE WARNING: never GRANT DELETE or TRUNCATE on this table to any role,
-- and never a table-level GRANT INSERT or UPDATE, which would re-cover
-- created_at. Extend the column lists; never re-grant at the table level.
REVOKE ALL ON TABLE public.event_links FROM anon, authenticated;
REVOKE DELETE, TRUNCATE ON TABLE public.event_links FROM service_role;

GRANT SELECT ON TABLE public.event_links TO authenticated;
GRANT INSERT (id, event_id, pet_id, source, url, title, label, site_name, kind, preview_status,
              duration_s, device_kind, holder_id, updated_at, deleted_at)
  ON TABLE public.event_links TO authenticated;
GRANT UPDATE (id, event_id, pet_id, source, url, title, label, site_name, kind, preview_status,
              duration_s, device_kind, holder_id, updated_at, deleted_at)
  ON TABLE public.event_links TO authenticated;


-- ============================================================
-- §5. The flag (T-7)
-- ============================================================
-- One flag for both doors, seeded off for everyone. The PM's account joins by a
-- later, recorded app_config UPDATE, never this seed; ON CONFLICT DO NOTHING so
-- a re-apply never resets a live allowlist (the 111/112/129 discipline).
INSERT INTO app_config (key, value) VALUES
  ('links', '{"enabled": false, "allowlist": []}'::jsonb)
ON CONFLICT (key) DO NOTHING;


-- ============================================================
-- VERIFY (run after apply; read-only)
-- ------------------------------------------------------------
-- 1. The table, empty, RLS on, three policies (no DELETE):
--    SELECT relrowsecurity FROM pg_class WHERE oid = 'public.event_links'::regclass;  -- t
--    SELECT count(*) FROM public.event_links;                                          -- 0
--    SELECT policyname, cmd FROM pg_policies WHERE tablename = 'event_links' ORDER BY 1;
--    -- event_links_insert_own INSERT; event_links_read_own SELECT; event_links_update_own UPDATE
-- 2. Grants: no anon row; authenticated SELECT (plus column INSERT / UPDATE);
--    service_role without DELETE or TRUNCATE:
--    SELECT grantee, privilege_type FROM information_schema.role_table_grants
--     WHERE table_name = 'event_links' AND grantee IN ('anon', 'authenticated', 'service_role')
--     ORDER BY 1, 2;
-- 3. Four triggers bound and enabled:
--    SELECT tgrelid::regclass, tgname, tgenabled FROM pg_trigger
--     WHERE tgname LIKE 'trg_event%links%' AND NOT tgisinternal ORDER BY 2;
--    -- trg_event_links_guard, trg_event_links_scrub, trg_event_links_updated_at,
--    -- trg_events_links_removal; all 'O'
-- 4. The flag is off:
--    SELECT value FROM app_config WHERE key = 'links';   -- {"enabled": false, "allowlist": []}
-- 5. No function here is callable by a client:
--    SELECT p.proname, has_function_privilege('authenticated', p.oid, 'EXECUTE')
--      FROM pg_proc p
--     WHERE p.proname IN ('enforce_event_link_write', 'event_links_scrub_removed',
--                         'remove_links_of_removed_event');
--    -- every row f
-- ============================================================
