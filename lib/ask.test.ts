import {
  parseAskResponse,
  resolveTapThrough,
  type AskHistoryReach,
  tapThroughNeedsTrialWindow,
  tapThroughLabel,
  isSymptomShapedQuestion,
  isRundownRequest,
  formatResetLabel,
  buildSuggestionChips,
  buildOfflineDeflection,
  loadAskSuggestions,
  askQuestion,
  RUNDOWN_CTA,
} from './ask';
import { supabase } from './supabase';
import { countRecordGaps, getDb } from './db';

// ask.ts imports the real supabase client (fail-fast env check) and the SQLite
// handle — replace both before ask.ts resolves them (same pattern as signal.test.ts).
jest.mock('./supabase', () => ({
  supabase: { functions: { invoke: jest.fn() } },
}));
jest.mock('./db', () => ({ getDb: jest.fn(), countRecordGaps: jest.fn() }));
// Ask never pushes; the push is stubbed so nothing it reaches can.
jest.mock('./sync', () => ({ syncPendingEvents: jest.fn(), syncPendingMeals: jest.fn() }));
// getDeviceTimezone (B-443) rides the request; pin it to a fixed zone so the body assertion is
// deterministic under any runner clock (the non-UTC CI job runs jest in Kiritimati/Chatham/Honolulu).
jest.mock('./profile', () => ({ getDeviceTimezone: jest.fn(() => 'America/Chicago') }));
let mockVisitSummaryOn = true;
jest.mock('../hooks/useAppConfig', () => ({ allowlistFlagNow: (key: string) => key === 'visit_summary' && mockVisitSummaryOn }));

const mockedInvoke = supabase.functions.invoke as jest.Mock;
const mockedGetDb = getDb as jest.Mock;

describe('parseAskResponse — the visit block (CUL-3033)', () => {
  const quote = { visitedOn: '2026-09-16', visitedLabel: 'Sep 16', kind: 'call', quote: 'Call if she coughs.', pointer: { source: 'notes', visit_id: 'v1', start: 4, end: 23 } };
  const parse = (visit: unknown) => {
    const res = parseAskResponse({ outcome: 'answer', headline: 'x', detail: '', visit });
    if (!res.ok || !('answer' in res)) throw new Error('expected an answer');
    return res.answer.visit;
  };

  it('keeps every quote and fixed line, in order, with the pointer', () => {
    const v = parse({ quotes: [quote], notes: ['A', 'B'] });
    expect(v).toEqual({ quotes: [quote], notes: ['A', 'B'], pointers: [], visitDoors: [] });
  });

  it('no visit read: null', () => {
    expect(parse(undefined)).toBeNull();
    expect(parse({ quotes: [], notes: [] })).toBeNull();
  });

  it('a fixed line alone still arrives (a call pointer may be the only one)', () => {
    expect(parse({ quotes: [], notes: ['The paperwork has a call instruction.'] })).toEqual({ quotes: [], notes: ['The paperwork has a call instruction.'], pointers: [], visitDoors: [] });
  });

  it('a quote with an unreadable pointer is kept, with no pointer, never dropped', () => {
    const v = parse({ quotes: [{ ...quote, pointer: { source: 'file', visit_id: 'v1' } }, { ...quote, pointer: null }], notes: [] });
    expect(v?.quotes.map((q) => [q.quote, q.pointer])).toEqual([['Call if she coughs.', null], ['Call if she coughs.', null]]);
  });

  it('an unknown kind reads as a call line (the louder heading); a quote with no words is the one thing skipped', () => {
    const v = parse({ quotes: [{ ...quote, kind: 'opinion' }, { ...quote, quote: '' }], notes: [] });
    expect(v?.quotes).toHaveLength(1);
    expect(v?.quotes[0].kind).toBe('call');
  });

  it('a question pointer keeps its question id', () => {
    const p = { source: 'question', visit_id: 'v1', question_id: 'q1' };
    expect(parse({ quotes: [{ ...quote, kind: 'question', pointer: p }], notes: [] })?.quotes[0].pointer).toEqual(p);
  });

  it('CUL-3064: a call pointer keeps its visit id and its text stays a fixed line', () => {
    const text = "The paperwork from the visit on Sep 16 has a call instruction. Open the visit's summary to read it.";
    expect(parse({ quotes: [], notes: [text, 'B'], pointers: [{ visit_id: 'v1', text }] })).toEqual({
      quotes: [], notes: [text, 'B'], pointers: [{ visitId: 'v1', text }], visitDoors: [],
    });
  });

  it('CUL-3064: a pointer with no visit id, or whose text is not a fixed line, is dropped; its line still renders', () => {
    const text = 'Open the summary.';
    const v = parse({ quotes: [], notes: [text], pointers: [{ visit_id: '', text }, { text }, { visit_id: 'v1', text: 'Not drawn.' }, null, 'x'] });
    expect(v).toEqual({ quotes: [], notes: [text], pointers: [], visitDoors: [] });
  });

  it('CUL-3082: a visit door keeps its visit id, apart from the summary pointers; a bad one is dropped and its line still renders', () => {
    const text = 'The notes from the visit on Nov 14 have a call instruction. Open the visit to read them.';
    const v = parse({
      quotes: [], notes: [text, 'B'],
      visit_doors: [{ visit_id: 'v2', text }, { visit_id: '', text }, { visit_id: 'v3', text: 'Not drawn.' }, null],
    });
    expect(v).toEqual({ quotes: [], notes: [text, 'B'], pointers: [], visitDoors: [{ visitId: 'v2', text }] });
  });

  it('CUL-3082: a body from a server before visit doors reads as today (no door, the line is text)', () => {
    const text = 'The notes from the visit on Nov 14 have a call instruction. Open the visit to read them.';
    expect(parse({ quotes: [], notes: [text], pointers: [] })).toEqual({ quotes: [], notes: [text], pointers: [], visitDoors: [] });
  });

  it('the offline deflection has no visit block', () => {
    expect(buildOfflineDeflection('Nyx').visit).toBeNull();
  });
});

describe('parseAskResponse — the typed response contract', () => {
  it('discriminates a successful answer body', () => {
    const res = parseAskResponse({
      success: true,
      outcome: 'answer',
      substantive: true,
      headline: 'Pixel has vomited 7 times in the last 30 days.',
      detail: '3 of them this past week.',
      component: { kind: 'spark', data: [4.2, 4.3, 4.3] },
      provenance: { window: 'the last 30 days', denominator: '7 events', tapThrough: { kind: 'filter', symptomType: 'vomit', window: '30d' } },
      safetyLead: null,
      followups: ['What time of day?', 42],
      conversationCredited: true,
      generalMode: false,
    });
    expect(res.ok).toBe(true);
    if (res.ok && 'answer' in res) {
      expect(res.answer.outcome).toBe('answer');
      expect(res.answer.substantive).toBe(true);
      expect(res.answer.component).toEqual({ kind: 'spark', data: [4.2, 4.3, 4.3] });
      // Non-string followups are dropped.
      expect(res.answer.followups).toEqual(['What time of day?']);
      expect(res.answer.conversationCredited).toBe(true);
    } else {
      throw new Error('expected answer branch');
    }
  });

  it('discriminates cap_reached', () => {
    const res = parseAskResponse({ cap_reached: true, grain: 'conversation', cap: 'monthly', resets_at: '2026-08-01T00:00:00.000Z' });
    expect(res.ok).toBe(true);
    if (res.ok && 'capped' in res) {
      expect(res.capped.grain).toBe('conversation');
      expect(res.capped.cap).toBe('monthly');
      expect(res.capped.safetyLead).toBeNull();
    } else {
      throw new Error('expected capped branch');
    }
  });

  it.each([['Call your vet now.', 'Call your vet now.'], ['', null], [null, null], [7, null]])('a limit reply keeps its warning %p (CUL-3672)', (safetyLead, kept) => {
    const res = parseAskResponse({ cap_reached: true, grain: 'message', cap: 'daily', resets_at: '', safetyLead });
    expect(res).toEqual({ ok: true, capped: { cap_reached: true, grain: 'message', cap: 'daily', resets_at: '', safetyLead: kept } });
  });

  it('discriminates feature_disabled', () => {
    const res = parseAskResponse({ feature_disabled: true, function: 'ask' });
    expect(res.ok && 'disabled' in res).toBe(true);
  });

  it('falls to !ok for an empty / unrecognized body (degrades to the designed offline state)', () => {
    expect(parseAskResponse(null).ok).toBe(false);
    expect(parseAskResponse({}).ok).toBe(false);
    expect(parseAskResponse({ headline: 'no outcome' }).ok).toBe(false);
  });

  it('drops a malformed component rather than rendering a half-parsed number', () => {
    const res = parseAskResponse({ outcome: 'answer', headline: 'x', component: { kind: 'ranked', data: 'nope' } });
    if (res.ok && 'answer' in res) expect(res.answer.component).toBeNull();
    else throw new Error('expected answer');
  });

  it('coerces the A8 photo readLine (present → string; absent/non-string → null)', () => {
    const withLine = parseAskResponse({ outcome: 'answer', headline: 'Most recently July 9.', detail: '', readLine: 'Logged as yellow bile, with no blood or foreign material flagged.' });
    if (withLine.ok && 'answer' in withLine) expect(withLine.answer.readLine).toBe('Logged as yellow bile, with no blood or foreign material flagged.');
    else throw new Error('expected answer');
    const withoutLine = parseAskResponse({ outcome: 'answer', headline: 'x', detail: '' });
    if (withoutLine.ok && 'answer' in withoutLine) expect(withoutLine.answer.readLine).toBeNull();
    else throw new Error('expected answer');
    const badLine = parseAskResponse({ outcome: 'answer', headline: 'x', detail: '', readLine: 42 });
    if (badLine.ok && 'answer' in badLine) expect(badLine.answer.readLine).toBeNull();
    else throw new Error('expected answer');
  });
});

describe('askQuestion — the network call', () => {
  // CUL-2004: both flags come from ONE local read (recordGapsForAskSql); the real counts over the
  // real schema are askRecordGaps.test.ts's.
  const mockedGaps = jest.fn();
  beforeEach(() => {
    mockedGaps.mockReset().mockResolvedValue({ unsent: 0, refused: 0 });
    mockedGetDb.mockReturnValue({ getFirstAsync: mockedGaps });
  });
  afterEach(() => jest.clearAllMocks());

  const sentFlags = () => {
    expect(mockedInvoke).toHaveBeenCalledTimes(1);
    const body = (mockedInvoke.mock.calls[0][1] as { body: { unsent_rows: unknown; refused_rows: unknown } }).body;
    return { unsent_rows: body.unsent_rows, refused_rows: body.refused_rows };
  };
  const deflected = { data: { outcome: 'llm_unavailable', headline: 'h', detail: '', followups: [] }, error: null };

  it('sends pet_id + question + prior conversation and returns the parsed answer', async () => {
    mockedInvoke.mockResolvedValue({ data: { outcome: 'answer', headline: 'ok', detail: '', followups: [] }, error: null });
    const res = await askQuestion({ petId: 'p1', question: 'when did she last vomit?', conversation: [{ role: 'user', content: 'hi' }] });
    expect(mockedInvoke).toHaveBeenCalledWith('ask', {
      body: { pet_id: 'p1', question: 'when did she last vomit?', conversation: [{ role: 'user', content: 'hi' }], timezone: 'America/Chicago', unsent_rows: false, refused_rows: false, renders_visit: true, question_may_quote_notes: false },
    });
    expect(res.ok).toBe(true);
  });

  // CUL-1982: Ask answers from the server's copy, so the phone says when it holds rows that copy lacks.
  it('pending rows alone keep today: unsent_rows only', async () => {
    mockedGaps.mockResolvedValue({ unsent: 2, refused: 0 });
    mockedInvoke.mockResolvedValue(deflected);
    await askQuestion({ petId: 'p1', question: 'did she vomit today?', conversation: [] });
    expect(sentFlags()).toEqual({ unsent_rows: true, refused_rows: false });
  });

  // CUL-2004: a refused row is missing from the server's copy until the owner acts. It also sets
  // unsent_rows, so a server without the refused gate (a rollback) still declines.
  it('a row the server refused sends refused_rows: true, and unsent_rows with it', async () => {
    mockedGaps.mockResolvedValue({ unsent: 0, refused: 1 });
    mockedInvoke.mockResolvedValue(deflected);
    await askQuestion({ petId: 'p1', question: 'did she vomit today?', conversation: [] });
    expect(sentFlags()).toEqual({ unsent_rows: true, refused_rows: true });
  });

  it('reads both flags in ONE statement (a drain can re-arm a refused row between two reads)', async () => {
    mockedInvoke.mockResolvedValue(deflected);
    await askQuestion({ petId: 'p1', question: 'q', conversation: [] });
    expect(mockedGaps).toHaveBeenCalledTimes(1);
    expect(mockedGaps).toHaveBeenCalledWith(expect.stringContaining('AS refused'));
    expect(countRecordGaps).not.toHaveBeenCalled();
  });

  it('a failed read still declines, as unsent, and never claims an entry was refused', async () => {
    mockedGaps.mockRejectedValue(new Error('database is locked'));
    mockedInvoke.mockResolvedValue(deflected);
    const res = await askQuestion({ petId: 'p1', question: 'q', conversation: [] });
    expect(sentFlags()).toEqual({ unsent_rows: true, refused_rows: false });
    expect(res.ok).toBe(true);
  });

  // CUL-3456: both halves of the mark on the wire. Either one lost switches the server's check off.
  it('sends the mark on a tapped suggestion and on the turns, and reads notesReadable back', async () => {
    mockedInvoke.mockResolvedValue({ data: { outcome: 'answer', headline: 'ok', detail: '', followups: [], notesReadable: true }, error: null });
    const turn = { role: 'user' as const, content: 'Was there blood like you noted?', mayQuoteNotes: true };
    const res = await askQuestion({ petId: 'p1', question: 'q', conversation: [turn], mayQuoteNotes: true });
    expect((mockedInvoke.mock.calls[0][1] as { body: unknown }).body).toMatchObject({ question_may_quote_notes: true, conversation: [turn] });
    expect(res).toMatchObject({ ok: true, answer: { notesReadable: true } });
    for (const notesReadable of [false, undefined, 'true']) {
      expect(parseAskResponse({ outcome: 'answer', headline: 'ok', notesReadable })).toMatchObject({ answer: { notesReadable: false } });
    }
  });

  it('resolves to !ok on a transport error (never throws — the online-only designed state)', async () => {
    mockedInvoke.mockResolvedValue({ data: null, error: { message: 'network' } });
    const res = await askQuestion({ petId: 'p1', question: 'q', conversation: [] });
    expect(res.ok).toBe(false);
  });

  it('CUL-3033: says it draws the visit block, so the server may offer its visit tool', async () => {
    mockVisitSummaryOn = true;
    mockedInvoke.mockResolvedValue(deflected);
    await askQuestion({ petId: 'p1', question: 'what did the vet say?', conversation: [] });
    const body = (mockedInvoke.mock.calls[0][1] as { body: { renders_visit?: unknown } }).body;
    expect(body.renders_visit).toBe(true);
  });

  it('CUL-3033: with this phone\'s summary flag off, it does not (a quote would open nothing)', async () => {
    mockVisitSummaryOn = false;
    mockedInvoke.mockResolvedValue(deflected);
    await askQuestion({ petId: 'p1', question: 'what did the vet say?', conversation: [] });
    const body = (mockedInvoke.mock.calls[0][1] as { body: { renders_visit?: unknown } }).body;
    expect(body.renders_visit).toBe(false);
    mockVisitSummaryOn = true;
  });

  it('resolves to !ok when invoke itself throws', async () => {
    mockedInvoke.mockRejectedValue(new Error('boom'));
    const res = await askQuestion({ petId: 'p1', question: 'q', conversation: [] });
    expect(res.ok).toBe(false);
  });
});

// What History offers for Ask's link: the trial window, or not (HV-11; the rollout flag
// retired at GA, HV-14 / CUL-1175).
const NO_TRIAL: AskHistoryReach = { trialWindowOffered: false, recordOpen: false };
const TRIAL: AskHistoryReach = { trialWindowOffered: true, recordOpen: false };

describe('resolveTapThrough — provenance navigation (real routes only)', () => {
  it('opens a single event detail', () => {
    expect(resolveTapThrough({ kind: 'events', eventIds: ['e1'] }, NO_TRIAL)).toEqual({ pathname: '/event/[id]', params: { id: 'e1' } });
  });

  it('opens the FIRST (most-recent) event when several — no multi-event route exists', () => {
    expect(resolveTapThrough({ kind: 'events', eventIds: ['e1', 'e2', 'e3'] }, NO_TRIAL)).toEqual({ pathname: '/event/[id]', params: { id: 'e1' } });
  });

  // B-378 — a History-renderable symptom filter opens the FILTERED History list (audit the
  // count at its source), NOT Patterns. window rides through in History's own vocabulary.
  it('routes a History-renderable symptom filter to the filtered History list', () => {
    expect(resolveTapThrough({ kind: 'filter', symptomType: 'vomit', window: '30d' }, NO_TRIAL)).toEqual({
      pathname: '/(tabs)/history', params: { type: 'vomit', window: '30d' },
    });
    expect(resolveTapThrough({ kind: 'filter', symptomType: 'diarrhea', window: '7d' }, NO_TRIAL)).toEqual({
      pathname: '/(tabs)/history', params: { type: 'diarrhea', window: '7d' },
    });
  });

  // B-378 — a History link is offered ONLY on an EXACT window match, so the source list can
  // never show more (or fewer) than the count claims (the G5 no-contradiction rule at the UI
  // layer). `all` is an exact match (History all-time = no window param); since_trial_start
  // where History does not offer the trial window keeps the window-agnostic Patterns route
  // rather than widening to a superset the count can't reconcile.
  it('offers History only on an exact window match, else keeps Patterns', () => {
    expect(resolveTapThrough({ kind: 'filter', symptomType: 'vomit', window: 'all' }, NO_TRIAL)).toEqual({
      pathname: '/(tabs)/history', params: { type: 'vomit' },
    });
    expect(resolveTapThrough({ kind: 'filter', symptomType: 'lethargy', window: 'since_trial_start' }, NO_TRIAL)).toEqual({ pathname: '/insights/[metric]', params: { metric: 'lethargy' } });
    // an unstated window can't be reconciled to a History scope either → Patterns
    expect(resolveTapThrough({ kind: 'filter', symptomType: 'itch' }, NO_TRIAL)).toEqual({ pathname: '/insights/[metric]', params: { metric: 'itch' } });
  });

  // A symptom History has no filter chip for (scratch/skin_reaction) keeps the Patterns detail —
  // the honest destination, since History would drop the type filter and show everything.
  it('keeps a non-History-renderable symptom on its Patterns detail', () => {
    expect(resolveTapThrough({ kind: 'filter', symptomType: 'scratch', window: '30d' }, NO_TRIAL)).toEqual({ pathname: '/insights/[metric]', params: { metric: 'scratch' } });
    expect(resolveTapThrough({ kind: 'filter', symptomType: 'skin_reaction' }, NO_TRIAL)).toEqual({ pathname: '/insights/[metric]', params: { metric: 'skin_reaction' } });
  });

  it('routes a non-symptom / symptomless filter to the Patterns index', () => {
    expect(resolveTapThrough({ kind: 'filter', window: '7d' }, NO_TRIAL)).toEqual({ pathname: '/insights' });
    // 'meal' is not a symptom metric → index, never a dead /insights/[metric] or a History link.
    expect(resolveTapThrough({ kind: 'filter', symptomType: 'meal' }, NO_TRIAL)).toEqual({ pathname: '/insights' });
  });

  it('returns null when nothing is linkable', () => {
    expect(resolveTapThrough(null, NO_TRIAL)).toBeNull();
    expect(resolveTapThrough({ kind: 'events', eventIds: [] }, NO_TRIAL)).toBeNull();
  });
});

describe('tapThroughLabel', () => {
  it('names where it actually lands', () => {
    expect(tapThroughLabel({ kind: 'events', eventIds: ['e1'] }, NO_TRIAL)).toBe('Open the event');
    // Several events open the LATEST one (no multi-event route), so the label must say so.
    expect(tapThroughLabel({ kind: 'events', eventIds: ['e1', 'e2'] }, NO_TRIAL)).toBe('Open the latest event');
    // B-378 — a History-renderable symptom with an EXACT window opens the filtered History list.
    expect(tapThroughLabel({ kind: 'filter', symptomType: 'vomit', window: '7d' }, NO_TRIAL)).toBe('Open in History');
    // A window History does not offer (the trial, past its grace) can't reconcile → Patterns;
    // the label follows the real route.
    expect(tapThroughLabel({ kind: 'filter', symptomType: 'vomit', window: 'since_trial_start' }, NO_TRIAL)).toBe('Open in Patterns');
    // A symptom History can't render still opens Patterns.
    expect(tapThroughLabel({ kind: 'filter', symptomType: 'scratch', window: '7d' }, NO_TRIAL)).toBe('Open in Patterns');
    expect(tapThroughLabel({ kind: 'filter', window: '7d' }, NO_TRIAL)).toBe('Open in Patterns');
    expect(tapThroughLabel(null, NO_TRIAL)).toBeNull();
    expect(tapThroughLabel({ kind: 'events', eventIds: [] }, NO_TRIAL)).toBeNull();
  });
});

// HV-11 (CUL-1168, closes CUL-498): the window table (local days) reproduces two more of
// Ask's windows exactly, and the link lands on the table's own span.
describe('resolveTapThrough onto History v2\'s windows (HV-11)', () => {
  it('Last 14 days and Since the trial started open History (CUL-498)', () => {
    const fourteen = { kind: 'filter' as const, symptomType: 'vomit', window: '14d' };
    const trial = { kind: 'filter' as const, symptomType: 'vomit', window: 'since_trial_start' };
    expect(resolveTapThrough(fourteen, TRIAL)).toEqual({ pathname: '/(tabs)/history', params: { type: 'vomit', window: '14d' } });
    expect(resolveTapThrough(fourteen, NO_TRIAL)).toEqual({ pathname: '/(tabs)/history', params: { type: 'vomit', window: '14d' } });
    expect(resolveTapThrough(trial, TRIAL)).toEqual({ pathname: '/(tabs)/history', params: { type: 'vomit', window: 'trial' } });
    expect(tapThroughLabel(fourteen, TRIAL)).toBe('Open in History');
    expect(tapThroughLabel(trial, TRIAL)).toBe('Open in History');
  });

  it('the trial window only where History offers it: a trial past its grace stays on Patterns (B-378: never a superset)', () => {
    const trial = { kind: 'filter' as const, symptomType: 'lethargy', window: 'since_trial_start' };
    expect(resolveTapThrough(trial, NO_TRIAL)).toEqual({ pathname: '/insights/[metric]', params: { metric: 'lethargy' } });
    expect(tapThroughLabel(trial, NO_TRIAL)).toBe('Open in Patterns');
  });

  it('a non-History symptom still opens Patterns, whatever the window', () => {
    for (const reach of [NO_TRIAL, TRIAL]) {
      expect(resolveTapThrough({ kind: 'filter', symptomType: 'scratch', window: '14d' }, reach)).toEqual({
        pathname: '/insights/[metric]', params: { metric: 'scratch' },
      });
    }
  });

  it('asks for the trial only when the answer counted since the trial started, on a History symptom', () => {
    const trial = { kind: 'filter' as const, symptomType: 'vomit', window: 'since_trial_start' };
    expect(tapThroughNeedsTrialWindow(trial)).toBe(true);
    expect(tapThroughNeedsTrialWindow({ ...trial, window: '7d' })).toBe(false);
    expect(tapThroughNeedsTrialWindow({ ...trial, symptomType: 'scratch' })).toBe(false);
    expect(tapThroughNeedsTrialWindow({ kind: 'events', eventIds: ['e1'] })).toBe(false);
    expect(tapThroughNeedsTrialWindow(null)).toBe(false);
  });

  it('AC 28: the link\'s Last 7 days is History\'s Last 7 days, local days from the one window table', () => {
    // Drive the real sender into the real reader and the real table (C-34). Today is built
    // from local components, so the non-UTC CI zones decide how far it sits from UTC (C-29).
    const { historyDoorRequestOf } = require('./historyDoorParams') as typeof import('./historyDoorParams');
    const { resolveWindow } = require('./historyWindows') as typeof import('./historyWindows');
    const { toLocalDayKey } = require('./utils') as typeof import('./utils');
    const now = new Date(2026, 8, 21, 23, 30); // 11:30 PM local, Sep 21
    const today = toLocalDayKey(now);
    const facts = { petId: 'p1', today, firstRecordDay: '2026-01-01', trial: null, sinceVisit: null };
    for (const [askWindow, days, from] of [['7d', 7, '2026-09-15'], ['14d', 14, '2026-09-08'], ['30d', 30, '2026-08-23']] as const) {
      const nav = resolveTapThrough({ kind: 'filter', symptomType: 'vomit', window: askWindow }, TRIAL);
      expect(nav?.pathname).toBe('/(tabs)/history');
      const request = historyDoorRequestOf({ ...(nav as { params: Record<string, string> }).params, ts: '1' });
      const resolved = resolveWindow(request!.window!, facts);
      expect(resolved.label.long).toBe(`Last ${days} days`);
      expect(resolved.bounds).toEqual({ fromDay: from, toDay: '2026-09-21' });
    }
  });
});

describe('isSymptomShapedQuestion — the §16.1 #3 cap-copy guard', () => {
  it('flags symptom/health-shaped questions', () => {
    for (const q of ['is she still vomiting?', 'has the blood stopped?', 'why is he so lethargic', 'is the diarrhea better', 'she won\'t eat']) {
      expect(isSymptomShapedQuestion(q)).toBe(true);
    }
  });
  it('does not flag neutral questions', () => {
    for (const q of ['what foods does she finish?', 'what\'s her weight doing?', 'how many meals this week?']) {
      expect(isSymptomShapedQuestion(q)).toBe(false);
    }
  });
});

describe('formatResetLabel', () => {
  // `formatResetLabel` renders the server's ISO instant on the OWNER's clock
  // (`toLocaleDateString`, device zone) — that is the point of the label, so the
  // fixture states the local day rather than a UTC one (B-514). The server's
  // 2026-08-01T00:00:00Z reset is 31 July in Los Angeles, and this assertion used
  // to claim "August" purely because CI ran at UTC+00.
  const AUG_1_LOCAL = new Date(2026, 7, 1, 12, 0).toISOString();

  it('daily → tomorrow', () => {
    expect(formatResetLabel('daily', AUG_1_LOCAL)).toBe('tomorrow');
  });
  it('monthly → a real month/day', () => {
    expect(formatResetLabel('monthly', AUG_1_LOCAL)).toMatch(/August|Aug/);
  });
  it('degrades a bad value safely (never "Invalid Date")', () => {
    expect(formatResetLabel('monthly', 'garbage')).toBe('next month');
    expect(formatResetLabel('monthly', '')).toBe('next month');
  });
});

describe('buildSuggestionChips — data-aware, seeded from the pet (§3.2)', () => {
  it('offers a chip only for data the pet actually has', () => {
    const chips = buildSuggestionChips(
      { total: 20, hasVomit: true, hasStool: false, hasMeal: true, hasWeight: true },
      'Pixel',
    );
    expect(chips.some((c) => /vomit/i.test(c))).toBe(true);
    expect(chips.some((c) => /appetite/i.test(c))).toBe(true);
    expect(chips.some((c) => /weight/i.test(c))).toBe(true);
    // No stool data → no loose-stool chip.
    expect(chips.some((c) => /loose stool/i.test(c))).toBe(false);
  });

  it('a pet with no vomit history never sees a vomit chip', () => {
    const chips = buildSuggestionChips({ total: 5, hasVomit: false, hasStool: false, hasMeal: true, hasWeight: false }, 'Juniper');
    expect(chips.some((c) => /vomit/i.test(c))).toBe(false);
  });

  it('caps at four so the fresh state stays chips-first', () => {
    const chips = buildSuggestionChips({ total: 99, hasVomit: true, hasStool: true, hasMeal: true, hasWeight: true }, 'Pixel');
    expect(chips.length).toBeLessThanOrEqual(4);
  });

  it('uses the pet name and falls back gracefully', () => {
    const chips = buildSuggestionChips({ total: 1, hasVomit: true, hasStool: false, hasMeal: false, hasWeight: false }, '');
    expect(chips[0]).toMatch(/your pet/);
  });
});

describe('loadAskSuggestions — local SQLite read', () => {
  afterEach(() => jest.clearAllMocks());

  it('reports total + builds chips from the presence rows', () => {
    // One row per event type, the read's shape (`GROUP BY event_type`).
    mockedGetDb.mockReturnValue({
      getAllSync: () => [
        { event_type: 'vomit', n: 3 },
        { event_type: 'meal', n: 9 },
        { event_type: 'weight_check', n: 2 },
      ],
    });
    const s = loadAskSuggestions('p1', 'Pixel');
    expect(s.total).toBe(14);
    expect(s.chips.length).toBeGreaterThan(0);
    expect(s.chips.some((c) => /vomit/i.test(c))).toBe(true);
  });

  it('degrades to empty (never throws) when the DB is unreadable', () => {
    mockedGetDb.mockImplementation(() => {
      throw new Error('db closed');
    });
    const s = loadAskSuggestions('p1', 'Pixel');
    expect(s).toEqual({ total: 0, chips: [], hasLooks: false });
  });
});

// ── The presence read over the REAL schema: a look is not a record ───────────
//
// `total` decides Ask's designed empty-record state. A daily look is the owner's answer
// to a question, never a count (daily-look spec §2 item 5), and Ask is blind to looks in
// v1 — so a record holding only looks is still an empty one to Ask. Driven over the
// production SQL and DDL on node:sqlite, so the assertion is about what the read
// actually returns rather than about a row a mock hands back.
describe('loadAskSuggestions — the presence read leaves looks out of the total', () => {
  const { DatabaseSync } = require('node:sqlite');
  let raw: InstanceType<typeof DatabaseSync>;

  function insertEvent(id: string, type: string, opts: { pet?: string; deleted?: boolean } = {}) {
    const at = '2026-09-20T12:00:00.000Z';
    raw
      .prepare(
        `INSERT INTO events (id, pet_id, event_type, occurred_at, occurred_at_confidence, notes,
                             source, created_at, updated_at, deleted_at, synced)
         VALUES (?, ?, ?, ?, 'witnessed', NULL, 'manual', ?, ?, ?, 1)`,
      )
      .run(id, opts.pet ?? 'p1', type, at, at, at, opts.deleted ? at : null);
  }

  beforeEach(async () => {
    const { BASE_SCHEMA_SQL, applyColumnUpgrades } = jest.requireActual('./localSchema');
    raw = new DatabaseSync(':memory:');
    raw.exec(BASE_SCHEMA_SQL);
    await applyColumnUpgrades(async (sql: string) => {
      try {
        raw.exec(sql);
      } catch {
        /* a table the base schema does not hold: not one this read touches */
      }
    });
    mockedGetDb.mockReturnValue({
      getAllSync: (sql: string, params: unknown[] = []) => raw.prepare(sql).all(...(params as never[])),
    });
  });

  afterEach(() => {
    raw.close();
    jest.clearAllMocks();
  });

  it('a record holding only looks is an empty record to Ask, which knows the looks exist', () => {
    insertEvent('l1', 'check_in');
    insertEvent('l2', 'check_in');
    // `hasLooks` picks the empty record's look form (CUL-1475); `total` and the chips
    // stay blind to looks.
    expect(loadAskSuggestions('p1', 'Pixel')).toEqual({ total: 0, chips: [], hasLooks: true });
  });

  it('does not count a look taken back, or another pet\'s look (CUL-1475)', () => {
    insertEvent('l1', 'check_in', { deleted: true });
    insertEvent('l2', 'check_in', { pet: 'p2' });
    expect(loadAskSuggestions('p1', 'Pixel')).toEqual({ total: 0, chips: [], hasLooks: false });
  });

  it('counts every other row beside a look, and builds the chips from them', () => {
    insertEvent('l1', 'check_in');
    insertEvent('m1', 'meal');
    insertEvent('v1', 'vomit');
    insertEvent('s1', 'stool_normal');
    insertEvent('w1', 'weight_check');
    insertEvent('m2', 'meal', { deleted: true });
    insertEvent('x1', 'meal', { pet: 'p2' });
    const s = loadAskSuggestions('p1', 'Pixel');
    // Four of this pet's surviving rows; the look, the deleted meal and the other pet's
    // meal are not among them.
    expect(s.total).toBe(4);
    expect(s.chips).toEqual(
      buildSuggestionChips({ total: 4, hasVomit: true, hasStool: true, hasMeal: true, hasWeight: true }, 'Pixel'),
    );
    expect(s.hasLooks).toBe(true);
  });
});

describe('buildOfflineDeflection — the online-only designed state', () => {
  it('is a non-substantive, guarded, never-blank deflection', () => {
    const b = buildOfflineDeflection('Pixel');
    expect(b.outcome).toBe('llm_unavailable');
    expect(b.substantive).toBe(false);
    expect(b.headline.length).toBeGreaterThan(0);
    expect(b.detail).toMatch(/Pixel/);
    expect(b.component).toBeNull();
    expect(b.safetyLead).toBeNull();
    expect(b.headline.includes('!')).toBe(false);
  });

  it('offers the rundown as its follow-up — a real offline escape (G3)', () => {
    // The rundown works with no connection, and the surface routes this CTA to /rundown
    // rather than round-tripping the model, so the offline deflection never dead-ends.
    expect(buildOfflineDeflection('Pixel').followups).toEqual([RUNDOWN_CTA]);
  });
});

describe('isRundownRequest — routes the rundown CTAs to /rundown, not the model (G3)', () => {
  it('matches the app-emitted rundown CTA strings (case/whitespace-insensitive)', () => {
    expect(isRundownRequest(RUNDOWN_CTA)).toBe(true);
    expect(isRundownRequest('  put together a vet-visit rundown  ')).toBe(true);
    expect(isRundownRequest('Heading to the vet? Build the visit rundown')).toBe(true);
  });

  it('does NOT hijack a freeform question that merely mentions "rundown"', () => {
    // Must still reach the model (which deflects unsupported) — never silently navigate away.
    expect(isRundownRequest('give me a rundown of her vomiting this month')).toBe(false);
    expect(isRundownRequest('How many times has she vomited?')).toBe(false);
    expect(isRundownRequest('')).toBe(false);
  });
});

describe('with Record open, a link that would open Patterns opens Record (CUL-3335)', () => {
  const OPEN: AskHistoryReach = { trialWindowOffered: false, recordOpen: true };
  it('an answer about meals finished, the only kind that names no symptom, opens Eating; an unknown kind opens everything', () => {
    expect(resolveTapThrough({ kind: 'filter', window: '7d' }, OPEN)).toEqual({ pathname: '/(tabs)/history', params: { type: 'meal' } });
    expect(resolveTapThrough({ kind: 'filter', symptomType: 'a_later_kind' }, OPEN)).toEqual({ pathname: '/(tabs)/history', params: { type: 'all' } });
  });
  it.each<NonNullable<Parameters<typeof resolveTapThrough>[0]>>([
    { kind: 'filter', symptomType: 'vomit', window: '30d' },
    { kind: 'filter', symptomType: 'vomit', window: 'since_trial_start' },
    { kind: 'filter', symptomType: 'scratch', window: '7d' },
    { kind: 'events', eventIds: ['e1'] },
  ])('%j goes where it went: a count keeps its own days, and a deep screen is not Patterns', (tp) => {
    expect(resolveTapThrough(tp, OPEN)).toEqual(resolveTapThrough(tp, NO_TRIAL));
  });
});
