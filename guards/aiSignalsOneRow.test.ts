import { createHash } from 'crypto';
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';

import { stripSqlComments } from './sqlComments';

// CUL-3499 (migration 138): a pet has one saved Signal, replaced in one step, and an older build
// never replaces a newer one through `save_ai_signal`.
//
// The behaviour is proven on a PG16 replay (scripts/probes/ai-signals-one-row-138/: the cases,
// two-session races and a mutation set), which CI does not run. This is CI's half:
//   1. 138's statements are exactly the ones the replay proved, by hash. A migration does not
//      change once applied; a change before then re-runs the replay and then moves the hash.
//   2. no LATER migration names its rule, functions or trigger, or switches them off in bulk.
// A deliberate later change is a migration that updates this file, with its own pin.
//
// STATED BLIND SPOTS (C-38): text, not a database; dynamic SQL and a change made by hand in the
// dashboard are not read; a later policy or grant on ai_signals is not judged here.

const DIR = join(__dirname, '..', 'supabase', 'migrations');
const NUMBER = 138;
const PROVEN = 'c4f32d102280ba37fcfc98f2a68859d6bb40b71e38ddf9e9953594423dd1283f';

const squash = (s: string): string => s.replace(/\s+/g, ' ').trim();
const hashOf = (sql: string): string => createHash('sha256').update(squash(sql)).digest('hex');

const migrations = readdirSync(DIR)
  .filter((f) => /^\d+_.*\.sql$/.test(f))
  .map((f) => ({ file: f, n: Number.parseInt(f, 10), sql: stripSqlComments(readFileSync(join(DIR, f), 'utf8')) }));

const NAMES = ['ai_signals_pet_id_key', 'save_ai_signal', 'ai_signals_one_row', 'trg_ai_signals_one_row'];
const TABLE = String.raw`(?:"?public"?\s*\.\s*)?"?ai_signals"?(?![\w"])`;

/** Everything a later migration does that could undo 138. Empty when nothing does. */
export function laterProblems(sql: string): string[] {
  const out: string[] = [];
  if (new RegExp(String.raw`(?<!\w)(?:${NAMES.join('|')})(?!\w)`, 'i').test(sql)) out.push("names 138's rule, functions or trigger");
  if (new RegExp(String.raw`\bALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?${TABLE}[^;]*\bDISABLE\s+TRIGGER\s+(?:ALL|USER)`, 'i').test(sql)) {
    out.push('disables every trigger on ai_signals');
  }
  if (new RegExp(String.raw`\bDROP\s+TABLE\b[^;]*${TABLE}`, 'i').test(sql)) out.push('drops ai_signals');
  if (new RegExp(String.raw`\bALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?${TABLE}[^;]*\b(?:DROP|RENAME)\s+(?:COLUMN\s+)?(?:IF\s+EXISTS\s+)?"?(?:pet_id|generated_at)\b`, 'i').test(sql)) {
    out.push('drops or renames a column 138 depends on');
  }
  if (/\bGRANT\s+(?:EXECUTE|ALL)[^;]*\bON\s+ALL\s+(?:FUNCTIONS|ROUTINES)\s+IN\s+SCHEMA\b/i.test(sql)) out.push('grants every function');
  return out;
}

describe('migration 138: one saved Signal per pet', () => {
  const own = migrations.filter((m) => m.n === NUMBER);

  it('is the file the replay proved', () => {
    expect(own.map((m) => m.file)).toEqual(['138_ai_signals_one_row.sql']);
    expect(hashOf(own[0].sql)).toBe(PROVEN);
  });

  it('creates every name rule 2 watches (non-vacuity)', () => {
    for (const n of NAMES) expect(own[0].sql).toMatch(new RegExp(String.raw`(?:CREATE FUNCTION public\.|CREATE TRIGGER |ADD CONSTRAINT )${n}\b`));
    expect(own[0].sql.match(/CREATE (?:FUNCTION|TRIGGER) |ADD CONSTRAINT /g)).toHaveLength(NAMES.length);
  });

  it('no later migration undoes it', () => {
    expect(migrations.filter((m) => m.n > NUMBER).flatMap((m) => laterProblems(m.sql).map((p) => `${m.file} ${p}`))).toEqual([]);
  });

  it('the hash reads statements, not comments or spacing', () => {
    expect(hashOf(own[0].sql.replace(/\n/g, '\n  '))).toBe(PROVEN);
    expect(hashOf(own[0].sql.replace('v_more > 0', 'v_more > 1'))).not.toBe(PROVEN);
  });

  it.each([
    'DROP TRIGGER IF EXISTS trg_ai_signals_one_row ON public.ai_signals;',
    'ALTER TABLE ai_signals DISABLE TRIGGER "trg_ai_signals_one_row";',
    'ALTER TABLE public.ai_signals DISABLE TRIGGER ALL;',
    'ALTER TABLE ONLY "ai_signals" DISABLE TRIGGER USER;',
    'ALTER TABLE public.ai_signals DROP CONSTRAINT ai_signals_pet_id_key;',
    'CREATE OR REPLACE FUNCTION public.save_ai_signal(p uuid) RETURNS text LANGUAGE sql AS $$ SELECT 1 $$;',
    'ALTER FUNCTION public.ai_signals_one_row() SECURITY DEFINER;',
    'GRANT EXECUTE ON FUNCTION public.save_ai_signal TO anon;',
    'GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO anon;',
    'DROP TABLE IF EXISTS public.ai_signals;',
    'ALTER TABLE public.ai_signals DROP COLUMN pet_id;',
    'ALTER TABLE public.ai_signals RENAME generated_at TO built_at;',
  ])('reds on: %s', (sql) => {
    expect(laterProblems(sql)).not.toEqual([]);
  });

  it('stays quiet on unrelated later work', () => {
    expect(
      laterProblems(
        'ALTER TABLE public.ai_signals ADD COLUMN x text; ALTER TABLE public.ai_signals DROP COLUMN coverage; DROP TABLE public.ai_signals_archive; ALTER TABLE public.events DISABLE TRIGGER ALL; GRANT SELECT ON ALL TABLES IN SCHEMA public TO authenticated;',
      ),
    ).toEqual([]);
  });
});
