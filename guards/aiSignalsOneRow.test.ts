import { createHash } from 'crypto';
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';

import { stripSqlComments } from './sqlComments';

// CUL-3499 (migration 138): `save_ai_signal` replaces a pet's saved Signal in one step, leaves one
// row, and never puts an older build over a newer one.
// CUL-3520 (migration 139): a pet has one saved Signal by rule, and the save waits for a row in its
// way and decides again instead of failing.
// CUL-3535 (migration 140): `signal_build_start` answers with the database's time, so a build's
// start can come from one clock and the save's order is not a server's own.
//
// The behaviour is proven on PG16 replays (scripts/probes/: ai-signals-one-row-138,
// ai-signals-one-per-pet-139 and signal-build-start-140; the cases, races and a mutation set
// each), which CI does not run.
// This is CI's half:
//   1. each file's statements are exactly the ones its replay proved, by hash. A migration does not
//      change once applied; a change before then re-runs the replay and then moves the hash.
//   2. 139's save is 138's plus the loop, so 138's mutation proof still speaks for the rest.
//   3. no LATER migration names either function or the rule, takes away the table or columns it
//      writes, or grants or revokes every function at once.
// A deliberate later change is a migration that updates this file, with its own pin.
//
// STATED BLIND SPOTS (C-38): text, not a database; dynamic SQL and a change made by hand in the
// dashboard are not read; a later policy or grant on ai_signals is not judged here, nor a
// narrower UPDATE policy on pets (the save locks the pet through it), a new required column, or a
// changed expires_at default (the save writes its own 24 hours). Nor a second unique rule on
// ai_signals: the save steps aside for any of them, so it would end in its own error. Nor a drop of
// pets or of the schema, a grant of one role to another, or a name spelled in Unicode escapes.
//
// 140's header is loose in one clause, on its clock set back: a row then dated up to five minutes
// ahead refuses a later build (138); further ahead, the next save replaces it, and one that no save
// replaces starts to refuse once it is inside the five minutes.

const DIR = join(__dirname, '..', 'supabase', 'migrations');
/** `value` is one inside a body: a hash that skipped bodies would miss it. */
const PROVEN: Record<number, { file: string; hash: string; value: string }> = {
  138: { file: '138_ai_signals_one_row.sql', hash: 'ce4691052e874488dbdae34f4a563cf393a9aaac953f762189194db663c65d15', value: '5 minutes' },
  139: { file: '139_ai_signals_one_per_pet.sql', hash: 'ba9b31a79fcd5717543c2706a39d6288a775c761fb1e8c7058f99efe88a48816', value: 'IN 1..5 LOOP' },
  140: { file: '140_signal_build_start.sql', hash: '31183c842bfa654d197c0229fe416704747f953f6c67bea9e546ab108f001e6c', value: 'clock_timestamp' },
};
const PINNED = Object.keys(PROVEN).map(Number);
const LAST = 140;

const squash = (s: string): string => s.replace(/\s+/g, ' ').trim();
const hashOf = (sql: string): string => createHash('sha256').update(squash(sql)).digest('hex');

const migrations = readdirSync(DIR)
  .filter((f) => /^\d+_.*\.sql$/.test(f))
  .map((f) => ({ file: f, n: Number.parseInt(f, 10), sql: stripSqlComments(readFileSync(join(DIR, f), 'utf8')) }));

const TABLE = String.raw`(?:"?public"?\s*\.\s*)?"?ai_signals"?(?![\w"])`;

const only = (n: number) => migrations.filter((m) => m.n === n);

/** The save's statement in a migration, squashed, up to the end of its body, without the body's own
 *  comments (`stripSqlComments` keeps those: a body is a string to it). */
const saveOf = (sql: string): string =>
  squash(/CREATE (?:OR REPLACE )?(FUNCTION public\.save_ai_signal\([\s\S]*?\n\$\$;)/.exec(sql.replace(/^\s*--.*$/gm, ''))?.[1] ?? '');

/** Everything a later migration does that could undo 138, 139 or 140. Empty when nothing does. */
export function laterProblems(sql: string): string[] {
  const out: string[] = [];
  if (/(?<!\w)save_ai_signal(?!\w)/i.test(sql)) out.push('names the save');
  if (/(?<!\w)signal_build_start(?!\w)/i.test(sql)) out.push('names the build start');
  if (/(?<!\w)ai_signals_one_per_pet(?!\w)/i.test(sql)) out.push('names the one row rule');
  if (new RegExp(String.raw`\bDROP\s+TABLE\b[^;]*${TABLE}`, 'i').test(sql)) out.push('drops ai_signals');
  if (new RegExp(String.raw`\bALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?${TABLE}[^;]*\b(?:DROP|RENAME)\s+(?:COLUMN\s+)?(?:IF\s+EXISTS\s+)?"?(?:id|pet_id|generated_at|signal_text|is_building|findings|coverage|summary|engine_flags|engine_fingerprint|expires_at)\b`, 'i').test(sql)) {
    out.push('drops or renames a column the save depends on');
  }
  if (new RegExp(String.raw`\bALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?${TABLE}\s+(?:RENAME\s+TO|SET\s+SCHEMA)\b`, 'i').test(sql)) out.push('moves ai_signals');
  if (new RegExp(String.raw`\bALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?${TABLE}\s+DISABLE\s+ROW\s+LEVEL\b`, 'i').test(sql)) out.push('turns row security off');
  if (/\bGRANT\s+(?:EXECUTE|ALL)[^;]*\bON\s+ALL\s+(?:FUNCTIONS|ROUTINES)\s+IN\s+SCHEMA\b/i.test(sql)) out.push('grants every function');
  if (/\bREVOKE\b[^;]*\bON\s+ALL\s+(?:FUNCTIONS|ROUTINES)\s+IN\s+SCHEMA\b/i.test(sql)) out.push('revokes every function');
  return out;
}

describe('migrations 138 to 140: one saved Signal per pet, swapped in one step, ordered by one clock', () => {
  it.each(PINNED)('%i is the file its replay proved', (n) => {
    expect(only(n).map((m) => m.file)).toEqual([PROVEN[n].file]);
    expect(hashOf(only(n)[0].sql)).toBe(PROVEN[n].hash);
  });

  it('each does what it says and nothing else (non-vacuity)', () => {
    const verbs = (n: number) => only(n)[0].sql.match(/\b(?:CREATE|ALTER|DROP|GRANT|REVOKE|DELETE|LOCK)\s+\w+/g);
    expect(verbs(138)).toEqual(['CREATE FUNCTION', 'DELETE FROM', 'REVOKE ALL', 'GRANT EXECUTE']);
    expect(verbs(139)).toEqual(['LOCK TABLE', 'DELETE FROM', 'ALTER TABLE', 'CREATE OR', 'DELETE FROM']);
    // The strongest lock at once: a weaker one is raised by the ALTER, while others may wait on it.
    expect(only(139)[0].sql).toMatch(/LOCK TABLE public\.ai_signals IN ACCESS EXCLUSIVE MODE;/);
    expect(only(139)[0].sql).toMatch(/ADD CONSTRAINT ai_signals_one_per_pet UNIQUE \(pet_id\);/);
  });

  it("139's save is 138's, and the loop", () => {
    const added = [
      'FOR v_try IN 1..5 LOOP ',
      ' ON CONFLICT DO NOTHING; IF FOUND THEN',
      ' END IF; PERFORM 1 FROM public.ai_signals s WHERE s.pet_id = p_pet_id FOR UPDATE; END LOOP;' +
        " RAISE EXCEPTION 'save_ai_signal: other writes kept getting in the way' USING ERRCODE = 'lock_not_available';",
    ];
    let left = saveOf(only(139)[0].sql);
    for (const part of added) {
      expect(left.split(part)).toHaveLength(2);
      left = left.replace(part, part.startsWith(' ON CONFLICT') ? ';' : '');
    }
    expect(left).toBe(saveOf(only(138)[0].sql));
    expect(left.length).toBeGreaterThan(1000);
  });

  it('140 adds the clock and touches nothing 138 or 139 made', () => {
    const { sql } = only(140)[0];
    expect(squash(sql)).toContain('SECURITY INVOKER SET search_path = \'\' AS $$ SELECT pg_catalog.clock_timestamp() $$;');
    expect(sql.match(/\b(?:CREATE|ALTER|DROP|GRANT|REVOKE|DELETE|LOCK)\s+\w+/g)).toEqual(['CREATE FUNCTION', 'REVOKE ALL', 'GRANT EXECUTE']);
    expect(laterProblems(sql)).toEqual(['names the build start']);
  });

  it('no later migration undoes any of them', () => {
    // Only a pinned file is let through, so raising LAST exempts nothing by itself.
    expect(LAST).toBe(Math.max(...PINNED));
    expect(migrations.filter((m) => m.n > 138 && !PINNED.includes(m.n)).flatMap((m) => laterProblems(m.sql).map((p) => `${m.file} ${p}`))).toEqual([]);
  });

  it.each(PINNED)('the hash of %i reads statements, not comments or spacing', (n) => {
    const { sql } = only(n)[0];
    expect(hashOf(sql.replace(/\n/g, '\n  '))).toBe(PROVEN[n].hash);
    expect(sql).toContain(PROVEN[n].value);
    expect(hashOf(sql.replace(PROVEN[n].value, 'other'))).not.toBe(PROVEN[n].hash);
  });

  it.each([
    'CREATE OR REPLACE FUNCTION public.save_ai_signal(p uuid) RETURNS text LANGUAGE sql AS $$ SELECT 1 $$;',
    'ALTER FUNCTION public.save_ai_signal SECURITY DEFINER;',
    'GRANT EXECUTE ON FUNCTION public.save_ai_signal TO anon;',
    'GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO anon;',
    'DROP FUNCTION public.signal_build_start();',
    'CREATE OR REPLACE FUNCTION public.signal_build_start() RETURNS timestamptz LANGUAGE sql AS $$ SELECT now() $$;',
    'REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM authenticated;',
    'ALTER TABLE public.ai_signals DROP CONSTRAINT IF EXISTS ai_signals_one_per_pet;',
    'DROP TABLE IF EXISTS public.ai_signals;',
    'ALTER TABLE public.ai_signals DROP COLUMN pet_id;',
    'ALTER TABLE public.ai_signals DROP COLUMN id CASCADE;',
    'ALTER TABLE public.ai_signals DISABLE ROW LEVEL SECURITY;',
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
        'ALTER TABLE public.ai_signals ADD COLUMN x text; ALTER TABLE public.ai_signals ADD CONSTRAINT text_shape CHECK (length(signal_text) > 0); DROP TABLE public.ai_signals_archive; ALTER TABLE public.events DISABLE TRIGGER ALL; GRANT SELECT ON ALL TABLES IN SCHEMA public TO authenticated;',
      ),
    ).toEqual([]);
  });
});
