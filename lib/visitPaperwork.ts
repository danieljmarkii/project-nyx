// Paperwork photographed at a visit — the capture, and the pointer the in-room one
// needs (CUL-902 / VV-4).
//
// THE PROBLEM. "At the vet" (mock C1) offers *Photograph the paperwork*, and the
// photo goes to Vet Files under the visit's pet. But the `vet_visits` row does not
// exist yet — spec §5.1 is explicit that the in-room draft lives on the APPOINTMENT
// precisely so no phantom visit is minted to hold typing — so there is nothing for
// `vet_documents.vet_visit_id` to point at. The link is made at the D1 save, and
// something has to remember which documents to link.
//
// WHY NOT A COLUMN. It would be a migration, and a migration is its own PR
// (§ Git Workflow). `vet_appointments.questions` is the only JSON on the row and it
// is CHECKed as an array of question objects (migration 066); smuggling document ids
// through it would be a second meaning on a column with a stated one.
//
// WHY A DEVICE-LOCAL STORE IS HONEST HERE, and this is the whole argument: the
// pointer is a CONVENIENCE, never the record. The document itself is already filed —
// a real `vet_documents` row under the right pet, pushed by the ordinary queue,
// visible in Vet Files. Losing the pointer costs the automatic link, and the owner
// can still set it from the document's own detail screen (VF-4's visit-link row),
// which is the sanctioned door for exactly this. Nothing about the health record
// depends on a key in AsyncStorage. Contrast the draft and the ticks, which ARE the
// record and therefore live in SQLite and sync.
//
// ONE KEY, NOT A KEY PER APPOINTMENT — for the wipe, not the write. `lib/signalFold.ts`
// states the same reason: a key PREFIX cannot be removed by name, so a per-appointment
// scheme leaves the next account on a shared device to inherit whatever the previous
// owner left behind. One key is one `removeItem` in `wipeLocalSession`.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { currentSignOutEpoch } from './signOutEpoch';
import { syncPendingVetDocuments } from './sync';
import {
  buildVetDocumentRows,
  insertVetDocumentRows,
  rejectedPickMessage,
  screenPickedFiles,
} from './vetDocumentCapture';
import { pickVetImages, pickVetPdfs } from './vetDocumentPickers';

export const VISIT_PAPERWORK_STORAGE_KEY = 'nyx.visitPaperwork';

/** appointment id → the `document_group_id`s captured against it, oldest first. */
export type VisitPaperworkStore = Record<string, string[]>;

/**
 * How many appointments' pointers are kept. The store is pruned to the most
 * recently touched entries on every write, so a device that never logs a visit
 * cannot grow this unboundedly.
 *
 * Insertion order is the proxy for recency: `JSON.parse` preserves the key order of
 * the object it read, and every write re-inserts the touched key at the end (the
 * entry is deleted before it is set below), so the oldest entries are at the front.
 */
const MAX_TRACKED_APPOINTMENTS = 20;

/**
 * The store, and whether the read answered. A read that threw is NOT an empty store
 * (CUL-2975, the shape of `lib/visitHeldSwitch.ts`): for a reader the two have the same
 * safe answer (offer no automatic link, and never take the in-room screen down over a
 * cache), but a write built on it would drop every other appointment's pointers.
 */
async function readStore(): Promise<{ store: VisitPaperworkStore; answered: boolean }> {
  let raw: string | null = null;
  try {
    raw = await AsyncStorage.getItem(VISIT_PAPERWORK_STORAGE_KEY);
  } catch (e) {
    console.warn('[visitPaperwork] read failed:', e);
    return { store: {}, answered: false };
  }
  return { store: parseStore(raw), answered: true };
}

function parseStore(raw: string | null): VisitPaperworkStore {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: VisitPaperworkStore = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!Array.isArray(value)) continue;
      const ids = value.filter((v): v is string => typeof v === 'string');
      if (ids.length > 0) out[key] = ids;
    }
    return out;
  } catch {
    console.warn('[visitPaperwork] store was not valid JSON — read as empty');
    return {};
  }
}

/** Whether the write landed: the capture tells the owner when it did not (CUL-2979). */
async function writeStore(store: VisitPaperworkStore): Promise<boolean> {
  try {
    await AsyncStorage.setItem(VISIT_PAPERWORK_STORAGE_KEY, JSON.stringify(store));
    return true;
  } catch (e) {
    // Best-effort by design (see the header): the document is already saved, and a
    // failure here costs the automatic link, nothing else.
    console.warn('[visitPaperwork] write failed:', e);
    return false;
  }
}

// ONE CHANGE AT A TIME (CUL-2979, the `lib/visitHeldSwitch.ts` shape). Every writer is a
// read-modify-write of one key, so two in one frame drop each other's change, and a
// remember that read before sign-out's wipe would write the previous owner's pointers
// back after it. The wipe joins the same queue, so `lib/session.ts` needs no change.
let chain: Promise<unknown> = Promise.resolve();
function queued<T>(op: () => Promise<T>): Promise<T> {
  const run = chain.then(op, op);
  chain = run.catch(() => undefined);
  return run;
}

/** The documents captured in the room against this appointment, oldest first. */
export async function readPaperworkFor(appointmentId: string): Promise<string[]> {
  await chain;
  const { store } = await readStore();
  return store[appointmentId] ?? [];
}

/**
 * Remember a document group captured against this appointment. Idempotent. Resolves whether
 * the pointer is in the store: false when the read threw (it does not write over a store it
 * could not read, CUL-2975) or the write threw.
 * The document is filed either way; false means Save can link it only from the screen.
 *
 * `signOutEpoch` is the one the capture took BEFORE the camera opened, and it is required: a
 * capture still open when the account signs out (on another phone, or a refresh that fails)
 * calls this after the wipe, and the queue alone would let it write the previous owner's
 * pointer into the next account's store. A moved epoch writes nothing and resolves false.
 */
export function rememberPaperwork(appointmentId: string, groupId: string, signOutEpoch: number): Promise<boolean> {
  return queued(async () => {
    if (currentSignOutEpoch() !== signOutEpoch) return false;
    const { store, answered } = await readStore();
    if (!answered) return false;
    const existing = store[appointmentId] ?? [];
    if (existing.includes(groupId)) return true;
    // Delete before set so the touched appointment moves to the END of the insertion
    // order, which is what makes the prune below drop the least recently touched.
    delete store[appointmentId];
    store[appointmentId] = [...existing, groupId];

    const keys = Object.keys(store);
    for (const stale of keys.slice(0, Math.max(0, keys.length - MAX_TRACKED_APPOINTMENTS))) {
      delete store[stale];
    }
    return writeStore(store);
  });
}

/** Drop an appointment's pointers — called once its documents have been linked. */
export function forgetPaperwork(appointmentId: string): Promise<void> {
  return queued(async () => {
    const { store, answered } = await readStore();
    if (!answered || !(appointmentId in store)) return;
    delete store[appointmentId];
    await writeStore(store);
  });
}

/**
 * Sign-out wipe. Wired into `wipeLocalSession` BY NAME (`lib/session.ts`) — the
 * FR-9 parity rule: wipe every place account state rests, not just SQLite. A
 * document-group id is a pointer into the previous owner's health record, and a
 * shared device must not carry it into the next account. Queued, and the queue runs in call
 * order: a change called before the wipe lands first and is then wiped. A remember called
 * after it is stopped by the sign-out epoch it carries (see `rememberPaperwork`).
 */
export function clearVisitPaperwork(): Promise<void> {
  return queued(async () => {
    try {
      await AsyncStorage.removeItem(VISIT_PAPERWORK_STORAGE_KEY);
    } catch (e) {
      console.warn('[visitPaperwork] wipe failed:', e);
    }
  });
}

/**
 * What the in-room capture says when `rememberPaperwork` resolved false. The photo is in Vet
 * Files and on the screen, so Save still links it; leaving the screen first is what loses
 * the link, and Vet Files' own visit row is the way back.
 */
export function paperworkNotRememberedNotice(petName: string): { title: string; body: string } {
  return {
    title: 'Saved to Vet Files, not linked to this visit',
    body: `It’s in ${petName}’s Vet Files. Save the visit before you leave this screen and the photo will be filed under it, or file it from Vet Files later.`,
  };
}

// ── The capture itself ──────────────────────────────────────────────────────────
//
// Both visit screens photograph paperwork — "At the vet" in the room and "How did it
// go?" afterwards — and they differ only in what they do with the result (the
// in-room one remembers a pointer, the after-visit one links the visit that now
// exists). The capture is therefore ONE function rather than two copies of the
// screen-picker-screen-insert sequence, which is how `app/vet-files.tsx` and a second
// caller would otherwise drift on the parts that matter: the size screen, the group
// shape, and the push.


export interface PaperworkCapture {
  /** The document group that was created, or null when nothing was saved. */
  groupId: string | null;
  /** An owner-facing sentence about files that were refused, or null. */
  skipped: string | null;
}

/**
 * Photograph the paperwork, into this pet's Vet Files.
 *
 * NO DOCUMENT TYPE IS ASKED (Vet Files D11 — capture stays zero-decision), and the
 * pages of one capture stay ONE document, which is the discharge sheet the owner is
 * actually holding. `vet_visit_id` is left NULL here: D7 forbids an upload minting or
 * dating a visit, so the LINK is the caller's, made afterwards to a visit the owner
 * created themselves.
 *
 * Camera only. The room is the use case, and a Photos/Files picker in front of
 * someone holding an animal is a browse where a shutter belongs; the full source list
 * lives on Vet Files, which is one tap from the saved document.
 */
export async function captureVisitPaperwork(petId: string): Promise<PaperworkCapture> {
  const picked = await pickVetImages('camera');
  if (picked.length === 0) return { groupId: null, skipped: null };

  const screened = screenPickedFiles(picked);
  const skipped = rejectedPickMessage(screened);
  if (screened.accepted.length === 0) return { groupId: null, skipped };

  const rows = buildVetDocumentRows({ petId, source: 'camera', pages: screened.accepted });
  await insertVetDocumentRows(rows);
  // Fire-and-forget: the push is the backup, not the save — which is what the
  // offline line promises on every surface that says it.
  syncPendingVetDocuments().catch((e) => console.warn('[visitPaperwork] document push failed:', e));

  return { groupId: rows[0]?.document_group_id ?? null, skipped };
}

// ── Results that arrive after the visit (CUL-2759) ─────────────────────────────
//
// Bloodwork, a culture, a biopsy: the answer comes back days after the visit it belongs
// to. The saved visit's *Results arrived?* files it there, with the same capture as the
// paperwork above (one document, camera, no type asked) and two differences that are the
// point of the door:
//   • it is LINKED AT INSERT. The visit already exists and the owner is standing on it,
//     so the rows carry `vet_visit_id` from the first write. Linking afterwards would be
//     a second write the first push can race past, leaving the document on the server
//     unlinked until some later drain. D7 still holds: the link points at a visit the
//     owner created and touches `vet_visits` in no way.
//   • it is TYPED as results (kind `lab_result`), because the owner told us what it is by
//     choosing this door. The title stays NULL, as every fresh capture's does: a stored
//     "Results" could not be told from one the owner typed, and the document would lose its
//     Name affordance. The visit page names an untitled result from its kind
//     (`visitDocumentLabel`), and Vet Files shows its Lab result pill.
export const VISIT_RESULTS_KIND = 'lab_result' as const;

//
// TWO SOURCES, unlike the in-room capture. This door is used at home, days later, and
// results arrive as a printout (the camera) or as a PDF from an email or a clinic portal
// (Files). Grouping is Vet Files' own (§4.4): the camera's pages are one document, and
// each PDF is its own document, because two lab PDFs are two records.
export type VisitResultsSource = 'camera' | 'files';

/** Results into this pet's Vet Files, filed under the visit, typed as results. */
export async function captureVisitResults(
  petId: string,
  visitId: string,
  source: VisitResultsSource = 'camera',
): Promise<PaperworkCapture> {
  const picked = source === 'files' ? await pickVetPdfs() : await pickVetImages('camera');
  if (picked.length === 0) return { groupId: null, skipped: null };

  const screened = screenPickedFiles(picked);
  const skipped = rejectedPickMessage(screened);
  if (screened.accepted.length === 0) return { groupId: null, skipped };

  const groups = source === 'files' ? screened.accepted.map((file) => [file]) : [screened.accepted];
  const rows = groups
    .flatMap((pages) => buildVetDocumentRows({ petId, source, pages, kind: VISIT_RESULTS_KIND }))
    .map((row) => ({ ...row, vet_visit_id: visitId }));
  await insertVetDocumentRows(rows);
  syncPendingVetDocuments().catch((e) => console.warn('[visitPaperwork] results push failed:', e));

  return { groupId: rows[0]?.document_group_id ?? null, skipped };
}

// ── What the vet sent, on a call, text or email (CUL-2767) ─────────────────────
//
// Vet contacts §4.3: a contact's *What the vet sent* takes what arrived on the owner's phone.
// Mostly SCREENSHOTS of a text thread, so the Photos multi-select leads, and Vet Files' own
// grouping holds (§4.4): one pick of screenshots is ONE document, each PDF its own, a photo of a
// printed sheet one. Each document keeps the date its pages carry (`document_date`, from EXIF,
// else today), because one contact spans days: the call Monday, the drug name texted Tuesday.
//
// LINKED AT INSERT, like results: the contact exists and the owner is standing on it, so the rows
// carry `vet_visit_id` from the first write. D7 still holds: the link names a record the owner
// created and touches `vet_visits` in no way. Kind stays the D11 default: the owner told us
// nothing about what it is, and a screenshot is not a lab result.
export type ContactDocumentSource = 'photo_library' | 'files' | 'camera';

export async function captureContactDocuments(
  petId: string,
  visitId: string,
  source: ContactDocumentSource,
): Promise<PaperworkCapture> {
  const picked = source === 'files' ? await pickVetPdfs() : await pickVetImages(source);
  if (picked.length === 0) return { groupId: null, skipped: null };

  const screened = screenPickedFiles(picked);
  const skipped = rejectedPickMessage(screened);
  if (screened.accepted.length === 0) return { groupId: null, skipped };

  const groups = source === 'files' ? screened.accepted.map((file) => [file]) : [screened.accepted];
  const rows = groups
    .flatMap((pages) => buildVetDocumentRows({ petId, source, pages }))
    .map((row) => ({ ...row, vet_visit_id: visitId }));
  await insertVetDocumentRows(rows);
  syncPendingVetDocuments().catch((e) => console.warn('[visitPaperwork] contact document push failed:', e));

  return { groupId: rows[0]?.document_group_id ?? null, skipped };
}
