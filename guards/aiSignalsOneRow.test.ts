import { createHash } from 'crypto';
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';

import { stripSqlComments } from './sqlComments';

// CUL-3499 (migration 138): `save_ai_signal` replaces a pet's saved Signal in one step, leaves one
// row, and never puts an older build over a newer one.
//
// The behaviour is proven on a PG16 replay (scripts/probes/ai-signals-one-row-138/: the cases,
// two-session races and a mutation set), which CI does not run. This is CI's half:
//   1. 138's statements are exactly the ones the replay proved, by hash. A migration does not
//      change once applied; a change before then re-runs the replay and then moves the hash.
//   2. no LATER migration names the function, takes away the table or columns it writes, or grants
//      every function at once.
// A deliberate later change is a migration that updates this file, with its own pin.
//
// STATED BLIND SPOTS (C-38): text, not a database; dynamic SQL and a change made by hand in the
// dashboard are not read; a later policy or grant on ai_signals is not judged here, nor a
// narrower UPDATE policy on pets (the save locks the pet through it), a new required column, or a
// changed expires_at default (the save writes its own 24 hours).

const DIR = join(__dirname, '..', 'supabase', 'migrations');
const NUMBER = 138;
const PROVEN = '6fbab1e5440079d71435849e6a35238f64f5fd680a997886a1a9084de81960cd';

const squash = (s: string): string => s.replace(/\s+/g, ' ').trim();
const hashOf = (sql: string): string => createHash('sha256').update(squash(sql)).digest('hex');

const migrations = readdirSync(DIR)
  .filter((f) => /^\d+_.*\.sql$/.test(f))
  .map((f) => ({ file: f, n: Number.parseInt(f, 10), sql: stripSqlComments(readFileSync(join(DIR, f), 'utf8')) }));

const TABLE = String.raw`(?:"?public"?\s*\.\s*)?"?ai_signals"?(?![\w"])`;

/** Everything a later migration does that could undo 138. Empty when nothing does. */
export function laterProblems(sql: string): string[] {
  const out: string[] = [];
  if (/(?<!\w)save_ai_signal(?!\w)/i.test(sql)) out.push("names 138's function");
  if (new RegExp(String.raw`\bDROP\s+TABLE\b[^;]*${TABLE}`, 'i').test(sql)) out.push('drops ai_signals');
  if (new RegExp(String.raw`\bALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?${TABLE}[^;]*\b(?:DROP|RENAME)\s+(?:COLUMN\s+)?(?:IF\s+EXISTS\s+)?"?(?:pet_id|generated_at|signal_text|is_building|findings|coverage|summary|engine_flags|engine_fingerprint|expires_at)\b`, 'i').test(sql)) {
    out.push('drops or renames a column 138 depends on');
  }
  if (new RegExp(String.raw`\bALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?${TABLE}\s+(?:RENAME\s+TO|SET\s+SCHEMA)\b`, 'i').test(sql)) out.push('moves ai_signals');
  if (/\bGRANT\s+(?:EXECUTE|ALL)[^;]*\bON\s+ALL\s+(?:FUNCTIONS|ROUTINES)\s+IN\s+SCHEMA\b/i.test(sql)) out.push('grants every function');
  return out;
}

describe('migration 138: the one step Signal save', () => {
  const own = migrations.filter((m) => m.n === NUMBER);

  it('is the file the replay proved', () => {
    expect(own.map((m) => m.file)).toEqual(['138_ai_signals_one_row.sql']);
    expect(hashOf(own[0].sql)).toBe(PROVEN);
  });

  it('adds the function and nothing else (non-vacuity)', () => {
    expect(own[0].sql.match(/\b(?:CREATE|ALTER|DROP|GRANT|REVOKE)\s+\w+/g)).toEqual(['CREATE FUNCTION', 'REVOKE ALL', 'GRANT EXECUTE']);
    expect(own[0].sql).toMatch(/CREATE FUNCTION public\.save_ai_signal\(/);
  });

  it('no later migration undoes it', () => {
    expect(migrations.filter((m) => m.n > NUMBER).flatMap((m) => laterProblems(m.sql).map((p) => `${m.file} ${p}`))).toEqual([]);
  });

  it('the hash reads statements, not comments or spacing', () => {
    expect(hashOf(own[0].sql.replace(/\n/g, '\n  '))).toBe(PROVEN);
    expect(hashOf(own[0].sql.replace('5 minutes', '6 minutes'))).not.toBe(PROVEN);
  });

  it.each([
    'CREATE OR REPLACE FUNCTION public.save_ai_signal(p uuid) RETURNS text LANGUAGE sql AS $$ SELECT 1 $$;',
    'ALTER FUNCTION public.save_ai_signal SECURITY DEFINER;',
    'GRANT EXECUTE ON FUNCTION public.save_ai_signal TO anon;',
    'GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO anon;',
    'DROP TABLE IF EXISTS public.ai_signals;',
    'ALTER TABLE public.ai_signals DROP COLUMN pet_id;',
    'ALTER TABLE public.ai_signals RENAME generated_at TO built_at;',
    'ALTER TABLE public.ai_signals DROP COLUMN IF EXISTS coverage;',
    'ALTER TABLE public.ai_signals RENAME TO signals;',
    'ALTER TABLE ai_signals SET SCHEMA archive;',
  ])('reds on: %s', (sql) => {
    expect(laterProblems(sql)).not.toEqual([]);
  });

  it('stays quiet on unrelated later work', () => {
    expect(
      laterProblems(
        'ALTER TABLE public.ai_signals ADD COLUMN x text; ALTER TABLE public.ai_signals ADD CONSTRAINT one_row UNIQUE (pet_id); DROP TABLE public.ai_signals_archive; ALTER TABLE public.events DISABLE TRIGGER ALL; GRANT SELECT ON ALL TABLES IN SCHEMA public TO authenticated;',
      ),
    ).toEqual([]);
  });
});
