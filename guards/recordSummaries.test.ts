import { createHash } from 'crypto';
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';

import { stripSqlComments } from './sqlComments';

// CUL-3337 (migration 137): Record's stored summary is readable by the pet's owner alone,
// written by the server alone, and gone with the pet, the account, either yes, and any entry
// it quotes (Record spec §9 criterion 22, and the PM's option A of 2026-12-28).
//
// The behaviour is proven on a PG16 replay (scripts/probes/record-summaries-137/: the cases,
// two-session races and a mutation set), which CI does not run. This is CI's half:
//   1. 137's statements are exactly the ones the replay proved, by hash. A migration does not
//      change once applied; a change before then re-runs the replay and then moves the hash.
//   2. no LATER migration names the table, its triggers or its functions at all, or reaches
//      them by a blanket statement (every trigger, every table).
// A deliberate later change is a migration that updates this file, with its own pin.
//
// STATED BLIND SPOTS (C-38): text, not a database; dynamic SQL is not read; a change made by
// hand in the dashboard is not read; a grant through a role the clients are members of is not.

const DIR = join(__dirname, '..', 'supabase', 'migrations');
const NUMBER = 137;
const PROVEN = 'f5faa9342eff488d1f7674bfb44e7c203882bbaf0b5e08ee3eac3b9a7dea6666';

const squash = (s: string): string => s.replace(/\s+/g, ' ').trim();
const hashOf = (sql: string): string => createHash('sha256').update(squash(sql)).digest('hex');

const migrations = readdirSync(DIR)
  .filter((f) => /^\d+_.*\.sql$/.test(f))
  .map((f) => ({ file: f, n: Number.parseInt(f, 10), sql: stripSqlComments(readFileSync(join(DIR, f), 'utf8')) }));

const NAMES = [
  'trg_record_summaries_write_guard',
  'trg_ai_consent_clear_record_summary',
  'trg_events_record_summary_removal',
  'trg_events_record_summary_removal_delete',
  'record_summaries_write_guard',
  'clear_record_summary_on_withdrawal',
  'record_summaries_on_event_change',
];
/** The tables 137 hangs a trigger on: a blanket DISABLE on either switches it off. */
const HOSTS = String.raw`(?:"?public"?\s*\.\s*)?"?(?:ai_consent|events)"?(?![\w"])`;

/** Everything a later migration does that could undo 137. Naming the table, a trigger or a
 *  function at all is one: a view, a function, a copy or a grant has more spellings than a
 *  pattern has (rls-privacy-reviewer pass 2, N3). Empty when nothing does. */
export function laterProblems(sql: string): string[] {
  const out: string[] = [];
  if (/record_summar(?:y|ies)/i.test(sql)) out.push('names the record summary, or its triggers or functions');
  if (new RegExp(String.raw`\bALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?${HOSTS}[^;]*\bDISABLE\s+TRIGGER\s+(?:ALL|USER)`, 'i').test(sql)) {
    out.push('disables every trigger on a table 137 depends on');
  }
  for (const m of sql.matchAll(/\bGRANT\s+([^;]*?)\s+ON\s+ALL\s+TABLES\s+IN\s+SCHEMA\s+([^;]*?)\s+TO\s+([^;]*)/gi)) {
    const ownerRead = /^SELECT$/i.test(m[1].trim()) && !/\b(?:anon|public)\b/i.test(m[3]);
    if (/\b(?:authenticated|anon|public)\b/i.test(m[3]) && !ownerRead) out.push('grants a client more than the owner read');
  }
  if (/\bPUBLICATION\b[^;]*\b(?:TABLES\s+IN\s+SCHEMA|ALL\s+TABLES)\b/i.test(sql)) out.push('publishes every table to Realtime');
  return out;
}

describe('migration 137: the record summary, private and gone with its yes', () => {
  const own = migrations.filter((m) => m.n === NUMBER);

  it('is the file the replay proved', () => {
    expect(own.map((m) => m.file)).toEqual(['137_record_summaries.sql']);
    expect(hashOf(own[0].sql)).toBe(PROVEN);
  });

  it('creates every name rule 2 watches (non-vacuity)', () => {
    for (const n of NAMES) expect(own[0].sql).toMatch(new RegExp(String.raw`CREATE (?:FUNCTION public\.|TRIGGER )${n}\b`));
    expect(own[0].sql.match(/CREATE (?:FUNCTION|TRIGGER) /g)).toHaveLength(NAMES.length);
  });

  it('no later migration undoes it', () => {
    expect(migrations.filter((m) => m.n > NUMBER).flatMap((m) => laterProblems(m.sql).map((p) => `${m.file} ${p}`))).toEqual([]);
  });

  it('the hash reads statements, not comments or spacing', () => {
    expect(hashOf(own[0].sql.replace(/\n/g, '\n  '))).toBe(PROVEN);
    expect(hashOf(own[0].sql.replace('<> 2 THEN', '<> 1 THEN'))).not.toBe(PROVEN);
  });

  it.each([
    'DROP TRIGGER trg_events_record_summary_removal ON public.events;',
    'DROP TRIGGER IF EXISTS "trg_ai_consent_clear_record_summary" ON public.ai_consent;',
    'CREATE OR REPLACE FUNCTION public.record_summaries_write_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END; $$;',
    'ALTER FUNCTION public.record_summaries_on_event_change() SECURITY INVOKER;',
    'GRANT EXECUTE ON FUNCTION public.clear_record_summary_on_withdrawal() TO authenticated;',
    'ALTER TABLE public.events DISABLE TRIGGER trg_events_record_summary_removal_delete;',
    'ALTER TABLE events DISABLE TRIGGER ALL;',
    'ALTER TABLE public.ai_consent DISABLE TRIGGER USER;',
    'ALTER TABLE public.record_summaries DISABLE ROW LEVEL SECURITY;',
    'CREATE POLICY "x" ON public.record_summaries FOR INSERT TO authenticated WITH CHECK (true);',
    'ALTER POLICY "record_summaries_owner_select" ON record_summaries USING (true);',
    'DROP TABLE IF EXISTS public.record_summaries;',
    'GRANT SELECT, DELETE ON public.record_summaries TO authenticated;',
    'GRANT SELECT ON public.record_summaries TO anon;',
    'GRANT ALL ON ALL TABLES IN SCHEMA public TO authenticated;',
    'CREATE VIEW public.v AS SELECT * FROM public.record_summaries;',
    'CREATE FUNCTION public.f() RETURNS jsonb LANGUAGE sql SECURITY DEFINER AS $$ SELECT 1; SELECT answer FROM public.record_summaries $$;',
    'ALTER PUBLICATION supabase_realtime ADD TABLE public.record_summaries;',
    'ALTER PUBLICATION supabase_realtime ADD TABLES IN SCHEMA public;',
    'CREATE TABLE public.copy AS SELECT * FROM "record_summaries"',
  ])('reds on: %s', (sql) => {
    expect(laterProblems(sql)).not.toEqual([]);
  });

  it('stays quiet on unrelated later work', () => {
    expect(
      laterProblems(
        'ALTER TABLE public.events ADD COLUMN x text; GRANT INSERT ON public.looks TO authenticated; GRANT SELECT ON ALL TABLES IN SCHEMA public TO authenticated; ALTER TABLE public.events DISABLE TRIGGER trg_other; CREATE TRIGGER trg_other AFTER UPDATE ON public.events FOR EACH ROW EXECUTE FUNCTION public.other();',
      ),
    ).toEqual([]);
  });
});
