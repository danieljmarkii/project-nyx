// The food's one link (docs/nyx-links-requirements.md §2.2, §7.4; T-9, P2 A):
// five columns on the food's own `food_items` row (migration 133), edited as one
// field of the food's form and written by the form's Save.
//
// THE CONTRACT (CUL-3239, fix shape 1). This module is the ONLY code that names a
// link column in a write; `guards/foodLinkWriter.test.ts` reds any other file
// that does. Every write it makes:
//   · carries all five columns, never fewer (Remove sends five NULLs), so no
//     write ever moves the address without the title, site and status that
//     belong to it, and no title-only write exists (A5);
//   · is a compare and set on the `link_added_at` the draft started from, so a
//     phone holding a stale copy of the food changes nothing: its Replace
//     cannot carry an old page's title onto a new address (A2), and its Replace
//     or Remove cannot bring back a link another phone removed (A3, A4). The
//     screen then says the link changed and shows the stored one.
// The match is on the timestamp, never on `link_url`: an address in a query
// string reaches proxy and server logs (CUL-3188's forward note).
//
// Nothing here logs an address, a title, or a Postgres error's `details`.

import { supabase } from './supabase';
import { linkCardFields, type LinkPreview, type PreviewStatus } from './linkPage';

/** The five link columns, in the migration's order. */
export const FOOD_LINK_COLUMNS = [
  'link_url',
  'link_title',
  'link_site_name',
  'link_preview_status',
  'link_added_at',
] as const;

export type FoodLinkColumn = (typeof FOOD_LINK_COLUMNS)[number];
export type FoodLinkColumns = Record<FoodLinkColumn, string | null>;

export interface FoodLink {
  /** Exactly as the owner gave it (after the field adds https:// to a bare host). */
  url: string;
  title: string | null;
  siteName: string | null;
  previewStatus: PreviewStatus;
  /** UTC ISO. A Replace makes a new one (§7.4); the compare and set keys on it. */
  addedAt: string;
}

const STATUSES: readonly PreviewStatus[] = ['ok', 'private', 'none', 'pending'];

/** The stored link of a `food_items` row, or null when it has none. */
export function foodLinkFromRow(row: Partial<FoodLinkColumns> | null | undefined): FoodLink | null {
  if (!row || typeof row.link_url !== 'string' || row.link_url.length === 0) return null;
  if (typeof row.link_added_at !== 'string') return null;
  const status = STATUSES.includes(row.link_preview_status as PreviewStatus)
    ? (row.link_preview_status as PreviewStatus)
    : 'none';
  return {
    url: row.link_url,
    title: row.link_title ?? null,
    siteName: row.link_site_name ?? null,
    previewStatus: status,
    addedAt: row.link_added_at,
  };
}

/** All five columns for a link, or five NULLs for none. Never a subset. */
export function foodLinkColumns(link: FoodLink | null): FoodLinkColumns {
  if (!link) {
    return { link_url: null, link_title: null, link_site_name: null, link_preview_status: null, link_added_at: null };
  }
  return {
    link_url: link.url,
    link_title: link.title,
    link_site_name: link.siteName,
    link_preview_status: link.previewStatus,
    link_added_at: link.addedAt,
  };
}

/**
 * A new link from an address that passed `checkLinkAddress`, with its preview
 * so far (null while the read is in flight). The site name is the host's name
 * from the address (T-5), never the page's own.
 */
export function newFoodLink(address: string, preview: LinkPreview | null, now: Date): FoodLink | null {
  const fields = linkCardFields(address, preview);
  if (!fields) return null;
  return {
    url: address,
    title: fields.title,
    siteName: fields.hostName,
    previewStatus: fields.previewStatus,
    addedAt: now.toISOString(),
  };
}

/** The same link with its preview filled in; the address and date never move. */
export function withPreview(link: FoodLink, preview: LinkPreview): FoodLink {
  const fields = linkCardFields(link.url, preview);
  if (!fields) return link;
  return { ...link, title: fields.title, previewStatus: fields.previewStatus };
}

export function sameFoodLink(a: FoodLink | null, b: FoodLink | null): boolean {
  if (a === null || b === null) return a === b;
  return a.url === b.url && a.addedAt === b.addedAt && a.title === b.title
    && a.siteName === b.siteName && a.previewStatus === b.previewStatus;
}

// ── The draft: what the form holds until Save ─────────────────────────────────

export interface FoodLinkUndo {
  kind: 'removed' | 'replaced';
  /** The link Undo puts back. */
  prior: FoodLink | null;
}

export interface FoodLinkDraft {
  /** The stored link the draft started from: the compare and set's baseline. */
  saved: FoodLink | null;
  /** What Save would write. */
  link: FoodLink | null;
  /** The in-place Undo row, while the food is open. */
  undo: FoodLinkUndo | null;
}

export function draftFromSaved(saved: FoodLink | null): FoodLinkDraft {
  return { saved, link: saved, undo: null };
}

/** Whether Save has a link write to make. */
export function draftDirty(d: FoodLinkDraft): boolean {
  return !sameFoodLink(d.saved, d.link);
}

/**
 * Put a link on the food. On an empty food after a Remove, Undo goes back to
 * the removed link, so the pair reads as the Replace it is. A food holds at
 * most one link: this replaces whatever the draft holds.
 */
export function putLink(d: FoodLinkDraft, link: FoodLink): FoodLinkDraft {
  if (d.link) return { ...d, link, undo: { kind: 'replaced', prior: d.link } };
  if (d.undo) return { ...d, link, undo: { kind: 'replaced', prior: d.undo.prior } };
  return { ...d, link, undo: null };
}

export function removeLink(d: FoodLinkDraft): FoodLinkDraft {
  if (!d.link) return d;
  return { ...d, link: null, undo: { kind: 'removed', prior: d.link } };
}

export function undoLink(d: FoodLinkDraft): FoodLinkDraft {
  if (!d.undo) return d;
  return { ...d, link: d.undo.prior, undo: null };
}

/** A preview landing for the link the draft still holds; a late read for a replaced address is dropped. */
export function previewLanded(d: FoodLinkDraft, readFor: FoodLink, preview: LinkPreview): FoodLinkDraft {
  if (!d.link || d.link.addedAt !== readFor.addedAt || d.link.url !== readFor.url) return d;
  return { ...d, link: withPreview(d.link, preview) };
}

/**
 * The server's row moved (realtime, another phone). An untouched draft follows
 * it; a draft the owner is editing keeps its baseline, so its Save is refused
 * by the compare and set rather than writing over a link the owner never saw.
 */
export function serverLinkMoved(d: FoodLinkDraft, stored: FoodLink | null): FoodLinkDraft {
  if (draftDirty(d) || d.undo) return d;
  return draftFromSaved(stored);
}

// ── The one write ────────────────────────────────────────────────────────────

export type FoodLinkWriteResult = 'written' | 'changed_elsewhere' | 'failed';

/**
 * Write the draft's link: all five columns, only if the stored `link_added_at`
 * is still the one the draft started from. Zero rows matched means another
 * phone changed or removed the link (or the food is gone): nothing was written.
 */
export async function writeFoodLink(foodId: string, d: FoodLinkDraft): Promise<FoodLinkWriteResult> {
  try {
    const base = supabase.from('food_items').update(foodLinkColumns(d.link)).eq('id', foodId);
    const guarded = d.saved === null
      ? base.is('link_added_at', null)
      : base.eq('link_added_at', d.saved.addedAt);
    const { data, error } = await guarded.select('id');
    if (error) {
      // The code only: a message or `details` can quote the row's address.
      console.warn('[food-link] write failed:', error.code ?? 'unknown');
      return 'failed';
    }
    return Array.isArray(data) && data.length > 0 ? 'written' : 'changed_elsewhere';
  } catch {
    console.warn('[food-link] write threw');
    return 'failed';
  }
}

/** The stored link, re-read after a refused write. Null on a failed read too: the caller says so. */
export async function readFoodLink(foodId: string): Promise<{ ok: true; link: FoodLink | null } | { ok: false }> {
  try {
    const { data, error } = await supabase
      .from('food_items')
      .select(FOOD_LINK_COLUMNS.join(', '))
      .eq('id', foodId)
      .maybeSingle();
    if (error) return { ok: false };
    return { ok: true, link: foodLinkFromRow(data as Partial<FoodLinkColumns> | null) };
  } catch {
    return { ok: false };
  }
}
