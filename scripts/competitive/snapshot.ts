// The pure half of the store snapshot (CUL-3105). A competitive pass used to
// re-search every rival by hand, which spent the search budget on facts a store
// record already holds and left nothing the next pass could diff (the October
// pass lost its shelf-count script). This shapes an iTunes Search API record
// into the row a pass compares, and diffs two snapshots so a trip-wire is read
// from a file. The I/O half is snapshot-cli.ts.

export type StoreRecord = {
  id: number;
  name: string;
  seller: string;
  version: string;
  /** First release of the app, YYYY-MM-DD. */
  firstReleased: string;
  /** Release of the current version, YYYY-MM-DD. */
  updated: string;
  ratings: number;
  stars: number | null;
  price: string;
  genre: string;
  description: string;
  releaseNotes: string;
};

export type TermHit = { id: number; name: string };

export type Snapshot = {
  fetchedAt: string;
  country: string;
  /** Keyed by the watchlist's own name for the rival. null: the lookup returned nothing. */
  apps: Record<string, StoreRecord | null>;
  /** Top results per search term, in the API's order (a proxy for store rank, not the rank itself). */
  terms: Record<string, TermHit[]>;
};

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export function toRecord(raw: unknown): StoreRecord | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const id = num(r.trackId);
  const name = str(r.trackName);
  if (id === null || name === '') return null;
  return {
    id,
    name,
    seller: str(r.sellerName),
    version: str(r.version),
    firstReleased: str(r.releaseDate).slice(0, 10),
    updated: str(r.currentVersionReleaseDate).slice(0, 10),
    // The API omits the count for an app nobody has rated; that is a measured zero.
    ratings: num(r.userRatingCount) ?? 0,
    stars: num(r.averageUserRating),
    price: str(r.formattedPrice),
    genre: str(r.primaryGenreName),
    description: str(r.description),
    releaseNotes: str(r.releaseNotes),
  };
}

export const TSV_HEADER = ['id', 'name', 'seller', 'version', 'updated', 'first_released', 'ratings', 'stars', 'price', 'genre'].join('\t');

export function tsvRow(r: StoreRecord): string {
  const stars = r.stars === null ? '' : r.stars.toFixed(1);
  return [r.id, r.name, r.seller, r.version, r.updated, r.firstReleased, r.ratings, stars, r.price, r.genre].join('\t');
}

function label(node: unknown, key: string): string {
  if (typeof node !== 'object' || node === null) return '';
  const inner = (node as Record<string, unknown>)[key];
  if (typeof inner !== 'object' || inner === null) return '';
  const v = (inner as Record<string, unknown>).label;
  return typeof v === 'string' ? v : '';
}

/**
 * One page of Apple's customer-review feed as rows: date, stars, version, title,
 * text (cut at 400 characters). Reviewer names are never kept.
 *
 * The feed's `entry` is a list for two or more reviews and a bare object for
 * exactly one, so a list-only read reports "no reviews" for an app that has one.
 */
export function reviewRows(body: unknown): string[] {
  const feed = typeof body === 'object' && body !== null ? (body as Record<string, unknown>).feed : null;
  const entry = typeof feed === 'object' && feed !== null ? (feed as Record<string, unknown>).entry : null;
  const entries: unknown[] = Array.isArray(entry) ? entry : typeof entry === 'object' && entry !== null ? [entry] : [];
  return entries
    // An entry with no rating is not a review.
    .filter((e) => label(e, 'im:rating') !== '')
    .map((e) => {
      const text = label(e, 'content').replace(/\s+/g, ' ').slice(0, 400);
      return [label(e, 'updated').slice(0, 10), label(e, 'im:rating'), label(e, 'im:version'), label(e, 'title'), text].join('\t');
    });
}

/**
 * What moved between two snapshots, one line per change. A rival absent from
 * `prev` is not reported as new: only a watchlist entry that had no listing and
 * now has one is, because a longer watchlist is not a market event.
 */
export function diffSnapshots(prev: Snapshot, next: Snapshot): string[] {
  const out: string[] = [];
  for (const name of Object.keys(next.apps).sort()) {
    if (!(name in prev.apps)) continue;
    const a = prev.apps[name];
    const b = next.apps[name];
    if (a === null && b === null) continue;
    if (a === null && b !== null) {
      out.push(`${name}: listing appeared (v${b.version}, ${b.ratings} ratings, first released ${b.firstReleased})`);
      continue;
    }
    if (a !== null && b === null) {
      out.push(`${name}: listing gone (was v${a.version}, ${a.ratings} ratings)`);
      continue;
    }
    if (a === null || b === null) continue;
    if (a.version !== b.version) out.push(`${name}: v${a.version} → v${b.version} (updated ${b.updated})`);
    if (a.ratings !== b.ratings) out.push(`${name}: ratings ${a.ratings} → ${b.ratings}`);
    if (a.price !== b.price) out.push(`${name}: price ${a.price || 'none'} → ${b.price || 'none'}`);
    if (a.name !== b.name) out.push(`${name}: store name "${a.name}" → "${b.name}"`);
    if (a.description !== b.description) out.push(`${name}: listing description changed`);
  }
  for (const term of Object.keys(next.terms).sort()) {
    const before = prev.terms[term];
    if (before === undefined) continue;
    const was = new Set(before.map((h) => h.id));
    const now = new Set(next.terms[term].map((h) => h.id));
    for (const h of next.terms[term]) if (!was.has(h.id)) out.push(`"${term}": entered the top ${next.terms[term].length}: ${h.name} (${h.id})`);
    for (const h of before) if (!now.has(h.id)) out.push(`"${term}": left the top ${before.length}: ${h.name} (${h.id})`);
  }
  return out;
}
