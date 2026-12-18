// The Remove confirm's count of what goes with a log (CUL-3244; spec §5.2, last bullet).
//
// Two claims: the fold counts by SOURCE (a phone clip is a video, a pasted address a link),
// and the reader asks the one predicate for a live item and selects nothing an item shows.

import fs from 'fs';
import path from 'path';

const mockGetAllAsync = jest.fn();
jest.mock('./db', () => ({ getDb: () => ({ getAllAsync: mockGetAllAsync }) }));

import { linkCountsFromRows, readRemovableLinkCounts, readUndoLinkCounts, UNDO_LINK_COUNT_BOUND_MS } from './removeLinkCounts';
import { LIVE_EVENT_LINK_FROM_SQL, LIVE_EVENT_LINK_SQL } from './liveClips';

describe('linkCountsFromRows', () => {
  it('counts phone clips as videos and pasted addresses as links', () => {
    expect(linkCountsFromRows([{ source: 'device', n: 2 }, { source: 'link', n: 3 }])).toEqual({ videos: 2, links: 3 });
  });

  it('no rows is none of either', () => {
    expect(linkCountsFromRows([])).toEqual({ videos: 0, links: 0 });
  });

  it('a count SQLite hands back as text still counts, and a junk row adds nothing', () => {
    expect(linkCountsFromRows([{ source: 'link', n: '2' as unknown as number }, { source: 'other', n: 4 }]))
      .toEqual({ videos: 0, links: 2 });
  });
});

describe('readRemovableLinkCounts', () => {
  beforeEach(() => mockGetAllAsync.mockReset());

  it('reads through the one predicate, for this log only, and folds the result', async () => {
    mockGetAllAsync.mockResolvedValue([{ source: 'device', n: 1 }, { source: 'link', n: 1 }]);
    await expect(readRemovableLinkCounts('ev-1')).resolves.toEqual({ videos: 1, links: 1 });
    const [sql, args] = mockGetAllAsync.mock.calls[0];
    expect(sql).toContain(LIVE_EVENT_LINK_FROM_SQL);
    expect(sql).toContain(LIVE_EVENT_LINK_SQL);
    expect(args).toEqual(['ev-1']);
  });

  it('a failed read throws, so the caller can say it hedged rather than say nothing', async () => {
    mockGetAllAsync.mockRejectedValue(new Error('disk'));
    await expect(readRemovableLinkCounts('ev-1')).rejects.toThrow('disk');
  });

  it('selects no address, title, name or site of an item (spec §6)', () => {
    const src = fs.readFileSync(path.join(__dirname, 'removeLinkCounts.ts'), 'utf8')
      .split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
    expect(src.match(/\bel\.(url|title|label|site_name|local_uri|thumb_local_uri)\b/g)).toBeNull();
    // Non-vacuity: the pattern does match the shared reader that selects them.
    const live = fs.readFileSync(path.join(__dirname, 'liveClips.ts'), 'utf8');
    expect(live.match(/\bel\.(url|title|label|site_name)\b/g)?.length ?? 0).toBeGreaterThan(0);
  });
});

describe('readUndoLinkCounts (CUL-3256)', () => {
  beforeEach(() => mockGetAllAsync.mockReset());

  it('is the same count, for this log only', async () => {
    mockGetAllAsync.mockResolvedValue([{ source: 'link', n: 1 }]);
    await expect(readUndoLinkCounts('ev-1')).resolves.toEqual({ videos: 0, links: 1 });
    expect(mockGetAllAsync.mock.calls[0][1]).toEqual(['ev-1']);
  });

  it('a read that answers clears its bound, leaving no timer behind', async () => {
    jest.useFakeTimers();
    try {
      mockGetAllAsync.mockResolvedValue([]);
      await expect(readUndoLinkCounts('ev-1')).resolves.toEqual({ videos: 0, links: 0 });
      expect(jest.getTimerCount()).toBe(0);
    } finally {
      jest.useRealTimers();
    }
  });

  it('a read that never answers is null at the bound, so the Undo is never left dead', async () => {
    jest.useFakeTimers();
    try {
      mockGetAllAsync.mockImplementation(() => new Promise(() => undefined));
      let out: unknown = 'pending';
      void readUndoLinkCounts('ev-1').then((v) => { out = v; });
      await jest.advanceTimersByTimeAsync(UNDO_LINK_COUNT_BOUND_MS - 1);
      expect(out).toBe('pending');
      await jest.advanceTimersByTimeAsync(1);
      expect(out).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });

  it('a failed read is null, never zero: the gate then says any go, hedged (C-12)', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    mockGetAllAsync.mockRejectedValue(new Error('disk'));
    await expect(readUndoLinkCounts('ev-1')).resolves.toBeNull();
  });
});
