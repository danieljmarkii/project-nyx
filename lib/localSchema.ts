import { SYNC_QUEUES } from './syncQueue';

// The base local SQLite schema (B-054 local-first mirror). Extracted from
// lib/db.ts as a string constant for the same reason MEDICATION_SCHEMA_SQL
// (lib/medications.ts) and DIET_TRIAL_SCHEMA_SQL (lib/dietTrialMirror.ts) are:
// so a unit test can run THIS EXACT DDL against an in-memory node:sqlite instead
// of re-typing an approximation of it.
//
// B-424 is what forced the extraction. The sign-out wipe (LOCAL_WIPE_TABLES,
// lib/hydration.ts) is what stops a shared or borrowed device leaking the prior
// account's health record, and it fails OPEN by construction: a local table
// absent from that list is silently never wiped. Its guard test used to compare
// the constant against a HARDCODED list, so a new mirror table nobody added to
// either place left the test green — the guard could not catch the one thing it
// exists to catch. With the DDL importable, the test builds a real database from
// every schema source and derives the expected set from `sqlite_master`, so
// adding a table is now what breaks the build.
//
// Consequence for anyone adding a local table: put its DDL in one of the schema
// constants (here, MEDICATION_SCHEMA_SQL, or DIET_TRIAL_SCHEMA_SQL), never as a
// bare inline execAsync elsewhere — an inline CREATE TABLE is invisible to the
// wipe guard, and hydration.test.ts's schema-source scan will fail if you try.
//
// Contains the PRAGMA-free DDL only; the connection PRAGMAs stay in initDb.
export const BASE_SCHEMA_SQL = `
    CREATE TABLE IF NOT EXISTS events (
      id            TEXT PRIMARY KEY,
      pet_id        TEXT NOT NULL,
      event_type    TEXT NOT NULL,
      occurred_at   TEXT NOT NULL,
      severity      INTEGER,
      notes         TEXT,
      source        TEXT NOT NULL DEFAULT 'manual',
      deleted_at    TEXT,
      created_at    TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at    TEXT NOT NULL DEFAULT (datetime('now')),
      synced        INTEGER NOT NULL DEFAULT 0,
      -- B-398 quarantine pair. sync_attempts counts SERVER REFUSALS only (never a
      -- network failure — see lib/syncQueue.ts classifySyncFailure); sync_error is
      -- non-NULL once we have given up, which drops the row out of the push queue
      -- while leaving it on the device and honestly synced = 0.
      sync_attempts INTEGER NOT NULL DEFAULT 0,
      sync_error    TEXT
    );

    CREATE TABLE IF NOT EXISTS meals (
      id              TEXT PRIMARY KEY,
      event_id        TEXT NOT NULL UNIQUE REFERENCES events(id) ON DELETE CASCADE,
      pet_id          TEXT NOT NULL,
      food_item_id    TEXT,
      quantity        TEXT NOT NULL DEFAULT 'unknown',
      is_full_portion INTEGER,
      notes           TEXT,
      created_at      TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at      TEXT NOT NULL DEFAULT (datetime('now')),
      synced          INTEGER NOT NULL DEFAULT 0,
      sync_attempts   INTEGER NOT NULL DEFAULT 0,
      sync_error      TEXT
    );

    CREATE TABLE IF NOT EXISTS weight_checks (
      id            TEXT PRIMARY KEY,
      event_id      TEXT NOT NULL UNIQUE REFERENCES events(id) ON DELETE CASCADE,
      pet_id        TEXT NOT NULL,
      weight_kg     REAL NOT NULL,
      notes         TEXT,
      -- Migration 081 (EN-8, CUL-1412): where the reading was taken and how that was
      -- decided. The defaults are the server's (the W2 backfill), so a device's rows
      -- and the server's agree without a pull; insertWeightCheck writes both
      -- explicitly. No CHECK, as elsewhere in this mirror: the server's is the authority.
      source        TEXT NOT NULL DEFAULT 'home_scale',
      source_basis  TEXT NOT NULL DEFAULT 'legacy',
      created_at    TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at    TEXT NOT NULL DEFAULT (datetime('now')),
      synced        INTEGER NOT NULL DEFAULT 0,
      sync_attempts INTEGER NOT NULL DEFAULT 0,
      sync_error    TEXT
    );

    CREATE TABLE IF NOT EXISTS looks (
      -- Noticed's local mirror (CUL-868 / N-2; migration 064 is the server side).
      -- The 1:1 child of a check_in event, exactly as weight_checks is the child of
      -- a weight_check — so it inherits the parent's soft delete and there is NO
      -- deleted_at here: every read joins events and drops deleted_at IS NOT NULL
      -- (spec §9 rule 2). Same reason it is in LOCAL_WIPE_TABLES *before* events.
      id            TEXT PRIMARY KEY,
      event_id      TEXT NOT NULL UNIQUE REFERENCES events(id) ON DELETE CASCADE,
      pet_id        TEXT NOT NULL,
      -- 'observed' (carries words) | 'nothing_unusual' (the observed-absence day, L-6).
      -- No CHECK locally, as elsewhere in this mirror: the server's CHECK is the
      -- authority and a local CHECK would only turn a server-legal row into a
      -- hydration failure on an older build.
      outcome       TEXT NOT NULL,
      -- The owner's LOCAL day at write, 'YYYY-MM-DD' (the server column is DATE).
      -- EVERY surface counts THIS key, never a re-derivation from occurred_at — the
      -- client and the report bucket days on two clocks otherwise (T-19).
      local_day     TEXT NOT NULL,
      -- The word keys as a JSON-array string: SQLite has no array type, and this is
      -- the food_items_cache.proteins precedent (B-351). Encode/decode ONLY via
      -- wordsToLocalText / wordsFromLocalText (lib/lookWordsCodec.ts), so the one
      -- place that knows the encoding is the one place that reads it. A leaf module
      -- rather than lib/looks.ts, because the write path AND lib/sync.ts both need
      -- the codec and looks.ts imports sync.ts.
      words         TEXT NOT NULL DEFAULT '[]',
      vocab_version INTEGER NOT NULL DEFAULT 1,
      -- The note after the save (T-22). Lives HERE and never on events.notes, which
      -- Ask's recall fetch reads with no type filter and which the server CHECK
      -- events_check_in_notes_null holds NULL for a check_in.
      notes         TEXT,
      created_at    TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at    TEXT NOT NULL DEFAULT (datetime('now')),
      synced        INTEGER NOT NULL DEFAULT 0,
      sync_attempts INTEGER NOT NULL DEFAULT 0,
      sync_error    TEXT
    );

    CREATE TABLE IF NOT EXISTS intake_checks (
      -- EN-5's local mirror (Engines v3 PR-30q, CUL-1724; migration 097 is the server
      -- side): the owner's answer to the one question under a vomit read. Its own fact
      -- about ONE vomit, never a meal row. Mutable (Change edits the row) and soft-deleted
      -- by deleted_at; a deleted VOMIT is read through events.deleted_at, so every reader
      -- joins events. No uniqueness on event_id, as on the server (two devices may answer
      -- offline): the newest live row per (event, form) by answered_at, then id, wins.
      -- No free text: form and answer are fixed sets the server CHECKs; no local CHECK,
      -- as elsewhere in this mirror. No local FK (the vet_calls reasoning): the drain holds
      -- a row until its vomit has landed (parentLandedSql), because 097's guard answers an
      -- unseen parent with a TERMINAL 23514, and every reader joins events. In
      -- LOCAL_WIPE_TABLES before events.
      id            TEXT PRIMARY KEY,
      pet_id        TEXT NOT NULL,
      event_id      TEXT NOT NULL,
      since         TEXT NOT NULL,
      form          TEXT NOT NULL,
      answer        TEXT NOT NULL,
      answered_at   TEXT NOT NULL,
      created_at    TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at    TEXT NOT NULL DEFAULT (datetime('now')),
      deleted_at    TEXT,
      synced        INTEGER NOT NULL DEFAULT 0,
      sync_attempts INTEGER NOT NULL DEFAULT 0,
      sync_error    TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_intake_checks_event ON intake_checks(event_id, answered_at);

    CREATE TABLE IF NOT EXISTS meal_components (
      -- Mixed meals row 2 (CUL-2051; migration 105 is the server side): the foods in one
      -- mixed bowl, one row per food, under ONE meal event. Written only by
      -- the one meal-components writer (lib/mealComponents.ts) and read only through
      -- lib/mealComposition.ts, whose generation rule decides which rows are the bowl.
      -- Mutable only by a tombstone (deleted_at): an edit is a new generation of rows.
      -- No uniqueness on (event_id, position), as on the server. No local FK (the
      -- intake_checks reasoning): the meals drain holds a row until its event and its
      -- meal row have landed, because 105's guard answers an unseen parent with a
      -- TERMINAL 23514, and every reader joins events. No local CHECK, as elsewhere in
      -- this mirror. In LOCAL_WIPE_TABLES before meals.
      id            TEXT PRIMARY KEY,
      pet_id        TEXT NOT NULL,
      event_id      TEXT NOT NULL,
      position      INTEGER NOT NULL,
      food_item_id  TEXT,
      food_label    TEXT NOT NULL,
      share         REAL,
      share_source  TEXT NOT NULL,
      amount_value  REAL,
      amount_unit   TEXT,
      created_at    TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at    TEXT NOT NULL DEFAULT (datetime('now')),
      deleted_at    TEXT,
      synced        INTEGER NOT NULL DEFAULT 0,
      sync_attempts INTEGER NOT NULL DEFAULT 0,
      sync_error    TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_meal_components_event ON meal_components(event_id, position);
    CREATE INDEX IF NOT EXISTS idx_meal_components_unsynced
      ON meal_components(synced)
      WHERE synced = 0;

    CREATE TABLE IF NOT EXISTS event_links (
      -- Links PR-02 (CUL-3180; migration 132 is the server side): the clips and links an
      -- owner attaches to a log, one row per item. source 'link' holds a web address;
      -- source 'device' is a MARKER for a video kept on a phone (T-11): its file never
      -- leaves the phone, and no row ever carries its address.
      -- Mutable (a title arrives after the add, a name is typed, a removal) and
      -- soft-deleted by deleted_at. A removed row holds no url, title, label, site_name
      -- or holder_id (D-L4): the removing writer empties them at the tap (T-13) and the
      -- server empties them again whatever arrives.
      -- local_uri and thumb_local_uri are THIS PHONE'S file paths for a clip it holds
      -- (PR-13). Never pushed, never pulled: the push payload names its columns.
      -- No local FK (the intake_checks reasoning): the drain holds a row until its log has
      -- landed (parentLandedSql), because 132's guard answers an unseen log with a
      -- TERMINAL 23514. Every reader goes through lib/liveClips.ts, which joins events.
      -- No local CHECK, as elsewhere in this mirror. In LOCAL_WIPE_TABLES before events.
      id              TEXT PRIMARY KEY,
      event_id        TEXT NOT NULL,
      pet_id          TEXT NOT NULL,
      source          TEXT NOT NULL,
      url             TEXT,
      title           TEXT,
      label           TEXT,
      site_name       TEXT,
      kind            TEXT,
      preview_status  TEXT,
      duration_s      INTEGER,
      device_kind     TEXT,
      holder_id       TEXT,
      local_uri       TEXT,
      thumb_local_uri TEXT,
      created_at      TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at      TEXT NOT NULL DEFAULT (datetime('now')),
      deleted_at      TEXT,
      synced          INTEGER NOT NULL DEFAULT 0,
      sync_attempts   INTEGER NOT NULL DEFAULT 0,
      sync_error      TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_event_links_event ON event_links(event_id, created_at);

    CREATE TABLE IF NOT EXISTS food_items_cache (
      id              TEXT PRIMARY KEY,
      brand           TEXT NOT NULL,
      product_name    TEXT NOT NULL,
      format          TEXT NOT NULL,
      primary_protein TEXT,
      is_novel_protein INTEGER NOT NULL DEFAULT 0,
      is_grain_free   INTEGER NOT NULL DEFAULT 0,
      is_prescription INTEGER NOT NULL DEFAULT 0,
      last_used_at    TEXT,
      -- B-005: mirrors food_items.archived_at (server). When non-null the food is
      -- archived — filtered out of picker/library reads ONLY, never history/
      -- analytics/report joins. Per-user by construction (row is account-scoped).
      archived_at     TEXT,
      -- B-351: mirrors food_items.proteins (migration 039) — the prominence-
      -- ordered canonical protein keys, stored as a JSON-array string (SQLite has
      -- no array type). Encode/decode ONLY via proteinsToCacheText /
      -- proteinsFromCacheText (lib/protein.ts). NULL = not yet hydrated; '[]' =
      -- known protein-less.
      proteins        TEXT,
      -- B-351 slice 4 (D10 / B-413): the two arms of the protein-set completeness
      -- gate. The proteins column alone cannot distinguish "the panel was read and this
      -- food really is single-protein" from "nobody read the panel" — so every
      -- surface that renders the set needs the provenance alongside it, and the
      -- gate must be the SAME one generate-report uses (proteinSetCompleteness
      -- in lib/protein.ts). ingredients_notes mirrors the verbatim panel;
      -- ai_extraction_confidence mirrors the jsonb column as its raw JSON text.
      -- Both NULL on a manual/legacy row, which the gate reads as "not captured".
      ingredients_notes         TEXT,
      ai_extraction_confidence  TEXT,
      cached_at       TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_events_pet_time
      ON events(pet_id, occurred_at DESC)
      WHERE deleted_at IS NULL;

    CREATE INDEX IF NOT EXISTS idx_events_unsynced
      ON events(synced)
      WHERE synced = 0;

    CREATE TABLE IF NOT EXISTS event_attachments (
      id            TEXT PRIMARY KEY,
      event_id      TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      pet_id        TEXT NOT NULL,
      local_uri     TEXT NOT NULL,
      storage_path  TEXT NOT NULL,
      mime_type     TEXT NOT NULL DEFAULT 'image/jpeg',
      taken_at      TEXT,
      sort_order    INTEGER NOT NULL DEFAULT 0,
      synced        INTEGER NOT NULL DEFAULT 0,
      sync_attempts INTEGER NOT NULL DEFAULT 0,
      sync_error    TEXT,
      created_at    TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- CUL-2704: a food capture's photo whose upload failed (offline), queued so it
    -- uploads on its own later. One row per photo; slot is front / ingredients /
    -- barcode. Local only, no server mirror: the drain uploads the object, then adds
    -- its path to food_items.photo_paths, then marks the row synced. Insert-only (no
    -- updated_at): written once at save, never edited in place. owner_user_id is the
    -- account that took it, since a food path ({foodId}/…) carries no account prefix.
    -- local_uri names the copy in the app's own attachments directory, which is what
    -- puts the file under the sign-out wipe (clearLocalData walks every local_uri).
    CREATE TABLE IF NOT EXISTS food_photo_uploads (
      id             TEXT PRIMARY KEY,
      food_item_id   TEXT NOT NULL,
      slot           TEXT NOT NULL,
      owner_user_id  TEXT NOT NULL,
      local_uri      TEXT NOT NULL,
      storage_path   TEXT NOT NULL,
      created_at     TEXT NOT NULL DEFAULT (datetime('now')),
      synced         INTEGER NOT NULL DEFAULT 0,
      sync_attempts  INTEGER NOT NULL DEFAULT 0,
      sync_error     TEXT
    );

    CREATE TABLE IF NOT EXISTS event_ai_verdicts (
      -- The per-incident read's copy on the phone (History v2 §5.3, HV-5 / CUL-1162), so
      -- "Worth a call" never waits on the network. FOUR columns of the server's analysis
      -- row plus its three read stamps (below), and nothing else: never the read's words
      -- (no surface that reads this shows any) and never the hide stamp (Hide never
      -- touches the rose). lib/readCopy.test.ts pins this column set against the real
      -- DDL. Written ONLY by lib/readCopy.ts (the
      -- sync pull, and a read landing on this device); read only through it; wiped at
      -- sign-out with the rest of the account's record (LOCAL_WIPE_TABLES).
      --
      -- No local FK to events, on purpose (the vet_documents precedent): a verdict can
      -- land before its event does (the events step failed this cycle), and an FK would
      -- turn that ordinary transient into a verdict dropped on the floor, which here is a
      -- missing rose. Every reader asks by an event id it already holds. No synced
      -- column: the copy is server-owned and never pushed.
      event_id        TEXT PRIMARY KEY,
      status          TEXT NOT NULL,
      recommendation  TEXT,
      -- The server's updated_at, verbatim: the pull's watermark and the last write wins key.
      updated_at      TEXT NOT NULL,
      -- Engines v3 PR-12 (CUL-1267, migration 075): the three READ stamps, mirrored so the
      -- phone can tell whether the verdict above speaks for the photo it shows
      -- (lib/readCopy.ts, photoSetStale). Never the payload stamps (model_id, prompt_hash):
      -- they describe the model's raw output, which the phone never holds. All three NULL
      -- on a read written before the stamps existed; engine_flags is the server's text[]
      -- as a JSON array, so NULL (pre-stamp) and '[]' (every key off) stay apart. Declared
      -- here AND in COLUMN_UPGRADES, the vet_visits.deleted_at precedent.
      photo_set_key   TEXT,
      rule_version    TEXT,
      engine_flags    TEXT,
      -- EN-3 (CUL-1133, migration 079): the read's tier beside the verdict, mirrored so
      -- History, the month and the gallery speak the tier through the one word map
      -- (lib/incidentTierWords.ts) without waiting on the network. NULL on every read
      -- written before the Engines v3 key; declared here AND in COLUMN_UPGRADES.
      tier            TEXT,
      -- CUL-2678: the read's REASONS, so a list chip picks the record's reason-keyed words
      -- (lib/incidentAskWords.ts) and never guesses from the tier. The two flag arrays are
      -- the server's text[] as JSON text; the server holds them NOT NULL DEFAULT '{}', so a
      -- local NULL means only "pulled before this build", which the resolver reads as not
      -- supplied (the floor for a call today, today's words for an earlier-rule call).
      -- Enum-shaped signs only, never the read's words. Declared here AND in COLUMN_UPGRADES.
      contextual_flags          TEXT,
      visual_flags              TEXT,
      blood_present             TEXT,
      stool_blood_present       TEXT,
      foreign_material_present  TEXT
    );

    CREATE TABLE IF NOT EXISTS vet_visits (
      id              TEXT PRIMARY KEY,
      pet_id          TEXT NOT NULL,
      visited_at      TEXT NOT NULL,
      clinic_name     TEXT,
      vet_name        TEXT,
      reason          TEXT,
      notes           TEXT,
      next_visit_at   TEXT,
      -- CUL-899 VV-1 / migration 066 — the soft-delete column, shipped ahead of its
      -- control (VV-6, gated on CUL-19). Hydration CARRIES it (a tombstone is a
      -- change that has to travel between devices); the READERS filter on it.
      -- Declared here AND in COLUMN_UPGRADES: the upgrade path reaches a device that
      -- already ran an earlier build, this reaches a fresh one and anything building
      -- from the DDL constants — the source_filename precedent (migration 048).
      deleted_at      TEXT,
      -- CUL-2765 Vet contacts PR-03 / migration 122 — how the owner heard from the vet.
      -- Only 'in_clinic' is an exam: every reader that means "an exam happened" filters
      -- to it (guards/visitReaders.test.ts holds every read to a declared class).
      -- contacted_at is the optional time of a remote contact, a UTC instant (C-10);
      -- NULL = day only. Declared here AND in COLUMN_UPGRADES.
      -- channel is NULLABLE with NO DEFAULT on purpose (the adversarial pass on CUL-2765): NULL
      -- means "this phone never learned it", a row an older build stored without the column.
      -- A default of 'in_clinic' would be a CLAIM the phone cannot make, and its push would
      -- stamp a phone contact as an exam on the server. Every writer names the channel
      -- (logVetVisit, logVisitFromAppointment, hydrate); the exam readers skip NULL (the window
      -- falls back, never shortens); the push omits a NULL channel so the server keeps its own.
      channel         TEXT,
      contacted_at    TEXT,
      created_at      TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at      TEXT NOT NULL DEFAULT (datetime('now')),
      synced          INTEGER NOT NULL DEFAULT 0,
      sync_attempts   INTEGER NOT NULL DEFAULT 0,
      sync_error      TEXT,
      -- CUL-2843 (PM ruling A): did THIS phone change the channel (with its time) or the delete
      -- since its last landed push? LOCAL-ONLY: never pushed, never pulled. The push sends those
      -- columns only when set, so a second phone's stale whole-row save of notes can no longer
      -- undo a correction to a call or a delete; every other column stays whole-row LWW. Set by
      -- VET_VISIT_DIRTY_TRIGGERS_SQL (lib/db.ts, the write layer: this module is in Home's import
      -- closure), never by a writer, so the visit delete (CUL-2826) is covered the day it lands.
      -- Cleared once the version that carried it lands (drainVetVisitsQueue), and zeroed by
      -- hydrate, whose row is the server's. Declared here AND in COLUMN_UPGRADES.
      channel_dirty   INTEGER NOT NULL DEFAULT 0,
      deleted_dirty   INTEGER NOT NULL DEFAULT 0,
      -- CUL-2944: the same flag for the recheck (next_visit_at). Without it every push carried
      -- this phone's copy of the recheck, so a notes edit on a phone that had not caught up undid
      -- another phone's clear or newer date. Set by VET_VISIT_RECHECK_TRIGGERS_SQL (lib/db.ts).
      recheck_dirty   INTEGER NOT NULL DEFAULT 0,
      -- CUL-2978: the same flag for the visit's other columns, one bit per column (notes 1,
      -- clinic_name 2, vet_name 4, reason 8, visited_at 16, questions 32; lib/visitFieldFlags.ts VISIT_FIELD).
      -- Without it every push carried this phone's whole copy, so a notes edit on a phone that
      -- had not caught up undid another phone's newer clinic, reason, date or questions. Set by
      -- VET_VISIT_FIELDS_TRIGGERS_SQL (lib/db.ts). Declared here AND in COLUMN_UPGRADES.
      fields_dirty    INTEGER NOT NULL DEFAULT 0,
      -- CUL-2931 / migration 124 — the questions of a visit logged with NO booking, as JSON
      -- TEXT in vet_appointments.questions' shape (a booked visit keeps them on its booking;
      -- lib/visitQuestions.ts picks the home). NULL means "this phone holds none", which is
      -- also what a row an older build pulled reads, so the push never sends a NULL (it would
      -- erase the server's list); an emptied list is stored as '[]'. Declared here AND in
      -- COLUMN_UPGRADES.
      questions       TEXT
    );

    CREATE TABLE IF NOT EXISTS vet_visit_attachments (
      id              TEXT PRIMARY KEY,
      vet_visit_id    TEXT NOT NULL REFERENCES vet_visits(id) ON DELETE CASCADE,
      pet_id          TEXT NOT NULL,
      local_uri       TEXT NOT NULL,
      storage_path    TEXT NOT NULL,
      mime_type       TEXT NOT NULL DEFAULT 'image/jpeg',
      taken_at        TEXT,
      sort_order      INTEGER NOT NULL DEFAULT 0,
      synced          INTEGER NOT NULL DEFAULT 0,
      sync_attempts   INTEGER NOT NULL DEFAULT 0,
      sync_error      TEXT,
      created_at      TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- vet_documents — the Vet Files library (B-478 VF-1). Mirrors
    -- supabase/migrations/044_vet_documents.sql.
    --
    -- Distinct from vet_visit_attachments above, which is a per-visit photo attach
    -- with a NOT NULL visit FK and no metadata. This is the owner's document
    -- library: lab PDFs, vaccination certificates, discharge summaries, clinic
    -- correspondence — most of which are attached to NO visit at all.
    --
    -- An LWW table, not insert-only: it carries updated_at and deleted_at because a
    -- rename or a soft delete on one device has to be able to reach another. (An
    -- insert-only sync contract is "never overwrite an existing local row", which
    -- would make a delete unable to travel — the 040 argument.)
    --
    -- NO local FK is declared on vet_visit_id, deliberately: hydration pulls
    -- vet_visits before vet_documents but a document can legitimately reference a
    -- visit this device has not pulled yet (a mid-cycle failure on the visits step
    -- skips it and the next trigger retries), and a local FK would turn that
    -- ordinary transient into a hard insert failure. The same-pet integrity of the
    -- link is enforced server-side by enforce_vet_document_pet_scope(), which is
    -- where it belongs — the client mirror is not a security boundary.
    --
    -- local_uri is LOCAL-ONLY and follows the event_attachments convention: the
    -- durable on-device path for a capture from this phone, and '' for a hydrated
    -- row whose bytes live only in Storage. It is never pushed and never
    -- overwritten by hydration.
    CREATE TABLE IF NOT EXISTS vet_documents (
      id                TEXT PRIMARY KEY,
      pet_id            TEXT NOT NULL,
      vet_visit_id      TEXT,
      document_group_id TEXT NOT NULL,
      kind              TEXT NOT NULL DEFAULT 'other',
      -- NULL = never named by the owner, which is the expected steady state (D11).
      -- The default title is rendered, never stored.
      title             TEXT,
      document_date     TEXT,
      notes             TEXT,
      source            TEXT NOT NULL,
      -- B-546 — the filename the document arrived with (Files/PDF picks only).
      -- Provenance, never identity: it renders as a secondary line beside an
      -- untitled row, so the title column stays NULL and the Name pill survives.
      -- Mirrors migration 047. Existing installs get it via the ALTER in
      -- lib/db.ts — CREATE TABLE IF NOT EXISTS will not add a column to a device
      -- that already ran the VF-1 DDL.
      source_filename   TEXT,
      local_uri         TEXT NOT NULL DEFAULT '',
      storage_path      TEXT NOT NULL,
      mime_type         TEXT NOT NULL,
      file_size_bytes   INTEGER,
      page_index        INTEGER NOT NULL DEFAULT 0,
      deleted_at        TEXT,
      created_at        TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at        TEXT NOT NULL DEFAULT (datetime('now')),
      synced            INTEGER NOT NULL DEFAULT 0,
      sync_attempts     INTEGER NOT NULL DEFAULT 0,
      sync_error        TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_vet_documents_unsynced
      ON vet_documents(synced)
      WHERE synced = 0;

    -- The library read (§4.1 reverse-chron, soft-deleted rows hidden).
    CREATE INDEX IF NOT EXISTS idx_vet_documents_pet
      ON vet_documents(pet_id, document_date DESC, created_at DESC)
      WHERE deleted_at IS NULL;

    -- The detail-view page fetch (§4.4 swipeable stack).
    CREATE INDEX IF NOT EXISTS idx_vet_documents_group
      ON vet_documents(document_group_id, page_index);

    -- vet_appointments — the BOOKED, not-yet-happened visit (CUL-899 VV-1).
    -- Mirrors supabase/migrations/066_vet_appointments.sql.
    --
    -- A SEPARATE TABLE FROM vet_visits, AND THAT IS THE WHOLE POINT (G3). Every
    -- reader of vet_visits — here and server-side — means "a visit that
    -- happened", and some say so only by being unbounded: vetDocumentDetail's link
    -- picker is reverse-chron with no upper bound, as the rundown's MAX(visited_at)
    -- was until it took the shared bound (CUL-1127). A booking stored in that table
    -- would become "your last visit" and silently move the rundown's whole
    -- what-changed-since window. Two tables makes that unwritable rather than
    -- something four readers each have to remember to filter.
    --
    -- An LWW table (updated_at + deleted_at), like vet_documents and unlike the two
    -- attachment tables: an owner edits a booking (re-times it, cancels it, types
    -- into notes_draft) and every one of those has to reach her other device.
    --
    -- NO local FK on vet_visit_id, deliberately — the vet_documents precedent, for
    -- the same reason: hydration pulls vet_visits before appointments, but an
    -- appointment can legitimately name a visit this device has not pulled yet (a
    -- mid-cycle failure on the visits step skips it and the next trigger retries),
    -- and a local FK would turn that ordinary transient into a hard insert failure.
    -- The link's same-pet integrity is enforced server-side by
    -- enforce_vet_visit_link_same_pet(); the client mirror is not a security boundary.
    --
    -- questions is TEXT here, not a JSON type: SQLite has no JSONB, the column is
    -- read and written whole, and storing the JSON text keeps the local and server
    -- columns congruent for the push (which sends it straight through).
    CREATE TABLE IF NOT EXISTS vet_appointments (
      id            TEXT PRIMARY KEY,
      pet_id        TEXT NOT NULL,
      scheduled_at  TEXT NOT NULL,
      clinic_name   TEXT,
      vet_name      TEXT,
      reason        TEXT,
      questions     TEXT,
      notes_draft   TEXT,
      vet_visit_id  TEXT,
      cancelled_at  TEXT,
      deleted_at    TEXT,
      created_at    TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at    TEXT NOT NULL DEFAULT (datetime('now')),
      synced        INTEGER NOT NULL DEFAULT 0,
      sync_attempts INTEGER NOT NULL DEFAULT 0,
      sync_error    TEXT,
      -- LOCAL ONLY, never pushed or pulled (CUL-2940). A booking moved to another pet is a
      -- new row plus a tombstone on the old one; this names the old one on the new row, on
      -- the phone that made the move, so that phone can take the new row back when the
      -- server refuses the tombstone (settleRefusedBookings, lib/sync.ts).
      moved_from_id TEXT,
      -- LOCAL ONLY, never pushed or pulled (CUL-2826). The visit this booking was released
      -- from when that visit was deleted. Migration 125 refuses a booking's unlink while its
      -- visit is live on the server, so the booking's push waits until that visit's tombstone
      -- has landed (visitReleasedSql, lib/syncQueue.ts).
      released_from_visit_id TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_vet_appointments_unsynced
      ON vet_appointments(synced)
      WHERE synced = 0;

    -- The Next/Past reads VV-2 ships. Soft-deleted rows excluded here (unlike the
    -- server index, which must also serve the pets cascade) — locally there is no
    -- cascade to serve, so the list read is the only consumer.
    CREATE INDEX IF NOT EXISTS idx_vet_appointments_pet
      ON vet_appointments(pet_id, scheduled_at DESC)
      WHERE deleted_at IS NULL;

    -- care_acknowledgements — the owner's "my vet knows" facts, one sign per row
    -- (Engines v3 PR-35, CUL-1418; docs/nyx-care-state-requirements.md §3.2, §8.1).
    -- Mirrors supabase/migrations/082_care_record.sql, minus nothing the push needs.
    --
    -- INSERT-ONLY, like the two attachment tables: the server table is append-only by
    -- RLS (no UPDATE grant), and an Undo is a NEW row whose retracts names the old
    -- one. So there is no updated_at here, and none is needed to guard the push
    -- (CUL-691): a row that cannot change cannot change under its push.
    --
    -- The local copy exists for the queue (local-first, mock 3e) and nothing reads it
    -- to decide a state: the care state is the server's, so a phone never quiets a
    -- card on its own (§3.3). No local FK on any link (the vet_documents precedent):
    -- the drain holds a row until its parents have landed, which is the real order
    -- that matters, because 082's same-pet guard answers a missing parent with a
    -- TERMINAL 23514 before the FK can answer 23503.
    CREATE TABLE IF NOT EXISTS care_acknowledgements (
      id            TEXT PRIMARY KEY,
      pet_id        TEXT NOT NULL,
      symptom_type  TEXT NOT NULL,
      source        TEXT NOT NULL,
      anchor_on     TEXT NOT NULL,
      vet_visit_id  TEXT,
      diet_trial_id TEXT,
      medication_id TEXT,
      retracts      TEXT,
      created_at    TEXT NOT NULL DEFAULT (datetime('now')),
      synced        INTEGER NOT NULL DEFAULT 0,
      sync_attempts INTEGER NOT NULL DEFAULT 0,
      sync_error    TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_care_acknowledgements_unsynced
      ON care_acknowledgements(synced)
      WHERE synced = 0;

    -- vet_calls + vet_call_follow_ups — "I've called" on an escalation, its note, and the
    -- ledger behind "What did the vet say?" (Engines v3 PR-36, CUL-1419;
    -- docs/nyx-care-state-requirements.md §6.3, §6.4, §8.2, §8.3). Mirrors
    -- supabase/migrations/082_care_record.sql.
    --
    -- INSERT-ONLY, like care_acknowledgements: the server tables are append-only by RLS, so
    -- an edited note or an Undo is a NEW row naming the call in supersedes, and an answer is
    -- a new ledger row. No updated_at, for the same reason (CUL-691).
    --
    -- UNLIKE care_acknowledgements, these ARE READ on the phone: the call record is listed
    -- in Vet visits and History, and the follow-up is asked here. They are PULLED too, so a
    -- call made on one phone is listed on the other and an answer given on either is never
    -- asked again (§6.3, "answered once, across phones"). The note is the owner's own words
    -- and no model reads it; it lives on her phone and in her row, nowhere else.
    --
    -- No local FK (the care_acknowledgements reasoning): the drains hold a row until its
    -- event and its call have landed, because 082's guard answers an unseen parent with a
    -- TERMINAL 23514.
    CREATE TABLE IF NOT EXISTS vet_calls (
      id            TEXT PRIMARY KEY,
      pet_id        TEXT NOT NULL,
      called_on     TEXT NOT NULL,
      event_id      TEXT NOT NULL,
      note          TEXT,
      supersedes    TEXT,
      withdrawn     INTEGER NOT NULL DEFAULT 0,
      -- The call's COVER (084, CUL-1602), set on the root row only and never on a
      -- correction: the loudest rank it answers and its bout's start, both as shown when
      -- "I've called" was tapped (§6.1, §6.3). Pushed and pulled, so every phone reads the
      -- same cover and it never moves afterwards.
      covers_rank   INTEGER,
      covers_from   TEXT,
      -- LOCAL ONLY: 1 on a call this phone wrote, NULL on one pulled from another. Undo is
      -- offered only on the owner's own call from her own phone. Never pushed.
      made_here     INTEGER,
      created_at    TEXT NOT NULL DEFAULT (datetime('now')),
      synced        INTEGER NOT NULL DEFAULT 0,
      sync_attempts INTEGER NOT NULL DEFAULT 0,
      sync_error    TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_vet_calls_pet
      ON vet_calls(pet_id, called_on DESC);
    CREATE INDEX IF NOT EXISTS idx_vet_calls_unsynced
      ON vet_calls(synced)
      WHERE synced = 0;

    CREATE TABLE IF NOT EXISTS vet_call_follow_ups (
      id            TEXT PRIMARY KEY,
      pet_id        TEXT NOT NULL,
      vet_call_id   TEXT,
      event_id      TEXT NOT NULL,
      reason        TEXT NOT NULL,
      status        TEXT NOT NULL,
      answer        TEXT,
      worth_it      TEXT,
      due_at        TEXT NOT NULL,
      expires_at    TEXT NOT NULL,
      created_at    TEXT NOT NULL DEFAULT (datetime('now')),
      synced        INTEGER NOT NULL DEFAULT 0,
      sync_attempts INTEGER NOT NULL DEFAULT 0,
      sync_error    TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_vet_call_follow_ups_call
      ON vet_call_follow_ups(vet_call_id);
    CREATE INDEX IF NOT EXISTS idx_vet_call_follow_ups_unsynced
      ON vet_call_follow_ups(synced)
      WHERE synced = 0;

    -- capture_changes — the day each pet's capture surface first offered a change (FAB
    -- PR-29, CUL-1656). Mirrors supabase/migrations/091_capture_changes.sql.
    --
    -- INSERT-ONLY (no updated_at, CUL-691): the server table is append-only by RLS, and a
    -- row is one dated fact that never changes. The local UNIQUE matches the server's, so
    -- the writer (PR-29b) can INSERT OR IGNORE once per pet per change on this phone.
    --
    -- Nothing on the phone reads it to decide anything but "already written": the report
    -- reads the server row. It is not pulled; a phone that writes again after a sign-out
    -- wipe meets the server's 23505, which keeps the original date.
    --
    -- No parent gate: pets are written remote-first, so a pet id on this phone is already
    -- on the server.
    CREATE TABLE IF NOT EXISTS capture_changes (
      id             TEXT PRIMARY KEY,
      pet_id         TEXT NOT NULL,
      change_key     TEXT NOT NULL,
      first_seen_at  TEXT NOT NULL,
      created_at     TEXT NOT NULL DEFAULT (datetime('now')),
      synced         INTEGER NOT NULL DEFAULT 0,
      sync_attempts  INTEGER NOT NULL DEFAULT 0,
      sync_error     TEXT,
      UNIQUE (pet_id, change_key)
    );

    CREATE INDEX IF NOT EXISTS idx_capture_changes_unsynced
      ON capture_changes(synced)
      WHERE synced = 0;

    -- incident_floor_queue — EN-4's durable re-check marker (Engines v3 PR-28b, CUL-1436;
    -- docs/nyx-incident-tiers-requirements.md §8.3–8.5). LOCAL ONLY: there is no server
    -- table. A row is a promise that analyze-vomit will be asked to re-floor this pet's
    -- vomits around one log (mode: 'refloor', PM 2026-10-08 for a new vomit too), written
    -- in the SAME transaction as the vomit, lethargy or meal write that owes it, so an app
    -- killed between the save and the network still owes the check on the next launch.
    --
    -- INSERT-ONLY (no updated_at): every owed check is its own row, and the drain sends one
    -- request per (event_id) however many rows wait on it. It is held until its event (and
    -- a meal's rating row) has landed, because the server reads the settled record with the
    -- caller's JWT and a 404 on an unseen trigger is a wasted attempt.
    --
    -- device_claim is the tier the phone showed, its rule version and the row ids it read
    -- (§8.5), as JSON. Sent in the request; the server adopts it only once CUL-1437's
    -- shown-tier log exists, and until then ignores it, as it ignores any unknown field.
    CREATE TABLE IF NOT EXISTS incident_floor_queue (
      id            TEXT PRIMARY KEY,
      pet_id        TEXT NOT NULL,
      event_id      TEXT NOT NULL,
      device_claim  TEXT,
      created_at    TEXT NOT NULL DEFAULT (datetime('now')),
      synced        INTEGER NOT NULL DEFAULT 0,
      sync_attempts INTEGER NOT NULL DEFAULT 0,
      sync_error    TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_incident_floor_queue_unsynced
      ON incident_floor_queue(synced)
      WHERE synced = 0;

    -- incident_tier_shown — the call tier THIS PHONE has shown for a read (Engines v3
    -- PR-28b, CUL-1436; spec §8.7, GAP-33). LOCAL ONLY and never pushed: it is what the
    -- one-arrival rule reads, so a stored tier arrives only above what this phone already
    -- said, and a re-check that raises several reads of one bout announces one. Raise-only
    -- (lib/incidentTierShown.ts): a later, lower write never moves it. The server's own
    -- record of what was shown is CUL-1437's log; this is not a copy of it.
    CREATE TABLE IF NOT EXISTS incident_tier_shown (
      event_id      TEXT PRIMARY KEY,
      pet_id        TEXT NOT NULL,
      tier          TEXT NOT NULL,
      shown_at      TEXT NOT NULL,
      source        TEXT NOT NULL
    );

    -- feeding_arrangements — pet↔food standing fact ("always available / free-fed").
    -- B-040 R1 (PR 2). Mirrors supabase/migrations/018_feeding_arrangements.sql.
    -- A STANDING FACT, not a per-nibble log: one row per (pet, food) free-choice
    -- arrangement. active_until IS NULL = currently active (the bowl is still down);
    -- a set active_until is the "stopped" lifecycle boundary History renders (§6a,
    -- PR 3). is_shared is the inert multi-pet hook (always 0 in R1). Soft-delete via
    -- deleted_at — never DELETE. active_from/active_until are calendar days
    -- 'YYYY-MM-DD'; created_at/updated_at are ISO/UTC so cross-device LWW compares
    -- on the same clock (B-055 lesson). synced=0 queues the row for the next push.
    CREATE TABLE IF NOT EXISTS feeding_arrangements (
      id            TEXT PRIMARY KEY,
      pet_id        TEXT NOT NULL,
      food_item_id  TEXT NOT NULL,
      method        TEXT NOT NULL DEFAULT 'free_choice',
      active_from   TEXT,
      active_until  TEXT,
      ended_at      TEXT,
      is_shared     INTEGER NOT NULL DEFAULT 0,
      notes         TEXT,
      deleted_at    TEXT,
      created_at    TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at    TEXT NOT NULL DEFAULT (datetime('now')),
      synced        INTEGER NOT NULL DEFAULT 0,
      sync_attempts INTEGER NOT NULL DEFAULT 0,
      sync_error    TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_feeding_arrangements_unsynced
      ON feeding_arrangements(synced)
      WHERE synced = 0;

    -- Hot read: "active arrangements for this pet" (food-detail toggle state,
    -- library "Always available" section, History strip). Excludes soft-deleted.
    CREATE INDEX IF NOT EXISTS idx_feeding_arrangements_pet
      ON feeding_arrangements(pet_id)
      WHERE deleted_at IS NULL;

    -- B-054 Phase 3 / FR-3 — incremental hydration high-water marks. One row per
    -- hydrated table; watermark is the max server change-timestamp pulled so far
    -- (updated_at for the LWW tables, created_at for the insert-only attachment
    -- tables). The next pull asks Supabase only for rows >= this value instead of
    -- re-downloading the whole history. Wiped on sign-out (LOCAL_WIPE_TABLES) so a
    -- new account on the same device cold-starts correctly. Local-only bookkeeping;
    -- never synced to Supabase.
    CREATE TABLE IF NOT EXISTS sync_watermarks (
      table_name    TEXT PRIMARY KEY,
      watermark     TEXT NOT NULL
    );

    -- Vet report v2 PR-32 (CUL-2522) pending_report_keeps — a sent report's keep that has
    -- not answered yet. Written before the keep's first try and deleted on its final answer
    -- in the same session, so a row that survives is a keep the app was closed on: the next
    -- open tries it again (lib/reportKeep.ts drainPendingKeeps) or tells the owner it missed.
    -- Local only, never synced. Wiped on sign-out (LOCAL_WIPE_TABLES): a row names a pet's
    -- report and says when it left the phone.
    -- CUL-2576: user_id is the account that sent it. A row is tried and said only under that
    -- account; any other (or none) deletes it unsent, so the wipe is no longer the only fence.
    CREATE TABLE IF NOT EXISTS pending_report_keeps (
      report_id     TEXT PRIMARY KEY,
      pet_id        TEXT NOT NULL,
      shared_via    TEXT NOT NULL,
      queued_at     TEXT NOT NULL,
      user_id       TEXT
    );

    -- CUL-2846 signal_unseen_writes — a pet whose Signal this phone owes a rebuild: a write
    -- armed one and no rebuild that read it has succeeded yet (lib/signalUnseen.ts). Home's
    -- backstop and the saved moment read it on the next open, so a rebuild lost to an app
    -- kill is caught without comparing the phone's clock to the server's. Local only, never
    -- synced. Wiped on sign-out (LOCAL_WIPE_TABLES): a row says this household's pet had a
    -- record change the Signal has not read.
    CREATE TABLE IF NOT EXISTS signal_unseen_writes (
      pet_id        TEXT PRIMARY KEY,
      token         TEXT NOT NULL
    );
`;

// ── The column-upgrade path, as data (B-398) ─────────────────────────────────
//
// `CREATE TABLE IF NOT EXISTS` above gives a FRESH install every column. A device
// upgrading from an earlier build already has the table, so IF NOT EXISTS no-ops
// and only an `ALTER TABLE … ADD COLUMN` can add one. initDb has carried that
// upgrade path since B-011 as a run of near-identical try/catch blocks.
//
// Two reasons it is a list now rather than seventeen hand-written statements.
//
// The first is that the real runtime schema was NOT REPRODUCIBLE ANYWHERE. The
// DDL constants describe a fresh install; the columns added by ALTER existed only
// inside initDb, which needs expo-sqlite and so cannot run under jest. Every test
// that wanted a realistic local database hand-mirrored "the columns this code
// touches" — and those copies drifted, silently, until a production write failed
// against a fixture that had been right when it was written. B-398 hit exactly
// that (lib/captureInbox.test.ts). With the upgrades as data, a test can build the
// genuine article: schema constants, then this list.
//
// The second is that a column added to a table without its ALTER is invisible on
// every existing install — it works perfectly on the simulator and is missing on
// the owner's phone. Keeping the DDL and the upgrade path as one reviewable list
// makes the omission hard rather than easy.
//
// EVERY ENTRY MUST BE IDEMPOTENT AND CONSTANT-DEFAULTED. SQLite rejects a
// non-constant default on ADD COLUMN (which is why meals.updated_at is added
// nullable here and backfilled separately in initDb), and re-running an add
// throws "duplicate column name", which the caller swallows as the intended no-op.
export interface ColumnUpgrade {
  readonly table: string;
  readonly column: string;
  /** Full SQLite type + constraints, e.g. `TEXT NOT NULL DEFAULT 'app'`. */
  readonly type: string;
  /**
   * CUL-1396 — re-pull this table's server rows once, on the upgrade that adds the column.
   * An older build hydrated those rows WITHOUT the column and advanced the table's watermark
   * past them, so without a reset the upgraded phone never learns values the server already
   * holds (the migration's backfill, or another device's writes). Set only where a reader
   * depends on the server's value; the re-pull costs one full fetch of the table.
   */
  readonly rehydrate?: true;
}

export const COLUMN_UPGRADES: readonly ColumnUpgrade[] = [
  // B-011 / B-005 / B-351 — the food cache's accreted columns.
  { table: 'food_items_cache', column: 'photo_path', type: 'TEXT' },
  { table: 'food_items_cache', column: 'food_type', type: 'TEXT' },
  { table: 'food_items_cache', column: 'archived_at', type: 'TEXT' },
  { table: 'food_items_cache', column: 'proteins', type: 'TEXT' },
  // B-351 slice 4 (D10 / B-413) — the two arms of the protein-set completeness
  // gate. Legacy rows stay NULL, which the gate reads as "not captured" — the safe
  // direction, since NULL can only ever suppress a completeness claim.
  { table: 'food_items_cache', column: 'ingredients_notes', type: 'TEXT' },
  { table: 'food_items_cache', column: 'ai_extraction_confidence', type: 'TEXT' },
  // Migration 007 — provenance of an event's timestamp ('manual' | 'exif' | 'now').
  { table: 'events', column: 'occurred_at_source', type: "TEXT NOT NULL DEFAULT 'manual'" },
  // B-014 / migration 011 — WSAVA 5-point owner-reported intake. NULL = unrated.
  { table: 'meals', column: 'intake_rating', type: 'TEXT' },
  // B-055 / migration 016 — gives meals a real LWW timestamp. Added NULLABLE
  // because SQLite forbids a non-constant default (datetime('now')) on ADD COLUMN;
  // initDb backfills it from created_at in its own statement so a failure between
  // the two does not strand pre-migration rows at NULL forever.
  { table: 'meals', column: 'updated_at', type: 'TEXT' },
  // B-010 / migration 012 — event timestamp uncertainty. NULL = unclassified.
  { table: 'events', column: 'occurred_at_confidence', type: 'TEXT' },
  { table: 'events', column: 'occurred_at_earliest', type: 'TEXT' },
  { table: 'events', column: 'occurred_at_latest', type: 'TEXT' },
  // B-156 slices B/C — the dose vehicle and the combo link (migrations 022/023).
  // `rehydrate` on how_given (CUL-3118): a build between #194 (the dose mirror) and #226 (this
  // column) hydrated doses another phone had already tagged and moved the watermark past them.
  // That only helps a phone still lacking the column; the marker below covers the rest.
  { table: 'medication_administrations', column: 'how_given', type: 'TEXT', rehydrate: true },
  { table: 'medication_administrations', column: 'paired_event_id', type: 'TEXT' },
  // CUL-3118 — a LOCAL-ONLY marker whose one job is to fire the `rehydrate` reset once on every
  // phone, including the ones that already ran the how_given ALTER above (on those, flagging
  // that entry fires nothing). It is in no CREATE, so each phone adds it exactly once; that
  // launch clears the medication_administrations watermark, and hydrateMedicationAdministrations
  // fills a local NULL how_given from the server copy. Never read, never pushed
  // (administrationRowToRemote maps its fields by name). Kept out of MEDICATION_SCHEMA_SQL so
  // the ALTER, and with it the one reset, runs on every phone.
  { table: 'medication_administrations', column: 'how_given_refill', type: 'INTEGER', rehydrate: true },
  // CUL-3123 — the same one-time reset for paired_event_id (the combo link), whose ALTER above
  // also carried no `rehydrate`. A second marker because a phone that took how_given_refill has
  // already spent that re-pull. hydrateMedicationAdministrations fills a local NULL link from
  // the server copy at the same version only, so a later edit there never pushes NULL over the
  // server's link. Local-only, never read, never pushed, kept out of MEDICATION_SCHEMA_SQL.
  { table: 'medication_administrations', column: 'paired_event_refill', type: 'INTEGER', rehydrate: true },
  // B-618 / migration 049 — a fixed course denominated in DOSES, the sibling of
  // target_duration_days. `medications` predates this build, so CREATE TABLE IF NOT
  // EXISTS cannot add the column to an already-installed device — only this can.
  // Nullable, no default: every pre-049 regimen is days- or ongoing-denominated and
  // NULL is the honest value for all of them (no backfill).
  { table: 'medications', column: 'target_duration_doses', type: 'INTEGER' },
  // B-289 / migration 038 — capture-surface provenance. The NOT NULL DEFAULT 'app'
  // is a true backfill: every pre-widget local row was written by the app.
  { table: 'events', column: 'logged_via', type: "TEXT NOT NULL DEFAULT 'app'" },
  { table: 'meals', column: 'logged_via', type: "TEXT NOT NULL DEFAULT 'app'" },
  // Mixed meals row 2 (CUL-2051) / migration 105 — NULL is a single-food meal, 2+ a mix.
  // Nullable, no default, nothing to backfill: every meal before the writer (row 5) is one
  // food. No `rehydrate`: no build has written a count, so no server row holds one an
  // older pull could have skipped, and the components decide a bowl anyway.
  { table: 'meals', column: 'component_count', type: 'INTEGER' },
  // CUL-2576 — the account a waiting report keep belongs to. Nullable, no backfill: a row from
  // before it names no account, so no drain sends or says it (lib/reportKeep.ts deletes it).
  { table: 'pending_report_keeps', column: 'user_id', type: 'TEXT' },
  { table: 'medication_administrations', column: 'logged_via', type: "TEXT NOT NULL DEFAULT 'app'" },
  // B-546 / migration 048 — the filename a vet document arrived with (Files/PDF
  // picks only). `vet_documents` shipped in VF-1 without it, so a device that
  // already ran that build has the table and CREATE TABLE IF NOT EXISTS cannot add
  // the column — only this can. Nullable, no default: a camera or Photos capture
  // legitimately has no filename worth keeping, and no pre-048 row has one to
  // recover, so NULL is the honest value for both.
  { table: 'vet_documents', column: 'source_filename', type: 'TEXT' },
  // CUL-1396 / migration 076 — the instant a free-fed bowl came up, beside the local DATE
  // `active_until`. `feeding_arrangements` predates this build, so only this path can add it.
  // Nullable, no default, nothing to backfill locally: the server's backfill travels down
  // through hydrate, and a row ended before this build honestly has no recorded instant.
  //
  // `rehydrate`: an older build pulled every arrangement without this column and moved the
  // watermark past them, including 076's backfilled rows and any row a current build ended
  // meanwhile. Nothing else would re-pull them, and the intake detectors would read the date
  // fallback on the phone while the server read the instant (adversarial round 4, E2).
  { table: 'feeding_arrangements', column: 'ended_at', type: 'TEXT', rehydrate: true },
  // B-704 / migration 053 — the owner-stated trial protein + its provenance stamp.
  // `diet_trials` predates this build, so CREATE TABLE IF NOT EXISTS cannot add the
  // columns to an already-installed device — only this can. Both nullable, no
  // default: every pre-053 trial derives its protein at read (no stored value), and
  // NULL is the honest value for all of them (the owner has confirmed nothing) — so
  // there is nothing to backfill. target_protein_set_at holds an ISO/UTC string, so
  // TEXT locally like every other timestamp column in the diet-trial mirror.
  { table: 'diet_trials', column: 'target_protein', type: 'TEXT' },
  { table: 'diet_trials', column: 'target_protein_set_at', type: 'TEXT' },
  // CUL-1037 / migration 068 — window provenance: the record of a window that
  // MOVED. Same reason as 053 above: `diet_trials` predates this build, so
  // CREATE TABLE IF NOT EXISTS is a no-op on an already-installed device and only
  // this path can add the columns. Without it, the PR 2 write path's local
  // `UPDATE diet_trials SET target_duration_days_initial = ?` throws "no such
  // column" on every upgrading phone while working perfectly on a fresh simulator
  // — the exact failure this list exists to prevent.
  //
  // All three nullable, no default, nothing to backfill LOCALLY: the server
  // migration's backfill travels down through the normal hydrate once PR 2 adds
  // these to its select, and a local guess would be the app writing down a value
  // the owner never stated. target_duration_set_at holds an ISO/UTC string, so
  // TEXT like every other timestamp in this mirror; vet_directed is INTEGER
  // because SQLite has no BOOLEAN, and NULL vs 0 is deliberately no distinction
  // (both are silence — spec §5.1's two-sided rule).
  //
  // `rehydrate` (CUL-1459): "travels down through the normal hydrate" was true only for rows
  // the server changed AFTER this build. A phone upgrading from a build without these
  // columns had already pulled every trial, and a re-pull at the same updated_at is rightly
  // skipped by LWW, so the columns stayed NULL here, and the next local edit to the trial
  // pushed those NULLs over the server's values. The reset re-pulls the table once, and
  // hydrateDietTrials fills a local NULL from the server.
  { table: 'diet_trials', column: 'target_duration_days_initial', type: 'INTEGER', rehydrate: true },
  { table: 'diet_trials', column: 'target_duration_set_at', type: 'TEXT', rehydrate: true },
  { table: 'diet_trials', column: 'target_duration_vet_directed', type: 'INTEGER', rehydrate: true },
  // B-671 / Daily Recap DR-6 — the pet-name warmth opt-in. `notification_preferences`
  // shipped in B-661 PR 2 (migration 050) WITHOUT this column, so on any device that
  // already has the table CREATE TABLE IF NOT EXISTS (NOTIFICATION_SCHEMA_SQL) is a
  // no-op and cannot add it — only this can. NOT NULL DEFAULT 0 is a CONSTANT default
  // (SQLite allows it on ADD COLUMN) and a true backfill: every pre-DR-6 row predates
  // the opt-in, so 0 = neutral is the honest value (mirrors migration 058's server
  // DEFAULT false). Load-bearing beyond the new feature: CATEGORY_PREFERENCE_READ_SQL
  // now SELECTs use_pet_name and backs the *already-shipped* Daily Summary toggle, so
  // without this add every read/write on the notifications screen throws
  // "no such column" on an upgrading device.
  { table: 'notification_preferences', column: 'use_pet_name', type: 'INTEGER NOT NULL DEFAULT 0' },
  // CUL-899 VV-1 / migration 066 — the soft-delete column and the two provenance
  // links. All three ride tables that PREDATE this build, so CREATE TABLE IF NOT
  // EXISTS is a no-op on an already-installed device and only this path can add
  // them. (vet_appointments itself needs no entry — it is a new table, so the
  // CREATE above serves fresh and upgrading devices alike.)
  //
  // All nullable, no default, nothing to backfill LOCALLY: at apply time no visit had
  // been deleted and no course or trial named one (verified: 0 of 7 live rows non-null).
  // The links have been written since, so a phone upgrading from a build without these
  // columns re-pulls both tables once and fills a local NULL from the server (`rehydrate`,
  // CUL-1459). Otherwise its next edit to a linked course or trial would push NULL over
  // the server's link.
  { table: 'vet_visits', column: 'deleted_at', type: 'TEXT' },
  { table: 'medications', column: 'vet_visit_id', type: 'TEXT', rehydrate: true },
  { table: 'diet_trials', column: 'vet_visit_id', type: 'TEXT', rehydrate: true },
  // CUL-3037 / migration 130 — the visit summary origin marker. `rehydrate`: another device
  // may already have pushed a marker this phone has never seen.
  { table: 'medications', column: 'visit_origin', type: 'TEXT', rehydrate: true },
  { table: 'diet_trials', column: 'visit_origin', type: 'TEXT', rehydrate: true },
  // CUL-2765 Vet contacts PR-03 / migration 122 — the contact's channel and optional time.
  // `rehydrate` on both: an older build may have pulled another device's phone contact without
  // the column. The re-pull plus hydrateVetVisits' fill (synced rows) learns its channel; an
  // UNSYNCED row stays NULL, its push omits the channel, and the drain re-arms the re-pull.
  // Nullable, no default: the rows already on the phone are UNKNOWN until the re-pull fills them
  // (see the CREATE above for why a default would be a false claim).
  { table: 'vet_visits', column: 'channel', type: 'TEXT', rehydrate: true },
  { table: 'vet_visits', column: 'contacted_at', type: 'TEXT', rehydrate: true },
  // CUL-2843 — the local-only "this phone changed it" flags (see the CREATE). No rehydrate: the
  // server never holds them. installVisitDirtyFlags (lib/db.ts) marks every row still queued at
  // upgrade as dirty, so it pushes exactly what the whole-row push it was queued under would have.
  { table: 'vet_visits', column: 'channel_dirty', type: 'INTEGER NOT NULL DEFAULT 0' },
  { table: 'vet_visits', column: 'deleted_dirty', type: 'INTEGER NOT NULL DEFAULT 0' },
  // CUL-2944 — the recheck's flag, the same way. installVisitRecheckFlag (lib/db.ts) marks every
  // row still queued at upgrade, so it sends the recheck as the whole-row push it was queued under.
  { table: 'vet_visits', column: 'recheck_dirty', type: 'INTEGER NOT NULL DEFAULT 0' },
  // CUL-2978 — the other fields' flag, the same way. installVisitFieldsFlag (lib/db.ts) marks
  // every row still queued at upgrade, so it sends every field as the push it was queued under.
  { table: 'vet_visits', column: 'fields_dirty', type: 'INTEGER NOT NULL DEFAULT 0' },
  // CUL-2931 / migration 124 — a booking-less visit's questions. `rehydrate`: a phone upgrading
  // from a build without the column may already hold a visit whose questions another phone
  // wrote; the re-pull plus hydrateVetVisits' fill learns them. Until then the row reads NULL,
  // and the push leaves a NULL out rather than erase the server's list.
  { table: 'vet_visits', column: 'questions', type: 'TEXT', rehydrate: true },
  // CUL-2940 — the local-only link from a moved booking's new row to the one it replaced (see
  // the CREATE). No rehydrate: the server never holds it.
  { table: 'vet_appointments', column: 'moved_from_id', type: 'TEXT' },
  // CUL-2826: local only, the visit a booking was released from (no rehydrate: never pulled).
  { table: 'vet_appointments', column: 'released_from_visit_id', type: 'TEXT' },
  // Engines v3 PR-12 (CUL-1267) / migration 075 — the read copy's three stamps. The copy
  // shipped in HV-5 without them, so an installed phone has the table and only this path
  // can add them. Nullable, no default: NULL is "written before the stamps", which is
  // exactly what a row pulled by an earlier build is. lib/readCopy.ts re-pulls every row
  // once under a new watermark key and fills them from the server.
  { table: 'event_ai_verdicts', column: 'photo_set_key', type: 'TEXT' },
  { table: 'event_ai_verdicts', column: 'rule_version', type: 'TEXT' },
  { table: 'event_ai_verdicts', column: 'engine_flags', type: 'TEXT' },
  { table: 'event_ai_verdicts', column: 'tier', type: 'TEXT' },
  // CUL-2678: the read's reasons, for the list chips. NULL is "pulled before this build";
  // lib/readCopy.ts re-pulls every row once under `:v4` and fills them.
  { table: 'event_ai_verdicts', column: 'contextual_flags', type: 'TEXT' },
  { table: 'event_ai_verdicts', column: 'visual_flags', type: 'TEXT' },
  { table: 'event_ai_verdicts', column: 'blood_present', type: 'TEXT' },
  { table: 'event_ai_verdicts', column: 'stool_blood_present', type: 'TEXT' },
  { table: 'event_ai_verdicts', column: 'foreign_material_present', type: 'TEXT' },
  // Engines v3 PR-36: the call's cover (084) and the local made_here flag. The table is new
  // in the same PR, so only a phone that ran an earlier build of that branch lacks them.
  { table: 'vet_calls', column: 'covers_rank', type: 'INTEGER' },
  { table: 'vet_calls', column: 'covers_from', type: 'TEXT' },
  { table: 'vet_calls', column: 'made_here', type: 'INTEGER' },
  // Engines v3 PR-18 (CUL-1412) / migration 081 — each weight reading's source. The table
  // shipped in B-186 without them, so only this path reaches an installed phone. The constant
  // defaults are the server's backfill (W2: home_scale, 'legacy'), true for every row an
  // earlier build wrote. `rehydrate`: an earlier build that pulled a row a current build
  // wrote on another device (source 'entry' now, 'clinic' once PR-37 ships) would otherwise
  // keep the default here while the server holds the real label.
  { table: 'weight_checks', column: 'source', type: "TEXT NOT NULL DEFAULT 'home_scale'", rehydrate: true },
  { table: 'weight_checks', column: 'source_basis', type: "TEXT NOT NULL DEFAULT 'legacy'", rehydrate: true },
  // B-398 — the quarantine pair, on every queue table. Generated from SYNC_QUEUES
  // rather than typed out twelve times, so the set that gets the columns and the
  // set the badge counts are provably the same set.
  //
  // sync_attempts lands existing rows at zero: a device upgrading mid-queue gets a
  // full retry budget rather than inheriting a quarantine it never earned.
  ...SYNC_QUEUES.flatMap((q) => [
    { table: q.table, column: 'sync_attempts', type: 'INTEGER NOT NULL DEFAULT 0' },
    { table: q.table, column: 'sync_error', type: 'TEXT' },
  ]),
];

/**
 * Apply the column-upgrade path. Shared by initDb and by any test that needs the
 * real runtime schema rather than a fixture.
 *
 * PER-COLUMN try/catch, not per-table or per-batch: SQLite gives no DDL
 * transaction guarantee, so one wrapper around several ALTERs would let a genuine
 * failure on the first silently skip the rest — forever, since the next launch
 * takes the same path. Each add stands alone and each is independently idempotent.
 */
export async function applyColumnUpgrades(
  exec: (sql: string) => Promise<unknown>,
  upgrades: readonly ColumnUpgrade[] = COLUMN_UPGRADES,
): Promise<ColumnUpgrade[]> {
  // Returns the entries this call actually ADDED (the ALTER succeeded), so the caller can act
  // once, on the launch that gained a column — `initDb` re-pulls each `rehydrate` table. The
  // re-pull's statement lives in `lib/db.ts`, the write layer, not here: this module sits in
  // Home's import closure, where a raw mutation is a Home write (C-33, guards/homeWrites).
  const added: ColumnUpgrade[] = [];
  for (const u of upgrades) {
    try {
      await exec(`ALTER TABLE ${u.table} ADD COLUMN ${u.column} ${u.type}`);
      added.push(u);
    } catch {
      // Column already exists ("duplicate column name") — the intended no-op.
    }
  }
  return added;
}

// ── The sign-out FILE wipe, derived rather than hand-listed (B-519) ──────────
//
// B-424 closed the fail-open hole in the ROW half of the sign-out wipe: the
// expected table set is now derived from a real `sqlite_master`, so a new local
// table that nobody added to LOCAL_WIPE_TABLES breaks the build.
//
// The FILE half had the same hole and no guard. `clearLocalData` deleted the
// captured on-device files by unioning `local_uri` out of a HARDCODED list of
// three tables — so a new mirror table carrying captured files would have its
// ROWS wiped by LOCAL_WIPE_TABLES while its FILES stayed on disk. And that is
// strictly worse than the row version of the bug: once the row naming the file is
// gone, NOTHING can ever find that file again. It is an un-deletable photo of
// someone else's pet's health, on a device now in someone else's hands, with no
// index left that even knows it is there.
//
// This is the fix, and it is the same shape as B-424's: ask the database which
// tables have a `local_uri` column instead of remembering. A table added tomorrow
// is covered the moment it is created, with no second place to update.
//
// `pragma_table_info` as a table-valued function needs SQLite ≥ 3.16 (2017);
// expo-sqlite and node:sqlite are both far past that, and syncQueue.test.ts
// executes this exact string against a real engine.
export const LOCAL_URI_TABLES_SQL = `
  SELECT m.name AS table_name
    FROM sqlite_master m
    JOIN pragma_table_info(m.name) p
   WHERE m.type = 'table'
     AND m.name NOT LIKE 'sqlite_%'
     AND p.name = 'local_uri'
   ORDER BY m.name
`;

// The file-bearing tables as of this build. NOT the runtime source of truth —
// clearLocalData asks the database (LOCAL_URI_TABLES_SQL above). This exists for
// two jobs only:
//
//   • a last-resort fallback if the derivation ever returns nothing on a device
//     (a wipe that cleans no files is worse than one that cleans a stale list);
//   • a fixture the guard test pins the derivation against, so a new file-bearing
//     table fails the build here too rather than only being *silently handled*.
export const KNOWN_LOCAL_URI_TABLES = [
  'event_attachments',
  // Links PR-02 (CUL-3180): a phone clip's file (PR-13 writes it). Its thumb_local_uri and
  // the clips directory are PR-13's own wipe (spec §7.2, C2), not this derivation's.
  'event_links',
  'food_photo_uploads',
  'medication_label_uploads',
  'vet_documents',
  'vet_visit_attachments',
] as const;

/**
 * Build the `local_uri` UNION for the sign-out file wipe from a derived table
 * list. Table names come from `sqlite_master`, never from caller data — which is
 * what makes interpolating them (an SQL IDENTIFIER cannot be a bound parameter)
 * safe by construction. Returns null for an empty list so the caller can tell
 * "nothing to clean" from "the derivation failed" rather than running `SELECT`
 * with no arms.
 */
export function localUriUnionSql(tables: readonly string[]): string | null {
  if (tables.length === 0) return null;
  return tables.map((t) => `SELECT local_uri FROM ${t}`).join('\n       UNION ALL\n       ');
}
