// The registry of links into History, and where each one lands in History v2 (HV-11 /
// CUL-1168; spec §5.8, AC 37). The guard that fails on an unregistered sender is
// `guards/historyDoorways.test.ts`; the tab applying each link on mount is
// `app/(tabs)/history.doors.test.tsx`.
//
// Every case drives the SENDER'S OWN builder where it has one (C-34: a fixture that
// restates the sender would be green over a sender that changed). Three senders spell their
// params inline at the call site, and the cases for those are marked: the widget (frozen,
// bound to this reader by `widgets/CulpritWidget.test.ts`), the flag-off calendar and Ask's
// chip, each pinned by a text check on its own file below.
// The builders' modules reach the env-guarded client and the local database at import; no
// case here reads either.
jest.mock('./supabase', () => ({ supabase: {} }));
jest.mock('./db', () => ({ getDb: jest.fn() }));
jest.mock('./sync', () => ({ syncPendingEvents: jest.fn(), syncPendingLooks: jest.fn() }));

import * as fs from 'fs';
import * as path from 'path';

import { blankComments } from '../guards/blankComments';
import { resolveTapThrough, type AskHistoryReach } from './ask';
import { ALLOWLIST_FLAG_KEYS } from './appConfig';
import { historyDayHref } from './historyDateFilter';
import { historyDoorRequestOf, type HistoryDoorParams } from './historyDoorParams';
import { HISTORY_DOORS, historyHref, rundownHistoryHref, RECORD_PAGE_OPEN, savedWeightDoor, visitClipsHistoryHref, type HistoryDoorId } from './historyDoors';
import { olderLogsHistoryHref } from './linkTargets';
import { lookMoreTodayHref } from './lookCard';
import { noticedCardHref } from './lookPatterns';
import type { HistoryDoorRequest } from '../store/historyScopeStore';

const REPO_ROOT = path.resolve(__dirname, '..');

/** Whether a source reads one allowlist key: named in a flag call, off the raw map, or held
 *  in a constant named for a flag or a key, or a row of the beta shelf. */
function readsFlag(source: string, key: string): boolean {
  const lit = `['"\`]${key}['"\`]`;
  const map = '(?:allowlist|FlagsRaw\\(\\))';
  return new RegExp(
    [
      `\\w*(?:Flag|OptIn)\\w*\\(\\s*${lit}`, // useAllowlistFlag('x'), useBetaOptIn('x')
      `${map}\\??\\.${key}\\b`, // allowlist.x, useAllowlistFlagsRaw().x
      `${map}(?:\\?\\.)?\\[\\s*${lit}`, // allowlist['x']
      `\\{[^{}]*\\b${key}\\b[^{}]*\\}\\s*=\\s*[^;\\n]*${map}`, // const { x } = useAllowlistFlagsRaw()
      `\\b\\w*(?:flag|key)\\w*\\s*(?::[^=;]+)?=\\s*${lit}`, // const X_FLAG = 'x'
      `\\bkey:\\s*${lit}`, // a beta shelf row
    ].join('|'),
    'i',
  ).test(blankComments(source));
}

/** Every shipped client file that reads the key, repo-relative. */
function flagReaders(key: string): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const e of fs.readdirSync(path.join(REPO_ROOT, dir), { withFileTypes: true })) {
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) walk(rel);
      else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) {
        const source = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
        // The parse is the slow part, so only a file that holds the word is blanked.
        if (source.includes(key) && readsFlag(source, key)) out.push(rel);
      }
    }
  };
  ['app', 'components', 'constants', 'hooks', 'lib', 'store', 'widgets'].forEach(walk);
  return out;
}
const NOW = 1_790_000_000_000;

/** A string route's query as params (`/history?type=check_in&ts=1` → `{ type, ts }`). */
function paramsOfString(route: string): HistoryDoorParams {
  const q = route.indexOf('?');
  return q < 0 ? {} : Object.fromEntries(new URLSearchParams(route.slice(q + 1)));
}

function paramsOf(route: string | { params: Record<string, string> }): HistoryDoorParams {
  return typeof route === 'string' ? paramsOfString(route) : route.params;
}

const V2: AskHistoryReach = { trialWindowOffered: true };

/** Ask's link as the screen pushes it: the resolver's params, plus the nonce `app/ask.tsx`
 *  adds at the tap (text-pinned below). */
function askParams(symptomType: string, window: string): HistoryDoorParams {
  const nav = resolveTapThrough({ kind: 'filter', symptomType, window }, V2) as { params: Record<string, string> };
  return { ...nav.params, ts: '1' };
}

interface Case {
  name: string;
  params: HistoryDoorParams;
  /** What v2 applies (`historyDoorRequestOf`), or null for a bare route. */
  lands: HistoryDoorRequest | null;
}

const ALL = { kind: 'all' } as const;

/** One or more real landings per registered door. */
const CASES: Record<HistoryDoorId, Case[]> = {
  'widget-day': [
    {
      name: 'inline (frozen): the shape `widgets/CulpritWidget.test.ts` parses off the rendered widget',
      params: { date: '2026-07-24', ts: '1', pet: 'p2', src: 'widget' },
      lands: { filter: ALL, window: ALL, landOn: '2026-07-24' },
    },
  ],
  'month-day': [
    {
      name: 'historyDayHref',
      params: paramsOf(historyDayHref('2026-09-17', NOW)),
      lands: { filter: ALL, window: ALL, landOn: '2026-09-17' },
    },
  ],
  'look-more-today': [
    {
      name: 'lookMoreTodayHref',
      params: paramsOf(lookMoreTodayHref(NOW)),
      lands: { filter: { kind: 'noticed' }, window: { kind: 'today' } },
    },
  ],
  'noticed-card': [
    {
      name: 'noticedCardHref',
      params: paramsOf(noticedCardHref(NOW)),
      lands: { filter: { kind: 'noticed' }, window: ALL },
    },
  ],
  'ask-provenance': [
    ...(['7d', '14d', '30d'] as const).map((w) => ({
      name: `resolveTapThrough, ${w}`,
      params: askParams('vomit', w),
      lands: { filter: { kind: 'type', type: 'vomit' }, window: { kind: 'last', days: Number(w.slice(0, -1)) } } as HistoryDoorRequest,
    })),
    {
      name: 'resolveTapThrough, all time',
      params: askParams('cough', 'all'),
      lands: { filter: { kind: 'type', type: 'cough' }, window: ALL },
    },
    {
      name: 'resolveTapThrough, since the trial started (CUL-498)',
      params: askParams('diarrhea', 'since_trial_start'),
      lands: { filter: { kind: 'type', type: 'diarrhea' }, window: { kind: 'trial' } },
    },
  ],
  'ask-chip': [
    {
      name: 'inline: `{ date: \'today\', ts }` (text-pinned below)',
      params: { date: 'today', ts: '1' },
      lands: { filter: ALL, window: { kind: 'today' } },
    },
  ],
  'medication-course': [
    {
      name: 'historyHref, as `app/medication/[id].tsx` calls it',
      params: paramsOf(historyHref({ type: 'medication', course: 'reg-1' }, NOW)),
      lands: { filter: { kind: 'course', courseKey: 'reg-1' }, window: ALL },
    },
  ],
  'food-mixed-bowls': [
    {
      name: 'historyDayHref, as `app/food/[id].tsx` calls it with a line\'s newest local day',
      params: paramsOf(historyDayHref('2026-10-22', NOW)),
      lands: { filter: ALL, window: ALL, landOn: '2026-10-22' },
    },
  ],
  'visit-clips': [
    {
      name: 'visitClipsHistoryHref, as the visit block\'s All N calls it with the booking\'s pet',
      params: paramsOf(visitClipsHistoryHref('pet-biscuit', NOW)),
      lands: { filter: { kind: 'linked' }, window: ALL },
    },
  ],
  'weight-saved': [
    {
      name: 'savedWeightDoor, as the weight sheet calls it with the pet it saved for: every weight, whatever its date',
      params: paramsOf(savedWeightDoor('pet-biscuit', RECORD_PAGE_OPEN, NOW).href),
      lands: { filter: { kind: 'type', type: 'weight_check' }, window: ALL },
    },
  ],
  'add-link-older': [
    {
      name: 'olderLogsHistoryHref, as Add to which log? calls it with the sheet\'s pet: History as the owner left it',
      params: paramsOf(olderLogsHistoryHref('pet-biscuit', NOW)),
      lands: null,
    },
  ],

  rundown: [
    {
      name: 'rundownHistoryHref, since the last visit',
      params: paramsOf(rundownHistoryHref({ scope: 'since-visit' }, true, NOW)),
      lands: { filter: ALL, window: { kind: 'visit' } },
    },
    {
      name: 'rundownHistoryHref, None logged in 30 days',
      params: paramsOf(rundownHistoryHref({ scope: 'symptoms-30d' }, true, NOW)),
      lands: { filter: { kind: 'symptoms' }, window: { kind: 'last', days: 30 } },
    },
    {
      name: 'rundownHistoryHref, a past course',
      params: paramsOf(rundownHistoryHref({ scope: 'course', courseKey: 'item:zyr' }, true, NOW)),
      lands: { filter: { kind: 'course', courseKey: 'item:zyr' }, window: ALL },
    },
    {
      name: 'rundownHistoryHref, not scoped (another pet): the bare route',
      params: paramsOf(rundownHistoryHref({ scope: 'since-visit' }, false, NOW)),
      lands: null,
    },
  ],
};

describe('visitClipsHistoryHref names the booking\'s pet', () => {
  it('carries the pet History switches to, once per tap', () => {
    expect(visitClipsHistoryHref('pet-biscuit', NOW).params).toEqual({ type: 'linked', ts: String(NOW), pet: 'pet-biscuit' });
  });
});

describe('the registry (lib/historyDoors.ts)', () => {
  it('one row per door id, each with a landing case here, and the widget alone frozen', () => {
    const ids = HISTORY_DOORS.map((d) => d.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect([...ids].sort()).toEqual(Object.keys(CASES).sort());
    expect(HISTORY_DOORS.filter((d) => d.frozen).map((d) => d.id)).toEqual(['widget-day']);
  });

  it('every row names files that exist, and a builder its file exports', () => {
    for (const door of HISTORY_DOORS) {
      for (const f of door.senders) expect({ door: door.id, f, exists: fs.existsSync(path.join(REPO_ROOT, f)) }).toMatchObject({ exists: true });
      if (door.builder) {
        const src = fs.readFileSync(path.join(REPO_ROOT, door.builder.file), 'utf8');
        expect(src).toMatch(new RegExp(`export function ${door.builder.fn}\\b`));
      }
    }
  });
});

describe.each(Object.entries(CASES))('%s lands where its row says in History v2', (_id, cases) => {
  it.each(cases.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    expect(historyDoorRequestOf({ ...c.params })).toEqual(c.lands);
  });
});

describe('each in-app link carries a nonce, so a second tap on a mounted tab applies again', () => {
  it.each(
    Object.entries(CASES).flatMap(([id, cases]) => cases.filter((c) => c.lands !== null).map((c) => [id, c.name, c] as const)),
  )('%s: %s', (_id, _name, c) => {
    expect(c.params.ts).toMatch(/^\d+$/);
  });
});

describe('the inline senders still send what their case says (text pins; the component owns the tap)', () => {
  const src = (rel: string) => fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
  it('Ask\'s answer link is pushed with a nonce added at the tap', () => {
    expect(src('app/ask.tsx')).toMatch(/params: \{ \.\.\.nav\.params, ts: String\(Date\.now\(\)\) \}/);
  });
  it('Ask\'s History chip sends the Today window, with a nonce', () => {
    expect(src('app/ask.tsx')).toMatch(/pathname: '\/\(tabs\)\/history', params: \{ date: 'today', ts: String\(Date\.now\(\)\) \}/);
  });
  it('the medication screen sends Medication and the course it was drawn for', () => {
    expect(src('app/medication/[id].tsx')).toMatch(/historyHref\(\{ type: 'medication', course: courseKey \}\)/);
  });
});

describe('historyHref', () => {
  it('adds the nonce and leaves out what the link does not ask for', () => {
    expect(historyHref({ type: 'vomit', window: undefined, course: '' }, 5)).toEqual({
      pathname: '/(tabs)/history',
      params: { type: 'vomit', ts: '5' },
    });
  });
});

// CUL-3352 (weight log spec §2.3): one route, two sentences.
describe('the saved weight\'s door', () => {
  it('says History while Record is closed, Record once it is open, and lands on the same pet and filter', () => {
    const closed = savedWeightDoor('p2', false, NOW);
    const open = savedWeightDoor('p2', true, NOW);
    expect(closed.label).toBe('See it in History');
    expect(open.label).toBe('See it on Record');
    expect(open.href).toEqual(closed.href);
    expect(closed.href.params).toEqual({ type: 'weight_check', pet: 'p2', ts: String(NOW) });
  });

  // RECORD_PAGE_OPEN stands in for the `record` switch (CUL-3324) while no screen reads it.
  // The day one does, this reds: read the key where the sheet asks for the door
  // (components/log/EventTypeSheet.tsx) in that same PR, and delete the constant and these
  // tests together. Blind spots: a key held in a variable whose name says neither flag nor
  // key, and the raw map held in a variable not named `allowlist`.
  it('the constant stands in only while nothing reads the `record` switch', () => {
    expect(RECORD_PAGE_OPEN).toBe(false);
    expect(ALLOWLIST_FLAG_KEYS as readonly string[]).toContain('record');
    expect(flagReaders('record')).toEqual([]);
  });

  it('the scan sees real readers, by call and by constant, and each listed shape of a read', () => {
    expect(flagReaders('visit_summary')).toContain('hooks/useVisitSummary.ts');
    expect(flagReaders('vet_contacts_enabled')).toContain('hooks/useVetContacts.ts');
    expect(flagReaders('opening_film')).toContain('components/motion/Opening.tsx');
    for (const read of [
      `const on = useAllowlistFlag('record');`,
      `const on = useAllowlistFlag(\n  "record",\n);`,
      `export const RECORD_FLAG = 'record';`,
      `const RECORD_KEY: AllowlistFlagKey = 'record';`,
      `resolveAllowlistFlag(config.allowlist.record, uid, false)`,
      `resolveAllowlistFlag(allowlist['record'], uid, false)`,
      `const raw = useAllowlistFlagsRaw().record;`,
      `const { record } = useAllowlistFlagsRaw();`,
      `const recordFlag = 'record';`,
      `const optedIn = useBetaOptIn('record');`,
      `const ROW = { key: 'record', title: 'Record' };`,
    ]) expect([read, readsFlag(read, 'record')]).toEqual([read, true]);
    for (const other of [
      `const on = useAllowlistFlag('record_ai');`,
      `// useAllowlistFlag('record')`,
      `const q = { source: 'record' };`,
    ]) expect([other, readsFlag(other, 'record')]).toEqual([other, false]);
  });
});
