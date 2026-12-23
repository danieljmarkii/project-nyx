// The I/O half of snapshot.ts (CUL-3105): reads Apple's public iTunes Search API
// for a competitive pass. Every call goes through one on-disk cache and one
// cross-process throttle, because a pass runs several research agents at once
// behind a single address and the API allows about 20 calls a minute.
//
// Usage (NODE_USE_ENV_PROXY=1 behind a proxy; COMPETITIVE_CACHE_DIR to share a cache):
//   node --experimental-strip-types scripts/competitive/snapshot-cli.ts search "<term>" [limit]
//   node --experimental-strip-types scripts/competitive/snapshot-cli.ts lookup <id> [<id>...] [--long]
//   node --experimental-strip-types scripts/competitive/snapshot-cli.ts reviews <id> [pages]
//   node --experimental-strip-types scripts/competitive/snapshot-cli.ts snapshot <watchlist.json> <out.json> [--no-terms]
//   node --experimental-strip-types scripts/competitive/snapshot-cli.ts diff <prev.json> <next.json> [--all]
//
// `lookup` and `snapshot` ask for up to 150 apps in one call. `reviews` retries an empty
// page and prints a WARNING line when the sample cannot be trusted as whole. `diff` leads
// with what to open and folds plain version bumps into the count; --all prints them.
//
// `search` order is the API's, a proxy for store rank and not the rank an owner
// sees. US storefront only. Sends nothing but the term or the app id.

import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

import { collectReviews, drift, driftLine, readSnapshot, reviewRows, toRecord, tsvRow, TSV_HEADER, wholeLookup } from './snapshot.ts';
import type { ReviewRead, Snapshot, StoreRecord, TermHit, WatchedApp } from './snapshot.ts';

const CACHE = process.env.COMPETITIVE_CACHE_DIR ?? path.join(os.tmpdir(), 'culprit-competitive-cache');
const GAP_MS = 3200;
const TTL_MS = 12 * 60 * 60 * 1000;
const COUNTRY = 'us';
/** The lookup API takes a list of ids; 175 apps one by one took nine minutes, in two calls it takes seconds. */
const BATCH = 150;
const REVIEW_PAGES = 10;
export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const WATCHLIST = path.join(HERE, 'watchlist.json');

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Waits for this process's turn: one request per GAP_MS across every process sharing CACHE. */
async function slot(): Promise<void> {
  const lock = path.join(CACHE, 'lock');
  const stamp = path.join(CACHE, 'next-slot');
  for (;;) {
    try {
      fs.mkdirSync(lock);
    } catch {
      // Held by another process. A lock older than 30 s belongs to one that died.
      try {
        if (Date.now() - fs.statSync(lock).mtimeMs > 30_000) fs.rmdirSync(lock);
      } catch {
        // Cleared between the stat and the rmdir: fine, try again.
      }
      await sleep(150 + Math.random() * 200);
      continue;
    }
    let wait = 0;
    try {
      let reserved = 0;
      if (fs.existsSync(stamp)) reserved = Number(fs.readFileSync(stamp, 'utf8')) || 0;
      const mine = Math.max(Date.now(), reserved + GAP_MS);
      fs.writeFileSync(stamp, String(mine));
      wait = mine - Date.now();
    } finally {
      fs.rmdirSync(lock);
    }
    if (wait > 0) await sleep(wait);
    return;
  }
}

async function getJson(url: string, fresh = false): Promise<unknown> {
  fs.mkdirSync(CACHE, { recursive: true });
  const file = path.join(CACHE, `${crypto.createHash('sha1').update(url).digest('hex')}.json`);
  if (!fresh && fs.existsSync(file) && Date.now() - fs.statSync(file).mtimeMs < TTL_MS) {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as unknown;
  }
  for (let attempt = 1; ; attempt++) {
    await slot();
    const res = await fetch(url);
    if (res.ok) {
      const text = await res.text();
      const parsed = JSON.parse(text) as unknown;
      fs.writeFileSync(file, text);
      return parsed;
    }
    const retryable = res.status === 403 || res.status === 429 || res.status >= 500;
    if (!retryable || attempt >= 5) throw new Error(`${res.status} from ${url}`);
    await sleep(20_000 * attempt);
  }
}

function results(body: unknown): unknown[] {
  if (typeof body !== 'object' || body === null) return [];
  const r = (body as Record<string, unknown>).results;
  return Array.isArray(r) ? r : [];
}

async function search(term: string, limit: number): Promise<StoreRecord[]> {
  const url = `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&entity=software&country=${COUNTRY}&limit=${limit}`;
  return results(await getJson(url)).map(toRecord).filter((r): r is StoreRecord => r !== null);
}

async function lookup(ids: number[]): Promise<Map<number, StoreRecord>> {
  const found = new Map<number, StoreRecord>();
  for (let i = 0; i < ids.length; i += BATCH) {
    const batch = ids.slice(i, i + BATCH);
    const url = `https://itunes.apple.com/lookup?id=${batch.join(',')}&country=${COUNTRY}&limit=200`;
    const ask = async (fresh: boolean) => results(await getJson(url, fresh)).map(toRecord).filter((r): r is StoreRecord => r !== null);
    for (const [id, r] of await wholeLookup(batch, ask)) found.set(id, r);
  }
  return found;
}

async function reviews(id: number, pages: number): Promise<ReviewRead> {
  const ratings = (await lookup([id])).get(id)?.ratings ?? null;
  const page = async (n: number, fresh: boolean) =>
    reviewRows(await getJson(`https://itunes.apple.com/${COUNTRY}/rss/customerreviews/page=${n}/id=${id}/sortby=mostrecent/json`, fresh));
  return collectReviews(page, Math.min(pages, REVIEW_PAGES), ratings);
}

export type Watchlist = { apps: WatchedApp[]; terms: string[] };

export function readWatchlist(file: string): Watchlist {
  const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as unknown;
  if (typeof raw !== 'object' || raw === null) throw new Error(`${file}: not an object`);
  const o = raw as Record<string, unknown>;
  const apps = Array.isArray(o.apps) ? o.apps : [];
  const terms = Array.isArray(o.terms) ? o.terms : [];
  return {
    apps: apps.flatMap((a) => {
      if (typeof a !== 'object' || a === null) return [];
      const { name, id, tracker, core } = a as Record<string, unknown>;
      return typeof name === 'string' && typeof id === 'number' ? [{ name, id, tracker: tracker === true, core: core === true }] : [];
    }),
    terms: terms.filter((t): t is string => typeof t === 'string'),
  };
}

export async function takeSnapshot(list: Watchlist, withTerms: boolean): Promise<Snapshot> {
  const snap: Snapshot = { fetchedAt: new Date().toISOString(), country: COUNTRY, apps: {}, names: {}, terms: {} };
  const found = await lookup(list.apps.map((a) => a.id));
  for (const app of list.apps) {
    snap.apps[app.id] = found.get(app.id) ?? null;
    snap.names[app.id] = app.name;
  }
  for (const term of withTerms ? list.terms : []) {
    const hits: TermHit[] = (await search(term, 10)).map((r) => ({ id: r.id, name: r.name }));
    snap.terms[term] = hits;
  }
  return snap;
}

async function main(argv: string[]): Promise<void> {
  const [cmd, ...rest] = argv;
  if (cmd === 'search' && rest[0] !== undefined) {
    const found = await search(rest[0], Number(rest[1]) || 10);
    console.log(`rank\t${TSV_HEADER}`);
    found.forEach((r, i) => console.log(`${i + 1}\t${tsvRow(r)}`));
    return;
  }
  if (cmd === 'lookup' && rest.length > 0) {
    const long = rest.includes('--long');
    console.log(TSV_HEADER);
    const ids = rest.filter((a) => a !== '--long');
    const found = await lookup(ids.map(Number));
    for (const arg of ids) {
      const r = found.get(Number(arg));
      if (r === undefined) {
        console.log(`${arg}\t(no US listing)`);
        continue;
      }
      console.log(tsvRow(r));
      if (long) console.log(`--- release notes\n${r.releaseNotes}\n--- description\n${r.description}\n`);
    }
    return;
  }
  if (cmd === 'reviews' && rest[0] !== undefined) {
    const read = await reviews(Number(rest[0]), Number(rest[1]) || 1);
    if (read.warning !== null) console.log(`WARNING: ${read.warning}`);
    console.log(`${read.rows.length} reviews from ${read.pages} pages`);
    console.log(['date', 'stars', 'version', 'title', 'text'].join('\t'));
    for (const line of read.rows) console.log(line);
    return;
  }
  if (cmd === 'snapshot' && rest[0] !== undefined && rest[1] !== undefined) {
    const list = readWatchlist(rest[0]);
    const snap = await takeSnapshot(list, !rest.includes('--no-terms'));
    fs.writeFileSync(rest[1], `${JSON.stringify(snap, null, 2)}\n`);
    console.log(`${list.apps.length} apps, ${Object.keys(snap.terms).length} terms → ${rest[1]}`);
    return;
  }
  if (cmd === 'diff' && rest[0] !== undefined && rest[1] !== undefined) {
    const watched = readWatchlist(WATCHLIST).apps;
    const [prev, next] = [rest[0], rest[1]].map((f) => readSnapshot(JSON.parse(fs.readFileSync(f, 'utf8')), watched));
    const d = drift(prev, next);
    console.log(driftLine(d, prev.fetchedAt.slice(0, 10)));
    for (const m of d.moves) if (m.weight !== 'version' || rest.includes('--all')) console.log(`${m.name} (${m.id}): ${m.text}`);
    for (const t of d.terms) console.log(t);
    return;
  }
  throw new Error('usage: snapshot-cli.ts search|lookup|reviews|snapshot|diff (see the header comment)');
}

// Imported by landscape-cli.ts as well as run by hand.
if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((e: unknown) => {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  });
}
