// The day receives the log (CUL-3161): which event arrives, once, and never after Undo.
// The rule is driven directly over moment-store shapes; TodayCard.test.tsx drives it through
// the real store and the screen. The store's reversal and haptics are mocked at the module
// boundary (they reach the network client at import), as `store/momentStore.test.ts` does.
jest.mock('../../../lib/undoLog', () => ({ reverseLoggedEvent: jest.fn(async () => {}) }));
jest.mock('../../../lib/haptics', () => ({
  commitRoutine: jest.fn(),
  commitSymptom: jest.fn(),
  selectChip: jest.fn(),
  destructiveConfirm: jest.fn(),
}));
jest.mock('../../../lib/trialContaminant', () => ({ forgetFlaggedFoodInTrial: jest.fn(async () => {}) }));
import { arrivalTone, arrivalsOnLeave, hasPlayed, heldEventIds, resetDayArrivalsForTest, type PresentationState } from './dayArrival';
import type { MomentPayload } from '../../../store/momentStore';

const meal = (eventId: string, over: Record<string, unknown> = {}): MomentPayload =>
  ({
    kind: 'meal', eventId, petId: 'p1', occurredAt: '2026-12-14T12:05:00.000Z', foodType: 'meal',
    foodBrand: null, foodProductName: null, intakeRating: null, ...over,
  }) as MomentPayload;
const named = (eventId: string, tone: 'celebrate' | 'calm'): MomentPayload =>
  ({
    kind: 'named', tone, eventId, petId: 'p1', occurredAt: '2026-12-14T12:05:00.000Z',
    record: { kind: 'event', typeLabel: 'Vomit', confidence: 'witnessed', earliest: null, latest: null },
  }) as MomentPayload;

const idle: PresentationState = { visible: false, payload: null, removed: false, undoing: null, incoming: null };
const up = (payload: MomentPayload, over: Partial<PresentationState> = {}): PresentationState => ({
  visible: true, payload, removed: false, undoing: null, incoming: null, ...over,
});

beforeEach(() => resetDayArrivalsForTest());

describe('the hold', () => {
  it('holds the card on screen and the card asked for behind it', () => {
    expect([...heldEventIds(up(meal('a'), { incoming: meal('b') }))].sort()).toEqual(['a', 'b']);
    expect(heldEventIds(idle).size).toBe(0);
  });
  it('a hidden card keeps its payload for the fade but holds nothing', () => {
    expect(heldEventIds({ ...up(meal('a')), visible: false }).size).toBe(0);
  });
});

describe('a played id never replays', () => {
  it('arrives once when its card leaves; the same transition again answers nothing', () => {
    const prev = up(meal('a'));
    const next = { ...prev, visible: false };
    expect(arrivalsOnLeave(prev, next)).toEqual([{ eventId: 'a', tone: 'celebrate' }]);
    expect(hasPlayed('a')).toBe(true);
    expect(arrivalsOnLeave(prev, next)).toEqual([]);
  });
  it('a card re-presented for a played id is never held again, so it cannot leave again', () => {
    arrivalsOnLeave(up(meal('a')), idle);
    expect(heldEventIds(up(meal('a'))).size).toBe(0);
    expect(arrivalsOnLeave(up(meal('a')), idle)).toEqual([]);
  });
  it('a payload patched in place (same id) has not left', () => {
    expect(arrivalsOnLeave(up(meal('a')), up(meal('a', { intakeRating: 'all' })))).toEqual([]);
    expect(hasPlayed('a')).toBe(false);
  });
  it('a card superseded by the next log leaves when the next one reveals', () => {
    const asked = up(meal('a'), { incoming: meal('b') });
    expect(arrivalsOnLeave(up(meal('a')), asked)).toEqual([]);
    expect(arrivalsOnLeave(asked, up(meal('b')))).toEqual([{ eventId: 'a', tone: 'celebrate' }]);
  });
});

describe('Undo reverses it', () => {
  it('a card undone before it left never arrives, and its id is spent', () => {
    const undone = up(meal('a'), { removed: true });
    expect(arrivalsOnLeave(up(meal('a')), undone)).toEqual([]);
    expect(arrivalsOnLeave(undone, { ...undone, visible: false })).toEqual([]);
    expect(hasPlayed('a')).toBe(true);
  });
  it('a card superseded while its Undo is still writing never arrives', () => {
    const reversing = up(meal('a'), { undoing: 'a', incoming: meal('b') });
    expect(arrivalsOnLeave(reversing, up(meal('b')))).toEqual([]);
    expect(hasPlayed('a')).toBe(true);
  });
  it('an undone card superseded by the next log still never arrives; the next one is held', () => {
    const undone = up(meal('a'), { removed: true, incoming: meal('b') });
    expect(arrivalsOnLeave(undone, up(meal('b')))).toEqual([]);
    expect([...heldEventIds(up(meal('b')))]).toEqual(['b']);
  });
});

describe('tone: the card’s own predicate', () => {
  it('a symptom lands calm; a declined meal lands calm; an eaten meal celebrates', () => {
    expect(arrivalTone(named('v', 'calm'))).toBe('calm');
    expect(arrivalTone(meal('m', { intakeRating: 'refused' }))).toBe('calm');
    expect(arrivalTone(meal('m'))).toBe('celebrate');
  });
  it('an in-sheet beat carrying a vet-call line is calm whatever its tone', () => {
    const beat = { kind: 'sheetBeat', tone: 'celebrate', eventId: 's', occurredAt: '2026-12-14T12:05:00.000Z' } as MomentPayload;
    expect(arrivalTone(beat)).toBe('celebrate');
    expect(arrivalTone({ ...beat, floorLine: { tier: 'call' } } as unknown as MomentPayload)).toBe('calm');
  });
  it('a look is calm', () => {
    expect(arrivalTone({ kind: 'look', eventId: 'l' } as unknown as MomentPayload)).toBe('calm');
  });
});
