// The table stakes counts (CUL-3346): what is read again, what is carried, and what a
// missed listing does. The committed coding is held to the numbers the first page printed.

import * as fs from 'fs';
import * as path from 'path';

import { batches, CODEBOOK, CODEBOOK_VERSION, codingMoves, codingText, crossCheck, fingerprint, joinCodes, listingText, newSince, readPack, tally, type CodedApp, type Coding } from './features.ts';
import type { Snapshot, StoreRecord, WatchedApp } from './snapshot.ts';

const app = (id: number, over: Partial<CodedApp> = {}): CodedApp => ({ id, name: `App ${id}`, ratings: 0, firstReleased: '2025-01-01', text: 'x', yes: [], ...over });
const coding = (apps: CodedApp[], over: Partial<Coding> = {}): Coding => ({ date: '2026-12-23', codebook: CODEBOOK_VERSION, source: 'test', apps, ...over });
const record = (id: number, description: string, ratings = 3): StoreRecord => ({ id, name: `App ${id}`, seller: '', version: '1', firstReleased: '2026-09-01', updated: '', ratings, stars: null, price: 'Free', genre: '', description, releaseNotes: '' });
const watched = (id: number, tracker = true): WatchedApp => ({ name: `App ${id}`, id, tracker, core: false });
const snapshot = (records: (StoreRecord | null)[]): Snapshot => ({ fetchedAt: '', country: 'us', apps: Object.fromEntries(records.map((r, i) => [r?.id ?? 900 + i, r])), names: {}, terms: {} });

describe('the committed coding', () => {
  const dir = path.join(__dirname, 'features');
  const files = fs.readdirSync(dir);

  it.each(files)('%s uses only words in the codebook, once each', (file) => {
    const real = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')) as Coding;
    expect(file).toBe(`${real.date}.json`);
    expect(real.apps.length).toBeGreaterThan(90);
    for (const a of real.apps) {
      expect(a.yes.filter((f) => !(f in CODEBOOK))).toEqual([]);
      expect(new Set(a.yes).size).toBe(a.yes.length);
      expect(a.text).toMatch(/^[0-9a-f]{12}$/);
    }
    expect(new Set(real.apps.map((a) => a.id)).size).toBe(real.apps.length);
  });
});

describe('tally', () => {
  it('counts all, the rated, the newest and the core separately, most common first', () => {
    const t = tally(coding([app(1, { ratings: 20, yes: ['weight', 'pdf'] }), app(2, { ratings: 19, firstReleased: '2026-07-01', yes: ['weight'] }), app(3, { firstReleased: '2026-06-30' })]), [2]);
    expect(t).toMatchObject({ apps: 3, rated: 1, fresh: 1, core: 1 });
    expect(t.rows[0]).toEqual({ feature: 'weight', all: 2, rated: 1, fresh: 1, core: 1 });
    expect(t.rows[1]).toEqual({ feature: 'pdf', all: 1, rated: 1, fresh: 0, core: 0 });
    expect(t.rows).toHaveLength(Object.keys(CODEBOOK).length);
  });

  it('calls the last six months new, across a year end', () => {
    expect(newSince('2026-12-23')).toBe('2026-07-01');
    expect(newSince('2027-03-10')).toBe('2026-10-01');
  });
});

describe('readPack', () => {
  const same = record(1, 'Same text', 50);
  const last = coding([app(1, { ratings: 3, text: fingerprint(listingText(same)), yes: ['pdf'] }), app(2, { text: 'older', yes: ['pdf'] })]);

  it('carries an unchanged listing with today\'s ratings, and reads a changed or new one', () => {
    const pack = readPack(snapshot([same, record(2, 'New text'), record(3, 'Never seen')]), [watched(1), watched(2), watched(3)], last);
    expect(pack.carried).toEqual([{ ...last.apps[0], ratings: 50 }]);
    expect(pack.toRead.map((e) => [e.n, e.id])).toEqual([[1, 2], [2, 3]]);
  });

  it('reads everything again when a definition changed, or on a first run', () => {
    expect(readPack(snapshot([same]), [watched(1)], { ...last, codebook: CODEBOOK_VERSION - 1 }).carried).toEqual([]);
    expect(readPack(snapshot([same]), [watched(1)], null).toRead).toHaveLength(1);
  });

  it('leaves out apps that are not owner trackers and listings that are gone', () => {
    const pack = readPack(snapshot([same, null]), [watched(1, false), watched(900)], last);
    expect(pack).toEqual({ toRead: [], carried: [] });
  });
});

describe('batches', () => {
  it('cuts between listings, never inside one', () => {
    const e = (n: number, size: number) => ({ n, id: n, name: '', ratings: 0, firstReleased: '', text: 'x'.repeat(size) });
    expect(batches([e(1, 60), e(2, 60), e(3, 30), e(4, 500)], 100).map((b) => b.map((x) => x.n))).toEqual([[1], [2, 3], [4]]);
    expect(batches([])).toEqual([]);
  });
});

describe('joinCodes', () => {
  const pack = { toRead: [{ n: 1, id: 5, name: 'Zed', ratings: 1, firstReleased: '2026-01-01', text: 'words' }], carried: [app(9, { name: 'Able', yes: ['pdf'] })] };

  it('joins what was read to what was carried', () => {
    const c = joinCodes([{ n: 1, yes: ['weight', 'pdf', 'weight'] }], pack, '2027-03-01');
    expect(c.apps.map((a) => [a.name, a.yes])).toEqual([['Able', ['pdf']], ['Zed', ['pdf', 'weight']]]);
    expect(c.apps[1].text).toBe(fingerprint('words'));
    expect(c.source).toBe('1 listings read; 1 unchanged since the last coding and carried.');
  });

  it('refuses a skipped listing: it would count as an app with no features', () => {
    expect(() => joinCodes([], pack, 'x')).toThrow('listing 1 was not coded');
  });

  it('refuses a listing coded twice, one it was never given, and a word outside the book', () => {
    expect(() => joinCodes([{ n: 1, yes: [] }, { n: 1, yes: [] }], pack, 'x')).toThrow('coded twice');
    expect(() => joinCodes([{ n: 1, yes: [] }, { n: 2, yes: [] }], pack, 'x')).toThrow('listing 2 was not in the pack');
    expect(() => joinCodes([{ n: 1, yes: ['telepathy'] }], pack, 'x')).toThrow('"telepathy" is not in the codebook');
  });
});

describe('codingText', () => {
  it('writes one app to a line and reads back the same', () => {
    const c = coding([app(1, { yes: ['pdf'] }), app(2)]);
    expect(JSON.parse(codingText(c))).toEqual(c);
    expect(codingText(c).split('\n').filter((l) => l.includes('"id"'))).toHaveLength(2);
  });
});

describe('codingMoves', () => {
  it('names who gained and who dropped a feature, among apps in both', () => {
    const moves = codingMoves(coding([app(1, { yes: ['pdf'] }), app(2)]), coding([app(1), app(2, { yes: ['pdf'] }), app(3, { yes: ['pdf'] })]));
    expect(moves).toEqual([{ feature: 'pdf', gained: ['App 2'], lost: ['App 1'] }]);
  });

  it('refuses to compare two codebooks', () => {
    expect(codingMoves(coding([], { codebook: 0 }), coding([]))).toBeNull();
  });
});

describe('crossCheck', () => {
  it('lists each side of a disagreement, worst first, and skips a listing with no text', () => {
    const text: Record<number, string> = { 1: 'Set reminders. Export a PDF.', 2: 'A diary.' };
    const [worst] = crossCheck(coding([app(1, { yes: ['pdf'] }), app(2, { yes: ['reminders_any'] }), app(3, { yes: ['pdf'] })]), (id) => text[id] ?? null);
    expect(worst).toEqual({ feature: 'reminders_any', agreePct: 0, textOnly: ['App 1'], readerOnly: ['App 2'] });
  });
});
