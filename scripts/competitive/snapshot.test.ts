// The pure half of the store snapshot (CUL-3105): the row a competitive pass
// compares, and the diff a trip-wire is read from. The I/O half (snapshot-cli.ts)
// is exercised by hand against the live API; nothing here touches the network.

import { collectReviews, drift, driftLine, newRatingsAverage, PAGE_ROWS, readSnapshot, reviewRows, rewritten, strangers, toRecord, tsvRow, wholeLookup } from './snapshot.ts';
import type { Snapshot, StoreRecord } from './snapshot.ts';

const raw = {
  trackId: 42,
  trackName: 'Rival',
  sellerName: 'Rival Inc.',
  version: '1.0',
  releaseDate: '2026-08-03T07:00:00Z',
  currentVersionReleaseDate: '2026-08-04T10:11:12Z',
  userRatingCount: 7,
  averageUserRating: 4.5,
  formattedPrice: 'Free',
  primaryGenreName: 'Lifestyle',
  description: 'A diary.',
  releaseNotes: 'Fixes.',
};

const record = (over: Partial<StoreRecord> = {}): StoreRecord => ({ ...(toRecord(raw) as StoreRecord), ...over });
const snap = (apps: Snapshot['apps'], terms: Snapshot['terms'] = {}, names: Snapshot['names'] = { 42: 'Rival' }): Snapshot => ({ fetchedAt: '2026-12-10T00:00:00Z', country: 'us', apps, names, terms });
const said = (a: Snapshot, b: Snapshot) => drift(a, b).moves.map((m) => `${m.weight} · ${m.name}: ${m.text}`);

describe('toRecord', () => {
  it('shapes a store record and keeps dates to the day', () => {
    expect(toRecord(raw)).toEqual({
      id: 42,
      name: 'Rival',
      seller: 'Rival Inc.',
      version: '1.0',
      firstReleased: '2026-08-03',
      updated: '2026-08-04',
      ratings: 7,
      stars: 4.5,
      price: 'Free',
      genre: 'Lifestyle',
      description: 'A diary.',
      releaseNotes: 'Fixes.',
    });
  });

  it('reads a missing rating count as zero, and a missing average as unknown', () => {
    const { userRatingCount: _count, averageUserRating: _stars, ...unrated } = raw;
    expect(toRecord(unrated)).toMatchObject({ ratings: 0, stars: null });
  });

  it('refuses a result that is not an app', () => {
    expect(toRecord(null)).toBeNull();
    expect(toRecord('Rival')).toBeNull();
    expect(toRecord({ trackName: 'No id' })).toBeNull();
    expect(toRecord({ trackId: 42 })).toBeNull();
  });
});

describe('tsvRow', () => {
  it('prints one tab-separated line, with an empty cell for unknown stars', () => {
    expect(tsvRow(record())).toBe('42\tRival\tRival Inc.\t1.0\t2026-08-04\t2026-08-03\t7\t4.5\tFree\tLifestyle');
    expect(tsvRow(record({ stars: null })).split('\t')[7]).toBe('');
  });
});

describe('drift', () => {
  it('says nothing when nothing moved', () => {
    expect(drift(snap({ 42: record() }), snap({ 42: record() }))).toEqual({ compared: 1, newVersion: 0, rewritten: 0, gone: 0, appeared: 0, priceChanged: 0, moves: [], terms: [] });
  });

  it('puts what an owner would notice first and a plain release last', () => {
    const next = record({ version: '1.1', updated: '2026-12-01', price: '$4.99', name: 'Rival Pro', description: 'A diary, with AI.' });
    expect(said(snap({ 42: record() }), snap({ 42: next }))).toEqual([
      'news · Rival: store name "Rival" → "Rival Pro"',
      'news · Rival: price Free → $4.99',
      'listing · Rival: listing description changed',
      'version · Rival: v1.0 → v1.1 (updated 2026-12-01)',
    ]);
  });

  it('reports a listing that appeared or went away', () => {
    expect(said(snap({ 42: null }), snap({ 42: record() }))).toEqual(['news · Rival: listing appeared (v1.0, 7 ratings, first released 2026-08-03)']);
    expect(said(snap({ 42: record() }), snap({ 42: null }))).toEqual(['news · Rival: listing gone (was v1.0, 7 ratings)']);
    expect(drift(snap({ 42: null }), snap({ 42: null })).compared).toBe(0);
  });

  it('does not call a rival new because the watchlist grew', () => {
    expect(drift(snap({}), snap({ 42: record() }))).toMatchObject({ compared: 0, moves: [] });
  });

  it('keeps two rivals that share a name apart', () => {
    const a = snap({ 1: record({ id: 1 }), 2: record({ id: 2 }) }, {}, { 1: 'PetLog', 2: 'PetLog' });
    const b = snap({ 1: record({ id: 1 }), 2: null }, {}, { 1: 'PetLog', 2: 'PetLog' });
    expect(drift(a, b).moves).toMatchObject([{ id: '2', name: 'PetLog', text: 'listing gone (was v1.0, 7 ratings)' }]);
  });

  it('catches owners turning on an app whose overall stars barely move', () => {
    // VitusVet, 2026-12-10 against 2026-12-23: the all time average hides it completely.
    const before = record({ ratings: 10778, stars: 4.85897 });
    const after = record({ ratings: 10781, stars: 4.8579 });
    expect(newRatingsAverage(before, after)).toMatchObject({ count: 3 });
    expect(said(snap({ 42: before }), snap({ 42: after }))).toEqual(['news · Rival: the 3 ratings since average 1.0, against 4.9 overall: read its newest reviews']);
  });

  it('says nothing about new ratings it cannot work out', () => {
    // Half a million ratings: three new ones are lost in the store's rounding.
    expect(newRatingsAverage(record({ ratings: 500_000, stars: 4.8 }), record({ ratings: 500_003, stars: 4.8 }))).toBeNull();
    expect(newRatingsAverage(record({ ratings: 7, stars: null }), record({ ratings: 20, stars: 4 }))).toBeNull();
    expect(newRatingsAverage(record({ ratings: 7 }), record({ ratings: 9 }))).toBeNull();
  });

  it('reads a rating or two removed as noise, and a real fall as news', () => {
    expect(said(snap({ 42: record({ ratings: 77 }) }), snap({ 42: record({ ratings: 76 }) }))).toEqual([]);
    expect(said(snap({ 42: record({ ratings: 77 }) }), snap({ 42: record({ ratings: 40 }) }))).toEqual(['news · Rival: ratings fell 77 → 40']);
    expect(said(snap({ 42: record({ ratings: 30 }) }), snap({ 42: record({ ratings: 120 }) }))).toEqual(['news · Rival: ratings jumped 30 → 120']);
  });

  it('reports who entered and who left a term, and skips a term the earlier pass never ran', () => {
    const prev = snap({}, { 'food trial': [{ id: 1, name: 'Old' }, { id: 2, name: 'Stays' }] });
    const next = snap({}, { 'food trial': [{ id: 2, name: 'Stays' }, { id: 3, name: 'New' }], 'dog itch': [{ id: 9, name: 'Other' }] });
    expect(drift(prev, next).terms).toEqual(['"food trial": entered the top 2: New (3)', '"food trial": left the top 2: Old (1)']);
  });

  it('counts for the sentence a page opens with', () => {
    const d = drift(snap({ 1: record(), 2: record(), 3: record() }), snap({ 1: record({ version: '2' }), 2: null, 3: record({ price: '$1' }) }));
    expect(driftLine(d, '2026-12-10')).toBe('Of 3 listings compared with 2026-12-10: 1 shipped a new version, 0 rewrote the description, 1 disappeared, 0 appeared, 1 changed the download price.');
  });
});

describe('readSnapshot', () => {
  const watched = [{ name: 'Rival', id: 42 }, { name: 'Gone', id: 7 }];

  it('reads the first snapshot, keyed by name, as if it were keyed by id', () => {
    const old = { fetchedAt: 'x', country: 'us', apps: { Rival: record(), Gone: null, 'Not on the list': null }, terms: {} };
    // The last one has no id anywhere, so it is dropped: absent is "not compared", never "gone".
    expect(readSnapshot(old, watched)).toMatchObject({ apps: { 42: record(), 7: null }, names: { 42: 'Rival', 7: 'Gone' } });
    expect(Object.keys(readSnapshot(old, watched).apps)).toHaveLength(2);
  });

  it('passes a snapshot already keyed by id through, and refuses anything else', () => {
    const s = snap({ 42: record() });
    expect(readSnapshot(JSON.parse(JSON.stringify(s)), watched)).toEqual(s);
    expect(() => readSnapshot(null, watched)).toThrow('not a snapshot');
  });
});

describe('strangers', () => {
  it('names the apps on two or more searches that the watchlist lacks, most searches first', () => {
    const s = snap({}, { a: [{ id: 1, name: 'Known' }, { id: 2, name: 'Twice' }, { id: 3, name: 'Once' }], b: [{ id: 2, name: 'Twice' }, { id: 4, name: 'Thrice' }], c: [{ id: 4, name: 'Thrice' }], d: [{ id: 4, name: 'Thrice' }, { id: 1, name: 'Known' }] });
    expect(strangers(s, [1]).map((x) => [x.name, x.terms])).toEqual([['Thrice', ['b', 'c', 'd']], ['Twice', ['a', 'b']]]);
  });
});

describe('rewritten', () => {
  it('returns only the lines that left and the lines that arrived', () => {
    expect(rewritten('Same\n\nOld line', 'New line\nSame')).toEqual({ out: ['Old line'], in: ['New line'] });
  });
});

describe('wholeLookup', () => {
  const ids = Array.from({ length: 20 }, (_, i) => i + 1);
  const listings = (some: number[]) => some.map((id) => ({ ...record(), id }));
  const replies = (...list: number[][]) => {
    const fresh: boolean[] = [];
    return { fresh, ask: async (f: boolean) => { fresh.push(f); return listings(list.shift() ?? []); } };
  };

  it('asks again past the cache when the store returns nothing, and never reports rivals as gone', async () => {
    const r = replies([], ids);
    expect((await wholeLookup(ids, r.ask)).size).toBe(20);
    expect(r.fresh).toEqual([false, true]);
    await expect(wholeLookup(ids, replies([], [], []).ask)).rejects.toThrow('returned 0 of 20 listings');
    await expect(wholeLookup(ids, replies(ids.slice(0, 9), ids.slice(0, 9), ids.slice(0, 9)).ask)).rejects.toThrow('9 of 20');
  });

  it('takes one or two missing from a long list as gone, and one missing alone as an answer', async () => {
    const r = replies(ids.slice(0, 18));
    expect((await wholeLookup(ids, r.ask)).size).toBe(18);
    expect(r.fresh).toEqual([false]);
    expect((await wholeLookup([7], replies([], [], []).ask)).size).toBe(0);
  });
});

describe('collectReviews', () => {
  const feed = (script: Record<number, string[][]>) => {
    const asked: [number, boolean][] = [];
    const page = async (n: number, fresh: boolean) => {
      asked.push([n, fresh]);
      return script[n]?.shift() ?? [];
    };
    return { page, asked };
  };

  it('asks again when a page comes back empty, past the cache, before believing it', async () => {
    const f = feed({ 1: [[], [], ['r1']], 2: [['r2']] });
    await expect(collectReviews(f.page, 2, 10)).resolves.toEqual({ rows: ['r1', 'r2'], pages: 2, warning: null });
    expect(f.asked.slice(0, 3)).toEqual([[1, false], [1, true], [1, true]]);
  });

  it('looks past an empty page and says the sample has a hole', async () => {
    const f = feed({ 1: [['r1']], 3: [['r3']] });
    const read = await collectReviews(f.page, 3, 10);
    expect(read.rows).toEqual(['r1', 'r3']);
    expect(read.warning).toContain('page 2 came back empty');
  });

  it('stops at the real end without a warning', async () => {
    await expect(collectReviews(feed({ 1: [['r1']] }).page, 10, 1)).resolves.toEqual({ rows: ['r1'], pages: 1, warning: null });
  });

  it('warns when the pages stop right after a full one, mid way or on the last page asked for', async () => {
    const full = Array.from({ length: PAGE_ROWS }, (_, i) => `r${i}`);
    expect((await collectReviews(feed({ 1: [full] }).page, 10, 900)).warning).toContain('there may be more than these 50');
    expect((await collectReviews(feed({ 1: [full], 2: [full] }).page, 3, 900)).warning).toContain('there may be more than these 100');
    expect((await collectReviews(feed({ 1: [full], 2: [['r']] }).page, 3, 900)).warning).toBeNull();
    expect((await collectReviews(feed({ 1: [full] }).page, 1, 900)).warning).toBeNull();
  });

  it('never reads silence from a rated app as no reviews', async () => {
    expect((await collectReviews(feed({}).page, 1, 12)).warning).toContain('not evidence that it has none');
    expect((await collectReviews(feed({}).page, 1, 0)).warning).toBeNull();
    expect((await collectReviews(feed({}).page, 1, null)).warning).toContain('no US listing found');
  });
});

describe('reviewRows', () => {
  const review = (n: number): Record<string, unknown> => ({
    author: { name: { label: 'someone' } },
    updated: { label: `2026-10-2${n}T08:00:00-07:00` },
    'im:rating': { label: '4' },
    'im:version': { label: '1.2' },
    title: { label: `Title ${n}` },
    content: { label: `Line one.\nLine two, ${'x'.repeat(500)}` },
  });

  it('reads a page of several reviews, flattens the text and never keeps the reviewer', () => {
    const rows = reviewRows({ feed: { entry: [review(1), review(2)] } });
    expect(rows).toHaveLength(2);
    expect(rows[0].split('\t').slice(0, 4)).toEqual(['2026-10-21', '4', '1.2', 'Title 1']);
    expect(rows[0].split('\t')[4]).toHaveLength(400);
    expect(rows[0]).not.toMatch(/\n|someone/);
  });

  it('reads the one review of an app that has exactly one (the feed sends an object, not a list)', () => {
    expect(reviewRows({ feed: { entry: review(3) } })).toHaveLength(1);
  });

  it('returns nothing for an empty page, a malformed body or an entry with no rating', () => {
    expect(reviewRows({ feed: {} })).toEqual([]);
    expect(reviewRows(null)).toEqual([]);
    expect(reviewRows({ feed: { entry: [{ title: { label: 'The app itself' } }] } })).toEqual([]);
  });
});
