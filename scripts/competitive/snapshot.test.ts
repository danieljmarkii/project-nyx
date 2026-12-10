// The pure half of the store snapshot (CUL-3105): the row a competitive pass
// compares, and the diff a trip-wire is read from. The I/O half (snapshot-cli.ts)
// is exercised by hand against the live API; nothing here touches the network.

import { diffSnapshots, reviewRows, toRecord, tsvRow } from './snapshot.ts';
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
const snap = (apps: Snapshot['apps'], terms: Snapshot['terms'] = {}): Snapshot => ({ fetchedAt: '2026-12-10T00:00:00Z', country: 'us', apps, terms });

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

describe('diffSnapshots', () => {
  it('says nothing when nothing moved', () => {
    expect(diffSnapshots(snap({ Rival: record() }), snap({ Rival: record() }))).toEqual([]);
  });

  it('reports a version, a rating count, a price, a rename and a rewritten listing', () => {
    const next = record({ version: '1.1', updated: '2026-12-01', ratings: 30, price: '$4.99', name: 'Rival Pro', description: 'A diary, with AI.' });
    expect(diffSnapshots(snap({ Rival: record() }), snap({ Rival: next }))).toEqual([
      'Rival: v1.0 → v1.1 (updated 2026-12-01)',
      'Rival: ratings 7 → 30',
      'Rival: price Free → $4.99',
      'Rival: store name "Rival" → "Rival Pro"',
      'Rival: listing description changed',
    ]);
  });

  it('reports a listing that appeared or went away', () => {
    expect(diffSnapshots(snap({ Rival: null }), snap({ Rival: record() }))).toEqual(['Rival: listing appeared (v1.0, 7 ratings, first released 2026-08-03)']);
    expect(diffSnapshots(snap({ Rival: record() }), snap({ Rival: null }))).toEqual(['Rival: listing gone (was v1.0, 7 ratings)']);
    expect(diffSnapshots(snap({ Rival: null }), snap({ Rival: null }))).toEqual([]);
  });

  it('does not call a rival new because the watchlist grew', () => {
    expect(diffSnapshots(snap({}), snap({ Rival: record() }))).toEqual([]);
  });

  it('reports who entered and who left a term, and skips a term the earlier pass never ran', () => {
    const prev = snap({}, { 'food trial': [{ id: 1, name: 'Old' }, { id: 2, name: 'Stays' }] });
    const next = snap({}, { 'food trial': [{ id: 2, name: 'Stays' }, { id: 3, name: 'New' }], 'dog itch': [{ id: 9, name: 'Other' }] });
    expect(diffSnapshots(prev, next)).toEqual(['"food trial": entered the top 2: New (3)', '"food trial": left the top 2: Old (1)']);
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
