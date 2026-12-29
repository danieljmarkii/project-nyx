// The visit-data reader bound (CUL-899 VV-1; docs/nyx-vet-visits-requirements.md
// §5.6, AC 10).
//
// WHAT THE RULE IS. `vet_visits`, `vet_appointments` and the `vet_visit_id` links are
// a RECORD OF APPOINTMENTS, not observations of an animal. They never enter a count,
// a coverage line, a Patterns panel, or any engine input.
//
// WHY IT NEEDS A GUARD RATHER THAN A SENTENCE. Because the mistake is attractive and
// each instance looks locally correct:
//
//   * "days with a log" is the shape the app counts everywhere, and a visit is
//     obviously a thing that happened on a day. CUL-891 is this exact bug, live and
//     unresolved: a daily LOOK — a row that is even less of an observation than a
//     visit — reached the vet report's coverage denominators and took "days with a
//     log" from 3 to 31. Nothing caught it until a human read the number.
//   * The two new links make it easier, not harder. `medications.vet_visit_id` and
//     `diet_trials.vet_visit_id` sit ON tables the engine already reads, one join
//     away from every denominator in the product. CUL-746 is the standing scar:
//     two counts over one population that did not partition it, on the diet trial,
//     in the vet report.
//
// So the rule the spec states in prose — PROVENANCE, never a source of numbers
// (CUL-746: one population, one owner; TG-5: a link never moves a date) — is spelled
// here as an allow-set. A `SELECT` added to `detection.ts`, `analytics.ts`, a
// coverage helper or a Patterns panel reds the build.
//
// ── THE REGISTRY IS AN EXEMPTION (C-32) ──────────────────────────────────────
// `ALLOWED` below is not a list of files that touch visit data; it is a list of
// files EXCUSED from a prohibition. Adding a file here does not record that someone
// thought about it — it removes it from the boundary. Two consequences, both
// enforced below rather than trusted:
//
//   1. Every entry carries the reason it is excused, and a reason that is only "it
//      reads the table" is not one. Each says what KIND of reader it is.
//   2. Every entry must still HAVE a hit (`the registry has no stale entries`). A
//      file that stops touching visit data and keeps its exemption is a
//      pre-authorised hole for whatever lands in that file next.
//
// ── BY SHAPE, NOT BY BARE STRING (C-36, inverted) ────────────────────────────
// VV-0 seeded a rollout FLAG whose key was also the string `vet_visits`, so a
// bare-substring detector flagged `lib/appConfig.ts`, `lib/betaFeatures.ts` and
// `app/settings/beta.tsx` — three files that read no table at all. C-36 measured the
// same collision in the other direction on the daily look. Allow-listing them would
// have been the wrong fix twice over: it would excuse files that need no excuse, and
// it would silently excuse a real read added to any of them later. So the detector
// matches the SHAPE of a read — a SQL clause or a PostgREST `.from()`. The flag
// retired at GA (CUL-905) and the live files no longer hold the key; the shape rule
// stays, and the fixture test below still drives every shape the key took, so a
// config key or a switch case that shares a table's name never reads as a hit.
//
// ── WHAT IS NOT SCANNED ──────────────────────────────────────────────────────
// Test files and `guards/` itself. A guard's fixtures ARE the anti-pattern (C-18),
// held in template literals that no comment-blanker can tell from real code — and a
// test that reads a visit cannot leak one into a coverage line, because the risk
// class here is entirely about what the PRODUCT computes. `guards/lookNotes.test.ts`
// is the live proof: it holds a `.from('vet_visits')` in its own fixture data.

import * as fs from 'fs';
import * as path from 'path';

import { blankComments } from './blankComments';
import { createFixtureRoot, removeFixtureRoot, writeFixture } from './fixtureRoot';

const ROOT = path.resolve(__dirname, '..');

/** Every tree that ships product behaviour. `guards/` is deliberately absent. */
const SCAN_DIRS = [
  'app',
  'components',
  'lib',
  'store',
  'hooks',
  'constants',
  'widgets',
  'modules', // local Expo modules (Links PR-13's clip-backup)
  'supabase/functions',
];

const SKIP_DIRS = new Set(['node_modules', '.git', '.expo', 'ios', 'android', 'dist']);

// ── The allow-set ────────────────────────────────────────────────────────────
//
// Every entry is a file EXCUSED from the prohibition above, with the KINDS of access
// it is excused for (CUL-937): `table`, a query against `vet_visits` /
// `vet_appointments`, and `column`, a file that carries or writes `vet_visit_id`. A
// file that does a kind its entry does not name reds exactly as a file with no entry
// does, so an exemption for writing the link column is not also an exemption for a
// `SELECT … FROM vet_visits` added to the same file later. Nothing here computes over
// visits: the set is substrate (schema, sync, wipe), the two vet-facing surfaces that
// are ABOUT visits, and the report's own window resolution.
type Kind = 'table' | 'column';

const ALLOWED: Record<string, { kinds: readonly Kind[]; why: string }> = {
  // ── Substrate: the tables exist, so something has to define and move them ──
  'lib/localSchema.ts': {
    kinds: ['table', 'column'],
    why:
      'DDL. Declares the local mirror of both tables and the derived wipe/upgrade sets. ' +
      'Defines columns; reads no row.',
  },
  'lib/sync.ts': {
    kinds: ['table', 'column'],
    why:
      'The push and the hydrate for both tables, plus the two link columns on the ' +
      'medication and trial mirrors. Moves rows verbatim between devices and the ' +
      'server; computes nothing over them.',
  },
  'lib/signalUnseen.ts': {
    kinds: ['table'],
    why:
      'clearSignalUnseen (CUL-2846): a yes/no inside a DELETE of its own bookkeeping row, ' +
      'asking only whether the pet has a visit not yet pushed (`synced = 0`), so a rebuild ' +
      'that could not have read it leaves the debt owed. Returns no visit column and ' +
      'reaches no count.',
  },
  'lib/syncQueue.ts': {
    kinds: ['table', 'column'],
    why:
      'visitLandedSql — the push-order gate (release QA, 2026-10-02): the four queues ' +
      'whose rows name a visit hold a row while that visit has not landed, because the ' +
      'server refuses it with a terminal 23514 otherwise; and petTrialsVisitLandedSql, ' +
      'which holds a pet\'s other queued trials beside one waiting on its visit, so the ' +
      'drain can still push an ending before a start. Both read only the visit\'s ' +
      'sync state (`synced`, `sync_error`) as a yes/no inside a push SELECT, return ' +
      'no visit column to any caller, and so can never reach a count. BLIND SPOT, ' +
      'stated (C-38): this exemption is file-wide for both kinds, so a read of any ' +
      'other visit column added to this file (a `visited_at`, a clinic) would stay ' +
      'excused here; nothing in this guard checks which columns those reads touch.',
  },
  // NOT HERE, and it was on the first draft: `lib/hydration.ts`. It holds both table
  // names — in LOCAL_WIPE_TABLES, as bare strings in an array — and a comment about
  // the link column, and neither is a read. The staleness assertion below caught the
  // entry before this guard's first green run, which is the C-32 mechanism doing
  // exactly its job: an allow-set fills up with files someone considered unless
  // something makes each entry pay for itself.
  'lib/db.ts': {
    kinds: ['table'],
    why:
      'isLocalDataEmpty() — the cold-start overlay gate, and the ONE reader here that ' +
      'deliberately omits `deleted_at IS NULL`. It asks "does this device hold any ' +
      'rows at all?", not "what does the record say?", so a soft-deleted visit still ' +
      'counts as a populated store. Reasoned at the call site.',
  },

  // ── The two provenance links: mappers only, no consumer ──
  'lib/medications.ts': {
    kinds: ['column'],
    why:
      'LocalMedication / RemoteMedicationUpsert carry vet_visit_id so the link can ' +
      'travel. A pure mapper — nothing in this file branches on it, and no dose count ' +
      'or course predicate reads it.',
  },
  'lib/dietTrialMirror.ts': {
    kinds: ['column'],
    why:
      'LocalDietTrial / RemoteDietTrialUpsert carry vet_visit_id so the link can ' +
      'travel. A pure mapper — trial coverage, adherence and `started_at` are ' +
      'computed in lib/dietTrial.ts, which does not appear in this set.',
  },

  // ── The two WRITERS of those links (CUL-901 / VV-3) ──
  //
  // VV-1 added the columns and their mappers and left nothing setting them; these are
  // what set them. Both are the same shape and the same argument: the link is written
  // INTO the course's or the trial's own INSERT and never read back, so neither file
  // can branch on a visit, count one, or let one move a date — which is the whole
  // prohibition (CUL-746, TG-5).
  //
  // Both are registered for `column` ONLY, and that is now enforced rather than
  // stated (CUL-937): a `SELECT … FROM vet_visits` added to either file is a `table`
  // hit its entry does not excuse, and it reds.
  'lib/medicationSetup.ts': {
    kinds: ['column'],
    why:
      'startRegimen writes medications.vet_visit_id in the regimen INSERT — the ' +
      'provenance of a course started from the after-visit screen. Writes the column; ' +
      'its ONE read of a visit is lib/vetVisitLink.ts\'s same-pet check (CUL-945), a ' +
      'yes/no on the link it is about to write and never a value. The dose counts and ' +
      'the course dates it also writes come from the form, never from the link.',
  },
  'lib/dietTrialSetup.ts': {
    kinds: ['column'],
    why:
      'startDietTrial writes diet_trials.vet_visit_id in the trial INSERT, inside the ' +
      'existing transaction (spec §5.1 — never a follow-up UPDATE). Writes the column; ' +
      'same single read as medicationSetup — the CUL-945 same-pet check, a yes/no. ' +
      '`started_at` and the target duration come from the owner\'s choices on the ' +
      'setup sheet.',
  },
  'lib/visitPaperwork.ts': {
    kinds: ['column'],
    why:
      'captureVisitResults (CUL-2759) writes vet_documents.vet_visit_id INTO the ' +
      'document INSERT, for results filed from the saved visit the owner is on (D7: a ' +
      'link to an existing visit, never a minted or re-dated one). Writes the column; ' +
      'reads no visit and returns no visit fact to a caller.',
  },
  'lib/vetVisitLink.ts': {
    kinds: ['table'],
    why:
      'visitIsForPet — the CUL-945 same-pet check, and the ONLY thing in this file. It ' +
      'answers a BOOLEAN about a link a write path is about to set, and reads no ' +
      'column off the visit: no date, no clinic, no id is returned to a caller. It is ' +
      'a separate module precisely so the two write paths that need it (which sit in ' +
      'Home\'s import closure) do not have to pull lib/vetVisits.ts in with them — ' +
      'guards/homeWrites.test.ts measured that when they did.',
  },
  'lib/vetContactLine.ts': {
    kinds: ['table'],
    why:
      'Vet contacts PR-07 (CUL-2769, R5): Home\'s awareness line. Reads the pet\'s remote ' +
      'contacts (day, channel, optional time) to print ONE sentence under a live safety card, ' +
      '"You emailed the vet today, 4:10 pm." A display string only: it returns no count, ' +
      'enters no coverage line or engine input, and nothing the card\'s sentence, count, ask ' +
      'or rank is made from reads it back.',
  },

  // ── Vet Files: a document may LINK to a visit (B-478 D7) ──
  'lib/vetDocumentDetail.ts': {
    kinds: ['table', 'column'],
    why:
      'VET_VISIT_OPTIONS_QUERY — the link picker, which must list the visits a ' +
      'document can be filed under. Reads visit identity (date, clinic) for display.',
  },
  'lib/vetDocumentLibrary.ts': {
    kinds: ['column'],
    why:
      'Reads and writes vet_documents.vet_visit_id — the document→visit link. A ' +
      'document column, never a visit read.',
  },
  'lib/visitSummary.ts': {
    kinds: ['column'],
    why:
      'CUL-3026: the visit summary sheet lists the files linked to ONE visit by ' +
      'vet_documents.vet_visit_id (and its pet), to offer them for ticking. A document ' +
      'column read keyed on the visit the owner is looking at; it counts nothing and ' +
      'feeds no engine. It reads no vet_visits row.',
  },
  'lib/visitSourceQuestions.ts': {
    kinds: ['table', 'column'],
    why:
      'CUL-3063: the summary source screen opens ONE quoted question, so it reads the ' +
      'question lists of ONE visit the owner tapped (every live booking naming it by ' +
      'vet_appointments.vet_visit_id, and vet_visits.questions by id, both on its pet), the ' +
      'way the summary assembled them. Owner text keyed on one visit; it counts nothing, ' +
      'returns no date or number, and feeds no coverage line or engine.',
  },
  'lib/vetDocumentCapture.ts': {
    kinds: ['column'],
    why:
      'Writes vet_documents.vet_visit_id (null on capture, per D7 — an upload never ' +
      'mints or dates a visit). A document column.',
  },
  'lib/vetDocuments.ts': {
    kinds: ['column'],
    why:
      'The vet_documents row types, which include the vet_visit_id link column.',
  },

  // ── The companion's own model (CUL-900 VV-2) ──
  'lib/vetVisits.ts': {
    kinds: ['table', 'column'],
    why:
      'The read/write model behind the Pet-tab card, the list, booking and the visit ' +
      'detail — the surfaces whose SUBJECT is the visit. It reads both tables and the ' +
      'three link columns, and that is the point: it is the ONE file the companion\'s ' +
      'screens read through, so components/vetvisits/ and app/vet-visits/ name neither ' +
      'table and never appear in this set. Its link reads are COUNTS OF CHILDREN (which ' +
      'courses, trials and documents name this visit) for the derived plan tags — the ' +
      'visit contributes no number of its own to any surface, and nothing here feeds a ' +
      'coverage line, a day count, Patterns or an engine input.',
  },

  // ── EN-9's answers (Engines v3 PR-35, CUL-1418; care-state spec §3.2) ──
  // ── Where a visit's questions live (CUL-2931, spec §4.5, CV-03.3) ──
  'lib/visitQuestions.ts': {
    kinds: ['table', 'column'],
    why:
      'questionsHomeFor asks one thing of vet_appointments: the id of the live booking that ' +
      'names this visit, if any, so every question writer picks the one column that holds ' +
      'the list (the booking\'s, or the visit\'s own when there is none). It reads no visit ' +
      'row, returns a booking id or the visit id it was given, and reaches no count. BLIND ' +
      'SPOT, stated (C-38): the exemption is file-wide, so a read of vet_visits added here ' +
      'would be excused as a table read (the visit-read marker below would still be owed).',
  },
  // ── The question writers (CUL-2818, spec §4.5, CV-04) ──
  'lib/visitQuestionWrites.ts': {
    kinds: ['table'],
    why:
      'writeQuestionsRaw is one UPDATE of the questions column on whichever of the two tables ' +
      'questionsHomeFor named, keyed by row id. It selects nothing: every read its ops make ' +
      'is lib/visitQuestions.ts\'s. It computes nothing over visits and feeds no count. BLIND ' +
      'SPOT, stated (C-38): the exemption is file-wide, so a SELECT on either table added ' +
      'here would be excused as a table access.',
  },
  // ── Deleting a visit (CUL-2826, spec §4.5 D6, CV-10) ──
  'lib/visitProposalRecord.ts': {
    kinds: ['table', 'column'],
    why:
      'The record a visit summary\'s proposals are judged against (CUL-3037): the one visit by id ' +
      'for its pet and day, and each course\'s and trial\'s vet_visit_id and visit_origin, handed ' +
      'to the claim rule and the pure matcher to say which visit an item is on. A LINK reader for ' +
      'a row\'s badge and action; it counts nothing and feeds no engine or coverage line.',
  },
  'lib/visitDelete.ts': {
    kinds: ['table', 'column'],
    why:
      'The one writer of vet_visits.deleted_at (deleteVetVisit) and the read for its confirm. ' +
      'It sets the tombstone, clears vet_visit_id on the courses, trials, documents and the ' +
      'booking that named the visit, and reads, for the confirm only, the photo count, the ' +
      'booking\'s question count and the previous live exam (the report window\'s rung 1, ' +
      'marked exam below). Every number it reads is spoken once in one sentence of the ' +
      'confirm and reaches no count, coverage line or engine.',
  },
  'lib/careAnswers.ts': {
    kinds: ['table', 'column'],
    why:
      'readCareQuestionRecord reads the id and visited_at of the pet\'s LATEST visit, so the ' +
      'finding screen can ask its one question ("Did you talk about the vomiting?") and, on ' +
      'yes, write care_acknowledgements.vet_visit_id as the answer\'s provenance. The visit ' +
      'is asked about, never counted: it contributes no row and no number to any surface, and ' +
      'the answer is the owner\'s (AC 10 as amended 2026-09-28: only owner answers and dates ' +
      'cross back up).',
  },

  // ── EN-14's call record (Engines v3 PR-36, CUL-1419; care-state spec §6.3, §6.4) ──
  'lib/vetCalls.ts': {
    kinds: ['table'],
    why:
      'The call record\'s own store: writes and reads vet_calls and vet_call_follow_ups so the ' +
      'incident screen can offer "I\'ve called", the follow-up screen can ask "What did the vet ' +
      'say?" once, and Vet visits and History can list the call. Never a vet_visits read: a ' +
      'call is not a visit and anchors no window. It counts nothing and feeds no coverage line, ' +
      'day count, Patterns or engine input; the note is shown back to its owner and to nobody ' +
      'else (no Edge Function selects it, guards/careRecord.test.ts).',
  },

  'lib/vetCallReads.ts': {
    kinds: ['table'],
    why:
      'The call record\'s reads, split from its writers so Home\'s follow-up line imports no ' +
      'write path: the pet\'s calls and their ledger rows, to list a call and to say whether ' +
      'its question is due. The same kind of reader as lib/vetCalls.ts, and the same limits: ' +
      'no vet_visits read, no count, no coverage line, no engine input.',
  },

  // ── The shared visit bound (H-11, CUL-1160) ──
  'lib/visitWindow.ts': {
    kinds: ['table'],
    why:
      'readLatestVisitBefore — the ONE "since the last vet visit" bound that History, ' +
      'the rundown (CUL-1127) and the report (HV-15) share. It reads visited_at to ' +
      'return ONE day, the START of a window, as a branded SinceVisitDay: never a visit ' +
      'row, never a count. The visit contributes no row and no number to whatever the ' +
      'window then counts (the report\'s rung-1 entry below is the same kind of reader). ' +
      'Also readVisitDaysBefore (CUL-1440): the same one-column read, returning the visit DAYS ' +
      'before today so the Signal screen and Get ready can treat each as a 42-day masking span ' +
      '(a zero is withheld inside it); still never a row and never a count.',
  },

  // ── The Signal shell (AC 10 as amended 2026-09-28; CUL-1420, Engines v3 PR-22) ──
  'supabase/functions/generate-signal/index.ts': {
    // `column` since CUL-2841: care_acknowledgements.vet_visit_id, read only to resolve a source.
    kinds: ['table', 'column'],
    why:
      'readCareContextFacts — EN-10\'s context line, behind engines_v3_en10. The ONE engine ' +
      'reader of a vet table: one column, `visited_at`, of the most recent visit, to start a ' +
      'window ("Since the Sep 16 visit, 11 days: …"). Every count the line speaks is computed ' +
      'from events alone (careContext.ts, which stays clean below); no clinic, vet, reason or ' +
      'note is selected, pinned by SHELL_COLUMNS. readCareRecord (EN-9, PR-23, behind ' +
      'engines_v3_en9) reads the owner\'s answers about a sign by explicit columns: the sign, ' +
      'the source, the DATE it names, the trial or course it is scoped to, a retraction link and ' +
      'when it was written. CUL-2841 (Vet contacts PR-09) adds the answer\'s vet_visit_id and ' +
      'one read of those visits by `id, channel, deleted_at` ONLY, so an answer about a call, ' +
      'text or email (or a deleted or missing visit) never stands a concern down: the link ' +
      'resolves a source, never a date or a count. CUL-2934 ruling A (CUL-2957) adds that ' +
      'read\'s `visited_at`, compared only with the answer\'s own `anchor_on`: an answer whose ' +
      'visit has moved stops standing. An equality check, never a window, a date shown or a count. CUL-2652 adds the pet\'s appointments by DATE ' +
      '(`scheduled_at`, `cancelled_at`, `deleted_at`, the three AC 10 as amended names), ' +
      'so a booked visit within 30 days quiets a "worth booking" ask. CUL-2793 (PM go, ' +
      '2026-11-15) adds `reason`, reduced at the mapping line to one boolean so a booking the ' +
      'old recheck wheel may have made up never quiets a concern; the reason text goes no ' +
      'further. CUL-2829 (PM go, 2026-11-20) adds the appointment\'s `vet_visit_id`, resolved ' +
      'in the same visits read to one word (unlinked, exam, not_exam), so a passed booking ' +
      'whose visit was a call never quiets a card: a source, never a date or a count. Never ' +
      'the questions, the clinic, the vet or the notes, pinned by SHELL_COLUMNS.',
  },

  // ── The report ──
  'supabase/functions/generate-report/index.ts': {
    kinds: ['table', 'column'],
    why:
      'The scope cascade\'s rung 1 (§6): the report window may START at the last ' +
      'visit. That is the ONE sanctioned use of a visit as an input, it is a ' +
      'BOUNDARY rather than a count, and CUL-899 gave the pull `deleted_at IS NULL`. ' +
      'No visit is ever counted as a logged day. CUL-2770 (Vet contacts PR-08) adds a ' +
      'LIST: "Vet contacts in this period" prints each visit, call, text and email inside ' +
      'the window by date, and reads medications.vet_visit_id and vet_documents.vet_visit_id ' +
      '(the link alone) to name a course\'s source and to say documents are "on the owner\'s ' +
      'phone, not attached". Provenance printed as words; nothing is counted, and the list ' +
      'never reaches the window, a denominator or an engine input.',
  },

  // ── A saved report filed under its visit (Vet report v2 PR-22, CUL-2302; spec §11.3) ──
  'lib/reportVisitLink.ts': {
    kinds: ['column'],
    why:
      'Reads vet_reports.vet_visit_id (and vet_appointment_id) for ONE kept copy, and lists ' +
      'the kept copies a visit names, for the visit screen and the report screen. A REPORT ' +
      'column read as provenance: the rows it returns are reports, never a number about a ' +
      'visit, and it queries no visit table (the picker shapes readVetVisitsHome\'s rows).',
  },
  'supabase/functions/report-visit-link/handler.ts': {
    kinds: ['column'],
    why:
      'Builds the one write of vet_reports.vet_visit_id / vet_appointment_id, after the pet, ' +
      'the kept copy and the target are each checked to be the caller\'s and the same pet\'s. ' +
      'Provenance only (113\'s freeze lets nothing else move); it counts nothing.',
  },
  // ── The visit summary (CUL-3024; visit summary spec §7.2, §7.4; vet visits AC 10 as
  //    amended by ruling O2, 2026-12-08: "except on the owner's tap, by the visit summary") ──
  'supabase/functions/summarize-visit/gate.ts': {
    kinds: ['table'],
    why:
      'Ownership before permission (§7.2 step 1): the tapped visit by id, `id, pet_id, deleted_at` ' +
      'only, live only. An id check that answers yes or no; no visit field reaches anything.',
  },
  'supabase/functions/summarize-visit/sources.ts': {
    kinds: ['table', 'column'],
    why:
      'The one excused READER of a visit\'s words (AC 10 as amended, O2): after permission, the ' +
      'tapped visit\'s notes, questions, date and reason, its live bookings\' questions, and the ' +
      'vet_documents linked to it (`vet_visit_id`), each by the pinned columns below. The words ' +
      'go to the model and back as quotes; nothing is counted and no engine reads the result (I6).',
  },
  'supabase/functions/summarize-visit/index.ts': {
    kinds: ['column'],
    why:
      'Writes, reads and deletes vet_visit_summaries by its key, `vet_visit_id`. The key of the ' +
      'summary row, never a read of a visit table.',
  },
  // ── Record's written summary (CUL-3338; docs/nyx-record-requirements.md §6) ──
  'supabase/functions/summarize-record/sources.ts': {
    kinds: ['table'],
    why:
      'The exam days only (`id, visited_at`, `in_clinic`, live): the start of "since the last ' +
      'visit" and the chapter breaks, the page\'s own two uses of a visit. A boundary, never a ' +
      'count; no word of a visit is read, and no engine reads the result.',
  },
  // CUL-3032 (visit summary PR-11; spec §5; Ask spec §6.6): Ask is the summary's second reader.
  'supabase/functions/ask/visits.ts': {
    kinds: ['table', 'column'],
    why:
      'Ask recalls a visit (§5): the pet\'s live visits by `id, visited_at` (dates only, to pick ' +
      'the visit asked about and name any later one), then for that ONE visit its notes and ' +
      'questions and its bookings\' questions and linked file ids (`vet_visit_id`), read only to ' +
      'hash them and search for the stored quotes (the summary\'s own out of date test). That ' +
      'text never reaches the model, a log or the response; what reaches the model is the stored ' +
      'summary\'s screened lines. Nothing is counted and no engine reads the result (I6).',
  },
  'supabase/functions/report-visit-link/io.ts': {
    kinds: ['table'],
    why:
      'The same-pet check before that write: `vet_visits` / `vet_appointments` by id paired with ' +
      'the caller\'s pet and `deleted_at IS NULL`, selecting `id` alone. It answers a BOOLEAN ' +
      '(lib/vetVisitLink.ts\'s shape, server side) and returns no visit field to anyone.',
  },
};

/**
 * Files this guard exists to keep OUT, named rather than left to the allow-set's
 * absence. The spec names the first two; the rest are every other surface that
 * computes a number over the record.
 *
 * Asserted to have ZERO hits, so a rename or a careless allow-set edit cannot
 * quietly cover them.
 */
const MUST_STAY_CLEAN = [
  'supabase/functions/generate-signal/detection.ts',
  'supabase/functions/generate-signal/phrasing.ts',
  // EN-10 (PR-22): the pure half. The visit reaches these as a DATE the shell read; neither
  // may read a vet table itself (AC 10 as amended names the shell, and only the shell).
  'supabase/functions/generate-signal/pipeline.ts',
  'supabase/functions/generate-signal/careContext.ts',
  // EN-9 (PR-23): the care state's pure step. The answers reach it as dated facts the shell read.
  'supabase/functions/generate-signal/careState.ts',
  'lib/analytics.ts',
  'lib/dietTrial.ts',
  'lib/lookDayCounts.ts',
  'lib/looks.ts',
  'supabase/functions/ask/index.ts',
];

/**
 * Files holding a PostgREST read whose table name is a VARIABLE.
 *
 * A separate registry from `ALLOWED` because it excuses a different thing: `ALLOWED`
 * says "this file may touch visit data"; this says "this file's table name cannot be
 * read off the page, and here is why it still cannot reach a visit table". A file
 * can need one, the other, or both.
 *
 * Every entry must justify the table name's PROVENANCE, not the file's purpose —
 * "it's the sync layer" is not a reason, "the name is a compile-time union and every
 * member is registered" is.
 */
const DYNAMIC_FROM_ALLOWED: Record<string, string> = {
  'lib/sync.ts':
    'pushRows/fetchAllRows take `table: QueueTable` — a compile-time string-literal ' +
    'union (lib/sync.ts), pinned against the real schema by syncQueue.test.ts. The ' +
    'name can only ever be a table this file already declares, and the file is in ' +
    'ALLOWED anyway.',
  // NOT HERE, and both were on the first draft — the staleness assertion below
  // rejected them before this detector's first green run, which is now the SECOND
  // time in one file that a registry entry turned out to record only that someone
  // had thought about the file (C-32):
  //   * `lib/syncQueue.ts` — its `.from(t)` is inside a COMMENT quoting the shape
  //     this module replaced. `blankComments` removes it; the module issues no query.
  //   * `lib/attachments.ts` — `supabase.storage.from(EVENT_ATTACHMENT_BUCKET)`, a
  //     bucket, already excluded by the pattern.
  // Neither needed an exemption, and registering them would have pre-authorised a
  // real dynamic read added to either file later.
  'lib/storage.ts':
    'supabase.storage.from(bucket) — the Storage API, not a table. It lands here ' +
    'rather than in the pattern exclusion because one call site writes ' +
    '`.storage\\n  .from(bucket)` across two lines, which the lookbehind cannot see. ' +
    'Registered, so a future `supabase.from(x)` in this file still has to say why.',
  'supabase/functions/delete-account/index.ts':
    'The deletion cascade iterates a hardcoded table list to purge storage paths. ' +
    'It is the one place that SHOULD reach every table, visits included — that is ' +
    'AC 12, and the probe verifies it leaves zero rows.',
};

// ── The detector ─────────────────────────────────────────────────────────────

// The care record (082, CUL-1415 / CUL-1416) joins the scanned set (care-state spec
// §8.4): an owner's answer, a call and its ledger are vet-visit-family rows, so the same
// rule binds them. No file reads them yet; PR-23 registers the shell's read.
const TABLES = '(?:vet_visits|vet_appointments|care_acknowledgements|vet_calls|vet_call_follow_ups)';

/**
 * A read or write of the table, by SHAPE. Both dialects the app speaks:
 * local SQLite (`FROM`/`INTO`/`UPDATE`/`JOIN`) and PostgREST (`.from('…')`).
 *
 * Anchored on a clause keyword rather than the bare name so a bare mention — a config
 * key or a switch case, the shapes the retired VV-0 flag key took — is not a hit.
 */
const TABLE_PATTERNS: readonly RegExp[] = [
  new RegExp(`\\b(?:FROM|INTO|JOIN)\\s+${TABLES}\\b`, 'i'),
  new RegExp(`\\bUPDATE\\s+${TABLES}\\b`, 'i'),
  new RegExp(`\\.from\\(\\s*['"\`]${TABLES}['"\`]\\s*\\)`),
];

/** The link column. One spelling across all four tables — migration 066's header
 *  records that this guard is WHY the appointment's link is not called `visit_id`. */
const COLUMN_PATTERN = /\bvet_visit_id\b/;

/**
 * A PostgREST read whose TABLE NAME IS NOT A LITERAL — `.from(table)`, `.from(t)`,
 * `.from(step.name)`.
 *
 * The two detectors above cannot see these, and the VV-1 rls-privacy-reviewer
 * demonstrated the evasion: `const T = 'vet_visits'; sb.from(T)` planted in
 * `lib/dietTrial.ts` scored zero hits. It is not hypothetical either — `pushRows`
 * and `fetchAllRows` in `lib/sync.ts` are written in exactly this shape, so it is
 * the idiom a future generic `readTable(name)` helper would reach for.
 *
 * A dynamic `.from()` cannot be cleared by reading it, so a file containing one is a
 * file this guard cannot vouch for — it is registered in `DYNAMIC_FROM_ALLOWED` with
 * the reason its table name cannot reach a visit table. Measured before writing the
 * rule: SIX files in the product tree, and every one of them is sync/deletion
 * fabric. A rule that costs six entries is a rule; one that cost sixty would be a
 * scope error (C-33).
 *
 * `.storage.from(` is excluded because it is a different API entirely — a Storage
 * BUCKET, not a table. Left in, it would flag four files that touch no table at all.
 *
 * The JS built-ins are excluded for a blunter reason: `Array.from(new Set(xs))` and
 * `Buffer.from(s, 'utf8')` are `.from(` with a non-literal argument and have nothing
 * to do with a database. Caught by this file's own detector proofs on the first run
 * — which is the whole reason a guard states its exclusions as tests rather than as
 * confidence.
 */
const DYNAMIC_FROM_PATTERN =
  /(?<!\.storage|\bArray|\bBuffer|\bObject|\bDate|\bPromise|\bNumber|\bString)\.from\(\s*(?!['"`]|\))/;

export interface VisitReadFinding {
  readonly file: string;
  readonly kinds: readonly ('table' | 'column' | 'dynamic')[];
}

/**
 * The hits the allow-set does not excuse: a file with no entry, or a KIND beyond the
 * ones its entry names (CUL-937). A `dynamic` hit is `DYNAMIC_FROM_ALLOWED`'s to judge,
 * so it is not counted here.
 */
export function unexcusedReaders(
  findings: readonly VisitReadFinding[],
  allowed: Readonly<Record<string, { readonly kinds: readonly Kind[] }>>,
): string[] {
  const out: string[] = [];
  for (const f of findings) {
    const registered: readonly string[] = allowed[f.file]?.kinds ?? [];
    const extra = f.kinds.filter((k) => k !== 'dynamic' && !registered.includes(k));
    if (extra.length === 0) continue;
    // Printed with the kind, so a failure says what to do: a `column` hit on a new
    // file is usually a link being consumed; a `table` hit is usually a new query.
    out.push(
      f.file in allowed
        ? `${f.file} (${extra.join('+')}, registered for ${registered.join('+')} only)`
        : `${f.file} (${extra.join('+')})`,
    );
  }
  return out;
}

function walk(dir: string, out: string[] = []): string[] {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    if (SKIP_DIRS.has(e.name)) continue;
    const abs = path.join(dir, e.name);
    if (e.isDirectory()) walk(abs, out);
    // `*.testutil.ts` is a test-only helper (no shipping file imports one: the Deno suites'
    // fakes and fixtures, CUL-3024), so it is skipped like a test file.
    else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) && !/\.testutil\.ts$/.test(e.name)) out.push(abs);
  }
  return out;
}

/**
 * Every production file under `root` that reads or writes visit data.
 *
 * `root` is REQUIRED, never defaulted (guards/fixtureRoot.ts's rule): a default
 * silently re-points a forgetful self-test back at the real tree, which is the one
 * thing that would make the detector proofs below meaningless.
 */
export function scanVisitReaders(root: string): VisitReadFinding[] {
  const files = SCAN_DIRS.flatMap((d) => walk(path.join(root, d)));
  const findings: VisitReadFinding[] = [];
  for (const abs of files) {
    // Comments blanked line-preservingly and in ONE pass (C-18): a sentence ABOUT
    // the rule — and this codebase is full of them, because every one of the files
    // below explains why it may do this — is not evidence that the rule is broken.
    const src = blankComments(fs.readFileSync(abs, 'utf8'));
    const kinds: ('table' | 'column' | 'dynamic')[] = [];
    if (TABLE_PATTERNS.some((re) => re.test(src))) kinds.push('table');
    if (COLUMN_PATTERN.test(src)) kinds.push('column');
    if (DYNAMIC_FROM_PATTERN.test(src)) kinds.push('dynamic');
    if (kinds.length > 0) {
      findings.push({ file: path.relative(root, abs).split(path.sep).join('/'), kinds });
    }
  }
  return findings;
}

// ── The live scan ────────────────────────────────────────────────────────────

describe('AC 10 — visit data never reaches a count, a coverage line or an engine', () => {
  const findings = scanVisitReaders(ROOT);
  const found = new Set(findings.map((f) => f.file));

  it('the scan reaches the real tree and finds the substrate it must find', () => {
    // A NON-VACUITY FLOOR, asserted before any allow-set comparison (C-36). A broken
    // walker, a bad glob or a regex that matches nothing all produce ZERO findings —
    // and zero findings satisfy "nothing outside the allow-set" perfectly. Every
    // assertion below is meaningless without this one.
    expect(found.has('lib/sync.ts')).toBe(true);
    expect(found.has('lib/localSchema.ts')).toBe(true);
    expect(found.has('supabase/functions/generate-report/index.ts')).toBe(true);
    expect(findings.length).toBeGreaterThanOrEqual(10);
  });

  it('SCAN_DIRS covers every directory that ships product code', () => {
    // The floor above names files in `lib/`, `supabase/` and (via the staleness
    // assertion) `app/` — so it proves the walker RUNS, not that it walks what it
    // claims. The VV-1 rls-privacy-reviewer demonstrated the gap: delete
    // 'components' from SCAN_DIRS and the suite is green over a real planted
    // violation in `components/home/`. That is the C-36 vacuity mode one level up.
    //
    // ⚠ AND THE FIRST FIX FOR IT DID NOT WORK, which is the reason this comment is
    // long. Iterating SCAN_DIRS and asserting each entry is walked is ALSO green
    // under that mutation — un-declaring a directory simply removes it from the
    // loop. A floor derived from the thing it is checking cannot catch the thing
    // being removed. (Proven: planted the violation, dropped 'components', 25/25
    // passed.)
    //
    // So the expected set is DERIVED FROM THE REPOSITORY instead: every top-level
    // directory that actually holds non-test TypeScript must be scanned, unless it
    // is named here as deliberately out of scope. That catches both directions — a
    // scanned directory quietly dropped, AND a brand-new product directory nobody
    // thought to add.
    const OUT_OF_SCOPE = new Set([
      'guards', // a guard's fixtures ARE the anti-pattern (C-18) — see the header
      'scripts', // service-role operator SQL/TS, not shipped; CUL-739 owns its scoping
      'testUtils', // test scaffolding, never bundled
      'docs', // one stray .ts in a doc example
      'node_modules',
      'ios',
      'android',
      '.expo',
    ]);

    const productDirs = fs
      .readdirSync(ROOT, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
      .map((e) => e.name)
      .filter((name) => !OUT_OF_SCOPE.has(name))
      .filter((name) => walk(path.join(ROOT, name)).length > 0);

    // `supabase/functions` is declared at its nested path, so match on the root segment.
    const scannedRoots = new Set(SCAN_DIRS.map((d) => d.split('/')[0]));
    expect(productDirs.filter((d) => !scannedRoots.has(d))).toEqual([]);

    // And every declared directory must still exist and hold files — a renamed or
    // emptied entry is a silent hole in the other direction.
    for (const dir of SCAN_DIRS) {
      expect(fs.existsSync(path.join(ROOT, dir))).toBe(true);
      expect(walk(path.join(ROOT, dir)).length).toBeGreaterThan(0);
    }
  });

  it('no file outside the allow-set reads visit data, and no allowed file beyond its kinds', () => {
    expect(unexcusedReaders(findings, ALLOWED)).toEqual([]);
  });

  it('no file reads a table through a VARIABLE without saying why it is safe', () => {
    // The evasion the rls-privacy-reviewer proved: `const T = 'vet_visits';
    // sb.from(T)` is invisible to both literal detectors. A dynamic name cannot be
    // cleared by reading it, so the file has to be registered with the provenance of
    // its table name.
    const unexplained = findings
      .filter((f) => f.kinds.includes('dynamic'))
      .map((f) => f.file)
      .filter((f) => !(f in DYNAMIC_FROM_ALLOWED));
    expect(unexplained).toEqual([]);
  });

  it('the dynamic registry has no stale entries either', () => {
    const dynamicFiles = new Set(
      findings.filter((f) => f.kinds.includes('dynamic')).map((f) => f.file),
    );
    expect(Object.keys(DYNAMIC_FROM_ALLOWED).filter((f) => !dynamicFiles.has(f))).toEqual([]);
  });

  it('the registry has no stale entries — an exemption is not a note (C-32)', () => {
    // The other edge of the same mechanism. A registered file is SKIPPED by the
    // prohibition, so one that no longer touches visit data is a pre-authorised hole
    // sitting in front of whatever lands in that file next.
    const stale = Object.keys(ALLOWED).filter((f) => !found.has(f));
    expect(stale).toEqual([]);
  });

  it('and no stale KIND: a kind a file no longer does is the same hole (CUL-937)', () => {
    // A file registered for `table` + `column` that stops reading the table would keep
    // a pre-authorised `table` exemption for whatever query lands in it next.
    const byFile = new Map(findings.map((f) => [f.file, f.kinds as readonly string[]]));
    const stale = Object.entries(ALLOWED).flatMap(([file, { kinds }]) =>
      kinds.filter((k) => !(byFile.get(file) ?? []).includes(k)).map((k) => `${file} (${k})`),
    );
    expect(stale).toEqual([]);
  });

  it('every allowed file states what KIND of reader it is', () => {
    // "It reads the table" is not a reason — it is the thing being excused.
    for (const [file, { kinds, why }] of Object.entries(ALLOWED)) {
      expect(kinds.length).toBeGreaterThan(0);
      expect(`${file}: ${why}`.length).toBeGreaterThan(file.length + 60);
    }
  });

  it('the engine, the analytics and the count helpers are clean, by name', () => {
    // Named rather than left to the allow-set's absence: absence is also what a
    // deleted file, a renamed file and a typo look like.
    for (const file of MUST_STAY_CLEAN) {
      expect(found.has(file)).toBe(false);
      expect(Object.keys(ALLOWED)).not.toContain(file);
    }
  });

  it('every named clean file actually exists', () => {
    // Without this, MUST_STAY_CLEAN degrades into a list of paths that are clean
    // because nothing is there — the C-36 vacuity failure, one level down.
    for (const file of MUST_STAY_CLEAN) {
      expect(fs.existsSync(path.join(ROOT, file))).toBe(true);
    }
  });
});

// ── The Signal shell's column list (AC 10 as amended, 2026-09-28) ────────────
//
// The amendment lets the shell read "by explicit column list", and names the columns. A kind
// (`table`) says the file may query the table; it cannot say WHICH columns, and a `select('*')`
// or a `select('visited_at, notes')` added beside the sanctioned read would pass the allow-set.
// So every read of a vet table in the shell is extracted and its select list compared, as a
// SET, with the columns the amendment names. PR-23 adds `vet_appointments`' three dates here.
//
// Blind spots, stated (C-38): the extractor reads the FIRST string-literal `.select(` after a
// `.from('<vet table>')`, so a concatenated list (`'visited_at' + ', notes'`) reads as its first
// literal and passes; filter and order columns (`.eq('reason', …)`) are not checked; a vet table
// EMBEDDED from another table (`.from('events').select('id, vet_visits(notes)')`) is invisible
// to this and to the table detector above; and the chain runs to the next `.from(`, so a later
// unrelated `.select` can be attributed to it (a false red, the safe direction).

const SHELL = 'supabase/functions/generate-signal/index.ts';
const SHELL_COLUMNS: Record<string, readonly (readonly string[])[]> = {
  // CUL-2765: the exam's day and the last contact's, both `visited_at` alone. CUL-2841: an answer's
  // visit by `id, channel, deleted_at`, so a visit answer stands only on an exam. CUL-2934 ruling A
  // (CUL-2957): that read adds `visited_at`, so an answer stands only while its visit is still dated
  // its `anchor_on`. A read must match ONE of a table's sanctioned sets exactly.
  vet_visits: [['visited_at'], ['id', 'channel', 'deleted_at'], ['id', 'channel', 'deleted_at', 'visited_at']],
  // EN-9 (PR-23): AC 10 as amended lets the shell read "the owner's acknowledgement rows, by
  // explicit column list". The anchor IS the date; `vet_visit_id` (CUL-2841) only resolves the
  // answer's source through the read above, never a date.
  care_acknowledgements: [['id', 'symptom_type', 'source', 'anchor_on', 'vet_visit_id', 'diet_trial_id', 'medication_id', 'retracts', 'created_at']],
  // CUL-2652: the amendment's three appointment dates, and the row id (for "How did it go?"'s
  // link and a stable paging key). CUL-2793: `reason`, reduced at once to the phantom-recheck
  // boolean (PM go, 2026-11-15). CUL-2829: `vet_visit_id`, the attendance link, resolved through the
  // visits read above to one word (unlinked, exam, not_exam) at the mapping line (PM go,
  // 2026-11-20). No questions, clinic, vet or notes.
  vet_appointments: [['id', 'scheduled_at', 'cancelled_at', 'deleted_at', 'reason', 'vet_visit_id']],
};

/** Every `.from('<vet table>')` in `src` with the select list that follows it. */
export function vetTableSelects(src: string): { table: string; columns: string | null }[] {
  const out: { table: string; columns: string | null }[] = [];
  const re = new RegExp(`\\.from\\(\\s*['"\`](${TABLES.slice(3, -1)})['"\`]\\s*\\)`, 'g');
  for (const m of src.matchAll(re)) {
    // The select must be the chain's next call: a filter before it is still this chain, a
    // second `.from(` is not.
    const rest = src.slice((m.index ?? 0) + m[0].length);
    const next = rest.search(/\.from\(/);
    const chain = next === -1 ? rest : rest.slice(0, next);
    const sel = /\.select\(\s*(['"`])([^'"`]*)\1/.exec(chain);
    out.push({ table: m[1], columns: sel ? sel[2] : null });
  }
  return out;
}

describe('the Signal shell reads a vet table only by its sanctioned columns', () => {
  const src = blankComments(fs.readFileSync(path.join(ROOT, SHELL), 'utf8'));
  const reads = vetTableSelects(src);

  it('finds the shell\'s read (non-vacuity)', () => {
    // Two vet_visits reads since CUL-2765: the exam's day and the last contact's (masking only),
    // both `visited_at` alone; a third since CUL-2841, the channels of the answers' visits.
    expect(reads.map((r) => r.table).sort()).toEqual([
      'care_acknowledgements',
      'vet_appointments',
      'vet_visits',
      'vet_visits',
      'vet_visits',
    ]);
  });

  it('every read names exactly the columns the amendment allows, never `*`', () => {
    for (const r of reads) {
      expect(r.columns).not.toBeNull();
      const cols = (r.columns as string).split(',').map((c) => c.trim()).filter(Boolean).sort();
      const sets = (SHELL_COLUMNS[r.table] ?? []).map((set) => [...set].sort());
      expect(sets).toContainEqual(cols);
    }
  });

  it('the extractor sees a widened list, a star and a missing select (proven)', () => {
    expect(vetTableSelects(`sb.from('vet_visits').select('visited_at, notes').eq('a', 1)`)).toEqual([
      { table: 'vet_visits', columns: 'visited_at, notes' },
    ]);
    expect(vetTableSelects(`sb.from('vet_visits').select('*')`)).toEqual([{ table: 'vet_visits', columns: '*' }]);
    expect(vetTableSelects(`sb.from('vet_appointments').eq('x', 1); sb.from('events').select('id')`)).toEqual([
      { table: 'vet_appointments', columns: null },
    ]);
  });
});

// ── The detector, proven (C-18) ──────────────────────────────────────────────
//
// A guard that has only ever been green has not been tested. Fixtures live OUTSIDE
// the repository (CUL-712) so a parallel worker's scan can never pick them up, and
// `scanVisitReaders` takes the root as a required parameter so these point at the
// fixture tree rather than the real one.

describe('the detector itself', () => {
  let root = '';

  beforeEach(() => {
    root = createFixtureRoot('visit-readers', ['lib', 'supabase/functions/generate-signal']);
  });

  afterEach(() => {
    removeFixtureRoot(root);
    root = '';
  });

  const hits = () => scanVisitReaders(root).map((f) => `${f.file} (${f.kinds.join('+')})`);

  it('FLAGS a SELECT added to the detection engine — the case AC 10 names', () => {
    writeFixture(
      root,
      'supabase/functions/generate-signal/detection.ts',
      `const rows = await sql("SELECT visited_at FROM vet_visits WHERE pet_id = ?");`,
    );
    expect(hits()).toEqual(['supabase/functions/generate-signal/detection.ts (table)']);
  });

  it('FLAGS a PostgREST read of either table', () => {
    writeFixture(root, 'lib/a.ts', `await sb.from('vet_appointments').select('*')`);
    expect(hits()).toEqual(['lib/a.ts (table)']);
  });

  it('FLAGS a coverage helper that JOINS visits into a day count', () => {
    // The CUL-891 shape, which is the reason this guard exists at all.
    writeFixture(
      root,
      'lib/coverage.ts',
      `const q = "SELECT COUNT(DISTINCT d) FROM events e JOIN vet_visits v ON v.pet_id = e.pet_id";`,
    );
    expect(hits()).toEqual(['lib/coverage.ts (table)']);
  });

  it('FLAGS a consumer of the link column', () => {
    writeFixture(root, 'lib/b.ts', `const fromVisit = trials.filter((t) => t.vet_visit_id);`);
    expect(hits()).toEqual(['lib/b.ts (column)']);
  });

  it('FLAGS an INSERT and an UPDATE, not only a read', () => {
    writeFixture(root, 'lib/c.ts', `await db.runAsync("UPDATE vet_visits SET notes = ?")`);
    expect(hits()).toEqual(['lib/c.ts (table)']);
  });

  it('IGNORES a same-named config key in every shape the retired VV-0 flag took', () => {
    // The measured collision, driven rather than asserted about: the registry row,
    // the switch case and the allowlist-key array the flag held in
    // lib/betaFeatures.ts, app/settings/beta.tsx and lib/appConfig.ts until GA
    // (CUL-905). Kept after the key left the tree because the property is the
    // detector's, not the flag's.
    writeFixture(
      root,
      'lib/flags.ts',
      [
        `const KEYS = ['vet_visits', 'daily_look'] as const;`,
        `const REGISTRY = [{ key: 'vet_visits', title: 'Vet visits', serverCost: false }];`,
        `switch (k) { case 'vet_visits': return 'stethoscope'; }`,
        `const on = useAllowlistFlag('vet_visits') && useBetaOptIn('vet_visits');`,
      ].join('\n'),
    );
    expect(hits()).toEqual([]);
  });

  it('IGNORES a mention inside a comment, however exactly it is spelled', () => {
    // Every allowed file below explains itself in prose, and several quote the very
    // query they are excused for. A blanker that missed one would make the allow-set
    // look necessary where it is not.
    writeFixture(
      root,
      'lib/d.ts',
      [
        `// Never SELECT visited_at FROM vet_visits here — see guards/visitReaders.`,
        `/* and nothing may read vet_visit_id either */`,
        `export const X = 1;`,
      ].join('\n'),
    );
    expect(hits()).toEqual([]);
  });

  it('does NOT accept a commented-out read as cover for a real one', () => {
    // The inverse of the test above, and the one that matters: blanking must not be
    // reachable as a hiding place.
    writeFixture(
      root,
      'lib/e.ts',
      [`// await sb.from('vet_visits')`, `await sb.from('vet_visits').select('id')`].join('\n'),
    );
    expect(hits()).toEqual(['lib/e.ts (table)']);
  });

  it('IGNORES an unrelated table whose name merely contains one of ours', () => {
    // `vet_visit_attachments` is a real, differently-scoped table (photos of a
    // visit), and `FROM vet_visits` must not match `FROM vet_visit_attachments`.
    writeFixture(root, 'lib/f.ts', `await db.getAllAsync("SELECT * FROM vet_visit_attachments")`);
    expect(hits()).toEqual([]);
  });

  it('IGNORES a test file, and a file outside the scanned trees', () => {
    writeFixture(root, 'lib/g.test.ts', `await sb.from('vet_visits').select('id')`);
    writeFixture(root, 'scripts/h.ts', `await sb.from('vet_visits').select('id')`);
    expect(hits()).toEqual([]);
  });

  it('reports BOTH kinds when a file does both', () => {
    writeFixture(
      root,
      'lib/i.ts',
      `await sb.from('vet_visits').select('id'); const l = row.vet_visit_id;`,
    );
    expect(hits()).toEqual(['lib/i.ts (table+column)']);
  });

  // ── The dynamic detector (the rls-privacy-reviewer's evasion) ──────────────

  it('FLAGS the const-indirection evasion that defeated the literal detectors', () => {
    // Verbatim the shape the reviewer planted in lib/dietTrial.ts and scored zero on.
    writeFixture(
      root,
      'lib/j.ts',
      [`const T = 'vet_visits';`, `const rows = await sb.from(T).select('visited_at');`].join('\n'),
    );
    expect(hits()).toEqual(['lib/j.ts (dynamic)']);
  });

  it('FLAGS a generic table helper — the shape a coverage module would use', () => {
    writeFixture(
      root,
      'lib/k.ts',
      `export async function readTable(name: string) { return sb.from(name).select('*'); }`,
    );
    expect(hits()).toEqual(['lib/k.ts (dynamic)']);
  });

  it('IGNORES a Storage bucket read — a different API, not a table', () => {
    writeFixture(root, 'lib/l.ts', `await supabase.storage.from(bucket).createSignedUrl(p, 60)`);
    expect(hits()).toEqual([]);
  });

  it('IGNORES Array.from and a literal .from(), which are not dynamic table reads', () => {
    writeFixture(
      root,
      'lib/m.ts',
      [`const xs = Array.from(new Set(ys));`, `const q = Buffer.from(s, 'utf8');`].join('\n'),
    );
    expect(hits()).toEqual([]);
  });
});

// ── Limits this guard does NOT close, stated rather than left to be discovered ──
//
// The VV-1 rls-privacy-reviewer ran eight evasions against this file. The dynamic
// detector above closes the one that mattered most. These are the ones that remain,
// written down because a guard whose blind spots are undocumented reads as stronger
// than it is — which is how the next author comes to rely on it for something it
// never checked:
//
//   1. STRING CONCATENATION — `'SELECT … FROM ' + 'vet_' + 'visits'`, or a template
//      literal with the table in an interpolation. Not closed, and not worth closing
//      with a regex: the honest tool is a TS AST pass with constant folding, which is
//      a different guard. Nothing in the tree builds a table name this way today.
//
//   2. A SCHEMA-QUALIFIED raw read — `FROM public.vet_visits`. Currently theoretical:
//      no Edge Function runs raw SQL (the only `rpc()` call in the tree is
//      `record_ai_usage`), and the local SQLite dialect has no schemas. It would be
//      one more alternation in TABLE_PATTERNS the day that changes.
//
//   3. A TRANSITIVE CONSUMER — importing a visit-reading helper out of an
//      allow-listed file and using its result in a count. This is C-11 verbatim ("a
//      transitive consumer is invisible to the scan"). Measured today: the allow-set
//      exports exactly one thing that carries visit data, `VET_VISIT_OPTIONS_QUERY`
//      (a query STRING, whose consumers are themselves scanned because using it means
//      calling `db.getAllAsync`). `lib/rundown.ts`'s old `readLastVisitDate` was NOT
//      exported — the reviewer's specific example did not compile, and since CUL-1127
//      the rundown reads the shared bound instead — so the hole is
//      narrower than reported, but the CLASS is real and it opens the moment VV-2
//      exports its first `listAppointments()`. The rule for VV-2, stated here because
//      that is when it will be needed: a helper that returns visit data is exported
//      from an allow-listed file ONLY if its own callers are scanned too.
//      `lib/visitWindow.ts` (CUL-1160) exports one visit-derived value on purpose: the
//      window's first day, a branded `SinceVisitDay`. A single boundary day cannot be
//      summed into a count, which is the property this limit protects, so its callers
//      need no scan of their own; a helper returning visit ROWS would.
//
//   4. An `rpc()` to a server function that reads visits. No such function exists.

// ── The allow-set excuses KINDS, not files (CUL-937) ─────────────────────────

describe('the allow-set, by kind', () => {
  it('FLAGS a registered file doing a kind its entry does not excuse', () => {
    // The hole the file-wide allow-set had: `lib/medicationSetup.ts` is excused for
    // writing the link column, and a SELECT over vet_visits added to it was covered by
    // that same entry.
    expect(
      unexcusedReaders([{ file: 'lib/medicationSetup.ts', kinds: ['table', 'column'] }], ALLOWED),
    ).toEqual(['lib/medicationSetup.ts (table, registered for column only)']);
  });

  it('passes the same file doing only what it is registered for', () => {
    expect(unexcusedReaders([{ file: 'lib/medicationSetup.ts', kinds: ['column'] }], ALLOWED)).toEqual([]);
  });

  it('still FLAGS a file with no entry, with every kind it does', () => {
    expect(unexcusedReaders([{ file: 'lib/coverage.ts', kinds: ['table', 'column'] }], ALLOWED)).toEqual([
      'lib/coverage.ts (table+column)',
    ]);
  });

  it('leaves a dynamic hit to its own registry', () => {
    expect(
      unexcusedReaders([{ file: 'lib/sync.ts', kinds: ['table', 'column', 'dynamic'] }], ALLOWED),
    ).toEqual([]);
  });
});

// ── Exam or any contact (CUL-2765, Vet contacts R9; spec §5.3, AC 15) ─────────────────
//
// WHAT THE RULE IS. Since migration 122 a `vet_visits` row is not always an exam: `channel`
// says whether the owner saw the vet ('in_clinic') or heard from them by phone, text or email.
// Every reader that means "an exam happened" — the report window's rung 1, "since the last
// visit", the care context's visit date — must filter to 'in_clinic', or a Nov 9 call tells
// the next vet the pet was examined on Nov 9 and cuts the report to five days (R8).
//
// WHY A GUARD AND NOT A SENTENCE. Every one of those readers was written, correctly, before
// the column existed, so each looks right in isolation, and the next one will be written by
// copying one of them. The guard makes each READ SITE declare which question it answers, on
// the line above it:
//
//     // visit-read: exam
//     // visit-read: anyContact — <why any contact is the right population here>
//
// (a `-- visit-read: …` SQL comment inside the statement works the same way). Then:
//   1. a read with no marker reds (an unregistered reader);
//   2. an `exam` read whose statement lacks the filter reds: `channel = 'in_clinic'` in SQL,
//      `.eq('channel', 'in_clinic')` in a PostgREST chain;
//   3. an `anyContact` marker with no reason reds (C-32: an exemption pays for itself);
//   4. the EXAM sites are pinned by file and count below, so relabelling an exam reader as
//      `anyContact` — the quiet way to get green — reds too, and has to be argued in review.
//
// BLIND SPOTS, stated (C-38). Reads through a helper that takes the table NAME as a value
// (`lib/sync.ts`'s `fetchAllRows('vet_visits', …)` and `loadLocalRowMeta`) are invisible here;
// they are sync fabric, already excused by `DYNAMIC_FROM_ALLOWED` above, and move rows
// verbatim. The filter check is a substring test over the statement: it does not prove the
// filter binds the `vet_visits` alias in a multi-table JOIN, and its bounds are the nearest
// backtick or double quote (a single-quoted SQL string would borrow a wider span) or, for a
// PostgREST chain, 1,500 characters up to the next `.from(`. A `vet_visits` embed inside
// another table's select is invisible, as it is to the table detector above. `scripts/` is not
// scanned: the report-preview harness mirrors generate-report's pull in
// `scripts/report-preview/reads.ts` and `export.sql`, held instead by its e2e run (the stand-in
// refuses a select it does not list) and `exportPin.test.ts`.

type VisitReadClass = 'exam' | 'anyContact';

export interface VisitReadSite {
  readonly file: string;
  readonly line: number;
  readonly cls: VisitReadClass | null;
  readonly reason: string | null;
  readonly filtered: boolean;
  /** The statement filters out deleted visits (CUL-2826, rule 5 below). */
  readonly live: boolean;
}

/** The exam readers, by file and number of sites. A change here is a clinical decision. */
const EXAM_SITES: Record<string, number> = {
  // Record's written summary (CUL-3338): "since the last visit" and the chapter breaks.
  'supabase/functions/summarize-record/sources.ts': 1,
  // The report window's visit days on the phone; Rundown's "since the last visit" reads it.
  // (Its masking sibling, CONTACT_DAYS_SQL, is anyContact: a call can start a masking drug.)
  'lib/visitWindow.ts': 1,
  // The care questions' latest visit; `readExamForAnswer`, whose visit and what day, for the
  // *Talked about it* offer; and `answerVisitConcern`'s INSERT … SELECT, which writes only
  // off a live exam (CUL-2825).
  'lib/careAnswers.ts': 3,
  // `readVisitPrefill` (a booking is clinic only) and `readVisitConsequence` ("is this the
  // latest visit", the window's question).
  'lib/vetVisits.ts': 2,
  // The delete confirm's report line: the latest other exam before today (CUL-2826, CV-10.1).
  'lib/visitDelete.ts': 1,
  // The scope cascade's rung 1 and the composer's since-visit window.
  'supabase/functions/generate-report/index.ts': 1,
  // The care context's visit date (AC 10).
  'supabase/functions/generate-signal/index.ts': 1,
};

const SQL_READ = /\b(?:FROM|JOIN)\s+vet_visits\b/gi;
const REST_READ = /\.from\(\s*['"`]vet_visits['"`]\s*\)/g;
const SQL_EXAM_FILTER = /\bchannel\s*=\s*'in_clinic'/;
const REST_EXAM_FILTER = /\.eq\(\s*['"`]channel['"`]\s*,\s*['"`]in_clinic['"`]\s*\)/;
const SQL_LIVE_FILTER = /\bdeleted_at\s+IS\s+NULL\b/i;
const REST_LIVE_FILTER = /\.is\(\s*['"`]deleted_at['"`]\s*,\s*null\s*\)/;
const MARKER = /visit-read:\s*(exam|anyContact)\b\s*(?:[—–-]+\s*(.*?))?\s*(?:\*\/)?\s*$/;
/** How far above a read its marker may sit. */
const MARKER_WINDOW = 5;
/** A reason shorter than this is a placeholder, not a reason. */
const MIN_REASON = 12;

/** SQL `--` comments that START a line (inside a template literal, so `blankComments` keeps
 *  them), blanked same-length: `lib/localSchema.ts` writes "A SEPARATE TABLE FROM vet_visits"
 *  in one. Only at a line's start, so a `--` operator in code is never touched. */
function blankSqlLineComments(src: string): string {
  return src.replace(/^([ \t]*)--[^\n]*/gm, (m, lead: string) => lead + ' '.repeat(m.length - lead.length));
}

function lineOf(src: string, index: number): number {
  let n = 1;
  for (let i = 0; i < index; i++) if (src.charCodeAt(i) === 10) n += 1;
  return n;
}

/** The SQL statement around a match: back to the string's opening quote, on to its close. */
function sqlStatementAt(src: string, index: number): string {
  const open = Math.max(src.lastIndexOf('`', index), src.lastIndexOf('"', index));
  const closes = [src.indexOf('`', index), src.indexOf('"', index)].filter((i) => i !== -1);
  const close = closes.length > 0 ? Math.min(...closes) : src.length;
  return src.slice(open + 1, close);
}

/** The PostgREST chain after `.from('vet_visits')`, up to the next `.from(`. */
function restChainAt(src: string, index: number, matchLength: number): string {
  const rest = src.slice(index + matchLength, index + matchLength + 1500);
  const next = rest.search(/\.from\(/);
  return next === -1 ? rest : rest.slice(0, next);
}

/** Every `vet_visits` READ in the scanned trees, with the marker that declares it. Writes
 *  (`INSERT INTO`, `UPDATE`, `DELETE FROM`, a chain that upserts) are not reads. */
export function scanVisitReadSites(root: string): VisitReadSite[] {
  const files = SCAN_DIRS.flatMap((d) => walk(path.join(root, d)));
  const out: VisitReadSite[] = [];
  for (const abs of files) {
    const raw = fs.readFileSync(abs, 'utf8');
    if (!raw.includes('vet_visits')) continue;
    const src = blankSqlLineComments(blankComments(raw));
    const rel = path.relative(root, abs).split(path.sep).join('/');
    const rawLines = raw.split('\n');
    const reads: { index: number; filtered: boolean; live: boolean }[] = [];
    for (const m of src.matchAll(SQL_READ)) {
      const index = m.index ?? 0;
      if (/\bDELETE\s+$/i.test(src.slice(Math.max(0, index - 20), index))) continue;
      const stmt = sqlStatementAt(src, index);
      reads.push({ index, filtered: SQL_EXAM_FILTER.test(stmt), live: SQL_LIVE_FILTER.test(stmt) });
    }
    for (const m of src.matchAll(REST_READ)) {
      const index = m.index ?? 0;
      const chain = restChainAt(src, index, m[0].length);
      if (/^\s*\.(?:upsert|insert|update|delete)\(/.test(chain)) continue;
      reads.push({ index, filtered: REST_EXAM_FILTER.test(chain), live: REST_LIVE_FILTER.test(chain) });
    }
    reads.sort((a, b) => a.index - b.index);
    const claimed = new Set<number>();
    for (const r of reads) {
      const line = lineOf(src, r.index);
      let cls: VisitReadClass | null = null;
      let reason: string | null = null;
      // The nearest unclaimed marker at or above the read, within the window: one marker
      // declares one read, so two reads under one comment cannot share a declaration.
      for (let l = line; l >= Math.max(1, line - MARKER_WINDOW); l--) {
        if (claimed.has(l)) continue;
        const m = MARKER.exec(rawLines[l - 1] ?? '');
        if (!m) continue;
        claimed.add(l);
        cls = m[1] as VisitReadClass;
        reason = m[2]?.trim() || null;
        break;
      }
      out.push({ file: rel, line, cls, reason, filtered: r.filtered, live: r.live });
    }
  }
  return out;
}

/** What is wrong with a set of read sites: rules 1–3 above. */
export function visitReadViolations(sites: readonly VisitReadSite[]): string[] {
  const out: string[] = [];
  for (const s of sites) {
    const at = `${s.file}:${s.line}`;
    if (s.cls === null) out.push(`${at} reads vet_visits with no visit-read marker`);
    else if (s.cls === 'exam' && !s.filtered) out.push(`${at} is an exam reader without the in_clinic filter`);
    else if (s.cls === 'anyContact' && (s.reason ?? '').length < MIN_REASON) {
      out.push(`${at} is anyContact without a reason`);
    }
  }
  return out;
}

/** Rule 4: the exam sites, counted per file, against the pinned set. */
export function examSiteCounts(sites: readonly VisitReadSite[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const s of sites) if (s.cls === 'exam') out[s.file] = (out[s.file] ?? 0) + 1;
  return out;
}

describe('CUL-2765 AC 15 — every vet_visits read declares exam or any contact', () => {
  const sites = scanVisitReadSites(ROOT);

  it('finds the reads it must find (non-vacuity, C-36)', () => {
    const files = new Set(sites.map((s) => s.file));
    for (const f of Object.keys(EXAM_SITES)) expect(files.has(f)).toBe(true);
    expect(files.has('lib/sync.ts')).toBe(true);
    expect(files.has('supabase/functions/report-visit-link/io.ts')).toBe(true);
    expect(sites.length).toBeGreaterThanOrEqual(15);
    // The DDL's own comment line is not a read; the localSchema file reads no row.
    expect(files.has('lib/localSchema.ts')).toBe(false);
  });

  it('every read carries a marker, every exam read filters, every anyContact says why', () => {
    expect(visitReadViolations(sites)).toEqual([]);
  });

  it('the exam readers are exactly the pinned set: none relabelled, none added unseen', () => {
    expect(examSiteCounts(sites)).toEqual(EXAM_SITES);
  });
});

describe('the read-class detector, proven by planted violations (C-18)', () => {
  let root = '';
  beforeEach(() => {
    root = createFixtureRoot('visit-read-class', ['lib', 'supabase/functions/generate-report']);
  });
  afterEach(() => {
    removeFixtureRoot(root);
    root = '';
  });
  const violations = () => visitReadViolations(scanVisitReadSites(root));

  it('REDS an unregistered reader (SQL and PostgREST)', () => {
    writeFixture(root, 'lib/a.ts', 'const q = `SELECT visited_at FROM vet_visits WHERE pet_id = ?`;\n');
    writeFixture(
      root,
      'supabase/functions/generate-report/b.ts',
      "const r = await sb.from('vet_visits').select('visited_at').eq('pet_id', p);\n",
    );
    expect(violations()).toEqual([
      'lib/a.ts:1 reads vet_visits with no visit-read marker',
      'supabase/functions/generate-report/b.ts:1 reads vet_visits with no visit-read marker',
    ]);
  });

  it('REDS an exam reader without the filter, and passes it with the filter', () => {
    writeFixture(root, 'lib/a.ts', [
      '// visit-read: exam',
      'const q = `SELECT visited_at FROM vet_visits',
      '  WHERE pet_id = ? AND deleted_at IS NULL`;',
      '',
    ].join('\n'));
    writeFixture(root, 'lib/b.ts', [
      '// visit-read: exam',
      "const r = await sb.from('vet_visits').select('visited_at').eq('pet_id', p).is('deleted_at', null);",
      '',
    ].join('\n'));
    expect(violations()).toEqual([
      'lib/a.ts:2 is an exam reader without the in_clinic filter',
      'lib/b.ts:2 is an exam reader without the in_clinic filter',
    ]);
    writeFixture(root, 'lib/a.ts', [
      '// visit-read: exam',
      'const q = `SELECT visited_at FROM vet_visits',
      "  WHERE pet_id = ? AND deleted_at IS NULL AND channel = 'in_clinic'`;",
      '',
    ].join('\n'));
    writeFixture(root, 'lib/b.ts', [
      '// visit-read: exam',
      "const r = await sb.from('vet_visits').select('visited_at').eq('pet_id', p).eq('channel', 'in_clinic');",
      '',
    ].join('\n'));
    expect(violations()).toEqual([]);
  });

  it('REDS an anyContact marker with no reason', () => {
    writeFixture(root, 'lib/a.ts', '// visit-read: anyContact\nconst q = `SELECT id FROM vet_visits`;\n');
    expect(violations()).toEqual(['lib/a.ts:2 is anyContact without a reason']);
  });

  it('does NOT let one marker declare two reads', () => {
    writeFixture(root, 'lib/a.ts', [
      '// visit-read: anyContact — the list shows every contact the owner logged',
      'const a = `SELECT id FROM vet_visits`;',
      'const b = `SELECT visited_at FROM vet_visits`;',
      '',
    ].join('\n'));
    expect(violations()).toEqual(['lib/a.ts:3 reads vet_visits with no visit-read marker']);
  });

  it('does NOT accept a marker further than the window above the read', () => {
    writeFixture(root, 'lib/a.ts', [
      '// visit-read: exam',
      '', '', '', '', '', '',
      "const q = `SELECT visited_at FROM vet_visits WHERE channel = 'in_clinic'`;",
      '',
    ].join('\n'));
    expect(violations()).toEqual(['lib/a.ts:8 reads vet_visits with no visit-read marker']);
  });

  it('IGNORES writes, comments and a DDL comment line, and reads an SQL-comment marker', () => {
    writeFixture(root, 'lib/a.ts', [
      '// SELECT visited_at FROM vet_visits, in a comment',
      'const w = `INSERT INTO vet_visits (id) VALUES (?)`;',
      'const u = `UPDATE vet_visits SET notes = ? WHERE id = ?`;',
      'const d = `DELETE FROM vet_visits WHERE id = ?`;',
      'const ddl = `',
      '  -- A SEPARATE TABLE FROM vet_visits',
      '  CREATE TABLE x (id TEXT)`;',
      "await sb.from('vet_visits').upsert(rows);",
      'const n = `NOT EXISTS (',
      '  -- visit-read: anyContact — link integrity: a course may name any contact',
      '  SELECT 1 FROM vet_visits v WHERE v.id = ?)`;',
      '',
    ].join('\n'));
    const sites = scanVisitReadSites(root);
    expect(sites.map((s) => `${s.file}:${s.line}:${s.cls}`)).toEqual(['lib/a.ts:11:anyContact']);
    expect(violations()).toEqual([]);
  });

  it('pins the exam set: relabelling an exam reader as anyContact changes the count', () => {
    writeFixture(root, 'lib/a.ts', [
      '// visit-read: anyContact — relabelled to get green, the move rule 4 exists to catch',
      'const q = `SELECT visited_at FROM vet_visits WHERE pet_id = ?`;',
      '',
    ].join('\n'));
    const sites = scanVisitReadSites(root);
    expect(visitReadViolations(sites)).toEqual([]);
    expect(examSiteCounts(sites)).toEqual({});
    expect(examSiteCounts(sites)).not.toEqual({ 'lib/a.ts': 1 });
  });
});

// ── Every read leaves deleted visits out, or says why it reads them (CUL-2826, CV-10.6) ─────
//
// WHAT THE RULE IS. Since row 10 a visit can be deleted, and a deleted visit is a TOMBSTONE: the
// row stays, `deleted_at` set (migration 126 refuses a client DELETE). A reader that forgets the
// filter brings a visit the owner deleted back: onto the vet page, into the report window's
// rung 1, behind a "talked about it" that should have stopped quieting Home. So every
// `vet_visits` read either filters (`deleted_at IS NULL` in SQL, `.is('deleted_at', null)` in a
// PostgREST chain) or sits in the registry below, counted per file, with the reason it must see
// a tombstone. A registry entry is an exemption (C-32): it is counted, so a second unfiltered
// read added to a registered file reds too, and every entry must still match.
//
// BLIND SPOTS, stated (C-38): the same as rule 1's above (the statement bounds, a helper that
// takes the table name as a value, an embed); and the filter test is a substring test, so it
// does not prove the filter binds the `vet_visits` alias in a JOIN.

const TOMBSTONE_READS: Record<string, { count: number; why: string }> = {
  'lib/careAnswers.ts': {
    count: 3,
    why:
      'By-id reads of the one visit an answer names. Two select deleted_at and refuse a deleted ' +
      'visit; recordCareAnswer\'s reads the channel only, and an answer it writes on a visit ' +
      'deleted meanwhile counts for nothing on the server (generate-signal reads deleted_at) and ' +
      'is retracted by deleteVetVisit\'s second pass.',
  },
  'lib/db.ts': { count: 1, why: 'isLocalDataEmpty: "does this phone hold any row", tombstones included.' },
  'lib/signalUnseen.ts': { count: 1, why: 'Asks only whether a visit is unsent; a tombstone waiting to push is one.' },
  'lib/sync.ts': {
    count: 5,
    why:
      'The push: the queue read and the server\'s prior facts (a tombstone is a change that has to ' +
      'travel); the photo push\'s check that a photo\'s visit is a tombstone, so it is never uploaded; ' +
      'the bookings push\'s check that a queued booking\'s visit is a tombstone on the server; and the ' +
      'release of a booking the server never held, which reads the deleted visit\'s notes (O3).',
  },
  'lib/syncQueue.ts': {
    count: 3,
    why: 'The push-order gates read only sync state; a tombstone waiting to land must still hold what waits on it.',
  },
  'lib/vetVisitLink.ts': {
    count: 1,
    why:
      'readClaimVisits returns `deleted` per visit for the claim rule (moved here from ' +
      'lib/vetVisits.ts by CUL-3053 so the start writers can run the claim).',
  },
  'lib/vetVisits.ts': {
    count: 2,
    why:
      'readVisitConsequence\'s own channel by id (a live row the page holds); ' +
      'visitMovedNearBuild looks FOR a deleted visit.',
  },
  'supabase/functions/generate-signal/index.ts': {
    count: 1,
    why: 'Resolves an answer\'s visit by id with its deleted_at, so an answer on a deleted visit is refused.',
  },
};

export function tombstoneReadCounts(sites: readonly VisitReadSite[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const s of sites) if (!s.live) out[s.file] = (out[s.file] ?? 0) + 1;
  return out;
}

const HARD_DELETE = [
  /\.from\(\s*['"`]vet_visits['"`]\s*\)\s*\.delete\(/,
  // Schema-qualified and quoted spellings too (`rls-privacy-reviewer`, CUL-2826).
  /\bDELETE\s+FROM\s+(?:"?public"?\.)?"?vet_visits"?(?![\w])/i,
];

/** Product files that remove a `vet_visits` row outright (comments blanked). */
export function scanVisitHardDeletes(root: string): string[] {
  const out: string[] = [];
  for (const abs of SCAN_DIRS.flatMap((d) => walk(path.join(root, d)))) {
    const raw = fs.readFileSync(abs, 'utf8');
    if (!raw.includes('vet_visits')) continue;
    const src = blankComments(raw);
    if (HARD_DELETE.some((re) => re.test(src))) out.push(path.relative(root, abs).split(path.sep).join('/'));
  }
  return out;
}

describe('CUL-2826 CV-10.6 — a deleted visit is read only where a reader must see it', () => {
  const sites = scanVisitReadSites(ROOT);

  it('finds filtered and unfiltered reads both (non-vacuity, C-36)', () => {
    expect(sites.filter((s) => s.live).length).toBeGreaterThanOrEqual(15);
    expect(sites.some((s) => !s.live)).toBe(true);
    // The report generator's two pulls and the page's own read are filtered, by name.
    const live = (f: string) => sites.filter((s) => s.file === f).every((s) => s.live);
    expect(live('supabase/functions/generate-report/index.ts')).toBe(true);
    expect(live('lib/visitWindow.ts')).toBe(true);
    expect(live('lib/visitDelete.ts')).toBe(true);
  });

  it('every unfiltered read is a registered tombstone reader, counted per file', () => {
    expect(tombstoneReadCounts(sites)).toEqual(
      Object.fromEntries(Object.entries(TOMBSTONE_READS).map(([f, e]) => [f, e.count])),
    );
  });

  it('every registered file says why it must see a tombstone', () => {
    for (const [file, e] of Object.entries(TOMBSTONE_READS)) {
      expect({ file, long: e.why.length >= 40 }).toEqual({ file, long: true });
    }
  });

  it('nothing removes a vet_visits row outright (migration 126 makes it fail silently)', () => {
    expect(scanVisitHardDeletes(ROOT)).toEqual([]);
  });
});

describe('the tombstone and hard-delete detectors, proven by planted violations (C-18)', () => {
  let root = '';
  beforeEach(() => {
    root = createFixtureRoot('visit-tombstone', ['lib', 'supabase/functions/generate-report']);
  });
  afterEach(() => {
    removeFixtureRoot(root);
    root = '';
  });

  it('REDS an unfiltered read (SQL and PostgREST), and passes it filtered', () => {
    writeFixture(root, 'lib/a.ts', [
      '// visit-read: anyContact — the list shows every contact the owner logged',
      'const q = `SELECT id FROM vet_visits WHERE pet_id = ?`;',
      '',
    ].join('\n'));
    writeFixture(root, 'supabase/functions/generate-report/b.ts', [
      '// visit-read: anyContact — the list shows every contact the owner logged',
      "const r = await sb.from('vet_visits').select('id').eq('pet_id', p);",
      '',
    ].join('\n'));
    expect(tombstoneReadCounts(scanVisitReadSites(root))).toEqual({
      'lib/a.ts': 1, 'supabase/functions/generate-report/b.ts': 1,
    });
    writeFixture(root, 'lib/a.ts', [
      '// visit-read: anyContact — the list shows every contact the owner logged',
      'const q = `SELECT id FROM vet_visits WHERE pet_id = ? AND deleted_at IS NULL`;',
      '',
    ].join('\n'));
    writeFixture(root, 'supabase/functions/generate-report/b.ts', [
      '// visit-read: anyContact — the list shows every contact the owner logged',
      "const r = await sb.from('vet_visits').select('id').eq('pet_id', p).is('deleted_at', null);",
      '',
    ].join('\n'));
    expect(tombstoneReadCounts(scanVisitReadSites(root))).toEqual({});
  });

  it('does NOT take a NOT NULL filter, or the column in the select list, for the filter', () => {
    writeFixture(root, 'lib/a.ts', [
      '// visit-read: anyContact — the list shows every contact the owner logged',
      'const q = `SELECT id, deleted_at FROM vet_visits WHERE deleted_at IS NOT NULL`;',
      '',
    ].join('\n'));
    expect(tombstoneReadCounts(scanVisitReadSites(root))).toEqual({ 'lib/a.ts': 1 });
  });

  it('REDS a hard delete in either spelling, and ignores one in a comment or another table', () => {
    writeFixture(root, 'lib/a.ts', "await supabase.from('vet_visits')\n  .delete().eq('id', id);\n");
    writeFixture(root, 'lib/b.ts', 'await db.runAsync(`DELETE FROM vet_visits WHERE id = ?`, [id]);\n');
    writeFixture(root, 'lib/d.ts', 'await db.runAsync(`DELETE FROM public."vet_visits" WHERE id = ?`, [id]);\n');
    writeFixture(root, 'lib/c.ts', [
      "// await supabase.from('vet_visits').delete()",
      "await supabase.from('vet_visit_attachments').delete().eq('id', id); // vet_visits",
      '',
    ].join('\n'));
    expect(scanVisitHardDeletes(root).sort()).toEqual(['lib/a.ts', 'lib/b.ts', 'lib/d.ts']);
  });
});


// ── The visit summary's sources: one reader, pinned (CUL-3024; spec §7.4, I6) ─────────────
//
// §7.4: this guard "gains `vet_documents` and the new table, names `summarize-visit` as their one
// reader with pinned columns, and gains column pins for `generate-report` and `report-visit-link`,
// which today may add `notes` to a select without failing the build." So:
//   1. `vet_visit_summaries` is read, written or deleted by ONE file in the whole product tree.
//      (PR-06's screens fetch through the function; a client read would register here first.)
//   2. On the server, `vet_documents` is read only by the summary's source module and by the
//      report's link-only pull. A third server reader of a clinic's paperwork reds.
//   3. Every server read of a visit, a booking or a document names its columns, and each read
//      matches ONE of its file's sanctioned sets exactly. `notes`, `questions`, `title` and
//      `storage_path` appear only in summarize-visit's sets.
//   4. The engines, the report and the share links never name the summary table at all (I6).
//
// Blind spots, stated (C-38): the extractor's (vetTableSelects' shape: the first literal
// `.select(` before the next `.from(`); an embed from another table is invisible; a read through
// a variable table name is DYNAMIC_FROM_ALLOWED's to judge; Storage is not a table and the key
// shape check is `_shared/storageKey.ts`'s guard.

const SUMMARY_TABLES = 'vet_documents|vet_visit_summaries';
const SUMMARY_TABLE_RE = new RegExp(`\\.from\\(\\s*['"\`](${SUMMARY_TABLES})['"\`]\\s*\\)|\\b(?:FROM|INTO|JOIN|UPDATE)\\s+(${SUMMARY_TABLES})\\b`, 'g');

/** Which of the two tables each product file reaches, by shape (comments blanked). */
export function scanSummaryTables(root: string, dirs: readonly string[]): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const abs of dirs.flatMap((d) => walk(path.join(root, d)))) {
    const src = blankComments(fs.readFileSync(abs, 'utf8'));
    const tables = new Set<string>();
    for (const m of src.matchAll(SUMMARY_TABLE_RE)) tables.add(m[1] ?? m[2]);
    if (tables.size > 0) out[path.relative(root, abs).split(path.sep).join('/')] = [...tables].sort();
  }
  return out;
}

const SUMMARY_TABLE_READERS: Record<string, readonly string[]> = {
  'supabase/functions/summarize-visit/index.ts': ['vet_visit_summaries'],
  // CUL-3026: the owner's delete (§7.4, migration 129's owner DELETE policy), keyed on the
  // visit and its pet. It selects back only `vet_visit_id` to count the delete; the summary
  // itself reaches the phone through summarize-visit, never this table.
  'lib/visitSummary.ts': ['vet_visit_summaries'],
  // CUL-3032: Ask's visit recall (spec §5, "the one excused reader" of phase 2), by the pinned
  // columns below: which visits have a summary (the key and its time, for paging), then one row's
  // lines and manifest.
  'supabase/functions/ask/visits.ts': ['vet_documents', 'vet_visit_summaries'],
};
const SERVER_DOCUMENT_READERS: Record<string, readonly string[]> = {
  'supabase/functions/summarize-visit/sources.ts': ['vet_documents'],
  'supabase/functions/summarize-visit/index.ts': ['vet_visit_summaries'],
  'supabase/functions/generate-report/index.ts': ['vet_documents'],
  // CUL-3032: the one visit's linked file ids and types, for the summary's own staleness test.
  // No title, no storage path: Ask reads no file.
  'supabase/functions/ask/visits.ts': ['vet_documents', 'vet_visit_summaries'],
};

/** Every `.from('<table>')` for the pinned tables, with its op and its select list. */
export function pinnedReads(src: string): { table: string; op: string; columns: string | null }[] {
  const out: { table: string; op: string; columns: string | null }[] = [];
  const re = /\.from\(\s*['"`](vet_visits|vet_appointments|vet_documents|vet_visit_summaries)['"`]\s*\)/g;
  for (const m of src.matchAll(re)) {
    const rest = src.slice((m.index ?? 0) + m[0].length);
    const next = rest.search(/\.from\(/);
    const chain = next === -1 ? rest : rest.slice(0, next);
    const op = /^\s*\.(select|upsert|insert|update|delete)\(/.exec(chain)?.[1] ?? 'select';
    const sel = op === 'select' ? /\.select\(\s*(['"`])([^'"`]*)\1/.exec(chain) : null;
    out.push({ table: m[1], op, columns: sel ? sel[2] : null });
  }
  return out;
}

const sorted = (cols: string) => cols.split(',').map((c) => c.trim()).filter(Boolean).sort();

/** Each file's sanctioned column sets per table. A read must equal ONE set. */
const PINNED_COLUMNS: Record<string, Record<string, readonly (readonly string[])[]>> = {
  // CUL-3338: the exam days and nothing else of a visit.
  'supabase/functions/summarize-record/sources.ts': {
    vet_visits: [['id', 'visited_at']],
  },
  'supabase/functions/summarize-visit/gate.ts': {
    vet_visits: [['id', 'pet_id', 'deleted_at']],
  },
  'supabase/functions/summarize-visit/sources.ts': {
    // The clinic and vet name columns are never selected (§7.2 step 3).
    vet_visits: [['notes', 'questions', 'visited_at', 'reason']],
    vet_appointments: [['id', 'questions']],
    vet_documents: [['id', 'document_group_id', 'title', 'kind', 'storage_path', 'mime_type', 'page_index']],
  },
  'supabase/functions/summarize-visit/index.ts': {
    vet_visit_summaries: [['lines', 'manifest', 'read_document_ids', 'updated_at']],
  },
  // §7.4's two pins: the report and the share link's write, which may never add notes.
  'supabase/functions/generate-report/index.ts': {
    vet_visits: [['id', 'visited_at', 'channel', 'reason', 'clinic_name', 'vet_name']],
    vet_documents: [['id', 'vet_visit_id']],
  },
  'supabase/functions/report-visit-link/io.ts': {
    vet_visits: [['id']],
    vet_appointments: [['id']],
  },
  // CUL-3032: Ask's visit recall. The clinic, vet, reason and channel are never selected; a file's
  // title and storage path never are.
  'supabase/functions/ask/visits.ts': {
    vet_visits: [['id', 'visited_at'], ['notes', 'questions']],
    vet_appointments: [['id', 'questions', 'scheduled_at']],
    vet_documents: [['id', 'document_group_id', 'mime_type', 'created_at']],
    vet_visit_summaries: [['vet_visit_id', 'created_at'], ['lines', 'manifest']],
  },
};

const OWNER_WORD_COLUMNS = ['notes', 'questions', 'title', 'storage_path'];

/** CUL-3032: the one other file that may select an owner word column, and which ones. Ask hashes
 *  the asked-about visit's notes and questions for the out of date test and sends neither
 *  anywhere (ask/visits.ts header; the PM's go on CUL-3032's plan, option A). Never a title or
 *  a storage path. */
const OWNER_WORD_EXCEPTIONS: Record<string, readonly string[]> = {
  'supabase/functions/ask/visits.ts': ['notes', 'questions'],
};

/** The engines, the report and every share link never name the summary table (I6). */
const NEVER_NAMES_SUMMARY = [
  'supabase/functions/generate-signal',
  'supabase/functions/generate-report',
  'supabase/functions/report-visit-link',
  'supabase/functions/ask',
];

/** CUL-3032: inside those trees, the one file excused from I6's ban (spec §5: "Ask is the one
 *  excused reader of the table"). Every other Ask file still may not name the table. */
const NAMES_SUMMARY_EXCUSED = new Set(['supabase/functions/ask/visits.ts']);

describe('CUL-3024 §7.4 — the visit summary\'s sources have one reader, by pinned columns', () => {
  const all = scanSummaryTables(ROOT, SCAN_DIRS);
  const server = scanSummaryTables(ROOT, ['supabase/functions']);

  it('finds the readers it must find (non-vacuity)', () => {
    expect(all['supabase/functions/summarize-visit/index.ts']).toEqual(['vet_visit_summaries']);
    expect(server['supabase/functions/summarize-visit/sources.ts']).toEqual(['vet_documents']);
    expect(server['supabase/functions/generate-report/index.ts']).toEqual(['vet_documents']);
  });

  it('the phone names vet_visit_summaries only to delete it, selecting back the id alone', () => {
    const reads = pinnedReads(blankComments(fs.readFileSync(path.join(ROOT, 'lib/visitSummary.ts'), 'utf8')))
      .filter((r) => r.table === 'vet_visit_summaries');
    expect(reads.map((r) => r.op)).toEqual(['delete']);
    const src = blankComments(fs.readFileSync(path.join(ROOT, 'lib/visitSummary.ts'), 'utf8'));
    const chain = src.slice(src.indexOf("from('vet_visit_summaries')"));
    expect(/\.select\(\s*'([^']*)'/.exec(chain)?.[1]).toBe('vet_visit_id');
  });

  it('vet_visit_summaries has exactly the registered readers in the product tree', () => {
    const readers = Object.entries(all).filter(([, t]) => t.includes('vet_visit_summaries')).map(([f]) => f).sort();
    expect(readers).toEqual(Object.keys(SUMMARY_TABLE_READERS).sort());
  });

  it('on the server, vet_documents is read only where registered', () => {
    expect(server).toEqual(SERVER_DOCUMENT_READERS);
  });

  it('every pinned file\'s read names one sanctioned column set, never `*` and never none', () => {
    for (const [file, pins] of Object.entries(PINNED_COLUMNS)) {
      const reads = pinnedReads(blankComments(fs.readFileSync(path.join(ROOT, file), 'utf8'))).filter((r) => r.op === 'select');
      expect(reads.length).toBeGreaterThan(0);
      for (const r of reads) {
        expect({ file, table: r.table, columns: r.columns }).toEqual(expect.objectContaining({ columns: expect.any(String) }));
        const sets = (pins[r.table] ?? []).map((s) => [...s].sort());
        expect({ file, table: r.table, cols: sorted(r.columns as string) }).toEqual({
          file, table: r.table, cols: sets.find((s) => JSON.stringify(s) === JSON.stringify(sorted(r.columns as string))) ?? ['<not a sanctioned set>'],
        });
      }
    }
  });

  it('every server read of a visit, booking or document is pinned, so a new one must be argued here', () => {
    const unpinned: string[] = [];
    for (const abs of walk(path.join(ROOT, 'supabase/functions'))) {
      const rel = path.relative(ROOT, abs).split(path.sep).join('/');
      if (rel === SHELL) continue; // the Signal shell has its own pin above
      const reads = pinnedReads(blankComments(fs.readFileSync(abs, 'utf8'))).filter((r) => r.op === 'select');
      if (reads.length > 0 && !(rel in PINNED_COLUMNS)) unpinned.push(rel);
    }
    expect(unpinned).toEqual([]);
  });

  it('owner words (notes, questions, titles, paths) are selected only by the summary\'s source module', () => {
    for (const [file, pins] of Object.entries(PINNED_COLUMNS)) {
      if (file === 'supabase/functions/summarize-visit/sources.ts') continue;
      const excused = OWNER_WORD_EXCEPTIONS[file] ?? [];
      for (const sets of Object.values(pins)) {
        for (const set of sets) for (const c of OWNER_WORD_COLUMNS) expect({ file, c, has: set.includes(c) }).toEqual({ file, c, has: excused.includes(c) && set.includes(c) });
      }
    }
  });

  it('the engines, the report and the share links never name the summary table (I6)', () => {
    const offenders: string[] = [];
    for (const dir of NEVER_NAMES_SUMMARY) {
      for (const abs of walk(path.join(ROOT, dir))) {
        if (NAMES_SUMMARY_EXCUSED.has(path.relative(ROOT, abs).split(path.sep).join('/'))) continue;
        if (/vet_visit_summaries/.test(blankComments(fs.readFileSync(abs, 'utf8')))) {
          offenders.push(path.relative(ROOT, abs));
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it('the extractor sees a widened list, a star, a write and a missing select (proven)', () => {
    expect(pinnedReads(`a.from('vet_visits').select('id, notes')`)).toEqual([{ table: 'vet_visits', op: 'select', columns: 'id, notes' }]);
    expect(pinnedReads(`a.from('vet_documents').select('*')`)).toEqual([{ table: 'vet_documents', op: 'select', columns: '*' }]);
    expect(pinnedReads(`a.from('vet_visit_summaries').delete().eq('x', 1)`)).toEqual([{ table: 'vet_visit_summaries', op: 'delete', columns: null }]);
    expect(pinnedReads(`a.from('vet_documents').eq('x', 1); b.from('events').select('id')`)).toEqual([{ table: 'vet_documents', op: 'select', columns: null }]);
  });

  describe('the table scan, proven on a fixture tree (C-18)', () => {
    let root: string;
    beforeEach(() => {
      root = createFixtureRoot('summary-readers', ['lib', 'supabase/functions/generate-signal', 'supabase/functions/ask']);
    });
    afterEach(() => removeFixtureRoot(root));

    it('FLAGS a client read and an engine read of the summary table, and a server read of documents', () => {
      writeFixture(root, 'lib/visitSummary.ts', `export const r = (sb) => sb.from('vet_visit_summaries').select('lines')\n`);
      writeFixture(root, 'supabase/functions/generate-signal/x.ts', `const r = sb.from('vet_documents').select('id')\n`);
      writeFixture(root, 'supabase/functions/ask/y.ts', `// vet_visit_summaries in a comment is not a read\nconst t = 'select * FROM vet_visit_summaries'\n`);
      expect(scanSummaryTables(root, SCAN_DIRS)).toEqual({
        'lib/visitSummary.ts': ['vet_visit_summaries'],
        'supabase/functions/ask/y.ts': ['vet_visit_summaries'],
        'supabase/functions/generate-signal/x.ts': ['vet_documents'],
      });
    });
  });
});
