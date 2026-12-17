// The record's Videos and links section, as words (Links PR-04, CUL-3182; spec
// docs/nyx-links-requirements.md §2.1, §2.3, §5). Pure: no I/O, no React, so every string
// an owner reads on a card, its menu, its Undo row and the add toast is pinned here and the
// components only lay it out.
//
// The display name is `lib/clipName.ts`'s, never re-derived (one function, §5.1). The
// host is the ADDRESS's (T-5, `lib/linkHosts.ts`), never the page's. A fetched page title
// is shown only marked as the page's own (*From the page:*, P4, T-14) and never names a
// card. No string here holds a full address: the menu's header shows a shortened one
// (§6: an address can be the key to the clip), and nothing is logged.

import { clipDisplayName } from './clipName';
import { CLIP_GONE_LINE, clipElsewhereLine, type ClipPlace } from './clipPlace';
import type { LiveEventLink } from './liveClips';
import { linkHostFor, type LinkHostId } from './linkHosts';
import { linkAddressHost } from './linkAddress';
import { SYMPTOM_TYPES, type EventTypeKey } from '../constants/eventTypes';

/** Spec §2.1: 10 items per log, clips and links together. */
export const LINKS_PER_LOG_MAX = 10;
/** Spec §2.1: past three cards the section shows three and *All N*. */
export const LINKS_SHOWN_BEFORE_ALL = 3;

/**
 * R-2: the rich card (a thumbnail above the host card) is ruled in. If PR-06's device pass
 * finds it fires for fewer than two of Drive, Dropbox, iCloud and YouTube, it is switched
 * off HERE and the stored fields stay (the PM's ruling on CUL-3221, 2026-12-16).
 */
export const RICH_LINK_CARD_ON = true;

/** The section's own label. */
export const LINKS_SECTION_LABEL = 'VIDEOS AND LINKS';

// The doors (§2.1, mock §01 frame 1). *Choose a video* is the dashed first door and the link
// door sits quiet under it as *or paste a link*; where the video door is not offered (not an
// iPhone) the link door stands alone and drops the "or" (the mock's wording, §02 frame 11).
export const CHOOSE_VIDEO_LABEL = 'Choose a video';
export const PASTE_DOOR_LABEL = 'Paste a link';
export const PASTE_DOOR_SECOND_LABEL = 'or paste a link';
/** R-g, mock §02 frame 11: below the free-space floor the video door says so and names the fix. */
export const LOW_SPACE_LINE =
  'Free up space on this iPhone to save a video here. A video already in Drive or iCloud can go on as a link.';
export const MEAL_QUIET_DOOR_LABEL = 'Add a video or link';
export const ADD_ANOTHER_LABEL = 'Add another';
export const LINKS_CAP_LINE = `That’s ${LINKS_PER_LOG_MAX}, the most one log holds. Remove one to add another.`;

/** §2.3 (D-L3): the History form, the only form PR-04 ships; PR-09 adds the visit form. */
export const ADDED_TOAST_HISTORY = 'Added. At the vet, find it in History under With a video or link.';

/** §5.4: offline at add, the link saves with the host card and says so once. */
export const SAVED_OFFLINE_LINE = 'Saved. The preview may show when you’re back online.';

/** §5.2: the open call rejected. */
export const OPEN_FAILED_LINE = 'Couldn’t open that link.';

// The add sheet (§3.2).
export const ADD_SHEET_TITLE = 'Add a video link';
export const ADD_SHEET_HELP =
  'Paste a link from Google Drive, Dropbox, iCloud, YouTube or any website. The video stays where it is; Culprit keeps the link. If you delete or move the video, the link stops working.';
export const ADD_SHEET_HELP_EMPTY = 'Paste a link to a video kept in Drive, Dropbox, iCloud or YouTube.';
export const HOW_TO_HEADING = 'How to get a link';
/**
 * GAP-5. The Photos row (*Copy iCloud Link*) waits on research R-c (whether such a link
 * expires), which moved to PR-06's device pass: until it is confirmed the how-to leaves
 * iCloud out, the direction §4.4 names when R-c is unknown.
 */
export const HOW_TO_ROWS: readonly { app: string; steps: string }[] = [
  { app: 'Google Drive', steps: 'Share, then Copy link' },
  { app: 'Dropbox', steps: 'Share, then Copy link' },
  { app: 'YouTube', steps: 'Share, then Copy link' },
];
export const ADD_LINK_BUTTON = 'Add link';
export const FIELD_PLACEHOLDER = 'Paste a link';

// Rename (§5.2, D-L5).
export const RENAME_TITLE = 'Rename';
export const RENAME_MAX = 80;
export function renameHelp(hostName: string | null): string {
  return hostName
    ? `Only in Culprit. The file in ${hostName} keeps its own name.`
    : 'Only in Culprit. The video keeps its own name.';
}

/** The short name a card and its menu use for "opens in": the mock's *opens in Drive*. */
const OPENS_IN: Record<LinkHostId, string | null> = {
  google_drive: 'Drive',
  google_photos: 'Google Photos',
  dropbox: 'Dropbox',
  icloud: 'iCloud',
  onedrive: 'OneDrive',
  youtube: 'YouTube',
  vimeo: 'Vimeo',
  web: null,
};

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
const WEEKDAYS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
const MONTHS_LONG = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
] as const;

/**
 * *Added {weekday} {day} {month}*, the year when it is not this year (D-L5, BKL-2). A
 * record-anchored DATE, never a duration (C-19). Local calendar day of the stored UTC
 * instant. Null on an unreadable stamp: a card never prints *Invalid Date*.
 */
export function addedDayLine(createdAt: string, now: Date = new Date()): string | null {
  const d = new Date(createdAt);
  if (Number.isNaN(d.getTime())) return null;
  const year = d.getFullYear() === now.getFullYear() ? '' : ` ${d.getFullYear()}`;
  return `Added ${WEEKDAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}${year}`;
}

/** The same day in full, for VoiceOver (§10: "the date in full"). */
export function addedDaySpoken(createdAt: string, now: Date = new Date()): string | null {
  const d = new Date(createdAt);
  if (Number.isNaN(d.getTime())) return null;
  const year = d.getFullYear() === now.getFullYear() ? '' : ` ${d.getFullYear()}`;
  return `Added ${WEEKDAYS_LONG[d.getDay()]} ${d.getDate()} ${MONTHS_LONG[d.getMonth()]}${year}`;
}

/**
 * The address as the menu's header shows it: the host, and the path's first piece only when it
 * is a short plain word (`file`, `s`, `watch`), then an ellipsis. Never an id, a hash, the query
 * or the fragment: on Vimeo, YouTube or a share host, the path IS the key to the video (§6), so
 * nothing past the first plain word is drawn (`drive.google.com/file/…`, `vimeo.com/…`).
 */
export function shortAddress(address: string): string | null {
  const host = linkAddressHost(address);
  if (!host) return null;
  const rest = address.slice(address.indexOf('://') + 3);
  const slash = rest.search(/[/?#]/);
  const path = slash === -1 || rest[slash] !== '/' ? '' : rest.slice(slash).split(/[?#]/, 1)[0];
  const parts = path.split('/').filter((p) => p.length > 0);
  const bare = host.replace(/^www\./, '');
  const hasMore = parts.length > 0 || slash !== -1;
  if (parts.length > 0 && /^[a-z]{1,8}$/.test(parts[0]) && parts.length > 1) return `${bare}/${parts[0]}/…`;
  return hasMore ? `${bare}/…` : bare;
}

export type LinkCardKind = 'link' | 'clip_here' | 'clip_elsewhere' | 'clip_gone';
export type { ClipPlace };

/** Mock §02 frame 3: the card in place while the copy runs. */
export const CLIP_SAVING_LINE = 'Saving to this iPhone';
/** Mock §02 frame 10: a copy that failed or was cut off, and a clip the picker did not trim. */
export const CLIP_FAILED_LEAD = 'That video didn’t save here';
export const CLIP_TOO_LONG_LEAD = 'That video is longer than a minute';
export const CLIP_FAILED_DETAIL = 'Nothing was kept. Your Photos are untouched.';
/** The over-a-minute card names its fix: the picker's trim step (§3.1), which iOS may not force. */
export const CLIP_TOO_LONG_DETAIL = 'Nothing was kept. Choose it again and trim it to a minute.';
export const CHOOSE_AGAIN_LABEL = 'Choose again';
export const CLIP_REMOVE_LABEL = 'Remove';
export const CLIP_STOP_LABEL = 'Stop';

/** A clip's length as the thumbnail shows it: `0:14`, `1:00`. Null when unknown. */
export function clipLengthLine(seconds: number | null): string | null {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return null;
  const s = Math.round(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** The same length, spoken: *14 seconds*, *1 minute*, *1 minute 5 seconds*. */
export function clipLengthSpoken(seconds: number | null): string | null {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return null;
  const s = Math.round(seconds);
  const m = Math.floor(s / 60);
  const r = s % 60;
  const mins = m === 0 ? '' : `${m} ${m === 1 ? 'minute' : 'minutes'}`;
  const secs = r === 0 && m > 0 ? '' : `${r} ${r === 1 ? 'second' : 'seconds'}`;
  return [mins, secs].filter(Boolean).join(' ');
}

/** The one line a tap on a marker says (Designer's rules on CUL-3223): where it is, nothing more. */
export function clipElsewhereTapLine(whereLine: string): string {
  return `This video is ${whereLine.charAt(0).toLowerCase()}${whereLine.slice(1)}.`;
}

export interface LinkCardModel {
  id: string;
  kind: LinkCardKind;
  /** The display name (§5.1); `fromNote` and `named` decide *Name it*. */
  name: string;
  named: boolean;
  /** The host's name, from the address (T-5); null on a phone clip. */
  hostName: string | null;
  /** The host's short name for *opens in* and *Open in*; the host's own name when it has none. */
  opensIn: string | null;
  /** The lettered tile (P3); null on a phone clip. */
  mark: string | null;
  /** Line 2: *{Host} · opens in {Host}*, or where a clip lives. */
  whereLine: string;
  /** A stored fetched title, shown only marked (P4, T-14). Null unless the preview was ok. */
  pageTitle: string | null;
  addedLine: string | null;
  addedSpoken: string | null;
  /** A phone clip's length on its thumbnail (`0:14`), and spoken; null for a link. */
  lengthLine: string | null;
  lengthSpoken: string | null;
  /** The saved address (links only). Never drawn in full. */
  address: string | null;
  previewStatus: LiveEventLink['preview_status'];
}

/**
 * The card for one live item. `note` is the LOG's note (the name's second rung). `place` is
 * where a phone clip stands for this phone (`lib/clipWhere.ts`); without it the row's own
 * path decides, which is right only while the app container has not moved.
 */
export function linkCardModel(
  item: LiveEventLink,
  note: string | null,
  now: Date = new Date(),
  place?: ClipPlace,
): LinkCardModel {
  const name = clipDisplayName({
    source: item.source,
    label: item.label,
    note,
    title: item.title,
    address: item.url,
    kind: item.kind,
  });
  const base = {
    id: item.id,
    name: name.text,
    named: name.from === 'label',
    addedLine: addedDayLine(item.created_at, now),
    addedSpoken: addedDaySpoken(item.created_at, now),
    previewStatus: item.preview_status,
  };
  if (item.source === 'device') {
    const at: ClipPlace = place ?? (item.local_uri !== null ? { kind: 'here' } : { kind: 'elsewhere', holderOther: false });
    const kind: LinkCardKind = at.kind === 'here' ? 'clip_here' : at.kind === 'gone' ? 'clip_gone' : 'clip_elsewhere';
    const whereLine =
      at.kind === 'here'
        ? 'Only on this iPhone'
        : at.kind === 'gone'
          ? CLIP_GONE_LINE
          : clipElsewhereLine(item.device_kind, at.holderOther);
    // The length rides the thumbnail, so only a clip this phone can play shows it.
    const here = at.kind === 'here';
    return {
      ...base,
      kind,
      hostName: null,
      opensIn: null,
      mark: null,
      whereLine,
      pageTitle: null,
      lengthLine: here ? clipLengthLine(item.duration_s) : null,
      lengthSpoken: here ? clipLengthSpoken(item.duration_s) : null,
      address: null,
    };
  }
  const host = item.url ? linkHostFor(item.url) : null;
  const hostName = host?.name ?? 'Web';
  const opensIn = host ? (OPENS_IN[host.id] ?? null) : null;
  // A fetched title is shown only when it is not already the name (a file host's file
  // name, §5.1 rung 3) and only from an `ok` read: a private or sign-in page never titles.
  const title = item.title?.trim() || null;
  const pageTitle = item.preview_status === 'ok' && title && name.from !== 'file_name' ? title : null;
  return {
    ...base,
    kind: 'link',
    hostName,
    opensIn: opensIn ?? hostName,
    mark: host?.mark ?? null,
    whereLine: opensIn ? `${hostName} · opens in ${opensIn}` : `${hostName} · opens in your browser`,
    pageTitle,
    lengthLine: null,
    lengthSpoken: null,
    address: item.url,
  };
}

/**
 * Cards whose display names are the same are numbered, `· 1 of 2`, on the card, its menu and
 * the player (Designer's rules on CUL-3223): two unnamed clips on one log both resolve to the
 * note's opening, and the owner must be able to tell which one they are about to remove.
 * Order is the cards' own (oldest first). A name given once stays as given.
 */
export function numberSameNames(cards: readonly LinkCardModel[]): LinkCardModel[] {
  const total = new Map<string, number>();
  for (const c of cards) total.set(c.name, (total.get(c.name) ?? 0) + 1);
  const seen = new Map<string, number>();
  return cards.map((c) => {
    const of = total.get(c.name) ?? 1;
    if (of < 2) return c;
    const n = (seen.get(c.name) ?? 0) + 1;
    seen.set(c.name, n);
    return { ...c, name: `${c.name} · ${n} of ${of}` };
  });
}

/**
 * The player's caption (§5.2, C6, mock §02 frame 5): line 1 names the RECORD's pet, the log and
 * its time; line 2 the clip's display name and the day it was added, so the room knows what it is
 * watching. A blank pet name drops the part rather than print a gap.
 */
export function clipCaption(input: {
  petName: string | null;
  logName: string;
  occurredAt: string;
  name: string;
  createdAt: string;
}, now: Date = new Date()): { line1: string; line2: string } {
  const parts: string[] = [];
  if (input.petName && input.petName.trim()) parts.push(input.petName.trim());
  parts.push(input.logName);
  const at = new Date(input.occurredAt);
  if (!Number.isNaN(at.getTime())) parts.push(`${shortDay(at, now)}, ${clockOf(at)}`);
  const added = new Date(input.createdAt);
  const line2 = Number.isNaN(added.getTime()) ? input.name : `${input.name} · added ${shortDay(added, now)}`;
  return { line1: parts.join(' · '), line2 };
}

function shortDay(d: Date, now: Date): string {
  const stem = `${WEEKDAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
  return d.getFullYear() === now.getFullYear() ? stem : `${stem} ${d.getFullYear()}`;
}

function clockOf(d: Date): string {
  const h = d.getHours();
  return `${h % 12 === 0 ? 12 : h % 12}:${String(d.getMinutes()).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

/** *From the page:* (P4). The lead-in is part of the line, so VoiceOver says it too. */
export const PAGE_TITLE_LEAD = 'From the page:';

export interface MenuRow {
  key: 'open' | 'play' | 'rename' | 'copy' | 'remove' | 'stop';
  label: string;
  destructive?: boolean;
}

export interface LinkMenuModel {
  title: string;
  subtitle: string | null;
  address: string | null;
  message: string;
  rows: MenuRow[];
}

/** The ⋯ menu (§5.2, P5 A): headed by the name, a line on what Remove does, then the rows. */
export function linkMenuModel(card: LinkCardModel): LinkMenuModel {
  if (card.kind === 'link') {
    return {
      title: card.name,
      subtitle: card.hostName,
      address: card.address ? shortAddress(card.address) : null,
      message: `Remove takes it off this log. The video stays in ${card.hostName}.`,
      rows: [
        { key: 'open', label: `Open in ${card.opensIn}` },
        { key: 'rename', label: 'Rename' },
        { key: 'copy', label: 'Copy link' },
        { key: 'remove', label: 'Remove link', destructive: true },
      ],
    };
  }
  if (card.kind === 'clip_here') {
    return {
      title: card.name,
      subtitle: card.lengthLine ? `${card.whereLine} · ${card.lengthLine}` : card.whereLine,
      address: null,
      // C4 A: the menu says it is the only copy and that the account does not hold it.
      message: 'Remove deletes Culprit’s copy. It isn’t saved to your account. Your Photos are untouched.',
      rows: [
        { key: 'play', label: 'Play' },
        { key: 'rename', label: 'Rename' },
        { key: 'remove', label: 'Remove video', destructive: true },
      ],
    };
  }
  // A marker plays nothing here; a gone clip has only Remove (mock §02 frames 8, 9).
  return {
    title: card.name,
    subtitle: card.whereLine,
    address: null,
    message: 'Remove takes it off this log.',
    rows: [
      ...(card.kind === 'clip_elsewhere' ? [{ key: 'rename' as const, label: 'Rename' }] : []),
      { key: 'remove', label: 'Remove video', destructive: true },
    ],
  };
}

/** The in-place Undo row's words (§5.2, BRK-6). */
export function undoRowWords(card: Pick<LinkCardModel, 'kind' | 'hostName'>): { lead: string; detail: string | null } {
  if (card.kind === 'link') {
    return { lead: 'Link removed.', detail: `The video is still in ${card.hostName}.` };
  }
  return { lead: 'Video removed.', detail: card.kind === 'clip_here' ? 'Your Photos are untouched.' : null };
}

/** One element per card for VoiceOver (§10): its visible strings in visible order, the date in full, no address. */
export function cardAccessibilityLabel(card: LinkCardModel): string {
  return [
    card.name,
    card.lengthSpoken,
    card.whereLine,
    card.pageTitle ? `${PAGE_TITLE_LEAD} ${card.pageTitle}` : null,
    card.addedSpoken,
  ].filter((s): s is string => !!s).join('. ');
}

/** Spec §2.1: the section's doors are offered only under the cap (GAP-22: past it, none). */
export function mayAddMore(liveCount: number): boolean {
  return liveCount < LINKS_PER_LOG_MAX;
}

/**
 * Which logs carry the section (T-8, spec §2.1): every symptom (cough and sneeze included),
 * *Other*, and meals. The gate follows the symptom, not the camera, and reads the one
 * symptom set rather than restating it. A log whose type changes to one without the section
 * keeps its items stored and hidden; they return if the type returns (GAP-22). An unknown
 * type (a future leaf on this build) shows no section.
 */
export function showsLinksSection(eventType: string | null | undefined): boolean {
  if (!eventType) return false;
  if (eventType === 'meal' || eventType === 'other') return true;
  return SYMPTOM_TYPES.has(eventType as EventTypeKey);
}
