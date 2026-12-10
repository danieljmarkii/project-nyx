import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';

import { stripSqlComments } from './sqlComments';

// CUL-3023 (migration 129): a visit's stored summary is truly erased when its
// visit, a file it read, or words it quotes go (visit summary spec §7.4, §4.3),
// and only the server writes one (§7.2 step 8).
//
// The behaviour is proven on a PG16 replay (scripts/probes/visit-summaries-129/:
// 64 cases, eight two-session races, a mutation set), which CI does not run.
// This file is CI's half: it reads the migrations as text and reds when
//   1. 129 no longer creates the six triggers exactly as written (event,
//      timing, WHEN clause, function), or the five functions lose the arms the
//      probe proved load-bearing;
//   2. a LATER migration drops, disables or redefines any of them, adds a
//      policy on vet_visit_summaries, or gives a client role a write verb on
//      it (by name or through ALL TABLES IN SCHEMA public).
// A deliberate change is a migration that updates this file, which is the point.
// One such change is registered in SUCCESSORS: a later file may re-create a
// function with CREATE OR REPLACE only when it is named there, and only when
// its new body still holds every arm listed for it (CUL-3097: 131 adds
// 'concern' to the write guard's kind list and keeps every other arm).
//
// STATED BLIND SPOTS (C-38):
//   · Text, not a database: what applies is the replay's to prove, not CI's.
//   · Dynamic SQL (`EXECUTE format(…)`) is not read.
//   · A change made by hand in the dashboard is not read; get_advisors and the
//     VERIFY block after apply cover the day it lands, nothing after.
//   · `ALTER FUNCTION … SECURITY INVOKER` or `… OWNER TO` in a later file is
//     read as tampering only when it names one of the five functions.

const MIGRATIONS_DIR = join(__dirname, '..', 'supabase', 'migrations');
const NUMBER = 129;
const squash = (s: string): string => s.replace(/\s+/g, ' ').trim();

interface Migration {
  n: number;
  sql: string;
}

function migrations(): Migration[] {
  return readdirSync(MIGRATIONS_DIR)
    .filter((f) => /^\d+_.*\.sql$/.test(f))
    .map((f) => ({ n: Number.parseInt(f, 10), sql: stripSqlComments(readFileSync(join(MIGRATIONS_DIR, f), 'utf8')) }))
    .sort((a, b) => a.n - b.n);
}

export const TRIGGERS: Readonly<Record<string, string>> = {
  trg_vet_visit_summaries_write_guard:
    'CREATE TRIGGER trg_vet_visit_summaries_write_guard BEFORE INSERT OR UPDATE ON public.vet_visit_summaries FOR EACH ROW EXECUTE FUNCTION public.vet_visit_summaries_write_guard()',
  trg_vet_visits_summary_removal:
    'CREATE TRIGGER trg_vet_visits_summary_removal AFTER UPDATE ON public.vet_visits FOR EACH ROW WHEN ((OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL) OR NEW.pet_id IS DISTINCT FROM OLD.pet_id OR NEW.notes IS DISTINCT FROM OLD.notes OR NEW.questions IS DISTINCT FROM OLD.questions) EXECUTE FUNCTION public.vet_visit_summaries_on_visit_change()',
  trg_vet_documents_summary_removal:
    'CREATE TRIGGER trg_vet_documents_summary_removal AFTER UPDATE ON public.vet_documents FOR EACH ROW WHEN ((OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL) OR NEW.vet_visit_id IS DISTINCT FROM OLD.vet_visit_id OR NEW.pet_id IS DISTINCT FROM OLD.pet_id OR NEW.id IS DISTINCT FROM OLD.id) EXECUTE FUNCTION public.vet_visit_summaries_on_document_change()',
  trg_vet_documents_summary_removal_delete:
    'CREATE TRIGGER trg_vet_documents_summary_removal_delete AFTER DELETE ON public.vet_documents FOR EACH ROW EXECUTE FUNCTION public.vet_visit_summaries_on_document_change()',
  trg_vet_appointments_summary_removal:
    'CREATE TRIGGER trg_vet_appointments_summary_removal AFTER UPDATE ON public.vet_appointments FOR EACH ROW WHEN (NEW.questions IS DISTINCT FROM OLD.questions OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at OR NEW.vet_visit_id IS DISTINCT FROM OLD.vet_visit_id OR NEW.pet_id IS DISTINCT FROM OLD.pet_id) EXECUTE FUNCTION public.vet_visit_summaries_on_booking_change()',
  trg_vet_appointments_summary_removal_delete:
    'CREATE TRIGGER trg_vet_appointments_summary_removal_delete AFTER DELETE ON public.vet_appointments FOR EACH ROW EXECUTE FUNCTION public.vet_visit_summaries_on_booking_change()',
};

/** Each function's load-bearing arms, as squashed fragments of its body. Every
 *  one was a mutant the replay killed; losing it from the text reds here. */
export const ARMS: Readonly<Record<string, readonly string[]>> = {
  vet_visit_summaries_write_guard: [
    'SECURITY INVOKER',
    "OR NEW.pet_id IS DISTINCT FROM OLD.pet_id) THEN RAISE EXCEPTION 'vet_visit_summaries: a summary''s visit and pet never change'",
    "NOT IN ('notes', 'question', 'file')",
    'THEN (l ->> \'document_id\')::uuid = ANY (NEW.read_document_ids)',
    "NEW.note_quotes := ARRAY( SELECT w FROM jsonb_array_elements(NEW.lines) l, LATERAL (VALUES (l ->> 'quote'), (l ->> 'label')) f(w) WHERE l ->> 'source' = 'notes'",
    "NEW.question_quotes := ARRAY( SELECT w FROM jsonb_array_elements(NEW.lines) l, LATERAL (VALUES (l ->> 'quote'), (l ->> 'label')) f(w) WHERE l ->> 'source' = 'question'",
    "WHERE k NOT IN ('source', 'kind', 'quote', 'label', 'start', 'end', 'page', 'question_id', 'document_id', 'unchecked')",
    "THEN length(btrim(l ->> 'quote')) >= 3",
    "THEN (l ->> 'kind') IN ('call', 'found', 'decided', 'question', 'answer', 'opinion', 'file')",
    "OR (l ? 'document_id' AND l ->> 'source' IS DISTINCT FROM 'file')",
    "OR (l ? 'question_id' AND l ->> 'source' IS DISTINCT FROM 'question')",
    "WHERE q ->> 'id' = l ->> 'question_id')",
    "WHERE (jsonb_typeof(node) = 'string' AND (node #>> '{}') !~ '^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|(sha256:)?[0-9a-f]{16,128})$'",
    "OR (jsonb_typeof(node) = 'object' AND EXISTS (SELECT 1 FROM jsonb_object_keys(node) k WHERE k NOT IN (",
    'WHERE v.id = NEW.vet_visit_id FOR SHARE;',
    'IF NOT FOUND OR v_deleted IS NOT NULL OR v_pet IS DISTINCT FROM NEW.pet_id THEN',
    'AND d.deleted_at IS NULL AND d.vet_visit_id = NEW.vet_visit_id AND d.pet_id = NEW.pet_id ORDER BY d.id FOR SHARE',
    'IF NOT public.visit_summary_quotes_found(NEW.vet_visit_id, NEW.note_quotes, NEW.question_quotes) THEN',
  ],
  vet_visit_summaries_on_visit_change: [
    'SECURITY DEFINER',
    'IF NEW.deleted_at IS NOT NULL OR NEW.pet_id IS DISTINCT FROM OLD.pet_id THEN DELETE FROM public.vet_visit_summaries s WHERE s.vet_visit_id = NEW.id;',
    'AND NOT public.visit_summary_quotes_found(NEW.id, s.note_quotes, s.question_quotes);',
  ],
  vet_visit_summaries_on_document_change: [
    'SECURITY DEFINER',
    'DELETE FROM public.vet_visit_summaries s WHERE s.read_document_ids @> ARRAY[OLD.id];',
  ],
  vet_visit_summaries_on_booking_change: [
    'SECURITY DEFINER',
    'WHERE s.vet_visit_id = OLD.vet_visit_id AND cardinality(s.question_quotes) > 0',
    'IF TG_OP = \'UPDATE\' AND NEW.vet_visit_id IS DISTINCT FROM OLD.vet_visit_id THEN',
  ],
  visit_summary_quotes_found: [
    'AND a.deleted_at IS NULL AND a.pet_id = (SELECT pet_id FROM visit)',
    "WHERE strpos(coalesce((SELECT notes FROM visit), ''), nq.quote) = 0",
    'SELECT 1 FROM question_fields qf WHERE strpos(qf.body, qq.quote) > 0',
  ],
};

const KIND_ARM_129 = "THEN (l ->> 'kind') IN ('call', 'found', 'decided', 'question', 'answer', 'opinion', 'file')";
const KIND_ARM_131 = "THEN (l ->> 'kind') IN ('call', 'found', 'decided', 'question', 'answer', 'opinion', 'file', 'concern')";

/** The later migrations allowed to re-create a function, by function and file
 *  number, each with the arms its new body must hold. A redefinition from a
 *  file not listed here, or one that loses a listed arm, still reds. */
export const SUCCESSORS: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>> = {
  vet_visit_summaries_write_guard: {
    // CUL-3097: the kind list grows by 'concern'; every other arm is 129's.
    '131': ARMS.vet_visit_summaries_write_guard.map((arm) => (arm === KIND_ARM_129 ? KIND_ARM_131 : arm)),
  },
};

const POLICIES = ['vet_visit_summaries_owner_select', 'vet_visit_summaries_owner_delete'];
const CLIENT = /(?:^|[\s,"])(authenticated|anon|public)(?=$|[\s,";])/i;
const TABLE = String.raw`(?:"?public"?\s*\.\s*)?"?vet_visit_summaries"?(?![\w"])`;

/** Everything wrong with 129 itself. Empty when it holds. */
export function ownProblems(sql: string): string[] {
  const problems: string[] = [];
  const flat = squash(sql);
  for (const [name, statement] of Object.entries(TRIGGERS)) {
    if (!flat.includes(statement)) problems.push(`129 no longer creates ${name} as written`);
  }
  for (const [fn, arms] of Object.entries(ARMS)) {
    const m = new RegExp(String.raw`CREATE FUNCTION public\.${fn}\([\s\S]*?\$\$([\s\S]*?)\$\$;`).exec(sql);
    if (!m) {
      problems.push(`129 no longer creates ${fn}`);
      continue;
    }
    const body = squash(m[0]);
    for (const arm of arms) if (!body.includes(arm)) problems.push(`${fn} lost: ${arm}`);
  }
  if (!/ALTER TABLE public\.vet_visit_summaries ENABLE ROW LEVEL SECURITY;/.test(sql)) problems.push('129 no longer enables RLS');
  for (const role of ['PUBLIC', 'anon', 'authenticated']) {
    if (!flat.includes(`REVOKE ALL ON public.vet_visit_summaries FROM ${role};`)) problems.push(`129 no longer revokes ALL from ${role}`);
  }
  if (!flat.includes('GRANT SELECT, DELETE ON public.vet_visit_summaries TO authenticated;')) problems.push('the client grant is not SELECT, DELETE');
  if (!flat.includes('REVOKE TRUNCATE, TRIGGER, REFERENCES ON public.vet_visit_summaries FROM service_role;')) problems.push('service_role keeps TRUNCATE');
  const policies = [...sql.matchAll(new RegExp(String.raw`CREATE POLICY\s+"?(\w+)"?\s+ON\s+${TABLE}`, 'gi'))].map((x) => x[1]);
  if (squash(policies.join(' ')) !== POLICIES.join(' ')) problems.push(`129's policies are ${policies.join(', ')}`);
  for (const verb of ['INSERT', 'UPDATE']) {
    if (new RegExp(String.raw`CREATE POLICY[^;]*ON\s+${TABLE}[^;]*FOR\s+(?:${verb}|ALL)\b`, 'i').test(sql)) problems.push(`129 has a ${verb} policy`);
  }
  return problems;
}

const NAMES = [...Object.keys(TRIGGERS), ...Object.keys(ARMS)];

/** Everything a later migration does to undo 129. Empty when nothing does. */
export function laterProblems(sql: string, file: string): string[] {
  const problems: string[] = [];
  for (const name of NAMES) {
    const n = String.raw`(?:"?public"?\s*\.\s*)?"?${name}"?(?![\w"])`;
    if (new RegExp(String.raw`\b(?:DROP\s+(?:TRIGGER|FUNCTION)(?:\s+IF\s+EXISTS)?|ALTER\s+(?:FUNCTION|TRIGGER)|CREATE\s+FUNCTION)\s+${n}`, 'i').test(sql)) {
      problems.push(`${file} redefines, alters or drops ${name}`);
    }
    const replaced = [...sql.matchAll(new RegExp(String.raw`\bCREATE\s+OR\s+REPLACE\s+FUNCTION\s+${n}[\s\S]*?\$\$([\s\S]*?)\$\$\s*;`, 'gi'))];
    const bare = (sql.match(new RegExp(String.raw`\bCREATE\s+OR\s+REPLACE\s+FUNCTION\s+${n}`, 'gi')) ?? []).length;
    if (bare > 0) {
      const arms = SUCCESSORS[name]?.[file];
      if (!arms || bare !== 1 || replaced.length !== 1) {
        problems.push(`${file} redefines, alters or drops ${name}`);
      } else {
        const body = squash(replaced[0][0]);
        for (const arm of arms) if (!body.includes(arm)) problems.push(`${file} re-creates ${name} without: ${arm}`);
      }
    }
    if (new RegExp(String.raw`\bDISABLE\s+TRIGGER\s+(?:${n}|ALL|USER)`, 'i').test(sql)) problems.push(`${file} disables ${name}`);
  }
  if (new RegExp(String.raw`\b(?:CREATE|ALTER|DROP)\s+POLICY[^;]*\bON\s+${TABLE}`, 'i').test(sql)) problems.push(`${file} changes a policy on vet_visit_summaries`);
  if (new RegExp(String.raw`\bALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?${TABLE}[^;]*\b(?:DISABLE|NO\s+FORCE)\b`, 'i').test(sql)) problems.push(`${file} disables RLS or a trigger on vet_visit_summaries`);
  for (const m of sql.matchAll(/\bGRANT\s+([^;]*?)\s+ON\s+([^;]*?)\s+TO\s+([^;]*);/gi)) {
    const verbs = m[1];
    const target = m[2];
    const writes = /\b(?:ALL|INSERT|UPDATE|TRUNCATE|TRIGGER)\b/i.test(verbs);
    const names = new RegExp(TABLE, 'i').test(target) || /\bALL\s+TABLES\s+IN\s+SCHEMA\b[^;]*\bpublic\b/i.test(target);
    if (writes && names && CLIENT.test(m[3])) problems.push(`${file} grants a client a write verb on vet_visit_summaries`);
  }
  return problems;
}

describe('migration 129: the summary leaves with its sources', () => {
  const all = migrations();
  const own = all.filter((m) => m.n === NUMBER);

  it('129 exists once', () => {
    expect(own).toHaveLength(1);
  });

  it('129 creates every trigger, arm, grant and policy as written', () => {
    expect(ownProblems(own[0].sql)).toEqual([]);
  });

  it('no later migration undoes it', () => {
    expect(all.filter((m) => m.n > NUMBER).flatMap((m) => laterProblems(m.sql, String(m.n)))).toEqual([]);
  });
});

// Each detector driven over 129's real text with one part weakened: the mutant
// must red, the original must not (C-18). In memory; nothing is written.
describe('migration 129 guard: mutants, each killed', () => {
  const base = migrations().find((m) => m.n === NUMBER)?.sql ?? '';
  const mutate = (from: string | RegExp, to: string): string => {
    const out = base.replace(from, to);
    expect(out).not.toBe(base);
    return out;
  };

  it.each([
    ['the visit trigger loses the notes arm', '\n     OR NEW.notes     IS DISTINCT FROM OLD.notes', ''],
    ['the file trigger loses the unlink arm', '\n     OR NEW.vet_visit_id IS DISTINCT FROM OLD.vet_visit_id\n     OR NEW.pet_id       IS DISTINCT FROM OLD.pet_id\n     OR NEW.id', '\n     OR NEW.pet_id       IS DISTINCT FROM OLD.pet_id\n     OR NEW.id'],
    ['the file delete trigger is dropped', /CREATE TRIGGER trg_vet_documents_summary_removal_delete[\s\S]*?;\n/, ''],
    ['the guard takes no lock on the visit', /(WHERE v\.id = NEW\.vet_visit_id\n)\s+FOR SHARE;/, '$1;'],
    ['the guard ignores a deleted file', 'AND d.deleted_at IS NULL', 'AND true'],
    ['the guard skips the quote check', 'IF NOT public.visit_summary_quotes_found(NEW.vet_visit_id, NEW.note_quotes, NEW.question_quotes) THEN', 'IF false THEN'],
    ['the visit removal runs as invoker', /(vet_visit_summaries_on_visit_change\(\)\nRETURNS trigger\nLANGUAGE plpgsql\n)SECURITY DEFINER/, '$1SECURITY INVOKER'],
    ['the quote check reads deleted bookings', '\n           AND a.deleted_at IS NULL\n           AND a.pet_id', '\n           AND a.pet_id'],
    ['the quote check reads another pet\'s booking', '\n           AND a.pet_id = (SELECT pet_id FROM visit)', ''],
    ['a label is not tracked', "LATERAL (VALUES (l ->> 'quote'), (l ->> 'label')) f(w)\n     WHERE l ->> 'source' = 'notes'", "LATERAL (VALUES (l ->> 'quote')) f(w)\n     WHERE l ->> 'source' = 'notes'"],
    ['a line may carry any key', "WHERE k NOT IN ('source',", "WHERE false AND k NOT IN ('source',"],
    ['the booking trigger ignores a pet move', '\n     OR NEW.pet_id       IS DISTINCT FROM OLD.pet_id)\n  EXECUTE FUNCTION public.vet_visit_summaries_on_booking_change', ')\n  EXECUTE FUNCTION public.vet_visit_summaries_on_booking_change'],
    ['the client keeps INSERT', 'GRANT SELECT, DELETE ON public.vet_visit_summaries TO authenticated;', 'GRANT SELECT, INSERT, DELETE ON public.vet_visit_summaries TO authenticated;'],
    ['authenticated keeps every verb', 'REVOKE ALL ON public.vet_visit_summaries FROM authenticated;\n', ''],
    ['an UPDATE policy is added', 'ALTER TABLE public.vet_visit_summaries ENABLE ROW LEVEL SECURITY;', 'ALTER TABLE public.vet_visit_summaries ENABLE ROW LEVEL SECURITY;\nCREATE POLICY "x" ON public.vet_visit_summaries FOR UPDATE TO authenticated USING (true);'],
  ] as const)('ownProblems reds when %s', (_name, from, to) => {
    expect(ownProblems(mutate(from, to))).not.toEqual([]);
  });

  it.each([
    ['a trigger is dropped', 'DROP TRIGGER trg_vet_documents_summary_removal ON public.vet_documents;'],
    ['a trigger is dropped, quoted', 'DROP TRIGGER IF EXISTS "trg_vet_visits_summary_removal" ON public.vet_visits;'],
    ['a function is replaced', 'CREATE OR REPLACE FUNCTION public.vet_visit_summaries_on_visit_change() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END; $$;'],
    ['a function made invoker', 'ALTER FUNCTION public.vet_visit_summaries_on_booking_change() SECURITY INVOKER;'],
    ['a trigger is disabled', 'ALTER TABLE public.vet_documents DISABLE TRIGGER trg_vet_documents_summary_removal;'],
    ['every user trigger is disabled', 'ALTER TABLE public.vet_visits DISABLE TRIGGER USER;'],
    ['a policy is added', 'CREATE POLICY "s_insert" ON public.vet_visit_summaries FOR INSERT TO authenticated WITH CHECK (true);'],
    ['a policy is loosened', 'ALTER POLICY "vet_visit_summaries_owner_select" ON public.vet_visit_summaries USING (true);'],
    ['RLS is turned off', 'ALTER TABLE public.vet_visit_summaries DISABLE ROW LEVEL SECURITY;'],
    ['a client is granted INSERT', 'GRANT INSERT ON public.vet_visit_summaries TO authenticated;'],
    ['a client is granted ALL through the schema', 'GRANT ALL ON ALL TABLES IN SCHEMA public TO anon, authenticated;'],
  ] as const)('laterProblems reds when %s', (_name, sql) => {
    expect(laterProblems(stripSqlComments(sql), '130')).not.toEqual([]);
  });

  it('laterProblems stays quiet on an unrelated later migration', () => {
    expect(
      laterProblems(
        stripSqlComments(
          'ALTER TABLE public.vet_visits ADD COLUMN x text; GRANT SELECT ON public.vet_visit_summaries TO authenticated; CREATE TRIGGER trg_other AFTER UPDATE ON public.vet_visits FOR EACH ROW EXECUTE FUNCTION public.other();',
        ),
        '130',
      ),
    ).toEqual([]);
  });
});

// CUL-3097: 131 is the one registered successor. Each mutant of its real text
// must red; the text as committed must not (C-18).
describe('migration 131: the write guard re-created with one more kind', () => {
  const real = migrations().find((m) => m.n === 131)?.sql ?? '';
  const mutate = (from: string | RegExp, to: string): string => {
    const out = real.replace(from, to);
    expect(out).not.toBe(real);
    return out;
  };

  it('131 exists and passes as committed', () => {
    expect(real).not.toBe('');
    expect(laterProblems(real, '131')).toEqual([]);
  });

  it('the successor arms differ from 129\'s by the kind list alone', () => {
    const own = ARMS.vet_visit_summaries_write_guard;
    const next = SUCCESSORS.vet_visit_summaries_write_guard['131'];
    expect(next).toHaveLength(own.length);
    const changed = own.flatMap((arm, i) => (arm === next[i] ? [] : [[arm, next[i]]]));
    expect(changed).toEqual([[KIND_ARM_129, KIND_ARM_131]]);
  });

  it.each([
    ['the quote check is skipped', 'IF NOT public.visit_summary_quotes_found(NEW.vet_visit_id, NEW.note_quotes, NEW.question_quotes) THEN', 'IF false THEN'],
    ['a notes label is not tracked', "LATERAL (VALUES (l ->> 'quote'), (l ->> 'label')) f(w)\n     WHERE l ->> 'source' = 'notes'", "LATERAL (VALUES (l ->> 'quote')) f(w)\n     WHERE l ->> 'source' = 'notes'"],
    ['note_quotes follows the kind, not the source', "WHERE l ->> 'source' = 'notes' AND w IS NOT NULL", "WHERE l ->> 'kind' = 'found' AND w IS NOT NULL"],
    ['the guard runs as definer', /(vet_visit_summaries_write_guard\(\)\nRETURNS trigger\nLANGUAGE plpgsql\n)SECURITY INVOKER/, '$1SECURITY DEFINER'],
    ['the kind list loses concern', "'file',\n                                                            'concern')", "'file')"],
    ['the kind list opens to any string', /THEN \(l ->> 'kind'\) IN \([^)]*\)/, 'THEN true'],
    ['it also drops a removal trigger', 'REVOKE ALL ON FUNCTION public.vet_visit_summaries_write_guard() FROM PUBLIC;', 'REVOKE ALL ON FUNCTION public.vet_visit_summaries_write_guard() FROM PUBLIC;\nDROP TRIGGER trg_vet_visits_summary_removal ON public.vet_visits;'],
    ['it re-creates the write guard twice', 'REVOKE ALL ON FUNCTION public.vet_visit_summaries_write_guard() FROM PUBLIC;', 'CREATE OR REPLACE FUNCTION public.vet_visit_summaries_write_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END; $$;\nREVOKE ALL ON FUNCTION public.vet_visit_summaries_write_guard() FROM PUBLIC;'],
  ] as const)('laterProblems reds when %s', (_name, from, to) => {
    expect(laterProblems(mutate(from, to), '131')).not.toEqual([]);
  });

  // The arm check proves nothing was lost, not that nothing was added
  // (rls-privacy-reviewer residual, CUL-3097). So 131 as a whole is pinned:
  // its function is 129's, word for word, with only the kind list grown, and
  // the rest of the file is the three REVOKEs.
  const fnOf = (sql: string, create: string): string =>
    new RegExp(String.raw`${create} public\.vet_visit_summaries_write_guard\(\)[\s\S]*?\$\$[\s\S]*?\$\$;`).exec(sql)?.[0] ?? '';
  const exact = (sql: string): string[] => {
    const own = migrations().find((m) => m.n === NUMBER)?.sql ?? '';
    const want = squash(fnOf(own, 'CREATE FUNCTION'))
      .replace('CREATE FUNCTION', 'CREATE OR REPLACE FUNCTION')
      .replace(KIND_ARM_129, KIND_ARM_131);
    const fn = fnOf(sql, 'CREATE OR REPLACE FUNCTION');
    const problems: string[] = [];
    if (want === '' || !want.includes(KIND_ARM_131)) problems.push('129\'s write guard could not be read');
    if (squash(fn) !== want) problems.push('131\'s write guard is not 129\'s with the kind list grown');
    const rest = squash(sql.replace(fn, ''));
    const revokes = ['PUBLIC', 'anon', 'authenticated']
      .map((r) => `REVOKE ALL ON FUNCTION public.vet_visit_summaries_write_guard() FROM ${r};`)
      .join(' ');
    if (fn === '' || rest !== revokes) problems.push(`131 holds more than the function and its REVOKEs: ${rest}`);
    return problems;
  };

  it('131 is 129\'s write guard with only the kind list grown, and nothing else', () => {
    expect(exact(real)).toEqual([]);
  });

  it.each([
    ['an early return is added', "BEGIN\n  -- (a)", 'BEGIN\n  IF true THEN RETURN NEW; END IF;\n  -- (a)'],
    ['the shape check is bypassed', 'IF v_bad THEN', 'IF v_bad AND false THEN'],
    ['the kind list is opened', "'concern')", "'concern') OR true"],
    ['concern words go untracked', "WHERE l ->> 'source' = 'notes' AND w IS NOT NULL", "WHERE l ->> 'source' = 'notes' AND w IS NOT NULL AND l ->> 'kind' IS DISTINCT FROM 'concern'"],
    ['a client is granted EXECUTE', 'REVOKE ALL ON FUNCTION public.vet_visit_summaries_write_guard() FROM authenticated;', 'REVOKE ALL ON FUNCTION public.vet_visit_summaries_write_guard() FROM authenticated;\nGRANT EXECUTE ON FUNCTION public.vet_visit_summaries_write_guard() TO authenticated;'],
    ['the guard runs as definer', /(vet_visit_summaries_write_guard\(\)\nRETURNS trigger\nLANGUAGE plpgsql\n)SECURITY INVOKER/, '$1SECURITY DEFINER'],
  ] as const)('the exact check reds when %s', (_name, from, to) => {
    expect(exact(mutate(from, to))).not.toEqual([]);
  });

  it('the same text under an unregistered number reds', () => {
    expect(laterProblems(real, '132')).not.toEqual([]);
  });

  it('131 may not re-create a function it is not registered for', () => {
    const other = real.replace(/vet_visit_summaries_write_guard\(\)\nRETURNS/, 'vet_visit_summaries_on_visit_change()\nRETURNS');
    expect(other).not.toBe(real);
    expect(laterProblems(other, '131')).not.toEqual([]);
  });
});
