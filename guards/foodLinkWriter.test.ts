// One writer for a food's link (Links PR-08, CUL-3189; CUL-3239 fix shape 1).
//
// Migration 133's scrub keeps a single write honest, but it cannot tell a stale
// write from a fresh one. So the client holds the contract: only lib/foodLink.ts
// names a link column, and every write it makes carries all five, compare-and-set
// on `link_added_at`. A pre-sync upsert, a capture upsert, an extractor or a whole
// row write that named a link column could bring back a removed link (A4) or move
// an old title onto a new address (A2, A5). This guard reds the first file that
// tries, wherever it lives, comments and strings blanked by the shared helper so a
// mention in prose never counts and a column name inside a query string does.
//
// The screen reads the columns through FOOD_LINK_COLUMNS, so it names none either.

import fs from 'node:fs';
import path from 'node:path';

import { blankComments } from './blankComments';
// The guard reads the constant only; the supabase client never loads.
jest.mock('../lib/supabase', () => ({ supabase: {} }));
import { FOOD_LINK_COLUMNS } from '../lib/foodLink';

const ROOT = path.join(__dirname, '..');
const SCANNED = ['app', 'components', 'constants', 'hooks', 'lib', 'store', 'widgets', path.join('supabase', 'functions')];
const THE_WRITER = path.join('lib', 'foodLink.ts');

const COLUMN = new RegExp(`\\b(${FOOD_LINK_COLUMNS.join('|')})\\b`);

function sources(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) sources(abs, out);
    else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) out.push(abs);
  }
  return out;
}

/** Names a link column outside comments. Strings count: a column name in a select or a key is a use. */
function namesLinkColumn(src: string): boolean {
  return COLUMN.test(blankComments(src));
}

describe('only lib/foodLink.ts names a food link column', () => {
  const files = SCANNED.flatMap((d) => sources(path.join(ROOT, d)));

  it('scans a real tree (non-vacuity)', () => {
    expect(files.length).toBeGreaterThan(200);
    expect(files.map((f) => path.relative(ROOT, f))).toContain(THE_WRITER);
  });

  it('no other source file names one', () => {
    const offenders = files
      .filter((f) => path.relative(ROOT, f) !== THE_WRITER)
      .filter((f) => namesLinkColumn(fs.readFileSync(f, 'utf8')))
      .map((f) => path.relative(ROOT, f));
    expect(offenders).toEqual([]);
  });

  // A write built from the exported constant names no column (the privacy review's
  // mutation, lib/sneaky.ts mapping FOOD_LINK_COLUMNS into an update). So the
  // constant and the column builder are imported only where registered: the screen,
  // for its select.
  it('only registered files import the column list or the column builder', () => {
    const REGISTERED = new Map([[path.join('app', 'food', '[id].tsx'), 'the screen\'s SELECT_COLS read']]);
    const importers = files
      .filter((f) => path.relative(ROOT, f) !== THE_WRITER)
      .filter((f) => /\b(FOOD_LINK_COLUMNS|foodLinkColumns)\b/.test(blankComments(fs.readFileSync(f, 'utf8'))))
      .map((f) => path.relative(ROOT, f));
    expect(importers.sort()).toEqual([...REGISTERED.keys()].sort());
    const screen = blankComments(fs.readFileSync(path.join(ROOT, 'app', 'food', '[id].tsx'), 'utf8'));
    expect(screen).not.toMatch(/\bfoodLinkColumns\b/);
    expect(screen.match(/\bFOOD_LINK_COLUMNS\b/g)?.length).toBe(2); // the import and the select
  });

  it('the writer is still the writer: its one update is built from all five columns', () => {
    const src = blankComments(fs.readFileSync(path.join(ROOT, THE_WRITER), 'utf8'));
    expect(src.match(/\.update\(/g)).toHaveLength(1);
    expect(src).toMatch(/\.update\(foodLinkColumns\(d\.link\)\)/);
    // The compare and set keys on the timestamp, never the address.
    expect(src).toMatch(/\.is\('link_added_at', null\)/);
    expect(src).toMatch(/\.eq\('link_added_at', d\.saved\.addedAt\)/);
    expect(src).not.toMatch(/\.(eq|is|filter|match|or)\(\s*'link_url'/);
  });

  it('catches what it is for, and ignores prose', () => {
    expect(namesLinkColumn(`supabase.from('food_items').upsert({ id, link_title: t });`)).toBe(true);
    expect(namesLinkColumn(`.select('id, link_url')`)).toBe(true);
    expect(namesLinkColumn(`// the link_url column is written elsewhere`)).toBe(false);
    expect(namesLinkColumn(`const linkUrl = row.url;`)).toBe(false);
  });
});
