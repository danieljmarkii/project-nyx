// CUL-3261, against the REAL card store: the Snackbar and the completion cards share one
// berth and the bar draws over the cards, so a named card's floor call line (spent at reveal,
// held for FLOOR_LINE_DWELL_MS) must never sit under an ordinary line. The card store binds
// itself to the bar at its own foot; this suite proves the binding is live, not only the rule.

jest.mock('../lib/supabase', () => ({ supabase: {} }));
const mockRecordShown = jest.fn(async () => undefined);
jest.mock('../lib/incidentTierShown', () => ({ recordShownTiers: (...a: unknown[]) => mockRecordShown(...(a as [])) }));

import { FLOOR_LINE_DWELL_MS, useMomentStore } from './momentStore';
import {
  resetSnackbarQueue,
  setSnackbarAssistive,
  SNACKBAR_ASSISTIVE_DWELL_MS,
  SNACKBAR_CARD_PAUSE_CEILING_MS,
  SNACKBAR_CARD_WAIT_CEILING_MS,
  SNACKBAR_QUEUE_GAP_MS,
  useSnackbarStore,
} from './snackbarStore';

const PET = 'pet-1';

function raiseCallCard(eventId: string, opts?: { delayMs?: number }): void {
  useMomentStore.getState().showNamed(
    {
      tone: 'calm',
      eventId,
      petId: PET,
      occurredAt: '2026-12-18T12:00:00.000Z',
      record: { kind: 'event', typeLabel: 'Vomit', confidence: 'witnessed', earliest: null, latest: null },
      floorLine: {
        eventId,
        vomitAt: '2026-12-18T12:00:00.000Z',
        tier: 'call_today',
        self: true,
        device: true,
        petId: PET,
        raised: [{ eventId, tier: 'call_today' }],
      },
    } as never,
    opts,
  );
}

const bar = () => useSnackbarStore.getState();
const card = () => useMomentStore.getState();

beforeEach(() => {
  jest.useFakeTimers();
  useMomentStore.getState().hide();
  resetSnackbarQueue();
  useSnackbarStore.getState().hide();
  useSnackbarStore.setState({ visible: false, payload: null });
  mockRecordShown.mockClear();
});
afterEach(() => {
  setSnackbarAssistive(false);
  jest.clearAllTimers();
  jest.useRealTimers();
});

it('a line already up steps aside the moment a call-line card rises, and is said again after it', () => {
  bar().show({ message: 'Removed Kibble from your library', actionLabel: 'Undo', onAction: jest.fn() });
  jest.advanceTimersByTime(2000);
  raiseCallCard('v1');
  expect(card().visible).toBe(true);
  // The call line is spent at reveal, so the bar is down in that same instant.
  expect(mockRecordShown).toHaveBeenCalledTimes(1);
  expect(bar().visible).toBe(false);
  // Through the whole call-line dwell, the bar never comes back over the card.
  for (let t = 500; t < FLOOR_LINE_DWELL_MS; t += 500) {
    jest.advanceTimersByTime(500);
    expect(card().visible).toBe(true);
    expect(bar().visible).toBe(false);
  }
  jest.advanceTimersByTime(500);
  expect(card().visible).toBe(false);
  jest.advanceTimersByTime(SNACKBAR_QUEUE_GAP_MS);
  expect(bar().visible).toBe(true);
  expect(bar().payload?.message).toBe('Removed Kibble from your library');
});

it('a line raised while a call-line card is up never draws over it, and is said once the card goes', () => {
  raiseCallCard('v1');
  bar().show({ message: 'Couldn’t set the reminder' });
  expect(bar().visible).toBe(false);
  jest.advanceTimersByTime(FLOOR_LINE_DWELL_MS - 1);
  expect(card().visible).toBe(true);
  expect(bar().visible).toBe(false);
  jest.advanceTimersByTime(1 + SNACKBAR_QUEUE_GAP_MS);
  expect(card().visible).toBe(false);
  expect(bar().visible).toBe(true);
  expect(bar().payload?.message).toBe('Couldn’t set the reminder');
});

it('a card on the picker path (revealed late) holds the berth from the moment it is incoming', () => {
  raiseCallCard('v1', { delayMs: 450 });
  expect(card().visible).toBe(false);
  bar().show({ message: 'held' });
  expect(bar().visible).toBe(false);
  jest.advanceTimersByTime(450);
  expect(card().visible).toBe(true);
  expect(bar().visible).toBe(false);
});

// CUL-3279: under assistive tech a card's Undo stays up the assistive dwell, re-armed from a
// release, so a touch held to the pause ceiling keeps the card up past today's 30 s wait.
it('under assistive tech, a line waits out a card held past today’s ceiling, and is said once the card goes', () => {
  setSnackbarAssistive(true);
  raiseCallCard('v1');
  bar().show({ message: 'Removed Kibble from your library', actionLabel: 'Undo', onAction: jest.fn() });
  expect(bar().visible).toBe(false);
  card().pauseDwell();
  // The pause ceiling force-resumes the dwell, which re-arms the assistive floor.
  jest.advanceTimersByTime(SNACKBAR_CARD_PAUSE_CEILING_MS);
  const cardLeavesAt = SNACKBAR_CARD_PAUSE_CEILING_MS + SNACKBAR_ASSISTIVE_DWELL_MS;
  expect(cardLeavesAt).toBeGreaterThan(SNACKBAR_CARD_WAIT_CEILING_MS);
  for (let t = SNACKBAR_CARD_PAUSE_CEILING_MS; t < cardLeavesAt - 500; t += 500) {
    jest.advanceTimersByTime(500);
    expect(card().visible).toBe(true);
    expect(bar().visible).toBe(false);
  }
  jest.advanceTimersByTime(500);
  expect(card().visible).toBe(false);
  jest.advanceTimersByTime(SNACKBAR_QUEUE_GAP_MS);
  expect(bar().visible).toBe(true);
  expect(bar().payload?.message).toBe('Removed Kibble from your library');
});

// The mirrored card numbers answer the card store's questions (C-34): pinned to its exports.
it('the wait is built from the card store’s own call-line dwell and pause ceiling', () => {
  // Today's wait: the call line's dwell after the pause ceiling, with 2 s of room.
  expect(SNACKBAR_CARD_WAIT_CEILING_MS).toBe(FLOOR_LINE_DWELL_MS + SNACKBAR_CARD_PAUSE_CEILING_MS + 2_000);
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { readFileSync } = require('fs') as typeof import('fs');
  const src = readFileSync(`${__dirname}/momentStore.ts`, 'utf8');
  expect(src).toMatch(new RegExp(`^const PAUSE_CEILING_MS = ${SNACKBAR_CARD_PAUSE_CEILING_MS};$`, 'm'));
});

// The berth is bound by the card store's own module, so it holds only if the app loads that
// module before a line can show: the root layout mounts the cards, and the cards import it.
it('the app root loads the card store, so the bar is bound to the cards from the start', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { readFileSync } = require('fs') as typeof import('fs');
  const read = (rel: string): string => readFileSync(`${__dirname}/../${rel}`, 'utf8');
  expect(read('app/_layout.tsx')).toMatch(/import \{ NamedCompletionCard \} from '\.\.\/components\/ui\/NamedCompletionCard';/);
  expect(read('components/ui/NamedCompletionCard.tsx')).toMatch(/from '\.\.\/\.\.\/store\/momentStore';/);
  expect(read('store/momentStore.ts')).toMatch(/^bindSnackbarBerth\(useMomentStore\);$/m);
});
