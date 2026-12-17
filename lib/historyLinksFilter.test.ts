// History's *With a video or link*, the pure half (Links PR-10, CUL-3191; spec
// docs/nyx-links-requirements.md §2.3 (B), criterion 12; the History v2 spec's row table, v1.18).
//
// Three claims, each driven through the shipped function (C-34):
//   1. THE ROW. Show only gains *With a video or link* under *Photos, notes and links*, counting
//      LOGS, only while `links` is on (or it is the filter on screen).
//   2. THE FOLD. A meal carrying a live clip or link never folds into a run, and carries the
//      mark; History hands the fact over only with the flag on.
//   3. THE FLAG-OFF DIFFERENTIAL (C-36). With `links` off, the sheet, the pill, the captions
//      and every node equal what the code produces with the feature ABSENT: the facts' link
//      field stripped and the flag argument never passed. Not a flag-on/off diff, which would
//      be green over an ungated row. Each equality has a non-vacuity floor: the same input with
//      the flag on differs.
//
// Instants are built from LOCAL components (B-514).

jest.mock('./supabase', () => ({ supabase: {} }));
jest.mock('./sync', () => ({
  syncPendingFeedingArrangements: jest.fn(),
  syncPendingEvents: jest.fn(),
  ensureEventAttachmentsSynced: jest.fn(),
}));

import {
  LINKS_SECTION,
  RECORD_HOLDS_SECTION,
  WITH_LINK_LABEL,
  pinnedRowViewOf,
  searchInFilterMissOf,
  typeSheetRows,
  windowSheetCaptionOf,
  type PinnedRowInput,
  type SheetRow,
  type TypeSheetInput,
} from './historyControls';
import { historyDateFormatFor } from './historyDateFormat';
import {
  absenceText,
  buildDayFacts,
  filterNoun,
  typeSheetCountsOf,
  windowTotalOf,
  type DayRange,
  type HistoryFilter,
  type PopulationRow,
} from './historyDays';
import type { HistoryRow } from './historyQueries';
import { historyNodesByDay, type HistoryDayTiming, type HistoryReads } from './historyScreen';
import type { WindowFacts } from './historyWindows';
import type { PinnedRecordData } from './historyWindowFacts';
import { isCompactable, compactSpine, type CompactableNode } from './spineCompaction';
import { eventRowLabel, LINKED_LABEL } from '../components/dayRow/SpineNodeRow';
import type { DayNode, DayEventNode } from './dayNodes';

const TODAY = '2026-09-25';
const PET = 'pet-1';
const START = '2026-09-01';
const RANGE: DayRange = { fromDay: START, toDay: TODAY };

function localIso(day: string, time: string): string {
  const [y, mo, d] = day.split('-').map(Number);
  const [h, mi] = time.split(':').map(Number);
  return new Date(y, mo - 1, d, h, mi, 0).toISOString();
}

function pop(id: string, day: string, time: string, eventType: string, extra: Partial<PopulationRow> = {}): PopulationRow {
  return {
    id,
    eventType,
    occurredAt: localIso(day, time),
    foodItemId: null,
    foodType: null,
    intakeRating: null,
    isDose: false,
    medicationId: null,
    medicationItemId: null,
    adherence: null,
    hasPhoto: false,
    hasNote: false,
    ...extra,
  };
}

/** Five logs; three carry a live item (one of them a photographed one, so the rows overlap). */
const POP: PopulationRow[] = [
  pop('v1', START, '07:00', 'vomit', { hasLink: true }),
  pop('c1', '2026-09-10', '09:00', 'cough', { hasLink: true, hasPhoto: true }),
  pop('c2', '2026-09-10', '10:00', 'cough'),
  pop('o1', '2026-09-20', '12:00', 'other', { hasNote: true }),
  pop('m1', '2026-09-24', '18:00', 'meal', { foodItemId: 'kibble', foodType: 'meal', hasLink: true }),
];

const facts = (rows: readonly PopulationRow[]) =>
  buildDayFacts({ rows, lookDays: [], range: RANGE, freeFedSpans: [], regimens: [] });

const RECORD = facts(POP);
/** The feature's absence: no row carries the link field at all. */
const RECORD_ABSENT = facts(POP.map(({ hasLink: _hasLink, ...r }) => r));

const WINDOW_FACTS: WindowFacts = { petId: PET, today: TODAY, firstRecordDay: START, trial: null, sinceVisit: null };
const DATES = historyDateFormatFor(TODAY);

function typeInput(over: Partial<TypeSheetInput> = {}): TypeSheetInput {
  return {
    counts: typeSheetCountsOf(RECORD),
    showCounts: true,
    courses: [],
    notRead: 0,
    readingOff: false,
    lookLive: true,
    current: { kind: 'all' },
    dates: DATES,
    ...over,
  };
}

const labels = <T>(rows: readonly SheetRow<T>[]) => rows.map((r) => r.label);
const rowNamed = <T>(rows: readonly SheetRow<T>[], label: string) => rows.find((r) => r.label === label);

// The legacy facts' counts carry `linked: 0`, which the row never reads with the flag off.
const absentCounts = typeSheetCountsOf(RECORD_ABSENT);

describe('1. the row: With a video or link, counting logs (criterion 12)', () => {
  it('with links on, sits after With a note under Photos, notes and links, counting logs', () => {
    const rows = typeSheetRows(typeInput({ linksOn: true }));
    const at = labels(rows).indexOf(WITH_LINK_LABEL);
    expect(labels(rows).slice(at - 2, at + 1)).toEqual(['Photographed', 'With a note', WITH_LINK_LABEL]);
    expect(rowNamed(rows, 'Photographed')?.section).toBe(LINKS_SECTION);
    // Three logs carry an item; a photographed one counts in both rows, as a log.
    expect(rowNamed(rows, WITH_LINK_LABEL)).toMatchObject({ count: '3', section: null, value: { kind: 'linked' } });
    expect(rowNamed(rows, WITH_LINK_LABEL)?.accessibilityLabel).toBe('With a video or link, 3 logged');
  });

  it('the count is the filter\'s total over the window, the same sum the pill reads', () => {
    expect(windowTotalOf(RECORD, { kind: 'linked' })).toEqual({ count: 3, days: 3 });
    const view = pinnedRowViewOf(pinnedInput({ filter: { kind: 'linked' }, linksOn: true }));
    expect(view.typePill).toMatchObject({ label: WITH_LINK_LABEL, count: '3' });
    expect(rowNamed(view.typeRows, WITH_LINK_LABEL)?.count).toBe('3');
  });

  it('with links off, no row, and the heading is Photos and notes', () => {
    const rows = typeSheetRows(typeInput({ linksOn: false }));
    expect(labels(rows)).not.toContain(WITH_LINK_LABEL);
    expect(rowNamed(rows, 'Photographed')?.section).toBe(RECORD_HOLDS_SECTION);
  });

  it('the filter on screen stays listed with the flag off, so it can be seen and undone', () => {
    const rows = typeSheetRows(typeInput({ linksOn: false, current: { kind: 'linked' } }));
    expect(labels(rows)).toContain(WITH_LINK_LABEL);
  });

  it('no number while a search is open or before the read answers (C-12)', () => {
    expect(rowNamed(typeSheetRows(typeInput({ linksOn: true, showCounts: false })), WITH_LINK_LABEL)?.count).toBeNull();
    expect(rowNamed(typeSheetRows(typeInput({ linksOn: true, counts: null })), WITH_LINK_LABEL)?.count).toBeNull();
  });

  it('its words: a caption, a noun, an absence and a search miss, none of them a count of items', () => {
    expect(windowSheetCaptionOf({ kind: 'linked' }, [])).toBe('Logged with a video or link, in each window');
    expect(filterNoun({ kind: 'linked' }, 4)).toBe('with a video or link');
    expect(absenceText({ kind: 'linked' })).toBe('no video or link logged');
    expect(searchInFilterMissOf({ kind: 'linked' }, 'honk', [])).toEqual({
      title: 'Nothing with a video or link mentions “honk”',
      body: 'The With a video or link filter is on, so this search looked only at what has a video or link.',
    });
  });
});

// ── 2. The fold ─────────────────────────────────────────────────────────────────

const PR = { food_brand: 'Royal Canin', food_product_name: 'Selected Protein PR', food_type: 'meal' };
const DAY = '2026-09-17';
const iso = (h: number, m: number) => new Date(2026, 8, 17, h, m, 0, 0).toISOString();

function histRow(id: string, event_type: string, h: number, m: number, extra: Partial<HistoryRow> = {}): HistoryRow {
  return {
    id,
    pet_id: PET,
    event_type,
    occurred_at: iso(h, m),
    occurred_at_confidence: 'witnessed',
    occurred_at_earliest: null,
    occurred_at_latest: null,
    severity: null,
    notes: null,
    source: 'manual',
    deleted_at: null,
    created_at: iso(h, m),
    updated_at: iso(h, m),
    medication_id: null,
    has_photo: false,
    has_link: false,
    course_key: null,
    look_local_day: null,
    ...extra,
  } as HistoryRow;
}

/** The mock's Saturday: three plain dry meals, then a fourth with a link, then a cough. */
const SATURDAY: HistoryRow[] = [
  histRow('m1', 'meal', 7, 5, PR),
  histRow('m2', 'meal', 9, 0, PR),
  histRow('m3', 'meal', 11, 30, PR),
  histRow('m4', 'meal', 12, 10, { ...PR, intake_rating: 'most', has_link: true }),
  histRow('c1', 'cough', 15, 40, { has_link: true }),
];
const TIMING: HistoryDayTiming = { feedings: [], freeFedSpans: [], onsets: [] };
const READS: HistoryReads = { analysis: new Map(), answered: new Set(), working: new Set() };

const nodesOf = (rows: readonly HistoryRow[], reads: HistoryReads) =>
  historyNodesByDay({ days: new Map([[DAY, rows]]), reads, timing: TIMING }).get(DAY) ?? [];
const shapeOf = (nodes: readonly DayNode[]) => nodes.map((n) => (n.kind === 'compact' ? `run(${n.ids.join(',')})` : n.id));
const eventNode = (nodes: readonly DayNode[], id: string) =>
  nodes.find((n): n is DayEventNode => n.kind === 'event' && n.id === id) as DayEventNode;

describe('2. a linked meal never folds (ruling H; History spec v1.18)', () => {
  it('with links on, the linked meal stands on its own row beside the run, with its mark', () => {
    const nodes = nodesOf(SATURDAY, { ...READS, linksOn: true });
    expect(shapeOf(nodes)).toEqual(['run(m1,m2,m3)', 'm4', 'c1']);
    expect(eventNode(nodes, 'm4').link).toBe(true);
    expect(eventNode(nodes, 'c1').link).toBe(true);
    expect(nodes.flatMap((n) => (n.kind === 'compact' ? n.rows : [])).every((r) => r.link === false)).toBe(true);
  });

  it('the mark is spoken as a yes, never a number', () => {
    const nodes = nodesOf(SATURDAY, { ...READS, linksOn: true });
    expect(eventRowLabel(eventNode(nodes, 'c1'))).toContain(`, ${LINKED_LABEL},`);
    expect(eventRowLabel(eventNode(nodes, 'c1'))).not.toMatch(/\d+ (videos?|links?)/);
  });

  it('a linked meal between two plain ones splits the run in two, never one run over it', () => {
    const rows = [
      histRow('a', 'meal', 7, 0, PR),
      histRow('b', 'meal', 8, 0, PR),
      histRow('x', 'meal', 9, 0, { ...PR, has_link: true }),
      histRow('c', 'meal', 10, 0, PR),
      histRow('d', 'meal', 11, 0, PR),
    ];
    expect(shapeOf(nodesOf(rows, { ...READS, linksOn: true }))).toEqual(['run(a,b)', 'x', 'run(c,d)']);
  });

  it('rule B\'s predicate: a linked node is never compactable, whatever else it is', () => {
    const base: CompactableNode = {
      id: 'n', category: 'meal', timeMs: 0, day: 0, hasPhoto: false, mealKind: 'Meal', product: 'p',
      intake: null, noted: false, vehicle: false, timed: false, beforeVomit: false, approximate: false,
    };
    expect(isCompactable(base)).toBe(true);
    expect(isCompactable({ ...base, linked: false })).toBe(true);
    expect(isCompactable({ ...base, linked: true })).toBe(false);
    const groups = compactSpine([
      { ...base, id: 'a', timeMs: 1 },
      { ...base, id: 'b', timeMs: 2, linked: true },
      { ...base, id: 'c', timeMs: 3 },
    ]);
    expect(groups.every((g) => g.kind === 'single')).toBe(true);
  });
});

// ── 3. The flag-off differential ────────────────────────────────────────────────

/** The feature absent: rows without the field, reads without the flag. */
const SATURDAY_ABSENT = SATURDAY.map(({ has_link: _hasLink, ...r }) => r as HistoryRow);

const ANSWER: PinnedRecordData = {
  petId: PET,
  windowFacts: WINDOW_FACTS,
  range: RANGE,
  recordDays: RECORD,
  courses: [],
  notReadDays: new Map(),
};
const ANSWER_ABSENT: PinnedRecordData = { ...ANSWER, recordDays: RECORD_ABSENT };

function pinnedInput(over: Partial<PinnedRowInput> = {}): PinnedRowInput {
  return {
    record: ANSWER,
    filter: { kind: 'all' },
    window: { kind: 'all' },
    search: null,
    lookLive: true,
    readingOff: false,
    today: TODAY,
    ...over,
  };
}

describe('3. flag off equals the feature\'s absence (C-36)', () => {
  const FILTERS: HistoryFilter[] = [
    { kind: 'all' },
    { kind: 'symptoms' },
    { kind: 'type', type: 'meal' },
    { kind: 'photographed' },
    { kind: 'noted' },
  ];

  it('the type sheet: off equals absent; on differs (the floor)', () => {
    const off = typeSheetRows(typeInput({ linksOn: false }));
    const absent = typeSheetRows({ ...typeInput({ counts: absentCounts }) });
    expect(off).toEqual(absent);
    expect(typeSheetRows(typeInput({ linksOn: true }))).not.toEqual(absent);
  });

  it('the whole pinned row, under every pre-existing filter and with a search open', () => {
    for (const filter of FILTERS) {
      for (const search of [null, 'kibble']) {
        const off = pinnedRowViewOf(pinnedInput({ filter, search, linksOn: false }));
        const absent = pinnedRowViewOf(pinnedInput({ filter, search, record: ANSWER_ABSENT }));
        expect({ filter, search, view: off }).toEqual({ filter, search, view: absent });
      }
    }
    expect(pinnedRowViewOf(pinnedInput({ linksOn: true }))).not.toEqual(pinnedRowViewOf(pinnedInput({ record: ANSWER_ABSENT })));
  });

  it('the day\'s nodes: off equals absent, with no mark field and the old run; on differs', () => {
    const off = nodesOf(SATURDAY, { ...READS, linksOn: false });
    const absent = nodesOf(SATURDAY_ABSENT, READS);
    expect(off).toEqual(absent);
    expect(shapeOf(off)).toEqual(['run(m1,m2,m3,m4)', 'c1']);
    expect(off.every((n) => n.kind !== 'event' || !('link' in n))).toBe(true);
    expect(nodesOf(SATURDAY, { ...READS, linksOn: true })).not.toEqual(absent);
  });
});

// ── The reader's own rule (spec §6, GAP-17) ─────────────────────────────────────
// Until Links PR-04's reader guard lands and names this file, the rule it will hold is held
// here: the reader reaches the links module only through `lib/liveClips.ts`, and its code
// never names the table. Comments are blanked first, so the header's words are not a read.

describe('the sanctioned reader reads through the predicate only', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const fs = require('fs') as typeof import('fs');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const path = require('path') as typeof import('path');
  const src = fs.readFileSync(path.join(__dirname, 'historyLinksFilter.ts'), 'utf8');
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

  it('imports only lib/liveClips', () => {
    const imports = [...code.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]);
    expect(imports).toEqual(['./liveClips']);
  });

  it('never names the table in code', () => {
    expect(/\bevent_links\b/.test(code)).toBe(false);
    // Non-vacuity: the header does name it, so the blanking is what keeps this green.
    expect(/\bevent_links\b/.test(src)).toBe(true);
  });

  it('the mark speaks the filter\'s own noun', () => {
    expect(LINKED_LABEL).toBe(filterNoun({ kind: 'linked' }, 1));
  });
});
