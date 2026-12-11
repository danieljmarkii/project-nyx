// The one door to a service-role Storage read (CUL-1456).
//
// Why this exists: storage-js `download()` builds `${url}/object/${bucket}/${path}` without
// encoding the path, so the URL parser collapses `..`, `%2e%2e` and `.%2E` segments before the
// request leaves. A key stored as `PB/../PA/EA/x.jpg` passes a prefix test on `PB/` and fetches
// `PA/EA/x.jpg`. The service role bypasses every Storage policy, so a prefix CHECK on the row
// does not protect the object read. `remove()` sends its paths in a JSON body and is not
// affected, which is why the "Storage keys are opaque" reasoning held there and nowhere else.
//
// The fix is a shape, not a blocklist: every segment must be `[A-Za-z0-9_-]+` (the last one
// plus one allowed extension), the segment count is exact, and each caller names what each
// segment must equal or match. A dot, a percent sign, a backslash, an empty segment or a
// leading slash fails before any caller rule is read. `guards/storageKey` (storageKey.test.ts)
// fails the build on any `.download(` or signed-URL mint under supabase/functions outside this
// file, so no caller reaches Storage without passing here.

import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'

/** A lower- or upper-case UUID, as one path segment. */
export const UUID_SEGMENT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const SAFE_SEGMENT = /^[A-Za-z0-9_-]+$/
const MAX_KEY_LENGTH = 512

/**
 * A string must equal the segment (case-insensitively: every exact segment a caller names is a
 * verified UUID, and `uuid::text` prints lower case while a request may not). A RegExp must match.
 */
export type SegmentRule = string | RegExp

export interface KeyShape {
  /** One rule per segment, in order; the key has exactly this many segments. The last rule
   *  applies to the file name without its extension. */
  segments: readonly SegmentRule[]
  /** The extensions the last segment may carry, lower case, without the dot. */
  extensions: readonly string[]
}

/** Why a key is refused, or null when it has exactly the shape. Never echoes the key. */
export function storageKeyRefusal(path: unknown, shape: KeyShape): string | null {
  if (typeof path !== 'string' || path.length === 0) return 'not a string'
  if (path.length > MAX_KEY_LENGTH) return 'too long'
  const parts = path.split('/')
  if (parts.length !== shape.segments.length) return 'wrong segment count'
  const last = parts[parts.length - 1]
  const dot = last.lastIndexOf('.')
  if (dot <= 0) return 'no extension'
  const ext = last.slice(dot + 1)
  if (!shape.extensions.includes(ext)) return 'extension not allowed'
  const names = [...parts.slice(0, -1), last.slice(0, dot)]
  for (let i = 0; i < names.length; i++) {
    const seg = names[i]
    if (!SAFE_SEGMENT.test(seg)) return `segment ${i} has a character outside [A-Za-z0-9_-]`
    const rule = shape.segments[i]
    const ok = typeof rule === 'string' ? rule.length > 0 && seg.toLowerCase() === rule.toLowerCase() : rule.test(seg)
    if (!ok) return `segment ${i} is not the one this read is scoped to`
  }
  return null
}

export function isStorageKey(path: unknown, shape: KeyShape): path is string {
  return storageKeyRefusal(path, shape) === null
}

// ── The shapes every caller reads through ────────────────────────────────────

export const PHOTO_EXTENSIONS = ['jpg', 'jpeg', 'png', 'heic', 'webp'] as const

/** `nyx-event-attachments`: `{petId}/{folder}/{attachmentId}.{ext}`. The writers in the app build
 *  the folder from the event id (`lib/simpleEvent.ts`, `app/event/[id].tsx`, `app/edit-event.tsx`),
 *  but production holds keys whose folder is a UUID that is no longer the row's `event_id` (51 of
 *  135 rows on 2026-12-08, every one under its own pet). So the folder is held to the safe charset
 *  and only the pet is bound: segment 0 is the tenancy boundary, and a key that names another
 *  folder of the same pet reads that owner's own photo. Binding the event would make those photos
 *  unreadable, which turns a photo read into "couldn't read" (CUL-1456). */
export function eventPhotoShape(petId: string): KeyShape {
  return { segments: [petId, SAFE_SEGMENT, UUID_SEGMENT], extensions: PHOTO_EXTENSIONS }
}

/** `nyx-food-photos`: `{foodId}/{name}.jpg`. The name varies (`0-front`, `0-q{token}-front`), so
 *  it is held to the safe charset only; the owned food id and the segment count do the scoping. */
export function foodPhotoShape(foodId: string): KeyShape {
  return { segments: [foodId, SAFE_SEGMENT], extensions: ['jpg'] }
}

/** `nyx-medication-photos`: `{uid}/{medicationItemId}/{slot}.jpg`. */
export function medicationLabelShape(uid: string, slot: string): KeyShape {
  return { segments: [uid, SAFE_SEGMENT, slot], extensions: ['jpg'] }
}

/** `nyx-vet-reports`: `{petId}/{reportId}.html` (migration 113's row-key CHECK). */
export function savedCopyShape(petId: string): KeyShape {
  return { segments: [petId, UUID_SEGMENT], extensions: ['html'] }
}

/** `nyx-vet-documents`: `{petId}/{documentId}.{ext}` (migration 044's contract: the key is
 *  derived from the document id, `lib/vetDocuments.ts` buildVetDocumentPath). Both segments
 *  are bound: the verified pet, and the row's own id, so a row cannot name another row's
 *  object (CUL-3024, spec §7.2 step 5). */
export function vetDocumentShape(petId: string, documentId: string): KeyShape {
  return { segments: [petId, documentId], extensions: ['jpg', 'jpeg', 'png', 'pdf'] }
}

// ── The download ─────────────────────────────────────────────────────────────

type Bucket = ReturnType<SupabaseClient['storage']['from']>
export type DownloadOptions = Parameters<Bucket['download']>[1]

export class StorageKeyRefused extends Error {
  constructor(bucket: string, reason: string) {
    super(`storage key refused for ${bucket}: ${reason}`)
    this.name = 'StorageKeyRefused'
  }
}

export type CheckedDownload =
  | { data: Blob; error: null; refused: false }
  | { data: null; error: Error; refused: boolean }

/**
 * Download `path` from `bucket` only if it has exactly `shape`. A refused key never reaches
 * Storage: it comes back as `{ refused: true }` and the caller takes its existing failure path.
 */
export async function checkedDownload(
  client: SupabaseClient,
  bucket: string,
  path: string,
  shape: KeyShape,
  options?: DownloadOptions,
): Promise<CheckedDownload> {
  const reason = storageKeyRefusal(path, shape)
  if (reason !== null) return { data: null, error: new StorageKeyRefused(bucket, reason), refused: true }
  const { data, error } = await client.storage.from(bucket).download(path, options)
  if (error || !data) return { data: null, error: error ?? new Error('no data'), refused: false }
  return { data, error: null, refused: false }
}
