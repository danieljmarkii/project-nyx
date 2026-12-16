// The one display name for a clip or a link (docs/nyx-links-requirements.md
// §5.1), used by every card and the visit row:
//   1. the owner's name for it;
//   2. else the opening of the log's note, verbatim, in quotes;
//   3. else, for a link, a stored title that passes the file-name test;
//   4. else "Video" for a phone clip, or the host's name for a link
//      ("Google Drive video" only when the kind is proven, else "Google Drive link").
// A fetched page title never stands as the name (T-14): a stranger's page
// title once sat in bold under a "worth a call" read. A file's own name is not
// a page title, which is why step 3 admits only that.

import { linkHostFor, type LinkKind } from './linkHosts';

export type ClipSource = 'link' | 'device';

export interface ClipNameInput {
  source: ClipSource;
  /** The owner's name for it. */
  label: string | null;
  /** The log's note. */
  note: string | null;
  /** The stored fetched title (links only). */
  title: string | null;
  /** The saved address (links only). */
  address: string | null;
  kind: LinkKind | null;
}

export type ClipNameFrom = 'label' | 'note' | 'file_name' | 'fallback';

export interface ClipName {
  text: string;
  from: ClipNameFrom;
}

/** How much of the note's first line the name carries before it is cut. */
export const NOTE_OPENING_MAX = 40;

const MEDIA_FILE_RE = /^[^/\\:*?"<>|\r\n]{1,80}\.(mov|mp4|m4v|avi|mkv|webm|3gp|hevc|mts|jpe?g|png|heic|gif)$/i;
const VIDEO_FILE_RE = /\.(mov|mp4|m4v|avi|mkv|webm|3gp|hevc|mts)$/i;

/** Whether a title is a file's own name (`IMG_4821.MOV`), the only fetched title that may name a card. */
export function isFileNameTitle(title: string): boolean {
  return MEDIA_FILE_RE.test(title.trim());
}

/** Whether a file name is a video's. */
export function isVideoFileName(title: string): boolean {
  return isFileNameTitle(title) && VIDEO_FILE_RE.test(title.trim());
}

function noteOpening(note: string): string | null {
  const firstLine = note.trim().split(/\r?\n/, 1)[0].trim();
  if (firstLine.length === 0) return null;
  const chars = Array.from(firstLine);
  if (chars.length <= NOTE_OPENING_MAX) return firstLine;
  const cut = chars.slice(0, NOTE_OPENING_MAX).join('');
  const atWord = cut.lastIndexOf(' ');
  // Cut at a word when one ends in the back half; a single long word is cut where it stands.
  const kept = atWord >= NOTE_OPENING_MAX / 2 ? cut.slice(0, atWord) : cut;
  return `${kept.trimEnd()}…`;
}

export function clipDisplayName(input: ClipNameInput): ClipName {
  const label = input.label?.trim();
  if (label) return { text: label, from: 'label' };

  const opening = input.note ? noteOpening(input.note) : null;
  if (opening) return { text: `“${opening}”`, from: 'note' };

  if (input.source === 'device') return { text: 'Video', from: 'fallback' };

  // Only a file host's title is the file's own name. Anywhere else a title shaped
  // like one ("Call 555 now.jpg") is a stranger's page title, and T-14 holds.
  const host = input.address ? linkHostFor(input.address) : null;
  const title = input.title?.trim();
  if (title && host?.ogTitleOnly && isFileNameTitle(title)) return { text: title, from: 'file_name' };

  const hostName = host?.name ?? 'Web';
  return { text: `${hostName} ${input.kind === 'video' ? 'video' : 'link'}`, from: 'fallback' };
}
