// The I/O half of snapshot.ts (CUL-3105): reads Apple's public iTunes Search API
// for a competitive pass. Every call goes through one on-disk cache and one
// cross-process throttle, because a pass runs several research agents at once
// behind a single address and the API allows about 20 calls a minute.
//
// Usage (NODE_USE_ENV_PROXY=1 behind a proxy; COMPETITIVE_CACHE_DIR to share a cache):
//   node --experimental-strip-types scripts/competitive/snapshot-cli.ts search "<term>" [limit]
//   node --experimental-strip-types scripts/competitive/snapshot-cli.ts lookup <id> [<id>...] [--long]
//   node --experimental-strip-types scripts/competitive/snapshot-cli.ts reviews <id> [pages]
//   node --experimental-strip-types scripts/competitive/snapshot-cli.ts snapshot <watchlist.json> <out.json>
//   node --experimental-strip-types scripts/competitive/snapshot-cli.ts diff <prev.json> <next.json>
//
// `search` order is the API's, a proxy for store rank and not the rank an owner
// sees. US storefront only. Sends nothing but the term or the app id.

import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { diffSnapshots, toRecord, tsvRow, TSV_HEADER } from './snapshot.ts';
import type { Snapshot, StoreRecord, TermHit } from './snapshot.ts';

const CACHE = process.env.COMPETITIVE_CACHE_DIR ?? path.join(os.tmpdir(), 'culprit-competitive-cache');
const GAP_MS = 3200;
const TTL_MS = 12 * 60 * 60 * 1000;
const COUNTRY = 'us';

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

async function getJson(url: string): Promise<unknown> {
  fs.mkdirSync(CACHE, { recursive: true });
  const file = path.join(CACHE, `${crypto.createHash('sha1').update(url).digest('hex')}.json`);
  if (fs.existsSync(file) && Date.now() - fs.statSync(file).mtimeMs < TTL_MS) {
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

async function lookup(id: number): Promise<StoreRecord | null> {
  const found = results(await getJson(`https://itunes.apple.com/lookup?id=${id}&country=${COUNTRY}`)).map(toRecord);
  return found.find((r) => r !== null && r.id === id) ?? null;
}

function label(node: unknown, key: string): string {
  if (typeof node !== 'object' || node === null) return '';
  const inner = (node as Record<string, unknown>)[key];
  if (typeof inner !== 'object' || inner === null) return '';
  const v = (inner as Record<string, unknown>).label;
  return typeof v === 'string' ? v : '';
}

/** Recent reviews, newest first. Reviewer names are never printed. */
async function reviews(id: number, pages: number): Promise<string[]> {
  const out: string[] = [];
  for (let page = 1; page <= pages; page++) {
    const body = await getJson(`https://itunes.apple.com/${COUNTRY}/rss/customerreviews/page=${page}/id=${id}/sortby=mostrecent/json`);
    const feed = typeof body === 'object' && body !== null ? (body as Record<string, unknown>).feed : null;
    const entry = typeof feed === 'object' && feed !== null ? (feed as Record<string, unknown>).entry : null;
    const entries = Array.isArray(entry) ? entry : [];
    if (entries.length === 0) break;
    for (const e of entries) {
      const text = label(e, 'content').replace(/\s+/g, ' ').slice(0, 400);
      out.push([label(e, 'updated').slice(0, 10), label(e, 'im:rating'), label(e, 'im:version'), label(e, 'title'), text].join('\t'));
    }
  }
  return out;
}

type Watchlist = { apps: { name: string; id: number }[]; terms: string[] };

function readWatchlist(file: string): Watchlist {
  const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as unknown;
  if (typeof raw !== 'object' || raw === null) throw new Error(`${file}: not an object`);
  const o = raw as Record<string, unknown>;
  const apps = Array.isArray(o.apps) ? o.apps : [];
  const terms = Array.isArray(o.terms) ? o.terms : [];
  return {
    apps: apps.flatMap((a) => {
      if (typeof a !== 'object' || a === null) return [];
      const { name, id } = a as Record<string, unknown>;
      return typeof name === 'string' && typeof id === 'number' ? [{ name, id }] : [];
    }),
    terms: terms.filter((t): t is string => typeof t === 'string'),
  };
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
    for (const arg of rest.filter((a) => a !== '--long')) {
      const r = await lookup(Number(arg));
      if (r === null) {
        console.log(`${arg}\t(no US listing)`);
        continue;
      }
      console.log(tsvRow(r));
      if (long) console.log(`--- release notes\n${r.releaseNotes}\n--- description\n${r.description}\n`);
    }
    return;
  }
  if (cmd === 'reviews' && rest[0] !== undefined) {
    console.log(['date', 'stars', 'version', 'title', 'text'].join('\t'));
    for (const line of await reviews(Number(rest[0]), Number(rest[1]) || 1)) console.log(line);
    return;
  }
  if (cmd === 'snapshot' && rest[0] !== undefined && rest[1] !== undefined) {
    const list = readWatchlist(rest[0]);
    const snap: Snapshot = { fetchedAt: new Date().toISOString(), country: COUNTRY, apps: {}, terms: {} };
    for (const app of list.apps) snap.apps[app.name] = await lookup(app.id);
    for (const term of list.terms) {
      const hits: TermHit[] = (await search(term, 10)).map((r) => ({ id: r.id, name: r.name }));
      snap.terms[term] = hits;
    }
    fs.writeFileSync(rest[1], `${JSON.stringify(snap, null, 2)}\n`);
    console.log(`${list.apps.length} apps, ${list.terms.length} terms → ${rest[1]}`);
    return;
  }
  if (cmd === 'diff' && rest[0] !== undefined && rest[1] !== undefined) {
    const prev = JSON.parse(fs.readFileSync(rest[0], 'utf8')) as Snapshot;
    const next = JSON.parse(fs.readFileSync(rest[1], 'utf8')) as Snapshot;
    const lines = diffSnapshots(prev, next);
    console.log(lines.length === 0 ? 'no change' : lines.join('\n'));
    return;
  }
  throw new Error('usage: snapshot-cli.ts search|lookup|reviews|snapshot|diff (see the header comment)');
}

main(process.argv.slice(2)).catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
});
