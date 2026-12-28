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
//   2. no LATER migration drops, disables or redefines its triggers or functions, touches a
//      policy or RLS on the table, or hands a client a verb beyond SELECT.
// A deliberate later change is a migration that updates this file.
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
const PUB = String.raw`(?:"?public"?\s*\.\s*)?`;
const TABLE = String.raw`${PUB}"?record_summaries"?(?![\w"])`;
/** The tables 137 hangs a trigger on: a blanket DISABLE on any of them switches it off. */
const HOSTS = String.raw`${PUB}"?(?:record_summaries|ai_consent|events)"?(?![\w"])`;
const CLIENT = /(?:^|[\s,"])(authenticated|anon|public)(?=$|[\s,";])/i;

/** Everything a later migration does to undo 137. Empty when nothing does. */
export function laterProblems(sql: string): string[] {
  const out: string[] = [];
  for (const name of NAMES) {
    const n = String.raw`${PUB}"?${name}"?(?![\w"])`;
    if (new RegExp(String.raw`\b(?:DROP|ALTER|CREATE(?:\s+OR\s+REPLACE)?)\s+(?:FUNCTION|TRIGGER)\s+(?:IF\s+EXISTS\s+)?${n}`, 'i').test(sql)) {
      out.push(`redefines, alters or drops ${name}`);
    }
    if (new RegExp(String.raw`\bGRANT\b[^;]*\bON\s+FUNCTION\s+${n}`, 'i').test(sql)) out.push(`grants ${name}`);
    if (new RegExp(String.raw`\b(?:DISABLE|ENABLE\s+REPLICA)\s+TRIGGER\s+"?${name}"?`, 'i').test(sql)) out.push(`disables ${name}`);
  }
  if (new RegExp(String.raw`\bALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?${HOSTS}[^;]*\bDISABLE\s+(?:TRIGGER\s+(?:ALL|USER)|ROW\s+LEVEL)`, 'i').test(sql)) {
    out.push('disables every trigger, or RLS, on a table 137 depends on');
  }
  if (new RegExp(String.raw`\b(?:CREATE|ALTER|DROP)\s+POLICY[^;]*\bON\s+${TABLE}`, 'i').test(sql)) out.push('changes a policy');
  if (new RegExp(String.raw`\bDROP\s+TABLE[^;]*\b${TABLE}`, 'i').test(sql)) out.push('drops the table');
  for (const m of sql.matchAll(/\bGRANT\s+([^;]*?)\s+ON\s+([^;]*?)\s+TO\s+([^;]*);/gi)) {
    const named = new RegExp(TABLE, 'i').test(m[2]) || /\bALL\s+TABLES\s+IN\s+SCHEMA\b/i.test(m[2]);
    const readOnly = /^SELECT$/i.test(m[1].trim()) && !/\banon\b|\bpublic\b/i.test(m[3]);
    if (named && CLIENT.test(m[3]) && !readOnly) out.push('grants a client more than the owner read');
  }
  // A view runs as its owner, and a DEFINER function too: either would read past the RLS.
  for (const m of sql.matchAll(/\bCREATE\s+(?:OR\s+REPLACE\s+)?(?:(?:MATERIALIZED\s+|RECURSIVE\s+|TEMP(?:ORARY)?\s+)?VIEW|FUNCTION|PROCEDURE)\b(?:[^;$]|\$(?!\w*\$)|\$(\w*)\$[\s\S]*?\$\1\$)*;/gi)) {
    if (/\brecord_summaries\b/i.test(m[0])) out.push('reads the table from a view or function, past its RLS');
  }
  if (/\bALTER\s+PUBLICATION\b[^;]*\brecord_summaries\b/i.test(sql)) out.push('publishes the table to Realtime');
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
  ])('reds on: %s', (sql) => {
    expect(laterProblems(sql)).not.toEqual([]);
  });

  it('stays quiet on unrelated later work', () => {
    expect(laterProblems('CREATE FUNCTION public.g() RETURNS int LANGUAGE sql AS $f$ SELECT 1; $f$; GRANT SELECT ON public.record_summaries TO authenticated;')).toEqual([]);
    expect(
      laterProblems(
        'ALTER TABLE public.events ADD COLUMN x text; GRANT SELECT ON public.record_summaries TO authenticated; GRANT INSERT ON public.looks TO authenticated; CREATE TRIGGER trg_other AFTER UPDATE ON public.events FOR EACH ROW EXECUTE FUNCTION public.other();',
      ),
    ).toEqual([]);
  });
});
