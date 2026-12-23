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
  /** Keyed by App Store id: two rivals can share a name (PetLog, twice), and a name-keyed
   *  file kept only the second. null: the lookup returned nothing. */
  apps: Record<string, StoreRecord | null>;
  /** The watchlist's own name for each id, for printing. */
  names: Record<string, string>;
  /** Top results per search term, in the API's order (a proxy for store rank, not the rank itself). */
  terms: Record<string, TermHit[]>;
};

export type WatchedApp = { name: string; id: number; tracker: boolean; core: boolean };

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
 * A committed snapshot, keyed by id whatever shape it was written in. The first one
 * (2026-12-10) is keyed by name; a null entry there finds its id in the watchlist, and
 * one the watchlist cannot place is dropped, so it reads as not compared, never as gone.
 */
export function readSnapshot(raw: unknown, watched: { name: string; id: number }[]): Snapshot {
  if (typeof raw !== 'object' || raw === null) throw new Error('not a snapshot');
  const o = raw as Partial<Snapshot>;
  const terms = o.terms ?? {};
  const base = { fetchedAt: str(o.fetchedAt), country: str(o.country), terms };
  if (o.names !== undefined) return { ...base, apps: o.apps ?? {}, names: o.names };
  const apps: Snapshot['apps'] = {};
  const names: Snapshot['names'] = {};
  for (const [name, record] of Object.entries(o.apps ?? {})) {
    const id = record?.id ?? watched.find((w) => w.name === name)?.id;
    if (id === undefined) continue;
    apps[id] = record;
    names[id] = name;
  }
  return { ...base, apps, names };
}

/** A jump or a fall in the count smaller than these is noise. */
const RATINGS_JUMP = 50;
const RATINGS_FELL = 5;

const SOUR_MIN_NEW = 3;
const SOUR_GAP = 1.5;

/**
 * The average of only the ratings that arrived between two snapshots, or null when it
 * cannot be worked out. An all time average hides a collapse: VitusVet read 4.86 on
 * 10,781 ratings in December 2026 while every new owner said their records were gone.
 * The store rounds the average to five places, so on a very large app a few new ratings
 * drown in the rounding and the answer is null.
 */
export function newRatingsAverage(a: StoreRecord, b: StoreRecord): { count: number; average: number } | null {
  const count = b.ratings - a.ratings;
  if (count < SOUR_MIN_NEW || a.stars === null || b.stars === null) return null;
  const rounding = ((a.ratings + b.ratings) * 0.000005) / count;
  if (rounding > 0.25) return null;
  const average = (b.ratings * b.stars - a.ratings * a.stars) / count;
  return { count, average: Math.min(5, Math.max(1, average)) };
}

export type Move = {
  id: string;
  name: string;
  /** What to open first. `news`: something an owner would notice. `listing`: the words moved. `version`: a release, nothing more. */
  weight: 'news' | 'listing' | 'version';
  text: string;
};

export type Drift = {
  /** Listings present in both files. A longer watchlist is not a market event. */
  compared: number;
  newVersion: number;
  rewritten: number;
  gone: number;
  appeared: number;
  priceChanged: number;
  moves: Move[];
  terms: string[];
};

/** What moved between two snapshots, counted, with the moves worth opening first. */
export function drift(prev: Snapshot, next: Snapshot): Drift {
  const d: Drift = { compared: 0, newVersion: 0, rewritten: 0, gone: 0, appeared: 0, priceChanged: 0, moves: [], terms: [] };
  for (const id of Object.keys(next.apps)) {
    if (!(id in prev.apps)) continue;
    const a = prev.apps[id];
    const b = next.apps[id];
    const name = next.names[id] ?? prev.names[id] ?? id;
    const say = (weight: Move['weight'], text: string) => d.moves.push({ id, name, weight, text });
    if (a === null && b === null) continue;
    d.compared += 1;
    if (a === null && b !== null) {
      d.appeared += 1;
      say('news', `listing appeared (v${b.version}, ${b.ratings} ratings, first released ${b.firstReleased})`);
      continue;
    }
    if (a !== null && b === null) {
      d.gone += 1;
      say('news', `listing gone (was v${a.version}, ${a.ratings} ratings)`);
      continue;
    }
    if (a === null || b === null) continue;
    if (a.name !== b.name) say('news', `store name "${a.name}" → "${b.name}"`);
    if (a.price !== b.price) {
      d.priceChanged += 1;
      say('news', `price ${a.price || 'none'} → ${b.price || 'none'}`);
    }
    const fresh = newRatingsAverage(a, b);
    if (fresh !== null && b.stars !== null && b.stars - fresh.average >= SOUR_GAP) {
      say('news', `the ${fresh.count} ratings since average ${fresh.average.toFixed(1)}, against ${b.stars.toFixed(1)} overall: read its newest reviews`);
    }
    // Apple removes a rating or two every week; only a fall that size cannot explain is news.
    if (a.ratings - b.ratings >= Math.max(RATINGS_FELL, a.ratings * 0.1)) say('news', `ratings fell ${a.ratings} → ${b.ratings}`);
    else if (b.ratings >= a.ratings * 2 && b.ratings - a.ratings >= RATINGS_JUMP) say('news', `ratings jumped ${a.ratings} → ${b.ratings}`);
    if (a.description !== b.description) {
      d.rewritten += 1;
      say('listing', 'listing description changed');
    }
    if (a.version !== b.version) {
      d.newVersion += 1;
      say('version', `v${a.version} → v${b.version} (updated ${b.updated})`);
    }
  }
  const order = { news: 0, listing: 1, version: 2 };
  d.moves.sort((x, y) => order[x.weight] - order[y.weight] || x.name.localeCompare(y.name) || x.id.localeCompare(y.id));
  for (const term of Object.keys(next.terms).sort()) {
    const before = prev.terms[term];
    if (before === undefined) continue;
    const was = new Set(before.map((h) => h.id));
    const now = new Set(next.terms[term].map((h) => h.id));
    for (const h of next.terms[term]) if (!was.has(h.id)) d.terms.push(`"${term}": entered the top ${next.terms[term].length}: ${h.name} (${h.id})`);
    for (const h of before) if (!now.has(h.id)) d.terms.push(`"${term}": left the top ${before.length}: ${h.name} (${h.id})`);
  }
  return d;
}

/** The one sentence a page or a monthly check opens with. */
export function driftLine(d: Drift, since: string): string {
  return `Of ${d.compared} listings compared with ${since}: ${d.newVersion} shipped a new version, ${d.rewritten} rewrote the description, ${d.gone} disappeared, ${d.appeared} appeared, ${d.priceChanged} changed the download price.`;
}

/**
 * Apps on two or more of our search terms that the watchlist does not hold: rivals we may
 * have missed. A term's own top ten churns too much from day to day to be news by itself.
 */
export function strangers(snap: Snapshot, watchedIds: number[]): { id: number; name: string; terms: string[] }[] {
  const known = new Set(watchedIds);
  const seen = new Map<number, { id: number; name: string; terms: string[] }>();
  for (const [term, hits] of Object.entries(snap.terms)) {
    for (const h of hits) {
      if (known.has(h.id)) continue;
      const s = seen.get(h.id) ?? { id: h.id, name: h.name, terms: [] };
      s.terms.push(term);
      seen.set(h.id, s);
    }
  }
  return [...seen.values()].filter((s) => s.terms.length > 1).sort((x, y) => y.terms.length - x.terms.length || x.name.localeCompare(y.name));
}

/** The lines a rewritten listing dropped and added, so a reader opens the change and not the page. */
export function rewritten(before: string, after: string): { out: string[]; in: string[] } {
  const lines = (s: string) => s.split(/\n+/).map((l) => l.trim()).filter((l) => l !== '');
  const [a, b] = [lines(before), lines(after)];
  return { out: a.filter((l) => !b.includes(l)), in: b.filter((l) => !a.includes(l)) };
}

export type ReviewRead = {
  rows: string[];
  /** Pages that held reviews. */
  pages: number;
  /** Set when the count cannot be trusted as the whole sample; print it beside the count. */
  warning: string | null;
};

const EMPTY_TRIES = 3;
/** What Apple puts on a full page. A read that ends right after one may have been cut short. */
export const PAGE_ROWS = 50;

/** Under this share of a batch, the store's answer is broken rather than the apps gone. */
const WHOLE_SHARE = 0.9;
/** Below this many ids a missing app is an ordinary answer, not a sign of a bad one. */
const BATCH_TO_DOUBT = 10;

/**
 * The listings the store returns for a list of ids. A reply can say 200 and hold nothing,
 * and taken at its word it would print every rival as gone and drop it from every count.
 * So a short reply is asked for again past the cache, and a long list that stays short
 * throws instead of being written down.
 */
export async function wholeLookup(ids: number[], ask: (fresh: boolean) => Promise<StoreRecord[]>): Promise<Map<number, StoreRecord>> {
  const found = new Map<number, StoreRecord>();
  for (let attempt = 1; attempt <= EMPTY_TRIES; attempt++) {
    for (const r of await ask(attempt > 1)) found.set(r.id, r);
    if (found.size >= ids.length * WHOLE_SHARE) return found;
  }
  if (ids.length >= BATCH_TO_DOUBT) throw new Error(`the store returned ${found.size} of ${ids.length} listings, ${EMPTY_TRIES} times: try again later, nothing was written`);
  return found;
}

/**
 * Recent reviews, newest first. Apple's feed answers a good request with an empty page
 * at random (measured 2026-12-23: four apps recorded as having no reviews had up to 96),
 * so an empty page is asked for again, then the page after it is tried, before it is
 * believed to be the end.
 */
export async function collectReviews(page: (n: number, fresh: boolean) => Promise<string[]>, pages: number, ratings: number | null): Promise<ReviewRead> {
  const out: string[] = [];
  let read = 0;
  let hole = 0;
  let lastFull = false;
  let cut = false;
  const ask = async (n: number): Promise<string[]> => {
    for (let attempt = 1; attempt <= EMPTY_TRIES; attempt++) {
      const rows = await page(n, attempt > 1);
      if (rows.length > 0) return rows;
    }
    return [];
  };
  for (let n = 1; n <= pages; n++) {
    let rows = await ask(n);
    if (rows.length === 0 && n < pages) {
      rows = await ask(n + 1);
      if (rows.length > 0) {
        hole = n;
        n += 1;
      }
    }
    if (rows.length === 0) {
      cut = lastFull;
      break;
    }
    lastFull = rows.length >= PAGE_ROWS;
    out.push(...rows);
    read += 1;
  }
  let warning: string | null = null;
  if (hole > 0) warning = `page ${hole} came back empty ${EMPTY_TRIES} times with more reviews after it: the sample has a hole`;
  else if (cut) warning = `the pages stopped right after a full one: there may be more than these ${out.length}`;
  else if (out.length === 0 && ratings === null) warning = 'no reviews returned and no US listing found to check against: not evidence that it has none';
  else if (out.length === 0 && ratings !== null && ratings > 0) warning = `no reviews returned for an app with ${ratings} ratings: not evidence that it has none`;
  return { rows: out, pages: read, warning };
}
