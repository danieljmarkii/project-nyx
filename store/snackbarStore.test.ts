import { create } from 'zustand';
import {
  bindCardHideClock,
  bindSnackbarBerth,
  type CardHideClock,
  cardWaitLeftMs,
  resetSnackbarQueue,
  setSnackbarAssistive,
  SNACKBAR_ASSISTIVE_CARD_WAIT_CEILING_MS,
  SNACKBAR_ASSISTIVE_DWELL_MS,
  SNACKBAR_CARD_PAUSE_CEILING_MS,
  SNACKBAR_CARD_WAIT_CEILING_MS,
  SNACKBAR_QUEUE_GAP_MS,
  snackbarEpoch,
  useSnackbarStore,
} from './snackbarStore';

// A stand-in for the card store's berth: the two fields the bar reads, nothing else. The real
// card store is driven in snackbarStore.cardBerth.test.ts.
const cards = create<{ visible: boolean; incoming: unknown; payload: unknown }>(() => ({
  visible: false,
  incoming: null,
  payload: null,
}));
bindSnackbarBerth(cards);
const raiseCard = (eventId: string = 'e1'): void => cards.setState({ visible: true, payload: { eventId } });
const dropCard = (): void => cards.setState({ visible: false, incoming: null });

// The store owns real timer logic (delayed reveal, auto-hide, runAction
// sequencing), so it gets a fake-timer test rather than a `tests: N/A` exemption.

function reset() {
  cards.setState({ visible: false, incoming: null, payload: null });
  resetSnackbarQueue();
  useSnackbarStore.getState().hide();
  useSnackbarStore.setState({ visible: false, payload: null });
}

describe('snackbarStore', () => {
  beforeEach(() => { jest.useFakeTimers(); reset(); });
  afterEach(() => { jest.clearAllTimers(); jest.useRealTimers(); });

  it('reveals immediately (no delay) and auto-hides after the duration, preserving the payload through the fade', () => {
    useSnackbarStore.getState().show({ message: 'Removed X from your library' }, { durationMs: 5000 });
    expect(useSnackbarStore.getState().visible).toBe(true);
    expect(useSnackbarStore.getState().payload?.message).toBe('Removed X from your library');

    jest.advanceTimersByTime(4999);
    expect(useSnackbarStore.getState().visible).toBe(true);
    jest.advanceTimersByTime(1);
    expect(useSnackbarStore.getState().visible).toBe(false);
    // Payload stays mounted through the dismiss fade (component keeps rendering it).
    expect(useSnackbarStore.getState().payload?.message).toBe('Removed X from your library');
  });

  it('honors delayMs — stays hidden until the delay elapses, then reveals', () => {
    useSnackbarStore.getState().show({ message: 'later' }, { delayMs: 300 });
    expect(useSnackbarStore.getState().visible).toBe(false);
    jest.advanceTimersByTime(299);
    expect(useSnackbarStore.getState().visible).toBe(false);
    jest.advanceTimersByTime(1);
    expect(useSnackbarStore.getState().visible).toBe(true);
  });

  it('runAction dismisses first, then fires the action (so an action that re-arms the snackbar wins)', () => {
    const onAction = jest.fn();
    useSnackbarStore.getState().show({ message: 'Undo me', actionLabel: 'Undo', onAction });
    useSnackbarStore.getState().runAction();
    expect(useSnackbarStore.getState().visible).toBe(false);
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it('runAction is a no-op with no action set', () => {
    useSnackbarStore.getState().show({ message: 'no action' });
    expect(() => useSnackbarStore.getState().runAction()).not.toThrow();
    expect(useSnackbarStore.getState().visible).toBe(false);
  });

  it('a rapid second show cancels the prior auto-hide timer (no cross-race dismiss)', () => {
    useSnackbarStore.getState().show({ message: 'first' }, { durationMs: 5000 });
    jest.advanceTimersByTime(4000);
    useSnackbarStore.getState().show({ message: 'second' }, { durationMs: 5000 });
    // The first timer would have fired at +1000 from here; it must not.
    jest.advanceTimersByTime(1001);
    expect(useSnackbarStore.getState().visible).toBe(true);
    expect(useSnackbarStore.getState().payload?.message).toBe('second');
    // The second's own timer still fires.
    jest.advanceTimersByTime(4000);
    expect(useSnackbarStore.getState().visible).toBe(false);
  });

  // CUL-3257: a line that lands late must never cancel an unrelated line.
  describe('a polite line', () => {
    const msg = () => useSnackbarStore.getState().payload?.message;

    it('reveals at once on a free bar', () => {
      useSnackbarStore.getState().show({ message: 'late' }, { polite: true });
      expect(useSnackbarStore.getState().visible).toBe(true);
      expect(msg()).toBe('late');
    });

    it('never replaces a line that is showing: it waits for it to hide, then reveals', () => {
      useSnackbarStore.getState().show({ message: 'reminders failed' }, { durationMs: 5000 });
      jest.advanceTimersByTime(1000);
      useSnackbarStore.getState().show({ message: 'late' }, { polite: true });
      expect(msg()).toBe('reminders failed');
      // The first line keeps its whole dwell.
      jest.advanceTimersByTime(3999);
      expect(useSnackbarStore.getState().visible).toBe(true);
      expect(msg()).toBe('reminders failed');
      jest.advanceTimersByTime(1);
      expect(useSnackbarStore.getState().visible).toBe(false);
      jest.advanceTimersByTime(SNACKBAR_QUEUE_GAP_MS);
      expect(useSnackbarStore.getState().visible).toBe(true);
      expect(msg()).toBe('late');
    });

    it('never cancels a line still waiting to reveal', () => {
      useSnackbarStore.getState().show({ message: 'reminders failed' }, { delayMs: 300 });
      useSnackbarStore.getState().show({ message: 'late' }, { polite: true });
      expect(useSnackbarStore.getState().visible).toBe(false);
      jest.advanceTimersByTime(300);
      expect(msg()).toBe('reminders failed');
      jest.advanceTimersByTime(5000 + SNACKBAR_QUEUE_GAP_MS);
      expect(msg()).toBe('late');
    });

    it('a polite delay waits, then yields to whatever is up by then', () => {
      useSnackbarStore.getState().show({ message: 'late' }, { polite: true, delayMs: 1000 });
      jest.advanceTimersByTime(500);
      useSnackbarStore.getState().show({ message: 'other' });
      jest.advanceTimersByTime(500);
      expect(msg()).toBe('other');
      jest.advanceTimersByTime(4500 + SNACKBAR_QUEUE_GAP_MS);
      expect(msg()).toBe('late');
    });

    it('a hide empties the queue: nothing that waited follows it (the sign-out teardown)', () => {
      useSnackbarStore.getState().show({ message: 'first' });
      useSnackbarStore.getState().show({ message: 'late' }, { polite: true });
      useSnackbarStore.getState().hide();
      jest.advanceTimersByTime(SNACKBAR_QUEUE_GAP_MS * 3);
      expect(useSnackbarStore.getState().visible).toBe(false);
    });

    it('a line raised before a hide is dropped when it comes due; one raised after shows', () => {
      const before = snackbarEpoch();
      useSnackbarStore.getState().hide();
      useSnackbarStore.getState().show({ message: 'old account' }, { polite: true, epoch: before });
      expect(useSnackbarStore.getState().visible).toBe(false);
      useSnackbarStore.getState().show({ message: 'now' }, { polite: true, epoch: snackbarEpoch() });
      expect(msg()).toBe('now');
    });

    it('a dismissed line (its Undo run) hands the bar to the queue', () => {
      useSnackbarStore.getState().show({ message: 'first', actionLabel: 'Undo', onAction: () => undefined });
      useSnackbarStore.getState().show({ message: 'late' }, { polite: true });
      useSnackbarStore.getState().runAction();
      jest.advanceTimersByTime(SNACKBAR_QUEUE_GAP_MS);
      expect(msg()).toBe('late');
    });

    it('the same words already up or queued are not said twice', () => {
      useSnackbarStore.getState().show({ message: 'first' });
      useSnackbarStore.getState().show({ message: 'late' }, { polite: true });
      useSnackbarStore.getState().show({ message: 'late' }, { polite: true });
      jest.advanceTimersByTime(5000 + SNACKBAR_QUEUE_GAP_MS);
      expect(msg()).toBe('late');
      useSnackbarStore.getState().show({ message: 'late' }, { polite: true });
      jest.advanceTimersByTime(5000);
      expect(useSnackbarStore.getState().visible).toBe(false);
      jest.advanceTimersByTime(SNACKBAR_QUEUE_GAP_MS * 3);
      expect(useSnackbarStore.getState().visible).toBe(false);
    });

    it('the reset drops a polite line still in its delay', () => {
      useSnackbarStore.getState().show({ message: 'late' }, { polite: true, delayMs: 1000 });
      resetSnackbarQueue();
      jest.advanceTimersByTime(2000);
      expect(useSnackbarStore.getState().visible).toBe(false);
    });

    it('a line that yields waits in the queue while its predicate holds, then reveals', () => {
      let card = true;
      useSnackbarStore.getState().show({ message: 'late' }, { polite: true, yieldWhile: () => card });
      jest.advanceTimersByTime(SNACKBAR_QUEUE_GAP_MS * 5);
      expect(useSnackbarStore.getState().visible).toBe(false);
      card = false;
      jest.advanceTimersByTime(SNACKBAR_QUEUE_GAP_MS);
      expect(msg()).toBe('late');
    });

    it('withdraw takes down only the line it names', () => {
      const mine = { message: 'mine' };
      useSnackbarStore.getState().show({ message: 'other' });
      expect(useSnackbarStore.getState().withdraw(mine)).toBe(false);
      expect(msg()).toBe('other');
      useSnackbarStore.getState().hide();
      useSnackbarStore.getState().show(mine, { polite: true });
      expect(useSnackbarStore.getState().withdraw(mine)).toBe(true);
      expect(useSnackbarStore.getState().visible).toBe(false);
    });

    it('an ordinary show still replaces as before', () => {
      useSnackbarStore.getState().show({ message: 'late' }, { polite: true });
      useSnackbarStore.getState().show({ message: 'other' });
      expect(msg()).toBe('other');
    });
  });

  // CUL-3261: the completion cards share the bar's berth and the bar draws over them, so a
  // card's floor call line under a line would be spent unseen.
  describe('an ordinary line yields its berth to a completion card', () => {
    const msg = () => useSnackbarStore.getState().payload?.message;
    const up = () => useSnackbarStore.getState().visible;

    it('a line already up steps aside when a card rises, and returns after it with its full dwell', () => {
      const onAction = jest.fn();
      const first = { message: 'Removed Kibble from your library', actionLabel: 'Undo', onAction };
      const shownBefore = useSnackbarStore.getState().shown;
      useSnackbarStore.getState().show(first);
      jest.advanceTimersByTime(3000);
      raiseCard();
      expect(up()).toBe(false);
      // The card holds the berth well past the line's own dwell; the line never comes back over it.
      jest.advanceTimersByTime(9000);
      expect(up()).toBe(false);
      dropCard();
      expect(up()).toBe(false);
      jest.advanceTimersByTime(SNACKBAR_QUEUE_GAP_MS);
      expect(up()).toBe(true);
      expect(msg()).toBe('Removed Kibble from your library');
      // The same line, so its caller can still find it, revealed again, so it is spoken again.
      expect(useSnackbarStore.getState().payload).toBe(first);
      expect(useSnackbarStore.getState().shown).toBe(shownBefore + 2);
      // The whole dwell, not the 2 s left when the card rose.
      jest.advanceTimersByTime(4999);
      expect(up()).toBe(true);
      useSnackbarStore.getState().runAction();
      expect(onAction).toHaveBeenCalledTimes(1);
    });

    it('a line raised while a card is up waits it out, then is said', () => {
      raiseCard();
      useSnackbarStore.getState().show({ message: 'Couldn’t set the reminder' });
      expect(up()).toBe(false);
      jest.advanceTimersByTime(8000);
      expect(up()).toBe(false);
      dropCard();
      jest.advanceTimersByTime(SNACKBAR_QUEUE_GAP_MS);
      expect(msg()).toBe('Couldn’t set the reminder');
      jest.advanceTimersByTime(4999);
      expect(up()).toBe(true);
      jest.advanceTimersByTime(1);
      expect(up()).toBe(false);
    });

    it('a card about to reveal (the picker gap) holds the berth as one that is up', () => {
      cards.setState({ incoming: { kind: 'named' } });
      useSnackbarStore.getState().show({ message: 'held' });
      expect(up()).toBe(false);
      dropCard();
      jest.advanceTimersByTime(SNACKBAR_QUEUE_GAP_MS);
      expect(msg()).toBe('held');
    });

    it('a delayed line whose moment lands inside a card waits the card out', () => {
      useSnackbarStore.getState().show({ message: 'later' }, { delayMs: 300 });
      raiseCard();
      jest.advanceTimersByTime(300);
      expect(up()).toBe(false);
      dropCard();
      jest.advanceTimersByTime(SNACKBAR_QUEUE_GAP_MS);
      expect(msg()).toBe('later');
    });

    it('a second line raised during the card replaces the held one, as an ordinary show replaces', () => {
      useSnackbarStore.getState().show({ message: 'first' });
      raiseCard();
      useSnackbarStore.getState().show({ message: 'second' });
      dropCard();
      jest.advanceTimersByTime(SNACKBAR_QUEUE_GAP_MS);
      expect(msg()).toBe('second');
      jest.advanceTimersByTime(5000 + SNACKBAR_QUEUE_GAP_MS * 3);
      expect(up()).toBe(false);
      expect(msg()).toBe('second');
    });

    it('a held line goes before a polite line that queued behind it', () => {
      raiseCard();
      useSnackbarStore.getState().show({ message: 'ordinary' });
      useSnackbarStore.getState().show({ message: 'polite' }, { polite: true });
      expect(up()).toBe(false);
      dropCard();
      jest.advanceTimersByTime(SNACKBAR_QUEUE_GAP_MS);
      expect(msg()).toBe('ordinary');
      jest.advanceTimersByTime(5000 + SNACKBAR_QUEUE_GAP_MS);
      expect(msg()).toBe('polite');
    });

    it('a card stuck up is waited on only to the ceiling, then the line is said over it', () => {
      raiseCard();
      useSnackbarStore.getState().show({ message: 'Undo me', actionLabel: 'Undo', onAction: jest.fn() });
      jest.advanceTimersByTime(SNACKBAR_CARD_WAIT_CEILING_MS - 1);
      expect(up()).toBe(false);
      jest.advanceTimersByTime(1 + SNACKBAR_QUEUE_GAP_MS);
      expect(msg()).toBe('Undo me');
      expect(up()).toBe(true);
      // It has waited its card out: the stuck card's next change does not take it down again.
      cards.setState({ visible: true, payload: { eventId: 'e1' } });
      expect(up()).toBe(true);
    });

    // Adversarial pass 1, B1: the ceiling is the card's, not the line's.
    it('a second card restarts the wait: a held line never goes over a fresh card at the first card’s ceiling', () => {
      raiseCard('a');
      useSnackbarStore.getState().show({ message: 'Undo me', actionLabel: 'Undo', onAction: jest.fn() });
      jest.advanceTimersByTime(23_000);
      // A second log's card takes the berth (the first was paused by a touch).
      cards.setState({ visible: true, payload: { eventId: 'b' } });
      // Past the FIRST card's ceiling (the repro's t = 30.5 s), the line is still held for b.
      for (let t = 23_000; t < 23_000 + SNACKBAR_CARD_WAIT_CEILING_MS - 500; t += 500) {
        jest.advanceTimersByTime(500);
        expect(up()).toBe(false);
      }
      jest.advanceTimersByTime(499);
      expect(up()).toBe(false);
      jest.advanceTimersByTime(1 + SNACKBAR_QUEUE_GAP_MS);
      expect(msg()).toBe('Undo me');
    });

    it('a patch to the same card does not restart the wait', () => {
      raiseCard('a');
      useSnackbarStore.getState().show({ message: 'Undo me', actionLabel: 'Undo', onAction: jest.fn() });
      jest.advanceTimersByTime(20_000);
      cards.setState({ visible: true, payload: { eventId: 'a', floorLine: {} } });
      jest.advanceTimersByTime(SNACKBAR_CARD_WAIT_CEILING_MS - 20_000 + SNACKBAR_QUEUE_GAP_MS);
      expect(msg()).toBe('Undo me');
    });

    it('a line said over a stuck card still steps aside for a fresh card', () => {
      raiseCard('stuck');
      useSnackbarStore.getState().show({ message: 'Undo me', actionLabel: 'Undo', onAction: jest.fn() });
      jest.advanceTimersByTime(SNACKBAR_CARD_WAIT_CEILING_MS + SNACKBAR_QUEUE_GAP_MS);
      expect(up()).toBe(true);
      cards.setState({ visible: true, payload: { eventId: 'fresh' } });
      expect(up()).toBe(false);
      dropCard();
      jest.advanceTimersByTime(SNACKBAR_QUEUE_GAP_MS);
      expect(msg()).toBe('Undo me');
      expect(up()).toBe(true);
    });

    // Adversarial pass 2, B1: a polite line with no watcher of its own (Log it now past its
    // card ceiling) is said over the stuck card and still steps aside for a fresh one.
    it('a polite line said over a stuck card steps aside for a fresh card, and returns after it', () => {
      raiseCard('stuck');
      useSnackbarStore.getState().show({ message: 'Added.' }, { polite: true });
      expect(msg()).toBe('Added.');
      cards.setState({ visible: true, payload: { eventId: 'stuck', floorLine: null } });
      expect(up()).toBe(true);
      cards.setState({ visible: true, payload: { eventId: 'fresh', floorLine: { tier: 'call_today' } } });
      expect(up()).toBe(false);
      dropCard();
      jest.advanceTimersByTime(SNACKBAR_QUEUE_GAP_MS);
      expect(msg()).toBe('Added.');
      expect(up()).toBe(true);
    });

    const sayOverStuck = (): void => {
      raiseCard('a');
      useSnackbarStore.getState().show({ message: 'Undo me', actionLabel: 'Undo', onAction: jest.fn() });
      jest.advanceTimersByTime(SNACKBAR_CARD_WAIT_CEILING_MS + SNACKBAR_QUEUE_GAP_MS);
      expect(up()).toBe(true);
    };

    // Adversarial pass 2, B2: a call line landing late on the stuck card makes it a new card.
    it('a line said over a stuck card steps aside when that card gains a call line', () => {
      sayOverStuck();
      cards.setState({ visible: true, payload: { eventId: 'a', floorLine: { tier: 'call_now' } } });
      expect(up()).toBe(false);
    });

    // Adversarial pass 2, B3: a clear berth forgets the stuck card.
    it('a line said over a stuck card steps aside when that card is shown again after leaving', () => {
      sayOverStuck();
      dropCard();
      expect(up()).toBe(true);
      // The same record and the same tier: only the cleared berth tells it from the stuck card.
      cards.setState({ incoming: { eventId: 'a' } });
      expect(up()).toBe(false);
    });

    it('a held line waits afresh for the same record shown again inside the gap', () => {
      raiseCard('a');
      useSnackbarStore.getState().show({ message: 'Undo me', actionLabel: 'Undo', onAction: jest.fn() });
      jest.advanceTimersByTime(29_000);
      dropCard();
      raiseCard('a');
      for (let t = 0; t < SNACKBAR_CARD_WAIT_CEILING_MS - 500; t += 500) {
        jest.advanceTimersByTime(500);
        expect(up()).toBe(false);
      }
    });

    // Adversarial pass 1, B2: a delayed show has already replaced the line up.
    it('a card rising in a delayed show’s delay keeps the newer line, never the one it replaced', () => {
      useSnackbarStore.getState().show({ message: 'older' });
      useSnackbarStore.getState().show({ message: 'newer' }, { delayMs: 300 });
      raiseCard();
      expect(up()).toBe(false);
      jest.advanceTimersByTime(300);
      expect(up()).toBe(false);
      dropCard();
      jest.advanceTimersByTime(SNACKBAR_QUEUE_GAP_MS);
      expect(msg()).toBe('newer');
      jest.advanceTimersByTime(5000 + SNACKBAR_QUEUE_GAP_MS * 3);
      expect(msg()).toBe('newer');
      expect(up()).toBe(false);
    });

    it('forgetHeld drops only its own held line, which then never returns', () => {
      const mine = { message: 'mine', actionLabel: 'Undo', onAction: jest.fn() };
      raiseCard();
      useSnackbarStore.getState().show(mine);
      expect(useSnackbarStore.getState().forgetHeld({ message: 'mine' })).toBe(false);
      expect(useSnackbarStore.getState().forgetHeld(mine)).toBe(true);
      dropCard();
      jest.advanceTimersByTime(SNACKBAR_CARD_WAIT_CEILING_MS);
      expect(up()).toBe(false);
    });

    it('a polite line with the words of a held line is not said twice', () => {
      const before = useSnackbarStore.getState().shown;
      raiseCard();
      useSnackbarStore.getState().show({ message: 'Link copied' });
      useSnackbarStore.getState().show({ message: 'Link copied' }, { polite: true });
      dropCard();
      jest.advanceTimersByTime(SNACKBAR_QUEUE_GAP_MS + 5000 + SNACKBAR_QUEUE_GAP_MS * 3);
      expect(up()).toBe(false);
      expect(useSnackbarStore.getState().shown).toBe(before + 1);
    });

    it('a sign-out drops a line held for a card', () => {
      raiseCard();
      useSnackbarStore.getState().show({ message: 'the last account' });
      useSnackbarStore.getState().hide();
      dropCard();
      jest.advanceTimersByTime(SNACKBAR_CARD_WAIT_CEILING_MS + SNACKBAR_QUEUE_GAP_MS);
      expect(up()).toBe(false);
    });

    it('a polite line that brought its own yield is its caller’s to move', () => {
      const mine = { message: 'Added.' };
      useSnackbarStore.getState().show(mine, { polite: true, yieldWhile: () => cards.getState().visible });
      expect(msg()).toBe('Added.');
      raiseCard();
      // The store leaves it; lib/logItNow.ts withdraws it and says it again after the card.
      expect(up()).toBe(true);
      expect(useSnackbarStore.getState().withdraw(mine)).toBe(true);
    });

    it('no card, no change: an ordinary line reveals at once', () => {
      useSnackbarStore.getState().show({ message: 'now' });
      expect(msg()).toBe('now');
      expect(up()).toBe(true);
    });
  });

  // CUL-3215: an action line under assistive tech dwells long enough to be heard and reached.
  describe('an action line under assistive tech', () => {
    const undo = () => ({ message: 'Removed from your library', actionLabel: 'Undo', onAction: jest.fn() });
    afterEach(() => setSnackbarAssistive(false));

    it('with assistive tech OFF, an Undo line hides at exactly the 5 s it always has', () => {
      useSnackbarStore.getState().show(undo());
      jest.advanceTimersByTime(4999);
      expect(useSnackbarStore.getState().visible).toBe(true);
      jest.advanceTimersByTime(1);
      expect(useSnackbarStore.getState().visible).toBe(false);
    });

    it('with assistive tech OFF, a caller\'s own duration is kept exactly', () => {
      useSnackbarStore.getState().show(undo(), { durationMs: 2000 });
      jest.advanceTimersByTime(2000);
      expect(useSnackbarStore.getState().visible).toBe(false);
    });

    it('with assistive tech ON, an Undo line stays up for the assistive dwell, then hides', () => {
      setSnackbarAssistive(true);
      useSnackbarStore.getState().show(undo());
      jest.advanceTimersByTime(SNACKBAR_ASSISTIVE_DWELL_MS - 1);
      expect(useSnackbarStore.getState().visible).toBe(true);
      jest.advanceTimersByTime(1);
      expect(useSnackbarStore.getState().visible).toBe(false);
    });

    it('with assistive tech ON, a short caller duration is lifted to the assistive dwell', () => {
      setSnackbarAssistive(true);
      useSnackbarStore.getState().show(undo(), { durationMs: 2000 });
      jest.advanceTimersByTime(SNACKBAR_ASSISTIVE_DWELL_MS - 1);
      expect(useSnackbarStore.getState().visible).toBe(true);
    });

    it('with assistive tech ON, a line with no action keeps its own 5 s', () => {
      setSnackbarAssistive(true);
      useSnackbarStore.getState().show({ message: 'Copied' });
      jest.advanceTimersByTime(5000);
      expect(useSnackbarStore.getState().visible).toBe(false);
    });

    it('assistive tech coming on under an Undo line already up restarts its dwell at the assistive length, without a new reveal', () => {
      useSnackbarStore.getState().show(undo());
      const shown = useSnackbarStore.getState().shown;
      jest.advanceTimersByTime(4000);
      setSnackbarAssistive(true);
      jest.advanceTimersByTime(SNACKBAR_ASSISTIVE_DWELL_MS - 1);
      expect(useSnackbarStore.getState().visible).toBe(true);
      expect(useSnackbarStore.getState().shown).toBe(shown);
      jest.advanceTimersByTime(1);
      expect(useSnackbarStore.getState().visible).toBe(false);
    });

    it('a delayed Undo line revealed under assistive tech gets the assistive dwell from its reveal', () => {
      setSnackbarAssistive(true);
      useSnackbarStore.getState().show(undo(), { delayMs: 400 });
      jest.advanceTimersByTime(400);
      expect(useSnackbarStore.getState().visible).toBe(true);
      jest.advanceTimersByTime(SNACKBAR_ASSISTIVE_DWELL_MS - 1);
      expect(useSnackbarStore.getState().visible).toBe(true);
      jest.advanceTimersByTime(1);
      expect(useSnackbarStore.getState().visible).toBe(false);
    });

    it('under assistive tech an Undo line still yields to a completion card, and returns with the full assistive dwell', () => {
      setSnackbarAssistive(true);
      const line = undo();
      useSnackbarStore.getState().show(line);
      jest.advanceTimersByTime(10_000);
      raiseCard();
      expect(useSnackbarStore.getState().visible).toBe(false);
      dropCard();
      jest.advanceTimersByTime(SNACKBAR_QUEUE_GAP_MS);
      expect(useSnackbarStore.getState().visible).toBe(true);
      expect(useSnackbarStore.getState().payload).toBe(line);
      jest.advanceTimersByTime(SNACKBAR_ASSISTIVE_DWELL_MS - 1);
      expect(useSnackbarStore.getState().visible).toBe(true);
      jest.advanceTimersByTime(1);
      expect(useSnackbarStore.getState().visible).toBe(false);
    });

    // CUL-3279: a card's Undo stays up the assistive dwell after a pause, so a line waits that long.
    it('the two card waits: 30 s exactly with assistive tech off, the assistive dwell after the pause ceiling with it on', () => {
      expect(SNACKBAR_CARD_WAIT_CEILING_MS).toBe(30_000);
      expect(SNACKBAR_ASSISTIVE_CARD_WAIT_CEILING_MS).toBe(52_000);
      expect(SNACKBAR_ASSISTIVE_CARD_WAIT_CEILING_MS)
        .toBeGreaterThanOrEqual(SNACKBAR_ASSISTIVE_DWELL_MS + SNACKBAR_CARD_PAUSE_CEILING_MS);
    });

    // CUL-3286: the wait follows the card's own hide clock. The stand-in card's clock is set by
    // hand, so a card whose deadline never fires can be pinned exactly.
    describe('the card’s own clock', () => {
      let clock: CardHideClock = { armedAt: null, hideAt: null, paused: false };
      beforeEach(() => {
        clock = { armedAt: null, hideAt: null, paused: false };
        bindCardHideClock(() => clock);
      });
      afterEach(() => bindCardHideClock(() => ({ armedAt: null, hideAt: null, paused: false })));

      const armCard = (dwellMs: number): void => {
        clock = { armedAt: Date.now(), hideAt: Date.now() + dwellMs, paused: false };
      };

      it.each([
        ['off', false, 8_000, SNACKBAR_CARD_WAIT_CEILING_MS],
        ['on', true, SNACKBAR_ASSISTIVE_DWELL_MS, SNACKBAR_ASSISTIVE_CARD_WAIT_CEILING_MS],
      ])('assistive %s: a card re-armed late and then stuck is waited on to the ceiling from its last re-arm, never further', (_l, on, dwellMs, ceilingMs) => {
        setSnackbarAssistive(on);
        raiseCard();
        armCard(dwellMs);
        useSnackbarStore.getState().show(undo());
        // A touch at the end of the dwell, held to the pause ceiling, re-arms the card.
        jest.advanceTimersByTime(dwellMs - 100);
        clock = { ...clock, hideAt: null, paused: true };
        jest.advanceTimersByTime(SNACKBAR_CARD_PAUSE_CEILING_MS);
        armCard(dwellMs);
        const rearmedAt = Date.now();
        // Its deadline never fires: the card is stuck from here.
        jest.advanceTimersByTime(rearmedAt + ceilingMs - Date.now() - 1);
        expect(useSnackbarStore.getState().visible).toBe(false);
        jest.advanceTimersByTime(1 + SNACKBAR_QUEUE_GAP_MS);
        expect(useSnackbarStore.getState().visible).toBe(true);
      });

      it('with no touch, a card that armed and stuck is waited on to exactly today’s ceiling', () => {
        raiseCard();
        armCard(8_000);
        useSnackbarStore.getState().show(undo());
        // A code reschedule (a trial flag) after the line was held changes nothing: the card's
        // hide has come due long before the ceiling.
        jest.advanceTimersByTime(1_000);
        armCard(7_000);
        jest.advanceTimersByTime(SNACKBAR_CARD_WAIT_CEILING_MS - 1_001);
        expect(useSnackbarStore.getState().visible).toBe(false);
        jest.advanceTimersByTime(1 + SNACKBAR_QUEUE_GAP_MS);
        expect(useSnackbarStore.getState().visible).toBe(true);
      });

      it('the one answer: live means paused or not yet due, and the wait runs from the last re-arm', () => {
        const C = 30_000;
        expect(cardWaitLeftMs({ armedAt: 0, hideAt: 8_000, paused: false }, C, 30_000)).toBe(0);
        expect(cardWaitLeftMs({ armedAt: 27_900, hideAt: 35_900, paused: false }, C, 30_000)).toBe(27_900);
        expect(cardWaitLeftMs({ armedAt: 10_000, hideAt: null, paused: true }, C, 30_000)).toBe(10_000);
        expect(cardWaitLeftMs({ armedAt: 10_000, hideAt: null, paused: true }, C, 41_000)).toBe(0);
        expect(cardWaitLeftMs({ armedAt: null, hideAt: null, paused: false }, C, 30_000)).toBe(0);
        expect(cardWaitLeftMs({ armedAt: 0, hideAt: 30_000, paused: false }, C, 30_000)).toBe(0);
        // Never before the card's own hide (assistive tech off mid-wait, a 30 s dwell armed late).
        expect(cardWaitLeftMs({ armedAt: 10_000, hideAt: 50_000, paused: false }, C, 45_000)).toBe(5_000);
      });

      it('assistive tech going off mid-wait never lets the line go over a card still counting its longer dwell', () => {
        setSnackbarAssistive(true);
        raiseCard();
        useSnackbarStore.getState().show(undo());
        // A release 25 s in re-arms the assistive 30 s: the card is up until 55 s.
        jest.advanceTimersByTime(25_000);
        armCard(SNACKBAR_ASSISTIVE_DWELL_MS);
        setSnackbarAssistive(false);
        for (let t = 25_000; t < 55_000 - 500; t += 500) {
          jest.advanceTimersByTime(500);
          expect(useSnackbarStore.getState().visible).toBe(false);
        }
        jest.advanceTimersByTime(500);
        dropCard();
        jest.advanceTimersByTime(SNACKBAR_QUEUE_GAP_MS);
        expect(useSnackbarStore.getState().visible).toBe(true);
      });
    });

    it('with assistive tech OFF, a line waits on a stuck card to exactly today\'s ceiling', () => {
      raiseCard();
      useSnackbarStore.getState().show(undo());
      jest.advanceTimersByTime(SNACKBAR_CARD_WAIT_CEILING_MS - 1);
      expect(useSnackbarStore.getState().visible).toBe(false);
      jest.advanceTimersByTime(1 + SNACKBAR_QUEUE_GAP_MS);
      expect(useSnackbarStore.getState().visible).toBe(true);
    });

    it('with assistive tech ON, a line keeps waiting on a card held past today\'s ceiling, to the assistive one', () => {
      setSnackbarAssistive(true);
      raiseCard();
      useSnackbarStore.getState().show(undo());
      for (let t = 0; t < SNACKBAR_ASSISTIVE_CARD_WAIT_CEILING_MS - 500; t += 500) {
        jest.advanceTimersByTime(500);
        expect(useSnackbarStore.getState().visible).toBe(false);
      }
      jest.advanceTimersByTime(499);
      expect(useSnackbarStore.getState().visible).toBe(false);
      jest.advanceTimersByTime(1 + SNACKBAR_QUEUE_GAP_MS);
      expect(useSnackbarStore.getState().visible).toBe(true);
    });

    it('assistive tech coming on mid-wait stretches the wait to the assistive ceiling, counted from its start', () => {
      raiseCard();
      useSnackbarStore.getState().show(undo());
      jest.advanceTimersByTime(10_000);
      setSnackbarAssistive(true);
      jest.advanceTimersByTime(SNACKBAR_ASSISTIVE_CARD_WAIT_CEILING_MS - 10_000 - 1);
      expect(useSnackbarStore.getState().visible).toBe(false);
      jest.advanceTimersByTime(1 + SNACKBAR_QUEUE_GAP_MS);
      expect(useSnackbarStore.getState().visible).toBe(true);
    });

    it('assistive tech going off mid-wait shortens nothing', () => {
      setSnackbarAssistive(true);
      raiseCard();
      useSnackbarStore.getState().show(undo());
      jest.advanceTimersByTime(10_000);
      setSnackbarAssistive(false);
      jest.advanceTimersByTime(SNACKBAR_ASSISTIVE_CARD_WAIT_CEILING_MS - 10_000 - 1);
      expect(useSnackbarStore.getState().visible).toBe(false);
      jest.advanceTimersByTime(1 + SNACKBAR_QUEUE_GAP_MS);
      expect(useSnackbarStore.getState().visible).toBe(true);
    });

    it('under assistive tech a caller can still withdraw its own Undo line', () => {
      setSnackbarAssistive(true);
      const line = undo();
      useSnackbarStore.getState().show(line);
      expect(useSnackbarStore.getState().withdraw(line)).toBe(true);
      expect(useSnackbarStore.getState().visible).toBe(false);
    });
  });
});
