import { create } from 'zustand';
import type { MarkBox } from '../components/motion/openingMotion';
import { useCrashStore } from './crashStore';
import { OPENING_READ_MS, readOpeningMemory, writeOpeningMemory } from '../lib/opening';

// Where this launch's opening stands (CUL-3360). `components/motion/Opening.tsx` drives it;
// the root layout, the welcome screen and Home read it or report to it.
//
// ONCE PER PROCESS. `stage` only ever goes forward: a fresh start is a new process, so
// coming back from the background, signing out and trying again after a crash all find it
// `over`.

interface OpeningState {
  /** The phone's memory answered, failed, or took too long. The root renders after this. */
  read: boolean;
  enabled: boolean;
  wanted: boolean;
  lastLongDay: string | null | undefined;
  /** `covering`: the launch picture or the film is over the app. */
  stage: 'before' | 'covering' | 'over';
  /** The cold start kept a session it could not refresh: no answer yet, not signed out. */
  retained: boolean;
  /** The welcome screen is where this launch ends, so it may draw itself under the cover. */
  onWelcome: boolean;
  /** Where the welcome screen drew its mark. */
  mark: MarkBox | null;
  /** The pet whose photo is on Home, or is known to be missing. */
  photoFor: string | null;
  /** The pet whose Signal has answered on Home. */
  signalFor: string | null;
}

const FRESH: OpeningState = {
  read: false,
  enabled: false,
  wanted: true,
  lastLongDay: undefined,
  stage: 'before',
  retained: false,
  onWelcome: false,
  mark: null,
  photoFor: null,
  signalFor: null,
};

export const useOpeningStore = create<OpeningState>(() => ({ ...FRESH }));

let started = false;

/** The one read, started at module load beside Reduce Motion's. An answer after the wait is
 *  taken for the settings row only: the app is already on screen, so nothing covers it. */
export function startOpeningRead(): void {
  if (started) return;
  started = true;
  const giveUp = setTimeout(() => useOpeningStore.setState({ read: true, stage: 'over' }), OPENING_READ_MS);
  void readOpeningMemory().then((memory) => {
    clearTimeout(giveUp);
    useOpeningStore.setState((s) => ({
      ...memory,
      read: true,
      stage: s.stage === 'before' && memory.enabled ? 'covering' : 'over',
    }));
  });
}

/** The cover is gone for the life of this process, and with it what Home had reported. */
export function endOpening(): void {
  useOpeningStore.setState({ stage: 'over', mark: null, photoFor: null, signalFor: null });
}

// A crash is the end of it, even one before the cover was ever drawn: trying again is not a
// fresh start. Listened for here because the crash boundary may import nothing of the app's.
useCrashStore.subscribe((s) => {
  if (s.crashed) endOpening();
});

const whileCovering = (next: Partial<OpeningState>) => {
  if (useOpeningStore.getState().stage === 'covering') useOpeningStore.setState(next);
};

/** Whatever the stage: the session read does not wait for the phone's memory. */
export const noteSessionRetained = () => useOpeningStore.setState({ retained: true });
export const noteWelcomeMark = (mark: MarkBox) => whileCovering({ mark });
export const notePhotoSettled = (petId: string) => whileCovering({ photoFor: petId });
/** `urgent`: a safety finding is on the card. It never waits behind the opening for a photo,
 *  so that wait is over too. */
export const noteSignalAnswered = (petId: string, urgent = false) =>
  whileCovering(urgent ? { signalFor: petId, photoFor: petId } : { signalFor: petId });
export const showWelcome = () => whileCovering({ onWelcome: true });

/** A long one started: today's is spent, however it ends. */
export function noteLongPlayed(day: string): void {
  useOpeningStore.setState({ lastLongDay: day });
  void writeOpeningMemory('lastLongDay', day);
}

/** The account's own answer, kept for the next launch. */
export function rememberSwitch(enabled: boolean): void {
  if (useOpeningStore.getState().enabled === enabled) return;
  useOpeningStore.setState({ enabled });
  void writeOpeningMemory('enabled', enabled ? '1' : '0');
}

export function setOpeningWanted(wanted: boolean): void {
  useOpeningStore.setState({ wanted });
  void writeOpeningMemory('wanted', wanted ? '1' : '0');
}

export function __resetOpeningForTest(state: Partial<OpeningState> = {}): void {
  started = false;
  useOpeningStore.setState({ ...FRESH, ...state });
}
