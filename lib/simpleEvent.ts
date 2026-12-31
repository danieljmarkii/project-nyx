// Single owner of the "simple event" write side-effects (B-745 PR 3).
//
// A simple event is any logged event that is NOT a meal / medication / weight —
// i.e. the symptom types (vomit, loose stool, formed stool, lethargy, itch) and
// Other. These share one write shape: a single `events` row (B-010 time fields),
// an optional photo attachment (which, for vomit/stool, TRIGGERS the per-incident
// AI read — B-027/B-247, unchanged here), the sync push, and the AI-Signal regen.
//
// This helper exists for the same reason lib/meals.ts's insertMeal does: the write
// was hand-inlined in app/log.tsx's handleConfirm, and B-745 PR 3 adds a SECOND
// entry point — the in-sheet confirm (components/log/SimpleEventConfirm, reached
// from the More-events bottom sheet). Two hand-written
// copies of the same INSERT + photo-trigger + sync + regen would drift, so both
// callers route through here. The event-INSERT SQL and the photo→AI-read trigger
// are identical to what handleConfirm did — this only relocates them so a new
// entry point physically cannot forget one (the insertMeal rationale).
//
// Scope (mirrors insertMeal): the durable event write + the optional attachment +
// the two fire-and-forget freshness side-effects (sync, regen). The in-memory
// store update (prependEvent) and the completion moment stay with the caller —
// they are UI concerns that legitimately differ per surface (the full-screen /log
// plays a root beat after router.back(); the sheet plays its beat in place), and
// keeping them out keeps lib/ free of a store/router dependency. Each caller calls
// prependEvent with the ids this helper returns.

import { noteGapEntry } from './gapWarningMemory';
import { getDb } from './db';
import { supabase } from './supabase';
import { syncPendingEvents, syncPendingMeals } from './sync';
import { triggerSignalRegenDebounced } from './signal';
import { triggerVomitAnalysis, triggerStoolAnalysis, claimAnalysisChain } from './analysis';
import { uploadPhoto, compressForUpload, persistCapture } from './storage';
import { uuid, OccurredConfidence } from './utils';
import {
  attachmentStillWanted,
  markAttachmentSyncedIfLive,
  purgeRemovedAttachment,
  withUploadInFlight,
} from './attachments';
import { isStoolEvent } from '../constants/eventTypes';
import { floorOnNow, insertFloorMarker, kickFloorChecks, owesFloorCheck, runOwingCheck } from './incidentFloorQueue';
import { previewFloorAfterWrite, type FloorAnnouncement } from './incidentFloorPreview';

// A photo the owner attached in the confirm. `takenAt` is the trusted EXIF ISO (or
// null); width/height are the source pixel dims kept only so compressForUpload can
// cap the true longest edge (B-352) — undefined falls back to measuring the image.
export interface SimpleEventAttachment {
  uri: string;
  takenAt: string | null;
  width?: number;
  height?: number;
}

export interface InsertSimpleEventParams {
  petId: string;
  // A non-meal/med/weight events.event_type: 'vomit' | 'diarrhea' | 'stool_normal'
  // | 'lethargy' | 'itch' | 'other'. Typed as string because the enum lives in
  // constants/eventTypes and the DB is the authority; the caller passes a validated key.
  eventType: string;
  // B-010 time fields — the caller derives these from the Saw-it/Found-it control
  // via buildTimeFields (lib/eventTimeEdit), so occurred_at, confidence and window
  // bounds always agree. occurred_at is the single derived point every existing
  // reader keys off; the window bounds carry the uncertainty.
  confidence: OccurredConfidence;
  occurredAt: Date;
  earliest: Date | null;
  latest: Date | null;
  source: 'manual' | 'exif' | 'now';
  notes: string | null;
  // Severity left the MVP (constants/eventTypes: hasSeverity is false for every
  // type), so this is always null today — kept as an explicit param so the write
  // shape matches the historical column and a future re-introduction has a seam.
  severity?: number | null;
  attachment?: SimpleEventAttachment | null;
}

export interface InsertSimpleEventResult {
  eventId: string;
  // ISO occurred_at written to the row — use this for prependEvent so the store
  // mirrors the DB exactly.
  occurredAtIso: string;
  // ISO created_at/updated_at written to the row.
  now: string;
  // Engines v3 PR-28b (CUL-1436) — the one read this log raised to a call on the phone's
  // own floor (§8.5, §6 item 3): its own (a vomit), or an earlier vomit's in its bout. Null
  // when the floor's keys are off, the log owes no re-check, or nothing was raised; never
  // an all-clear. The caller puts it on the completion card, and a photoless vomit whose
  // own read is call now routes to its record (PMD-14 = A, §6 item 2).
  floor: FloorAnnouncement | null;
}

// Write a simple event, attach its optional photo (firing the AI read for
// vomit/stool), push it to Supabase, and refresh the AI Signal. Throws only if the
// event row write fails — nothing is durably written in that case, so the caller's
// double-submit guard can release and a retry is safe. The photo, sync push and
// regen are best-effort and never throw into the caller: once the event row lands,
// the log has succeeded and a photo/sync hiccup must not read back as a failed log
// (which would send the owner to re-log and duplicate the record).
/** How long a log waits for the phone's own floor before showing its card without it
 *  (Engines v3 PR-28b). A handful of local reads; the bound is for a slow device. */
export const PREVIEW_BUDGET_MS = 300;

export async function insertSimpleEvent(
  params: InsertSimpleEventParams,
): Promise<InsertSimpleEventResult> {
  const db = getDb();
  const now = new Date().toISOString();
  const occurredAtIso = params.occurredAt.toISOString();
  const eventId = uuid();

  // The event row. Same columns/shape as app/log.tsx's non-meal branch wrote
  // inline (B-010: occurred_at is the derived point, the window bounds carry the
  // uncertainty, synced=0 queues it). Throws on failure → caller alerts + keeps
  // the tiles live; nothing is written, so a retry is clean.
  const writeEvent = () => db.runAsync(
    `INSERT INTO events
       (id, pet_id, event_type, occurred_at, severity, notes, source, occurred_at_source,
        occurred_at_confidence, occurred_at_earliest, occurred_at_latest,
        created_at, updated_at, synced)
     VALUES (?, ?, ?, ?, ?, ?, 'manual', ?, ?, ?, ?, ?, ?, 0)`,
    [
      eventId, params.petId, params.eventType, occurredAtIso,
      params.severity ?? null, params.notes, params.source,
      params.confidence,
      params.earliest ? params.earliest.toISOString() : null,
      params.latest ? params.latest.toISOString() : null,
      now, now,
    ],
  );
  // Engines v3 PR-28b (CUL-1436, §8.4) — a vomit or lethargy log owes the server a
  // re-check, and the debt is written in the SAME transaction as the event, so it survives
  // an app kill between the save and the network. With the floor's keys off, or any other
  // type, the write is the single statement it always was.
  const owesCheck = floorOnNow() && owesFloorCheck(params.eventType);
  if (owesCheck) {
    await runOwingCheck(db, writeEvent, () => insertFloorMarker(db, eventId, params.petId));
  } else {
    await writeEvent();
  }
  // CUL-3665: the kept gap warning follows a new entry, so a failed check does not miss it.
  noteGapEntry(eventId, occurredAtIso, { petId: params.petId, type: params.eventType });

  // Photo attachment (optional). Deliberately AFTER the event is committed and
  // best-effort: the event IS the record, the photo an enrichment — so a photo
  // failure never fails a committed log (and so can never send the owner to re-log
  // and write a duplicate event). insertMeal draws the same line around its
  // last_used_at touch.
  if (params.attachment) {
    await attachPhotoBestEffort(db, eventId, params.petId, params.eventType, params.attachment, now);
  }

  // Push immediately (events before meals — meals FK → events.id) so the event
  // reaches Supabase without waiting for the next foreground/reconnect.
  // Fire-and-forget, mirroring app/log.tsx's non-meal tail. CUL-3197 — the row is
  // committed above, so a synchronous throw here is caught: a rejection would skip the
  // floor preview below (the phone's own call-now line) and the owner's retry would
  // write the episode twice.
  try {
    syncPendingEvents()
      .then(() => syncPendingMeals())
      .catch((e) => console.error('[insertSimpleEvent] sync push failed:', e));
  } catch (e) {
    console.error('[insertSimpleEvent] saved, but the sync push failed to start:', e);
  }

  // Freshness (§2): a new symptom can change the cached insight set, so refresh
  // the AI Signal. Debounced so several logs in one sitting collapse into one
  // regen. Fire-and-forget — home re-reads cache on focus.
  // CUL-3177 — the row is committed above, so nothing from here down may reject this
  // function: a rejection reads to the caller as "nothing saved", and the owner's retry
  // writes the episode twice. Each synchronous tail step is caught and logged.
  try {
    triggerSignalRegenDebounced(params.petId);
  } catch (e) {
    console.error('[insertSimpleEvent] saved, but the Signal regen failed to start:', e);
  }

  // The phone's own floor over its rows, said at once (§8.5), then the server's re-check
  // (held by the drain until the event has landed). Never throws.
  let floor: FloorAnnouncement | null = null;
  if (owesCheck) {
    // Bounded: the card waits on this, and a log must close at local-write speed
    // (Principle 1). A preview that has not answered in time is simply not said; the
    // server's re-check still runs, and its answer can still land on the card.
    let timer: ReturnType<typeof setTimeout> | null = null;
    floor = await Promise.race([
      previewFloorAfterWrite(eventId),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), PREVIEW_BUDGET_MS);
      }),
    ]);
    if (timer) clearTimeout(timer);
    try {
      kickFloorChecks();
    } catch (e) {
      console.error('[insertSimpleEvent] saved, but the floor re-check failed to start:', e);
    }
  }

  return { eventId, occurredAtIso, now, floor };
}

// Insert the attachment row and kick off the compress → upload → AI-read chain.
// Wrapped so a failure NEVER throws past the already-committed event (see the
// caller's rationale). The upload/analysis chain is the exact sequence app/log.tsx
// ran inline: persist the capture off the OS cache (B-104), insert the local row
// synced=0, then async compress (B-352) + upload + upsert + mark synced, and only
// then trigger the per-incident read (B-027 vomit / B-247 stool) — the read is
// gated on the row actually landing in Supabase so the function can read it.
async function attachPhotoBestEffort(
  db: ReturnType<typeof getDb>,
  eventId: string,
  petId: string,
  eventType: string,
  attachment: SimpleEventAttachment,
  now: string,
): Promise<void> {
  try {
    const attId = uuid();
    const storagePath = `${petId}/${eventId}/${attId}.jpg`;
    const localUri = persistCapture(attachment.uri, `${attId}.jpg`);
    await db.runAsync(
      `INSERT INTO event_attachments
         (id, event_id, pet_id, local_uri, storage_path, mime_type, taken_at, synced, created_at)
       VALUES (?, ?, ?, ?, ?, 'image/jpeg', ?, 0, ?)`,
      [attId, eventId, petId, localUri, storagePath, attachment.takenAt ?? null, now],
    );
    const isVomit = eventType === 'vomit';
    // Both stool event_type values (formed + loose) carry a photographed read.
    // The shared predicate (CUL-802) is the same one the log surfaces route on and
    // the detail screen renders on, so "which logs get a read" cannot mean one
    // thing here and another at the door.
    const isStool = isStoolEvent(eventType);
    // CUL-801 — claim this event's first read BEFORE the compress/upload starts.
    // The claim is taken SYNCHRONOUSLY, inside the await this function's caller
    // is already holding, so it is in place before insertSimpleEvent resolves and
    // the incident screen (CUL-800) can never mount into a gap ahead of it. A
    // screen that mounts mid-upload then awaits this chain instead of starting a
    // second read. Photo events with no per-incident read hold no claim.
    const readClaim = isVomit || isStool ? claimAnalysisChain(eventId) : null;
    // Async so it doesn't delay the caller's completion beat. Self-contained: a
    // failure here is logged and dropped (the local row stays synced=0 and the
    // queue retries; the lazy detail-open trigger analyzes once the row is up).
    void withUploadInFlight(attId, async () => {
      let invoked = false;
      // CUL-639 — the owner can remove this log (Undo, History, the event screen)
      // at any point in this chain, and a removed log's photo must not reach the
      // server or be read. So the chain asks again at each step that would put it
      // there, and if the log is gone it finishes the removal itself.
      const abandon = () => purgeRemovedAttachment({ id: attId, storage_path: storagePath });
      try {
        const uploadUri = await compressForUpload(attachment.uri, attachment.width, attachment.height);
        if (!(await attachmentStillWanted(attId))) { await abandon(); return; }
        await uploadPhoto('nyx-event-attachments', storagePath, uploadUri);
        if (!(await attachmentStillWanted(attId))) { await abandon(); return; }
        const { error: attErr } = await supabase.from('event_attachments').upsert(
          {
            id: attId, event_id: eventId, pet_id: petId,
            storage_path: storagePath, mime_type: 'image/jpeg', taken_at: attachment.takenAt ?? null,
          },
          { onConflict: 'id' },
        );
        // Only mark synced + analyze if the row actually landed (supabase-js
        // returns errors rather than throwing) — the trap B-027 documented.
        if (attErr) {
          console.warn('[insertSimpleEvent] event_attachment upsert failed:', attErr.message);
          // The object is up even though the row is not. A live log leaves it for
          // the queue's retry; a removed one takes it back down now.
          if (!(await attachmentStillWanted(attId))) await abandon();
          return;
        }
        // The last check, and the one that closes the window: marking synced only
        // while the event is live is a single statement, so a removal cannot land
        // between the check and the mark. Not marked means the log was removed
        // while the row went up, so take the object and the row back down. A
        // removal AFTER this point finds the photo synced; Undo re-queues it and
        // the queue's purge deletes it (lib/attachments.ts).
        if (!(await markAttachmentSyncedIfLive(db, attId))) { await abandon(); return; }
        // AWAITED, where this was fire-and-forget: the claim has to settle on the
        // invoke's real outcome, because that is what releases a waiting incident
        // screen — at the right moment, and with a truthful flag. The trigger
        // itself never throws (it returns { error }), and nothing downstream of
        // here waits on this IIFE, so the await costs the owner nothing.
        // No read for a log removed by now: it would spend the owner's per-incident
        // cap on an incident they took back. Undo has already re-queued the photo
        // for the purge, so nothing else is owed here.
        if ((isVomit || isStool) && (await attachmentStillWanted(attId))) {
          const { error: readErr } = isVomit
            ? await triggerVomitAnalysis(eventId)
            : await triggerStoolAnalysis(eventId);
          if (readErr) console.warn('[insertSimpleEvent] per-incident read trigger failed:', readErr);
          invoked = !readErr;
        }
      } catch (e) {
        console.error('[insertSimpleEvent] photo upload failed:', e);
      } finally {
        // Every exit settles — including the attErr early return and the catch.
        // A chain that died before its read settles FALSE, which is what lets a
        // waiting screen trigger its own rather than watch for a row nothing is
        // going to write.
        readClaim?.settle(invoked);
      }
    });
  } catch (e) {
    // The attachment ROW insert failed — the event is already committed, so keep
    // the log and drop the photo rather than surface a false "log failed".
    console.error('[insertSimpleEvent] attachment row insert failed (event still saved):', e);
  }
}
