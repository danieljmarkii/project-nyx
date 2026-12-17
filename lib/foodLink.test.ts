// lib/foodLink.ts: the food link's draft and its one write (Links PR-08, CUL-3189),
// and CUL-3239's client contract, A2 to A5, against a fake server that applies the
// write's filters the way PostgREST does (the scrub trigger itself is proven by
// scripts/probes/food-link-writes-133 against migration 133, verbatim).

type Row = Record<string, unknown>;
interface Call { values: Row; filters: Array<[string, string, unknown]>; selected: boolean }

const mockServer: { rows: Map<string, Row>; calls: Call[]; fail: boolean } = {
  rows: new Map(),
  calls: [],
  fail: false,
};

jest.mock('./supabase', () => ({
  supabase: {
    from: (table: string) => {
      if (table !== 'food_items') throw new Error(`unexpected table ${table}`);
      return {
        update: (values: Row) => {
          const call = { values, filters: [] as Array<[string, string, unknown]>, selected: false };
          mockServer.calls.push(call);
          const q = {
            eq: (col: string, v: unknown) => { call.filters.push(['eq', col, v]); return q; },
            is: (col: string, v: unknown) => { call.filters.push(['is', col, v]); return q; },
            select: async () => {
              call.selected = true;
              if (mockServer.fail) return { data: null, error: { code: '42501', message: 'm', details: 'secret' } };
              const hit = [...mockServer.rows.values()].filter((r) => call.filters.every(([op, col, v]) =>
                op === 'eq' ? r[col] === v : r[col] === v));
              for (const r of hit) {
                // migration 133's scrub, as the trigger applies it to this one-row update
                const next = { ...r, ...values };
                if (next.link_url === null) {
                  next.link_title = null; next.link_site_name = null; next.link_preview_status = null; next.link_added_at = null;
                }
                mockServer.rows.set(String(r.id), next);
              }
              return { data: hit.map((r) => ({ id: r.id })), error: null };
            },
          };
          return q;
        },
        select: () => ({
          eq: (_c: string, id: string) => ({
            maybeSingle: async () => ({ data: mockServer.rows.get(id) ?? null, error: null }),
          }),
        }),
      };
    },
  },
}));

import {
  FOOD_LINK_COLUMNS,
  draftDirty,
  draftFromSaved,
  foodLinkColumns,
  foodLinkFromRow,
  newFoodLink,
  previewLanded,
  putLink,
  readFoodLink,
  removeLink,
  serverLinkMoved,
  undoLink,
  withPreview,
  writeFoodLink,
  type FoodLink,
} from './foodLink';
import type { LinkPreview } from './linkPage';

const T0 = new Date('2026-12-01T10:00:00.000Z');
const T1 = new Date('2026-12-02T10:00:00.000Z');
const T2 = new Date('2026-12-03T10:00:00.000Z');
const OK = (title: string): LinkPreview => ({ status: 'ok', title, imageUrl: null, kind: 'page' });

function link(url: string, at: Date, preview: LinkPreview | null = null): FoodLink {
  const l = newFoodLink(url, preview, at);
  if (!l) throw new Error('bad address');
  return l;
}

function seed(stored: FoodLink | null): void {
  mockServer.rows.set('food-1', { id: 'food-1', brand: 'Harbor Kitchen', ...foodLinkColumns(stored) });
}

function stored(): FoodLink | null {
  return foodLinkFromRow(mockServer.rows.get('food-1') as Row);
}

beforeEach(() => {
  mockServer.rows.clear();
  mockServer.calls = [];
  mockServer.fail = false;
});

describe('the five columns', () => {
  it('a write names all five link columns and nothing else, for a link and for none', () => {
    const l = link('https://harborkitchen.com/pate', T0, OK('Salmon Pâté'));
    expect(Object.keys(foodLinkColumns(l)).sort()).toEqual([...FOOD_LINK_COLUMNS].sort());
    expect(foodLinkColumns(null)).toEqual({
      link_url: null, link_title: null, link_site_name: null, link_preview_status: null, link_added_at: null,
    });
  });

  it('stores the address exactly as given, and the host from the address, never the page', () => {
    const address = 'https://www.harborkitchen.com/pate?utm_source=x#feeding';
    const l = link(address, T0, OK('Buy now at MegaStore'));
    expect(l.url).toBe(address);
    expect(l.siteName).toBe('harborkitchen.com');
    expect(l.title).toBe('Buy now at MegaStore');
    expect(l.addedAt).toBe(T0.toISOString());
  });

  it('an http link is the host card, read by nothing', () => {
    const l = link('http://harborkitchen.com', T0);
    expect(l.previewStatus).toBe('none');
    expect(l.title).toBeNull();
  });

  it('a readable link waits as pending until its preview lands', () => {
    const l = link('https://harborkitchen.com', T0);
    expect(l.previewStatus).toBe('pending');
    expect(withPreview(l, OK('Pâté')).previewStatus).toBe('ok');
    expect(withPreview(l, { status: 'private', title: null, imageUrl: null, kind: 'unknown' }).title).toBeNull();
  });

  it('round-trips a stored row, and reads a row without a link as none', () => {
    const l = link('https://harborkitchen.com', T0, OK('Pâté'));
    expect(foodLinkFromRow(foodLinkColumns(l))).toEqual(l);
    expect(foodLinkFromRow(foodLinkColumns(null))).toBeNull();
    expect(foodLinkFromRow(null)).toBeNull();
  });
});

describe('the draft: at most one link, and Undo for Remove and Replace while the food is open', () => {
  const a = link('https://a.example/food', T0, OK('A'));
  const b = link('https://b.example/food', T1, OK('B'));

  it('a food holds one link: putting a second replaces the first', () => {
    const d = putLink(putLink(draftFromSaved(null), a), b);
    expect(d.link).toBe(b);
    expect(d.undo).toEqual({ kind: 'replaced', prior: a });
  });

  it('Remove leaves an Undo that brings the same link back, and then nothing to write', () => {
    const removed = removeLink(draftFromSaved(a));
    expect(removed.link).toBeNull();
    expect(removed.undo).toEqual({ kind: 'removed', prior: a });
    expect(draftDirty(removed)).toBe(true);
    const back = undoLink(removed);
    expect(back.link).toBe(a);
    expect(back.undo).toBeNull();
    expect(draftDirty(back)).toBe(false);
  });

  it('Replace leaves an Undo that brings the old link back', () => {
    const replaced = putLink(draftFromSaved(a), b);
    expect(undoLink(replaced).link).toBe(a);
    expect(draftDirty(undoLink(replaced))).toBe(false);
  });

  it('Remove then paste reads as a Replace: Undo goes back to the removed link', () => {
    const d = putLink(removeLink(draftFromSaved(a)), b);
    expect(d.undo).toEqual({ kind: 'replaced', prior: a });
    expect(undoLink(d).link).toBe(a);
  });

  it('a late preview for a replaced address is dropped', () => {
    const pending = link('https://c.example', T1);
    const d = putLink(putLink(draftFromSaved(null), pending), b);
    expect(previewLanded(d, pending, OK('C')).link).toBe(b);
    const d2 = putLink(draftFromSaved(null), pending);
    expect(previewLanded(d2, pending, OK('C')).link?.title).toBe('C');
  });

  it('an untouched draft follows the server; an edited one keeps its baseline', () => {
    expect(serverLinkMoved(draftFromSaved(a), b)).toEqual(draftFromSaved(b));
    const editing = removeLink(draftFromSaved(a));
    expect(serverLinkMoved(editing, b)).toBe(editing);
  });
});

describe('the one write, a compare and set on link_added_at', () => {
  it('Add on an empty food writes all five, guarded on no link', async () => {
    seed(null);
    const a = link('https://a.example/food', T0, OK('A'));
    expect(await writeFoodLink('food-1', putLink(draftFromSaved(null), a))).toBe('written');
    expect(stored()).toEqual(a);
    const [call] = mockServer.calls;
    expect(call.filters).toEqual([['eq', 'id', 'food-1'], ['is', 'link_added_at', null]]);
    expect(Object.keys(call.values).sort()).toEqual([...FOOD_LINK_COLUMNS].sort());
  });

  it('never filters on the address', async () => {
    const a = link('https://a.example/food', T0, OK('A'));
    seed(a);
    await writeFoodLink('food-1', removeLink(draftFromSaved(a)));
    await writeFoodLink('food-1', putLink(draftFromSaved(null), a));
    for (const c of mockServer.calls) {
      expect(c.filters.map(([, col]) => col)).not.toContain('link_url');
      expect(JSON.stringify(c.filters)).not.toContain('a.example');
    }
  });

  it('Remove writes five NULLs and leaves no address, title or site', async () => {
    const a = link('https://a.example/food', T0, OK('A'));
    seed(a);
    expect(await writeFoodLink('food-1', removeLink(draftFromSaved(a)))).toBe('written');
    expect(mockServer.calls[0].values).toEqual(foodLinkColumns(null));
    expect(foodLinkColumns(stored())).toEqual(foodLinkColumns(null));
  });

  // CUL-3239's instances. Phone A and phone B both opened the food holding link `a`.
  it('A2: a stale Replace after another phone replaced changes nothing', async () => {
    const a = link('https://a.example/food', T0, OK('Page A'));
    const b = link('https://b.example/food', T1, OK('Page B'));
    const c = link('https://c.example/food', T2);
    seed(a);
    const phoneB = draftFromSaved(a);
    expect(await writeFoodLink('food-1', putLink(draftFromSaved(a), b))).toBe('written');
    expect(await writeFoodLink('food-1', putLink(phoneB, c))).toBe('changed_elsewhere');
    expect(stored()).toEqual(b);
  });

  it('A3: a stale Replace after another phone removed does not bring a removed page back', async () => {
    const a = link('https://a.example/food', T0, OK('Page A'));
    const c = { ...a, url: 'https://c.example/food', addedAt: T2.toISOString() };
    seed(a);
    const phoneB = draftFromSaved(a);
    expect(await writeFoodLink('food-1', removeLink(draftFromSaved(a)))).toBe('written');
    expect(await writeFoodLink('food-1', putLink(phoneB, c))).toBe('changed_elsewhere');
    expect(stored()).toBeNull();
    expect(JSON.stringify(mockServer.rows.get('food-1'))).not.toContain('Page A');
  });

  it('A4: a stale phone re-sending the old link whole does not bring it back', async () => {
    const a = link('https://a.example/food', T0, OK('Page A'));
    seed(a);
    // Phone B started a Remove, then Undo: its draft holds `a` again, so it has nothing to write.
    const phoneB = undoLink(removeLink(draftFromSaved(a)));
    expect(await writeFoodLink('food-1', removeLink(draftFromSaved(a)))).toBe('written');
    expect(draftDirty(phoneB)).toBe(false);
    // And even sent, a stale whole-link write matches no row.
    expect(await writeFoodLink('food-1', { saved: a, link: a, undo: null })).toBe('changed_elsewhere');
    expect(stored()).toBeNull();
  });

  it('A5: no write carries a title without its address, so an old title cannot follow a new address', async () => {
    const a = link('https://a.example/food', T0, OK('Page A'));
    const b = link('https://b.example/food', T1);
    seed(a);
    expect(await writeFoodLink('food-1', putLink(draftFromSaved(a), b))).toBe('written');
    expect(stored()?.title).toBeNull();
    for (const c of mockServer.calls) expect(Object.keys(c.values).sort()).toEqual([...FOOD_LINK_COLUMNS].sort());
  });

  it('Add on a food another phone already gave a link changes nothing: still one link', async () => {
    const a = link('https://a.example/food', T0, OK('A'));
    const b = link('https://b.example/food', T1, OK('B'));
    seed(null);
    expect(await writeFoodLink('food-1', putLink(draftFromSaved(null), a))).toBe('written');
    expect(await writeFoodLink('food-1', putLink(draftFromSaved(null), b))).toBe('changed_elsewhere');
    expect(stored()).toEqual(a);
  });

  it('a failed write says failed and logs the code only, never the details', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    seed(null);
    mockServer.fail = true;
    const a = link('https://a.example/food', T0);
    expect(await writeFoodLink('food-1', putLink(draftFromSaved(null), a))).toBe('failed');
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(/secret|a\.example/);
    warn.mockRestore();
  });

  it('reads the stored link back', async () => {
    const a = link('https://a.example/food', T0, OK('A'));
    seed(a);
    expect(await readFoodLink('food-1')).toEqual({ ok: true, link: a });
  });
});
