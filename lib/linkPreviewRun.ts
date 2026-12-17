// The record's caller of the preview reader (Links PR-04, CUL-3182; spec
// docs/nyx-links-requirements.md §3.2, §4.1, §4.3).
//
// `lib/linkPreview.ts` (PR-03b) reads; this module decides what a read may WRITE:
//
//   • Add never waits on it (criterion 3). The sheet starts a read the moment the field
//     holds a link it may save; Add writes the row as `pending`; the read's answer is
//     written onto that row whenever it lands, through `updateEventLink`, the one writer.
//   • Only the adding phone writes the preview fields (§4.3). A stored title is never
//     replaced: the read is applied once, to a row this session just made.
//   • A read that outlived its session is DROPPED (CUL-3236, instance 2). The sign-out
//     epoch is captured before the read; if it moved by the time the answer lands, nothing
//     is written and a thumbnail the reader already wrote is deleted. The reader's own
//     fence covers a read that lands DURING a sign-out; this covers one that lands after
//     the fence has lowered, into a fresh transient folder that belongs to nobody.
//
// Nothing here logs, reports or stores an address (§6).

import { File } from 'expo-file-system';

import { getDb } from './db';
import { updateEventLink } from './eventLinks';
import { linkHostFor } from './linkHosts';
import type { LinkPreview } from './linkPage';
import { readLinkPreview, readLinkThumbnail, thumbnailDirectory, type ReadResult } from './linkPreview';
import { currentSignOutEpoch } from './signOutEpoch';

/** A read in flight, started by the sheet, with the session it belongs to. */
export interface LinkRead {
  address: string;
  epoch: number;
  result: Promise<ReadResult>;
}

/** Start reading an address the field has accepted. Never throws; a failure is the host card. */
export function startLinkRead(address: string): LinkRead {
  const epoch = currentSignOutEpoch();
  return { address, epoch, result: readLinkPreview(address) };
}

export interface AppliedRead {
  preview: LinkPreview | null;
  /** The answer was a network failure: offline at add (§5.4). */
  offline: boolean;
  /** A cached thumbnail, when the preview was ok and the rich card is on. */
  thumbUri: string | null;
}

/** Whether the row is still live: a link removed while its read was in flight gets no thumbnail. */
async function stillLive(rowId: string): Promise<boolean> {
  const row = await getDb().getFirstAsync<{ id: string }>(
    'SELECT id FROM event_links WHERE id = ? AND deleted_at IS NULL',
    [rowId],
  );
  return row !== null;
}

function sessionEnded(epoch: number): boolean {
  return currentSignOutEpoch() !== epoch;
}

function deleteQuietly(uri: string): void {
  try {
    const f = new File(uri);
    if (f.exists) f.delete();
  } catch {
    // A file that cannot be deleted here is still inside the transient folder the next
    // sign-out clears; nothing else names it.
  }
}

/**
 * Write a read's answer onto the row Add made, then fetch its thumbnail. Returns null when
 * the session ended under it (nothing written, any thumbnail deleted). Throws only what
 * `updateEventLink` throws, for the caller to keep the host card and say nothing: a failed
 * preview never blocks the save (criterion 3), and the row is already saved.
 */
export async function applyLinkRead(
  rowId: string,
  read: LinkRead,
  opts: { thumbnail: boolean },
): Promise<AppliedRead | null> {
  const { preview, failure } = await read.result;
  if (sessionEnded(read.epoch)) return null;
  const host = linkHostFor(read.address);
  await updateEventLink(rowId, {
    title: preview.status === 'ok' ? preview.title : null,
    site_name: host?.name ?? null,
    kind: preview.kind,
    preview_status: preview.status,
  });
  const offline = failure === 'network' || failure === 'timeout';
  if (!opts.thumbnail || preview.status !== 'ok' || !preview.imageUrl) {
    return { preview, offline, thumbUri: null };
  }
  if (!(await stillLive(rowId))) return { preview, offline, thumbUri: null };
  const thumb = await readLinkThumbnail(preview.imageUrl, rowId);
  if (sessionEnded(read.epoch)) {
    if (thumb.uri) deleteQuietly(thumb.uri);
    return null;
  }
  // Removed while the image was read: no file outlives the row that named it.
  if (thumb.uri && !(await stillLive(rowId))) {
    deleteQuietly(thumb.uri);
    return { preview, offline, thumbUri: null };
  }
  return { preview, offline, thumbUri: thumb.uri };
}

/** The cached thumbnail for a row, if this phone holds one (the reader names it by the row's id). */
export function cachedThumbnailFor(rowId: string): string | null {
  try {
    const dir = thumbnailDirectory();
    if (!dir.exists) return null;
    for (const entry of dir.list()) {
      if (entry instanceof File && entry.name.startsWith(`${rowId}.`)) return entry.uri;
    }
  } catch {
    // An unreadable cache is no thumbnail: the host card.
  }
  return null;
}

/**
 * Remove a row's cached thumbnail: its Undo lapsed, or Undo wrote a NEW row (T-13), which
 * starts as the host card. Either way no file outlives the row that named it.
 */
export function dropCachedThumbnail(rowId: string): void {
  const uri = cachedThumbnailFor(rowId);
  if (uri) deleteQuietly(uri);
}
