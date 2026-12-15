// §11 client-matrix rows 5/6/7 for the vomit read (T2-4) — the safety-critical
// render branches. A render-order regression here is exactly the class the pure
// decode tests can't catch, so the clinical invariant is pinned as a component test:
//   • capped (no flags) → the calm §7.3 cap state: no retry, no reassurance (row 5)
//   • read_disabled (no flags) → the consent frames (CUL-1835): the ask, the off state, Read this photo
//   • a fired contextual flag → the server writes a normal `completed` escalation,
//     so the client renders "Worth a call" even though the incident was capped/off
//     (rows 6/7 — never-reassure survives the cap by construction)

// A `mock`-prefixed holder the hoisted supabase mock closes over; each test sets it.
let mockRow: Record<string, unknown> | null = null;
// CUL-1835: the owner's AI consent as the record renders it, stubbed at the READ (C-34): the
// frame decisions are the real ones. A yes unless a test says otherwise, so every older test
// reads as it always has.
let mockConsent: import('../../lib/recordConsent').RecordConsent = 'granted';
jest.mock('../../hooks/useRecordConsent', () => ({ useRecordConsent: () => mockConsent }));
const mockSaveAiConsent = jest.fn(async (_u: string, granted: boolean, _s: string) => ({
  status: 'saved' as const,
  row: { granted, copyVersion: '2026-10-12', source: 'backstop', decidedAt: '2026-10-12T10:00:00Z' },
}));
jest.mock('../../store/aiConsentStore', () => ({
  ...jest.requireActual('../../store/aiConsentStore'),
  saveAiConsent: (u: string, g: boolean, s: string) => mockSaveAiConsent(u, g, s),
}));
afterEach(() => {
  mockConsent = 'granted';
  // The consent tests open read watches; later suites count watches from zero.
  (jest.requireMock('../../lib/analysis') as { watchAnalysisRow: jest.Mock }).watchAnalysisRow.mockClear();
});
// Set to make a Hide / Show write fail, and to hold it until the test lets it answer
// (CUL-827's R7 case: the write must fail AFTER a re-run's restore has landed).
let mockUpdateError: { message: string } | null = null;
let mockUpdateGate: Promise<void> | null = null;
// CUL-1510: the record around the vomit, as the floor's words read it. Null (the read has
// not answered) unless a test sets it, so every other test draws no floor line.
let mockFloorFacts: import('../../lib/incidentFloorFacts').IncidentFloorFacts | null = null;
// CUL-1629: a test may hold the minute clock still, as the real one holds while backgrounded.
let mockMinuteNow: number | null = null;
jest.mock('../../hooks/useIncidentFloorFacts', () => ({ useIncidentFloorFacts: () => mockFloorFacts, useMinuteNow: () => mockMinuteNow ?? Date.now() }));
// CUL-1629: the phone's read behind call today's wait line (null = not answered).
let mockMayWaitFacts: import('../../lib/mayWaitLine').MayWaitFacts | null = null;
jest.mock('../../hooks/useMayWaitFacts', () => ({ useMayWaitFacts: () => mockMayWaitFacts }));
// CUL-1629: row reads the test answers by hand (a slow network), or null for at once.
let mockReadQueue: ((r: { data: unknown; error: null }) => void)[] | null = null;
jest.mock('../../lib/supabase', () => ({
  supabase: {
    from: () => ({
      // CUL-1629: with `mockReadQueue` set, each row read waits for the test to answer it.
      select: () => ({ eq: () => ({ maybeSingle: () => (mockReadQueue
        ? new Promise((resolve) => mockReadQueue!.push(resolve))
        : Promise.resolve({ data: mockRow, error: null })) }) }),
      // Answers both write shapes Hide / Show has had: `await .update().eq()`, and
      // CUL-1323's compare-and-set, `.eq().eq|is|filter().select()` (lib/analysisDismissal),
      // which reads one written row back as "the words on screen were still the record's".
      update: () => {
        const chain: Record<string, unknown> = {
          eq: () => chain,
          is: () => chain,
          filter: () => chain,
          select: () => (mockUpdateGate ?? Promise.resolve()).then(() => (
            mockUpdateError ? { data: null, error: mockUpdateError } : { data: [{ event_id: 'e' }], error: null }
          )),
          then: (resolve: (r: { error: null }) => unknown) => resolve({ error: null }),
        };
        return chain;
      },
    }),
  },
}));
// lib/analysis pulls in the sync/supabase chain; stub it — a non-pending row never
// triggers analysis, but the import must resolve.
jest.mock('../../lib/analysis', () => ({
  triggerVomitAnalysis: jest.fn(() => Promise.resolve({ error: null })),
  // CUL-801 — no outstanding log-path chain by default, so the section
  // triggers its own read exactly as it did before the claim landed.
  awaitAnalysisChain: jest.fn(() => Promise.resolve(false)),
  // The realtime watch (CUL-171) is exercised on its own in lib/analysis.test.ts;
  // here it's a jest.fn so a test can grab the re-read callback it was handed.
  watchAnalysisRow: jest.fn(() => () => {}),
  saveVomitFieldEdits: jest.fn(() => Promise.resolve({ outcome: 'written', error: null })),
  deriveEditedFields: jest.fn(() => []),
  extractEditableFromPayload: jest.fn(() => null),
  normalizeVomitEdits: jest.fn((x: unknown) => x),
}));
// The editor's own UI is tested in its suite; here it only hands the section its `onSave`,
// so a test can drive the owner-edit write path (CUL-2142).
let mockEditorSave: ((next: Record<string, unknown>) => void) | null = null;
jest.mock('./VomitFieldsEditor', () => ({
  VomitFieldsEditor: (p: { onSave: (next: Record<string, unknown>) => void }) => {
    mockEditorSave = p.onSave;
    return null;
  },
}));
// CUL-1275 (adversarial round 4, F1) — the REAL announcer, with `expectLanding` recorded on
// the way through. The section's call to it matters only when React batches a failed
// re-run's two writes into one commit, which an `act`-driven test never does (each step
// flushes apart), so the call itself is what these tests can pin. Behaviour is the real
// hook's: this wraps, it does not replace (C-34).
const mockExpectLanding = jest.fn();
jest.mock('./useReadLandingAnnouncement', () => {
  const actual = jest.requireActual('./useReadLandingAnnouncement');
  const { useMemo } = jest.requireActual('react');
  return {
    ...actual,
    useReadLandingAnnouncement: (args: unknown) => {
      const real = actual.useReadLandingAnnouncement(args);
      return useMemo(
        () => ({ note: real.note, expectLanding: () => { mockExpectLanding(); real.expectLanding(); } }),
        [real],
      );
    },
  };
});
jest.mock('../brand/WhorlSpinner', () => ({ WhorlSpinner: () => null }));
// Engines v3 PR-28b — EN-4's keys, the tier this phone already showed, and what the record
// records as shown. Off and empty unless a test sets them.
let mockFloorOn = false;
jest.mock('../../hooks/useFloorOn', () => ({ useFloorOn: () => mockFloorOn }));
// EN-3's go-live day (CUL-1513): unseeded unless a test names one, as on every phone today.
let mockLiveSince: string | null = null;
jest.mock('../../hooks/useEn3LiveSince', () => ({ useEn3LiveSince: () => mockLiveSince }));
let mockSeamReads: unknown[] = [];
const mockReadSeam = jest.fn(async () => mockSeamReads);
jest.mock('../../lib/readCopy', () => ({
  ...jest.requireActual('../../lib/readCopy'),
  readPetSeamReads: () => mockReadSeam(),
}));
let mockShownTier: 'call_now' | 'call_today' | null = null;
jest.mock('../../hooks/useShownTier', () => ({ useShownTier: () => mockShownTier }));
const mockRecordShown = jest.fn(async (_w: unknown) => undefined);
jest.mock('../../lib/incidentTierShown', () => ({ recordShownTiers: (w: unknown) => mockRecordShown(w) }));

// K2 (CUL-1515): the finding that counts this read, stubbed at the READ, never the rule (C-34):
// the hook, the card's frame and the section's gate are the real ones. Null unless a test
// names one, as on every phone with no tracked finding.
let mockPattern: { identity: string; noun: string; href: string } | null = null;
const mockReadPattern = jest.fn(async (_i: unknown) => mockPattern);
jest.mock('../../lib/incidentPattern', () => ({
  ...jest.requireActual('../../lib/incidentPattern'),
  readPatternMembership: (i: unknown) => mockReadPattern(i),
}));
const mockRouterPush = jest.fn();
jest.mock('expo-router', () => ({ router: { push: (h: string) => mockRouterPush(h) } }));
import AsyncStorage from '@react-native-async-storage/async-storage';
import { OBSERVATION_FOLD_STORAGE_KEY, readObservationFold, setObservationFold } from '../../lib/observationFold';
import { render, waitFor, act, fireEvent } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { Alert, LayoutAnimation, StyleSheet } from 'react-native';
import { FOLD_MOTION } from '../motion/foldMotion';
import { VomitAnalysisSection } from './VomitAnalysisSection';
import { theme } from '../../constants/theme';
import { readLandedCopy } from './useReadLandingAnnouncement';
import { EARLIER_READ_LABEL, HELD_CALL_DISCLOSURE } from '../../lib/incidentTierWords';
import { usePetStore } from '../../store/petStore';
import { useMomentStore } from '../../store/momentStore';
import { watchAnalysisRow, awaitAnalysisChain, triggerVomitAnalysis } from '../../lib/analysis';
import { __resetReducedMotionForTest, useReducedMotionStore } from '../../store/reducedMotionStore';
import { facing, flat, owningTouchable, touchableToken } from '../../testUtils/tree';

const REASSURANCE = /\b(fine|okay|ok|healthy|all clear|no worries|nothing to worry|probably fine)\b/i;

function row(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    status: 'completed', recommendation: null, read_text: null, description: null,
    colour: null, contents: null, consistency: null, blood_present: null, bile_present: null,
    foreign_material_present: null, foreign_material_note: null, ai_raw_payload: null,
    edited_at: null, dismissed_at: null, error: null, ...over,
  };
}

// COLD-CACHE WARM-UP, with its own timeout (the AddMedicationModal precedent, CUL-1155).
// Measured: the FIRST render in this file costs ~3.8 s on an empty jest cache and ~0.3 s
// after, because jest-expo transforms React Native's lazily-`require`d internals during
// render rather than at import. CI always runs cold, so whichever test rendered first
// went over the 5 s default under a full suite's load (main went red on #996, a change
// to guards only). The warm-up renders the heaviest tree (a calm read with its grid,
// fold control and Re-run), then clears every trace a test could read: the row, the
// fold store and the mocks' call history. Each TEST keeps the default bound, so a
// genuine hang still reports in five seconds.
beforeAll(async () => {
  mockRow = row({
    status: 'completed', recommendation: 'monitor', read_text: 'Yellow, foamy, mostly bile.',
    colour: 'yellow', consistency: 'foamy', contents: ['bile'], blood_present: 'none_visible',
  });
  const tree = render(<VomitAnalysisSection eventId="warm-up" petId="pet-warm-up" petName="Rex" hasPhoto />);
  await tree.findByText('Keep an eye out');
  tree.unmount();
  mockRow = null;
  await AsyncStorage.clear();
  jest.clearAllMocks();
}, 60000);

describe('VomitAnalysisSection — T2-4 cap/flag render states', () => {
  afterEach(() => { mockRow = null; });

  it('row 5 — capped (no flags): renders the calm cap state, no retry, no reassurance', async () => {
    mockRow = row({ status: 'capped' });
    const { findByText, queryByText } = render(<VomitAnalysisSection eventId="e1" petId="pet-1" petName="Rex" hasPhoto />);

    // The §7.3 cap copy, personalized + the vet escalation.
    expect(await findByText(/photo reads are used up/i)).toBeTruthy();
    expect(await findByText(/If Rex keeps vomiting/)).toBeTruthy();
    expect(await findByText(/you don't need the read to call your vet/i)).toBeTruthy();

    // No retry affordance on a cap state.
    expect(queryByText(/Try again/i)).toBeNull();
    expect(queryByText(/Re-run/i)).toBeNull();
    expect(queryByText(/^Try again$/)).toBeNull();
    // Never reassures on absence.
    expect(queryByText(REASSURANCE)).toBeNull();
  });

  // CUL-1835 — read_disabled never renders a blank where the read would be. Each frame is a
  // status with the vet line, never a verdict and never a reassurance.
  it('read_disabled, unanswered: the ask card (frame D), with the vet line whatever the answer', async () => {
    mockConsent = 'unasked';
    mockRow = row({ status: 'read_disabled' });
    const { findByText, getByTestId, toJSON } = render(<VomitAnalysisSection eventId="e2" petId="pet-1" petName="Rex" hasPhoto />);
    expect(await findByText('Want a read of this photo?')).toBeTruthy();
    expect(getByTestId('record-consent-allow')).toBeTruthy();
    expect(getByTestId('record-consent-dont-allow')).toBeTruthy();
    expect(getByTestId('record-consent-not-now')).toBeTruthy();
    expect(await findByText(/^Whatever you choose, if Rex/)).toBeTruthy();
    // The one "fine" on the card is the negation panel 1 asked for; nothing else reassures.
    expect(await findByText(/It isn't a vet, and it can't tell you Rex is fine\./)).toBeTruthy();
    expect(REASSURANCE.test(JSON.stringify(toJSON()).replace("can't tell you Rex is fine", ''))).toBe(false);
  });

  it('read_disabled, unanswered: Not now writes nothing and leaves the unread status and the vet line', async () => {
    mockConsent = 'unasked';
    mockRow = row({ status: 'read_disabled' });
    const { findByTestId, findByText, queryByTestId } = render(<VomitAnalysisSection eventId="e2b" petId="pet-1" petName="Rex" hasPhoto />);
    fireEvent.press(await findByTestId('record-consent-not-now'));
    expect(queryByTestId('record-consent-ask')).toBeNull();
    expect(await findByText("The photo wasn't read")).toBeTruthy();
    expect(await findByText("If Rex keeps vomiting, brings up something unusual, or seems unwell, call your vet.")).toBeTruthy();
    expect(mockSaveAiConsent).not.toHaveBeenCalled();
  });

  it('read_disabled, unanswered: Allow saves a backstop yes, then reads this photo in place', async () => {
    const { useAuthStore } = require('../../store/authStore');
    useAuthStore.setState({ user: { id: 'u-1' } });
    mockConsent = 'unasked';
    mockRow = row({ status: 'read_disabled' });
    const trigger = triggerVomitAnalysis as jest.Mock;
    trigger.mockClear();
    const { findByTestId } = render(<VomitAnalysisSection eventId="e2c" petId="pet-1" petName="Rex" hasPhoto />);
    fireEvent.press(await findByTestId('record-consent-allow'));
    await waitFor(() => expect(mockSaveAiConsent).toHaveBeenCalledWith('u-1', true, 'backstop'));
    // The tap is what lets the server read a photo logged before the yes (CUL-1913).
    await waitFor(() => expect(trigger).toHaveBeenCalledWith('e2c', { ownerTap: true }));
    useAuthStore.setState({ user: null });
  });

  it('read_disabled, a recorded no: frame F, the way back, no ask', async () => {
    mockConsent = 'declined';
    mockRow = row({ status: 'read_disabled' });
    const { findByText, queryByTestId, getByTestId } = render(<VomitAnalysisSection eventId="e2d" petId="pet-1" petName="Rex" hasPhoto />);
    expect(await findByText('AI reading is off')).toBeTruthy();
    expect(await findByText(/^Rex's photo is saved but wasn't read\./)).toBeTruthy();
    expect(await findByText("If Rex keeps vomiting, brings up something unusual, or seems unwell, call your vet.")).toBeTruthy();
    fireEvent.press(getByTestId('record-consent-turn-on'));
    expect(mockRouterPush).toHaveBeenCalledWith('/settings/ai-reading');
    expect(queryByTestId('record-consent-ask')).toBeNull();
  });

  it('read_disabled after a yes: frame H, and the tap is what sends it', async () => {
    mockConsent = 'granted';
    mockRow = row({ status: 'read_disabled' });
    const trigger = triggerVomitAnalysis as jest.Mock;
    const { findByText, findByTestId } = render(<VomitAnalysisSection eventId="e2e" petId="pet-1" petName="Rex" hasPhoto />);
    expect(await findByText('Not read yet')).toBeTruthy();
    expect(await findByText("If Rex keeps vomiting, brings up something unusual, or seems unwell, call your vet.")).toBeTruthy();
    // Opening the record sent nothing: a resolved row is never re-invoked on mount.
    expect(trigger).not.toHaveBeenCalledWith('e2e');
    fireEvent.press(await findByTestId('record-consent-read-this'));
    await waitFor(() => expect(trigger).toHaveBeenCalledWith('e2e', { ownerTap: true }));
  });

  it('capped, then a no: the off state replaces the cap copy, which promised a read tomorrow', async () => {
    mockConsent = 'declined';
    mockRow = row({ status: 'capped' });
    const { findByText, queryByText } = render(<VomitAnalysisSection eventId="e2f" petId="pet-1" petName="Rex" hasPhoto />);
    expect(await findByText('AI reading is off')).toBeTruthy();
    expect(queryByText(/will run tomorrow/)).toBeNull();
  });

  it('capped while unanswered: the ask card, since the next run is gated', async () => {
    mockConsent = 'unasked';
    mockRow = row({ status: 'capped' });
    const { findByTestId, queryByText } = render(<VomitAnalysisSection eventId="e2l" petId="pet-1" petName="Rex" hasPhoto />);
    expect(await findByTestId('record-consent-ask')).toBeTruthy();
    expect(queryByText(/will run tomorrow/)).toBeNull();
  });

  it('a photoless record keeps its silence: read_disabled renders nothing, capped keeps the cap copy', async () => {
    mockConsent = 'unasked';
    mockRow = row({ status: 'read_disabled' });
    const quiet = render(<VomitAnalysisSection eventId="e2m" petId="pet-1" petName="Rex" hasPhoto={false} />);
    await waitFor(() => expect(quiet.toJSON()).toBeNull());
    quiet.unmount();
    mockRow = row({ status: 'capped' });
    const capped = render(<VomitAnalysisSection eventId="e2m2" petId="pet-1" petName="Rex" hasPhoto={false} />);
    expect(await capped.findByText(/photo reads are used up/i)).toBeTruthy();
    expect(capped.queryByTestId('record-consent-ask')).toBeNull();
  });

  // CUL-1835: the server holds a photo logged before the yes unless the owner tapped. The
  // record's own mount must never claim a tap.
  it('opening a record with no read invokes without claiming a tap', async () => {
    mockRow = null;
    const trigger = triggerVomitAnalysis as jest.Mock;
    trigger.mockClear();
    render(<VomitAnalysisSection eventId="e2o" petId="pet-1" petName="Rex" hasPhoto />);
    await waitFor(() => expect(trigger).toHaveBeenCalledWith('e2o'));
    expect(trigger.mock.calls.every((c: unknown[]) => c.length === 1)).toBe(true);
  });

  // Frame G: a no never quiets an escalation.
  it('a call over an unread photo while off: the call leads, the off line follows, no Turn on link', async () => {
    mockConsent = 'declined';
    mockRow = row({ status: 'completed', recommendation: 'worth_a_call', read_text: 'Repeated, worth a call.', ai_raw_payload: null });
    const { findByText, getByTestId, queryByTestId, toJSON } = render(<VomitAnalysisSection eventId="e2i" petId="pet-1" petName="Rex" hasPhoto />);
    expect(await findByText('Worth a call')).toBeTruthy();
    expect(getByTestId('record-consent-beside-call')).toBeTruthy();
    expect(await findByText("AI reading is off. Rex's log alone is worth telling your vet about.")).toBeTruthy();
    expect(queryByTestId('record-consent-turn-on')).toBeNull();
    const text = JSON.stringify(toJSON());
    expect(text.indexOf('Worth a call')).toBeLessThan(text.indexOf("The photo wasn't read"));
  });

  it('a call over an unread photo while unanswered: the ask card sits under the call', async () => {
    mockConsent = 'unasked';
    mockRow = row({ status: 'completed', recommendation: 'worth_a_call', read_text: 'Repeated, worth a call.', ai_raw_payload: null });
    const { findByText, getByTestId } = render(<VomitAnalysisSection eventId="e2j" petId="pet-1" petName="Rex" hasPhoto />);
    expect(await findByText('Worth a call')).toBeTruthy();
    expect(getByTestId('record-consent-ask')).toBeTruthy();
    // Under an unconditional call the card's vet line backs the log, never "if it goes on".
    expect(await findByText("Whatever you choose, Rex's log alone is worth telling your vet about.")).toBeTruthy();
  });

  it('a read that ran before a later no shows as a read, with nothing added', async () => {
    mockConsent = 'declined';
    mockRow = row({ status: 'completed', recommendation: 'worth_a_call', read_text: 'Fresh blood visible.', ai_raw_payload: { confidence: 'high' } });
    const { findByText, queryByTestId } = render(<VomitAnalysisSection eventId="e2k" petId="pet-1" petName="Rex" hasPhoto />);
    expect(await findByText('Worth a call')).toBeTruthy();
    expect(queryByTestId('record-consent-beside-call')).toBeNull();
    expect(queryByTestId('record-consent-off')).toBeNull();
  });

  it('rows 6/7 — a fired contextual flag still escalates (server writes it completed)', async () => {
    // The capped/flagged-off-but-flag-fired case is a normal completed row with the
    // floor-forced recommendation — the client must render the escalation, not a cap
    // band and not a reassurance.
    mockRow = row({ status: 'completed', recommendation: 'worth_a_call', read_text: 'Given the repeated vomiting, a call to your vet is worth it.' });
    // hasPhoto={false}: a photoless contextual escalation (repeated vomiting) must
    // still render — B-363's no-photo suppression only eats the not_enough_to_say
    // dead-end, never an escalation.
    const { findByText, queryByText } = render(<VomitAnalysisSection eventId="e3" petId="pet-1" petName="Rex" hasPhoto={false} />);

    expect(await findByText('Worth a call')).toBeTruthy();
    expect(queryByText(/photo reads are used up/i)).toBeNull(); // NOT the cap band
    expect(queryByText(REASSURANCE)).toBeNull();
  });

  it('does not mis-render a capped row as the "not enough to say" fallback', async () => {
    // Guards the branch ORDER: `capped` must be caught before the `!row.recommendation`
    // fallback (which would otherwise offer a "Try analysis" retry on a capped row).
    mockRow = row({ status: 'capped' });
    const { findByText, queryByText } = render(<VomitAnalysisSection eventId="e4" petId="pet-1" petName="Rex" hasPhoto />);
    expect(await findByText(/photo reads are used up/i)).toBeTruthy();
    expect(queryByText(/The photo wasn't read/)).toBeNull();
  });
});

describe('VomitAnalysisSection — photoless suppression (B-363)', () => {
  afterEach(() => { mockRow = null; });

  it('photoless + no recommendation: renders nothing — no looping "Try analysis"', async () => {
    mockRow = row({ recommendation: null });
    const { toJSON } = render(<VomitAnalysisSection eventId="p1" petId="pet-1" petName="Rex" hasPhoto={false} />);
    await waitFor(() => expect(toJSON()).toBeNull());
  });

  it('photoless + not_enough_to_say: renders nothing', async () => {
    mockRow = row({ recommendation: 'not_enough_to_say' });
    const { toJSON } = render(<VomitAnalysisSection eventId="p2" petId="pet-1" petName="Rex" hasPhoto={false} />);
    await waitFor(() => expect(toJSON()).toBeNull());
  });

  it('photoless + pending: stays silent — no appear-then-vanish spinner', () => {
    // Assert the first (synchronous) frame is silent, then unmount before start()'s
    // async fetch resolves — so its poll loop never schedules a lingering timer.
    mockRow = row({ status: 'pending', recommendation: null });
    const { queryByText, toJSON, unmount } = render(<VomitAnalysisSection eventId="p5" petId="pet-1" petName="Rex" hasPhoto={false} />);
    expect(toJSON()).toBeNull();
    expect(queryByText(/Reading this one/i)).toBeNull();
    unmount();
  });

  it('WITH a photo + not_enough_to_say: keeps the retry (an unclear/unsynced photo is legitimately re-runnable)', async () => {
    mockRow = row({ recommendation: 'not_enough_to_say' });
    const { findByText } = render(<VomitAnalysisSection eventId="p3" petId="pet-1" petName="Rex" hasPhoto />);
    expect(await findByText(/Re-run analysis/i)).toBeTruthy();
  });

  it('WITH a photo + no row/recommendation: keeps the "Try analysis" fallback', async () => {
    mockRow = row({ recommendation: null });
    const { findByText } = render(<VomitAnalysisSection eventId="p4" petId="pet-1" petName="Rex" hasPhoto />);
    expect(await findByText(/The photo wasn't read/)).toBeTruthy();
    expect(await findByText(/^Try again$/)).toBeTruthy();
  });
});

describe('VomitAnalysisSection — foreign-material visibility (CUL-240 / B-042)', () => {
  afterEach(() => { mockRow = null; });

  it("unsure + a described fragment: surfaces a DETERMINISTIC finding, still 'Keep an eye out', never the raw note", async () => {
    // The B-042 gap: the model marked foreign material 'unsure' AND described a non-food
    // fragment, but the row rendered only on 'yes' — so the owner saw nothing while the
    // record held a described piece. It now surfaces as a VISIBILITY fix that does NOT
    // touch the escalation floor. The note is model FREE TEXT (clinical-guardrails Pattern
    // 10): its PRESENCE is the trigger, but its CONTENT must never reach this monitor card.
    mockRow = row({
      status: 'completed',
      recommendation: 'monitor',
      foreign_material_present: 'unsure',
      foreign_material_note: 'a small pale fragment near the top',
    });
    const { findByText, queryByText } = render(<VomitAnalysisSection eventId="f1" petId="pet-1" petName="Rex" hasPhoto />);

    // Surfaces as a deterministic label — NOT the model's free text.
    expect(await findByText('Foreign material')).toBeTruthy();
    expect(await findByText('Possible — not identified')).toBeTruthy();
    expect(queryByText(/a small pale fragment/)).toBeNull();   // the raw note never appears
    // The floor is untouched: still a monitor card ('Keep an eye out'), not an escalation.
    expect(await findByText('Keep an eye out')).toBeTruthy();
    expect(queryByText('Worth a call')).toBeNull();
    // Present-direction: naming a possible finding, never reassuring on absence.
    expect(queryByText(REASSURANCE)).toBeNull();
  });

  it('unsure + a note carrying a diagnosis/reassurance: the raw note never reaches the monitor card (Pattern 10)', async () => {
    // The adversarial counterexample (CUL-240 review): foreign_material_note is the
    // least-guarded model free-text field — no schema constraint, no parse/post-floor gate.
    // Such a note must NOT render on a non-worth_a_call card; only the deterministic label does.
    mockRow = row({
      status: 'completed',
      recommendation: 'monitor',
      foreign_material_present: 'unsure',
      foreign_material_note: 'looks like a piece of bone, probably from a raw diet and usually passes on its own',
    });
    const { findByText, queryByText } = render(<VomitAnalysisSection eventId="f1b" petId="pet-1" petName="Rex" hasPhoto />);

    expect(await findByText('Possible — not identified')).toBeTruthy();  // the safe label
    expect(queryByText(/bone/)).toBeNull();                              // no diagnosis leaks
    expect(queryByText(/usually passes on its own/)).toBeNull();         // no reassurance leaks
    expect(queryByText(/raw diet/)).toBeNull();
    expect(await findByText('Keep an eye out')).toBeTruthy();            // still monitor
    expect(queryByText(REASSURANCE)).toBeNull();
  });

  it('unsure with NO described fragment: stays hidden — a bare "maybe" is noise, not a finding', async () => {
    mockRow = row({
      status: 'completed',
      recommendation: 'monitor',
      foreign_material_present: 'unsure',
      foreign_material_note: null,
      blood_present: 'none_visible', // gives the observations block a row to render
    });
    const { findByText, queryByText } = render(<VomitAnalysisSection eventId="f2" petId="pet-1" petName="Rex" hasPhoto />);
    expect(await findByText('Blood')).toBeTruthy();          // the block did render
    expect(queryByText('Foreign material')).toBeNull();      // but no foreign-material row
  });

  it("'no' + a note never surfaces a foreign-material row (present-only; a 'no' note is not a finding)", async () => {
    // Production holds 'no'+note rows (the model narrating absence). The 'unsure' path must
    // key off presence==='unsure', so those must never leak in as a foreign observation.
    mockRow = row({
      status: 'completed',
      recommendation: 'monitor',
      foreign_material_present: 'no',
      foreign_material_note: 'nothing that looks non-food',
      blood_present: 'none_visible',
    });
    const { findByText, queryByText } = render(<VomitAnalysisSection eventId="f3" petId="pet-1" petName="Rex" hasPhoto />);
    expect(await findByText('Blood')).toBeTruthy();
    expect(queryByText('Foreign material')).toBeNull();
    expect(queryByText(/nothing that looks non-food/)).toBeNull();
  });

  it("'yes' + a note is unchanged — a definite finding shows the model's description on its worth_a_call card", async () => {
    // 'yes' forces worth_a_call (the suspected_foreign_material visual flag), so the model's
    // own note rides an ESCALATED card — Pattern-10-compliant, and the shipped behaviour.
    mockRow = row({
      status: 'completed',
      recommendation: 'worth_a_call',
      read_text: 'I can see something that does not look like food. That is worth a call to your vet.',
      foreign_material_present: 'yes',
      foreign_material_note: 'a piece of green plastic',
    });
    const { findByText, queryByText } = render(<VomitAnalysisSection eventId="f4" petId="pet-1" petName="Rex" hasPhoto />);
    expect(await findByText('Foreign material')).toBeTruthy();
    expect(await findByText('a piece of green plastic')).toBeTruthy();
    // The 'yes' path shows the actual description, not the 'unsure' deterministic label.
    expect(queryByText('Possible — not identified')).toBeNull();
  });
});

describe('VomitAnalysisSection — realtime resolution (CUL-171)', () => {
  afterEach(() => { mockRow = null; (watchAnalysisRow as jest.Mock).mockClear(); });

  it('opens a realtime watch on a pending read and resolves when it fires', async () => {
    // Pending on mount (WITH a photo) → the working state, not an escalation yet.
    mockRow = row({ status: 'pending', recommendation: null });
    const { findByText, queryByText } = render(
      <VomitAnalysisSection eventId="rt1" petId="pet-1" petName="Rex" hasPhoto />,
    );
    // The section opened a realtime watch instead of polling.
    await waitFor(() => expect(watchAnalysisRow as jest.Mock).toHaveBeenCalledTimes(1));
    expect(queryByText('Worth a call')).toBeNull();

    // The Edge Function writes the escalation; realtime fires → the section's
    // re-read (the watch's 2nd arg) resolves the pending state to the read.
    mockRow = row({
      status: 'completed',
      recommendation: 'worth_a_call',
      read_text: 'Worth a call to your vet.',
    });
    const check = (watchAnalysisRow as jest.Mock).mock.calls.at(-1)![1] as () => Promise<boolean>;
    await act(async () => { await check(); });

    expect(await findByText('Worth a call')).toBeTruthy();
  });

  it('falls back to the retry affordance when the watch gives up (fidelity with the old poll floor)', async () => {
    // No row is ever written; the watch exhausts its bounded fallback schedule.
    mockRow = null;
    const { findByText } = render(
      <VomitAnalysisSection eventId="rt2" petId="pet-1" petName="Rex" hasPhoto />,
    );
    await waitFor(() => expect(watchAnalysisRow as jest.Mock).toHaveBeenCalledTimes(1));
    // Invoke the watch's give-up callback (3rd arg) → the section drops the
    // spinner and offers the manual retry, exactly as the old ~36s poll did.
    const onGiveUp = (watchAnalysisRow as jest.Mock).mock.calls.at(-1)![2] as () => void;
    await act(async () => { onGiveUp(); });

    expect(await findByText(/The photo wasn't read/)).toBeTruthy();
    expect(await findByText(/^Try again$/)).toBeTruthy();
  });
});

describe('VomitAnalysisSection — deferring to the log-path read (CUL-801)', () => {
  // Reset BEFORE each case, not after: earlier describes in this file also render
  // the section, and their calls would otherwise still be on these mocks.
  beforeEach(() => {
    mockRow = null;
    (watchAnalysisRow as jest.Mock).mockClear();
    (triggerVomitAnalysis as jest.Mock).mockClear();
    (awaitAnalysisChain as jest.Mock).mockReset().mockResolvedValue(false);
  });
  afterEach(() => {
    mockRow = null;
    (awaitAnalysisChain as jest.Mock).mockReset().mockResolvedValue(false);
  });

  it('does NOT trigger a second read when the log path already invoked one — it just watches', async () => {
    // The CUL-800 route: the owner photographs an incident and lands on its record
    // while the log path is still uploading. Two invocations would burn two units
    // of the daily-10 cap, race each other's write-back, and — if the second is
    // what crosses the cap — write a 'capped' state over a real read.
    mockRow = null;
    (awaitAnalysisChain as jest.Mock).mockResolvedValue(true);

    render(<VomitAnalysisSection eventId="rt-claimed" petId="pet-1" petName="Rex" hasPhoto />);

    await waitFor(() => expect(watchAnalysisRow as jest.Mock).toHaveBeenCalledTimes(1));
    expect(awaitAnalysisChain as jest.Mock).toHaveBeenCalledWith('rt-claimed');
    // The whole point: one read per photo.
    expect(triggerVomitAnalysis as jest.Mock).not.toHaveBeenCalled();
  });

  it('DOES trigger when the log-path chain died before its read — the escalation must still run', async () => {
    // The upload threw / the attachment upsert errored, so the chain settled
    // without ever invoking. Skipping here would leave the incident with no
    // descriptive read AND no deterministic contextual escalation, which is the
    // one outcome the claim must never produce.
    mockRow = null;
    (awaitAnalysisChain as jest.Mock).mockResolvedValue(false);

    render(<VomitAnalysisSection eventId="rt-dead" petId="pet-1" petName="Rex" hasPhoto />);

    await waitFor(() => expect(triggerVomitAnalysis as jest.Mock).toHaveBeenCalledWith('rt-dead'));
    await waitFor(() => expect(watchAnalysisRow as jest.Mock).toHaveBeenCalledTimes(1));
  });

  it('issues the read even when the owner leaves DURING the wait — the invoke outlives the screen', async () => {
    // The break the adversarial pass found. The wait can span the whole upload;
    // an owner routed here by CUL-800 who glances at the photo and taps back is
    // inside it. If the unmount guard sat between the wait and the trigger, a
    // chain that then died before its read (a failed upload) would leave the
    // incident with NO descriptive read and NO deterministic contextual
    // escalation — nothing on the record, nothing on Home, nothing in the report.
    mockRow = null;
    let releaseChain!: (v: boolean) => void;
    (awaitAnalysisChain as jest.Mock).mockReturnValue(new Promise((r) => { releaseChain = r; }));

    const { unmount } = render(<VomitAnalysisSection eventId="rt-left" petId="pet-1" petName="Rex" hasPhoto />);
    await waitFor(() => expect(awaitAnalysisChain as jest.Mock).toHaveBeenCalledWith('rt-left'));

    unmount();            // the owner taps back, chain still live
    releaseChain(false);  // ...and the chain then dies without ever invoking

    await waitFor(() => expect(triggerVomitAnalysis as jest.Mock).toHaveBeenCalledWith('rt-left'));
    // The state writes ARE still guarded: no watch is opened on a dead instance.
    expect(watchAnalysisRow as jest.Mock).not.toHaveBeenCalled();
  });

  it('never waits on a chain when the row has already resolved — no trigger, no watch', async () => {
    // start() reads the row first; a completed read short-circuits before the
    // claim is ever consulted, so re-opening a read incident costs nothing.
    mockRow = row({ status: 'completed', recommendation: 'monitor', read_text: 'Keep an eye out.' });

    render(<VomitAnalysisSection eventId="rt-done" petId="pet-1" petName="Rex" hasPhoto />);

    await waitFor(() => expect(triggerVomitAnalysis as jest.Mock).not.toHaveBeenCalled());
    expect(awaitAnalysisChain as jest.Mock).not.toHaveBeenCalled();
    expect(watchAnalysisRow as jest.Mock).not.toHaveBeenCalled();
  });
});

// ── CUL-827 — the pending sibling of CUL-812 ─────────────────────────────────
//
// A re-run over a live escalation used to swap the card for "Reading the photo…" the
// moment it was pressed, and a refused invoke or a watch that gave up left it there. Each
// test drives the real section through the real predicate (lib/incidentReadState.ts);
// only the network edges are stubbed.
describe('VomitAnalysisSection — an escalation stays on screen through a re-run (CUL-827)', () => {
  const PENDING = 'Reading the photo…';
  const RE_READING = 'Reading the photo again…';
  const READ_TEXT = 'There is blood visible in this one.';
  let alert: jest.SpyInstance;

  beforeEach(() => {
    mockRow = null;
    (watchAnalysisRow as jest.Mock).mockClear();
    (triggerVomitAnalysis as jest.Mock).mockClear();
    alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  });
  afterEach(() => {
    alert.mockRestore();
    mockRow = null;
  });

  /** The escalation is on screen, whole: its verdict and its words. */
  function expectEscalationShown(view: ReturnType<typeof render>, label = 'Worth a call') {
    expect(view.getByText(label)).toBeTruthy();
    expect(view.getByText(READ_TEXT)).toBeTruthy();
    expect(view.queryByText(PENDING)).toBeNull();
  }

  it('a REJECTING invoke keeps the escalation, rolls the pending mark back, and leaves Re-run pressable', async () => {
    (triggerVomitAnalysis as jest.Mock).mockRejectedValueOnce(new Error('Network request failed'));
    mockRow = row({ recommendation: 'worth_a_call', read_text: READ_TEXT });
    const view = render(<VomitAnalysisSection eventId="rr-1" petId="pet-1" petName="Rex" hasPhoto />);
    fireEvent.press(await view.findByText('Re-run analysis'));
    await waitFor(() => expect(alert).toHaveBeenCalledWith('Could not start analysis', 'Try again in a moment.'));

    expectEscalationShown(view);
    expect(view.queryByText(RE_READING)).toBeNull();
    // The affordance is back AND live: a second press asks the server again.
    await act(async () => { fireEvent.press(view.getByText('Re-run analysis')); });
    await waitFor(() => expect(triggerVomitAnalysis as jest.Mock).toHaveBeenCalledTimes(2));
  });

  it('an invoke that returns an error does the same (the shipped refusal shape)', async () => {
    (triggerVomitAnalysis as jest.Mock).mockResolvedValueOnce({ error: 'FunctionsFetchError: offline' });
    mockRow = row({ recommendation: 'worth_a_call', read_text: READ_TEXT });
    const view = render(<VomitAnalysisSection eventId="rr-2" petId="pet-1" petName="Rex" hasPhoto />);
    fireEvent.press(await view.findByText('Re-run analysis'));
    await waitFor(() => expect(alert).toHaveBeenCalled());
    expectEscalationShown(view);
    expect(view.getByText('Re-run analysis')).toBeTruthy();
  });

  it('a re-run over a live call never shows the pending frame alone — asking, watching, landing', async () => {
    let release: (v: { error: null }) => void = () => {};
    (triggerVomitAnalysis as jest.Mock).mockImplementationOnce(() => new Promise((r) => { release = r; }));
    mockRow = row({ recommendation: 'worth_a_call', read_text: READ_TEXT, updated_at: '2026-09-29T09:00:00.000Z' });
    const view = render(<VomitAnalysisSection eventId="rr-3" petId="pet-1" petName="Rex" hasPhoto />);
    fireEvent.press(await view.findByText('Re-run analysis'));
    await waitFor(() => expect(triggerVomitAnalysis as jest.Mock).toHaveBeenCalledTimes(1));

    // 1. Asking: the trigger has not answered.
    expectEscalationShown(view);
    expect(view.getByText(RE_READING)).toBeTruthy();
    expect(view.queryByText('Re-run analysis')).toBeNull();

    // 2. Watching: the server took it, the realtime watch is open.
    await act(async () => { release({ error: null }); });
    await waitFor(() => expect(watchAnalysisRow as jest.Mock).toHaveBeenCalledTimes(1));
    expectEscalationShown(view);
    expect(view.getByText(RE_READING)).toBeTruthy();

    // 3. Landing: the new read replaces the old one, and the control comes back.
    mockRow = row({ recommendation: 'worth_a_call', read_text: READ_TEXT, updated_at: '2026-09-29T09:00:05.000Z' });
    const check = (watchAnalysisRow as jest.Mock).mock.calls.at(-1)![1] as () => Promise<boolean>;
    await act(async () => { await check(); });
    expectEscalationShown(view);
    expect(view.queryByText(RE_READING)).toBeNull();
    expect(view.getByText('Re-run analysis')).toBeTruthy();
  });

  it('a watch that GIVES UP over a live call hands the control back — never a wait with no way on', async () => {
    mockRow = row({ recommendation: 'worth_a_call', read_text: READ_TEXT });
    const view = render(<VomitAnalysisSection eventId="rr-4" petId="pet-1" petName="Rex" hasPhoto />);
    fireEvent.press(await view.findByText('Re-run analysis'));
    await waitFor(() => expect(watchAnalysisRow as jest.Mock).toHaveBeenCalledTimes(1));
    expect(view.getByText(RE_READING)).toBeTruthy();

    const onGiveUp = (watchAnalysisRow as jest.Mock).mock.calls.at(-1)![2] as () => void;
    await act(async () => { onGiveUp(); });
    expectEscalationShown(view);
    expect(view.queryByText(RE_READING)).toBeNull();
    expect(view.getByText('Re-run analysis')).toBeTruthy();
  });

  it('holds a verdict this build does not know yet (EN-3’s call_now), in the rose’s words', async () => {
    let release: (v: { error: null }) => void = () => {};
    (triggerVomitAnalysis as jest.Mock).mockImplementationOnce(() => new Promise((r) => { release = r; }));
    mockRow = row({ recommendation: 'call_now', read_text: READ_TEXT });
    const view = render(<VomitAnalysisSection eventId="rr-5" petId="pet-1" petName="Rex" hasPhoto />);
    fireEvent.press(await view.findByText('Re-run analysis'));
    await waitFor(() => expect(triggerVomitAnalysis as jest.Mock).toHaveBeenCalledTimes(1));
    expectEscalationShown(view);
    await act(async () => { release({ error: null }); });
  });

  it('a photoless contextual escalation re-reads in place with the photoless line', async () => {
    let release: (v: { error: null }) => void = () => {};
    (triggerVomitAnalysis as jest.Mock).mockImplementationOnce(() => new Promise((r) => { release = r; }));
    mockRow = row({ recommendation: 'worth_a_call', read_text: READ_TEXT });
    const view = render(<VomitAnalysisSection eventId="rr-6" petId="pet-1" petName="Rex" hasPhoto={false} />);
    fireEvent.press(await view.findByText('Re-run analysis'));
    await waitFor(() => expect(triggerVomitAnalysis as jest.Mock).toHaveBeenCalledTimes(1));
    expectEscalationShown(view);
    expect(view.getByText('Reading this one again…')).toBeTruthy();
    expect(view.queryByText(RE_READING)).toBeNull();
    await act(async () => { release({ error: null }); });
  });

  it('a CALM verdict never stands beside the re-read cue, even before the pending mark lands (adversarial #2)', async () => {
    mockRow = row({ recommendation: 'monitor', read_text: 'Keep an eye on this one.' });
    const view = render(<VomitAnalysisSection eventId="rr-10" petId="pet-1" petName="Rex" hasPhoto />);
    fireEvent.press(await view.findByText('Re-run analysis'));
    // Straight after the tap: the re-base read has not answered, the row is not pending yet.
    expect(view.queryByText('Keep an eye out')).toBeNull();
    expect(view.queryByText(RE_READING)).toBeNull();
    expect(view.getByText(PENDING)).toBeTruthy();
    await waitFor(() => expect(watchAnalysisRow as jest.Mock).toHaveBeenCalledTimes(1));
  });

  it('a Hide made DURING a re-run survives a refused invoke’s restore (adversarial #3)', async () => {
    let release: (v: { error: string }) => void = () => {};
    (triggerVomitAnalysis as jest.Mock).mockImplementationOnce(() => new Promise((r) => { release = r; }));
    mockRow = row({ recommendation: 'worth_a_call', read_text: READ_TEXT });
    const view = render(<VomitAnalysisSection eventId="rr-11" petId="pet-1" petName="Rex" hasPhoto />);
    fireEvent.press(await view.findByText('Re-run analysis'));
    await waitFor(() => expect(triggerVomitAnalysis as jest.Mock).toHaveBeenCalledTimes(1));
    await act(async () => { fireEvent.press(view.getByText('Hide this note')); });
    expect(await view.findByText('AI note hidden')).toBeTruthy();
    // The server answers the restore's re-read with the row as the owner's Hide left it.
    mockRow = row({ recommendation: 'worth_a_call', read_text: READ_TEXT, dismissed_at: '2026-09-29T10:00:00.000Z' });
    await act(async () => { release({ error: 'FunctionsFetchError: offline' }); });
    await waitFor(() => expect(alert).toHaveBeenCalledWith('Could not start analysis', 'Try again in a moment.'));
    expect(view.getByText('AI note hidden')).toBeTruthy();
    expect(view.queryByText(READ_TEXT)).toBeNull();
  });

  it('…and when the server has not heard the Hide yet, the screen still keeps it', async () => {
    let release: (v: { error: string }) => void = () => {};
    (triggerVomitAnalysis as jest.Mock).mockImplementationOnce(() => new Promise((r) => { release = r; }));
    mockRow = row({ recommendation: 'worth_a_call', read_text: READ_TEXT });
    const view = render(<VomitAnalysisSection eventId="rr-12" petId="pet-1" petName="Rex" hasPhoto />);
    fireEvent.press(await view.findByText('Re-run analysis'));
    await waitFor(() => expect(triggerVomitAnalysis as jest.Mock).toHaveBeenCalledTimes(1));
    await act(async () => { fireEvent.press(view.getByText('Hide this note')); });
    await act(async () => { release({ error: 'FunctionsFetchError: offline' }); });
    await waitFor(() => expect(alert).toHaveBeenCalled());
    expect(view.getByText('AI note hidden')).toBeTruthy();
  });

  it('a Hide that FAILS after a refused re-run’s restore never re-marks the row pending (adversarial round 2, R7)', async () => {
    let release: (v: { error: string }) => void = () => {};
    (triggerVomitAnalysis as jest.Mock).mockImplementationOnce(() => new Promise((r) => { release = r; }));
    mockRow = row({ recommendation: 'worth_a_call', read_text: READ_TEXT });
    const view = render(<VomitAnalysisSection eventId="rr-13" petId="pet-1" petName="Rex" hasPhoto />);
    fireEvent.press(await view.findByText('Re-run analysis'));
    await waitFor(() => expect(triggerVomitAnalysis as jest.Mock).toHaveBeenCalledTimes(1));
    // Hide goes out while the re-run is still asking; its write is held, and will fail.
    let openGate: () => void = () => {};
    mockUpdateGate = new Promise<void>((r) => { openGate = r; });
    mockUpdateError = { message: 'offline' };
    fireEvent.press(view.getByText('Hide this note'));
    try {
      // The re-run is refused and restored FIRST…
      await act(async () => { release({ error: 'FunctionsFetchError: offline' }); });
      await waitFor(() => expect(alert).toHaveBeenCalledWith('Could not start analysis', 'Try again in a moment.'));
      // …and only then does the Hide write fail.
      await act(async () => { openGate(); });
      await waitFor(() => expect(alert).toHaveBeenCalledWith('Could not update', 'Try again in a moment.'));
    } finally {
      mockUpdateGate = null;
      mockUpdateError = null;
    }
    // The failed Hide rolls back only the hide: the call is shown, nothing is pending, and
    // Re-run is live. `Add details` is the row's status made visible: it is offered only on
    // a finished read, so a row re-marked `pending` loses it.
    expect(view.getByText('Worth a call')).toBeTruthy();
    expect(view.getByText('Add details')).toBeTruthy();
    expect(view.getByText(READ_TEXT)).toBeTruthy();
    expect(view.queryByText(RE_READING)).toBeNull();
    expect(view.queryByText(PENDING)).toBeNull();
    fireEvent.press(view.getByText('Re-run analysis'));
    await waitFor(() => expect(triggerVomitAnalysis as jest.Mock).toHaveBeenCalledTimes(2));
  });

  it('a CALM verdict keeps the pending frame — never stood in front of a read that has not finished', async () => {
    mockRow = row({ recommendation: 'monitor', read_text: 'Keep an eye on this one.' });
    const view = render(<VomitAnalysisSection eventId="rr-7" petId="pet-1" petName="Rex" hasPhoto />);
    fireEvent.press(await view.findByText('Re-run analysis'));
    await waitFor(() => expect(watchAnalysisRow as jest.Mock).toHaveBeenCalledTimes(1));
    expect(view.getByText(PENDING)).toBeTruthy();
    expect(view.queryByText('Keep an eye out')).toBeNull();
  });

  it('…and when ITS watch gives up, the spinner ends in a retry, not in a wait that cannot end', async () => {
    mockRow = row({ recommendation: 'monitor', read_text: 'Keep an eye on this one.' });
    const view = render(<VomitAnalysisSection eventId="rr-8" petId="pet-1" petName="Rex" hasPhoto />);
    fireEvent.press(await view.findByText('Re-run analysis'));
    await waitFor(() => expect(watchAnalysisRow as jest.Mock).toHaveBeenCalledTimes(1));
    const onGiveUp = (watchAnalysisRow as jest.Mock).mock.calls.at(-1)![2] as () => void;
    await act(async () => { onGiveUp(); });
    expect(view.queryByText(PENDING)).toBeNull();
    // The calm verdict is NOT put back over a read that never finished (CUL-1277): the
    // honest not-read-yet frame, with its retry.
    expect(view.queryByText('Keep an eye out')).toBeNull();
    expect(view.getByText('Try again')).toBeTruthy();
  });

  it('a stale pending row on mount whose watch gives up ends in a retry too', async () => {
    mockRow = row({ status: 'pending', recommendation: null });
    const view = render(<VomitAnalysisSection eventId="rr-9" petId="pet-1" petName="Rex" hasPhoto />);
    await waitFor(() => expect(watchAnalysisRow as jest.Mock).toHaveBeenCalledTimes(1));
    expect(view.getByText(PENDING)).toBeTruthy();
    const onGiveUp = (watchAnalysisRow as jest.Mock).mock.calls.at(-1)![2] as () => void;
    await act(async () => { onGiveUp(); });
    expect(view.queryByText(PENDING)).toBeNull();
    expect(view.getByText('Try again')).toBeTruthy();
  });
});

describe('VomitAnalysisSection — an escalation outlives a failed re-read (CUL-812)', () => {
  afterEach(() => { mockRow = null; });

  it('a failed row still holding worth_a_call renders the ESCALATION, not the error frame', async () => {
    // The defect: the failure write upserts status:'failed' over a row the record
    // already escalated, and 'failed' renders BEFORE the card. The owner is shown an
    // error where a "worth a call" belongs — which reads as nothing was found, on the
    // one surface built never to reassure.
    mockRow = row({ status: 'failed', recommendation: 'worth_a_call', read_text: 'There is blood visible in this one.', error: 'Claude API error 529' });
    const { findByText, queryByText } = render(<VomitAnalysisSection eventId="e1" petId="pet-1" petName="Rex" hasPhoto />);

    expect(await findByText('Worth a call')).toBeTruthy();
    expect(await findByText(/blood visible/)).toBeTruthy();
    // The error frame and its retry are gone — the escalation is the state now.
    expect(queryByText(/Couldn't finish reading this one/i)).toBeNull();
    expect(queryByText(/Try again/i)).toBeNull();
    // The stored transport error never reaches the owner (copy guard).
    expect(queryByText(/529/)).toBeNull();
  });

  it('a failed row with a BENIGN read keeps the honest error frame — no stale reassurance', async () => {
    // Not rescued on purpose: the failed attempt may have been reading a replaced
    // photo, so standing "keep an eye out" in front of it would be a claim about an
    // image nothing has read.
    mockRow = row({ status: 'failed', recommendation: 'monitor', read_text: 'Keep an eye on this one.' });
    const { findByText, queryByText } = render(<VomitAnalysisSection eventId="e1" petId="pet-1" petName="Rex" hasPhoto />);

    expect(await findByText(/Couldn't finish reading this one/i)).toBeTruthy();
    expect(await findByText(/Try again/i)).toBeTruthy();
    expect(queryByText('Keep an eye out')).toBeNull();
  });

  it('a failed row with no read at all is unchanged — the retry frame', async () => {
    mockRow = row({ status: 'failed' });
    const { findByText } = render(<VomitAnalysisSection eventId="e1" petId="pet-1" petName="Rex" hasPhoto />);
    expect(await findByText(/Couldn't finish reading this one/i)).toBeTruthy();
    expect(await findByText(/Try again/i)).toBeTruthy();
  });
});

// ── CUL-803 — the read card, the observations grid and the fold ───────────────
//
// The section's job in this PR is composition: it owns the fold's STATE (so a re-render
// never drops what the owner folded) and hands the rest to the two shared components,
// which carry their own tests. What is pinned here is the wiring — that the fold reaches
// the store keyed by pet AND event, and that a device whose storage cannot answer shows
// the owner every finding rather than hiding them.
describe('VomitAnalysisSection — the observations fold (§5.3)', () => {
  afterEach(async () => {
    mockRow = null;
    await AsyncStorage.clear();
    jest.restoreAllMocks();
  });

  const READ = row({
    status: 'completed', recommendation: 'monitor',
    read_text: 'Yellow, foamy, mostly bile.',
    colour: 'yellow', consistency: 'foamy', contents: ['bile'], blood_present: 'none_visible',
  });

  it('folds to a strip that names the findings and counts them, and re-opens from it', async () => {
    mockRow = READ;
    const { findByText, getByText, queryByText } = render(
      <VomitAnalysisSection eventId="ev-1" petId="pet-A" petName="Biscuit" hasPhoto />,
    );
    await findByText('Keep an eye out');
    expect(getByText('Yellow')).toBeTruthy();

    fireEvent.press(getByText('Keep it compact'));
    await waitFor(() => expect(queryByText('Yellow')).toBeNull());
    expect(getByText(/4 findings/)).toBeTruthy();
    // The READ is never folded — an escalation and its sentence stay on screen at every
    // fold state, which is the whole reason only the facts are foldable.
    expect(getByText('Keep an eye out')).toBeTruthy();
    expect(getByText('Yellow, foamy, mostly bile.')).toBeTruthy();

    fireEvent.press(getByText("What's visible"));
    await waitFor(() => expect(getByText('Yellow')).toBeTruthy());
  });

  it('persists per pet AND per event — a fold on one incident is not a fold on the next', async () => {
    mockRow = READ;
    const first = render(<VomitAnalysisSection eventId="ev-1" petId="pet-A" petName="Biscuit" hasPhoto />);
    await first.findByText('Keep an eye out');
    fireEvent.press(first.getByText('Keep it compact'));
    await waitFor(() => expect(first.queryByText('Yellow')).toBeNull());
    // The screen folds immediately and the store follows (the write is fire-and-forget by
    // design), so wait on the WRITE, not on the render — otherwise the remount below races
    // it and this test measures scheduling rather than persistence.
    await waitFor(async () => expect(await readObservationFold('pet-A', 'ev-1')).toBe(true));
    first.unmount();

    // The same record, re-opened: folded.
    const again = render(<VomitAnalysisSection eventId="ev-1" petId="pet-A" petName="Biscuit" hasPhoto />);
    await waitFor(() => expect(again.getByText(/4 findings/)).toBeTruthy());
    again.unmount();

    // A different incident, and the same event id under a different pet: both open.
    const other = render(<VomitAnalysisSection eventId="ev-2" petId="pet-A" petName="Biscuit" hasPhoto />);
    await waitFor(() => expect(other.getByText('Yellow')).toBeTruthy());
    other.unmount();
    const otherPet = render(<VomitAnalysisSection eventId="ev-1" petId="pet-B" petName="Rex" hasPhoto />);
    await waitFor(() => expect(otherPet.getByText('Yellow')).toBeTruthy());
  });

  it('a read that has not answered leaves the findings VISIBLE (C-12)', async () => {
    // The direction matters: a storage failure must never hide a fact. `null` from the
    // store is "did not answer", and only a true `folded` may collapse the grid.
    // Restored in a `finally` rather than left to `restoreAllMocks`: AsyncStorage's own
    // jest mock IS a jest.fn, so restoring a spy over it does not reliably drop the
    // rejection — and a leaked one makes every later persistence assertion in this file
    // read "did not answer" while still passing for the wrong reason.
    const getItem = jest.spyOn(AsyncStorage, 'getItem').mockRejectedValue(new Error('storage gone'));
    try {
      mockRow = READ;
      const { findByText, getByText } = render(
        <VomitAnalysisSection eventId="ev-1" petId="pet-A" petName="Biscuit" hasPhoto />,
      );
      await findByText('Keep an eye out');
      expect(getByText('Yellow')).toBeTruthy();
    } finally {
      getItem.mockRestore();
    }
  });
});

// ── CUL-803 — the seam the fold control created (C-5) ─────────────────────────
//
// `Re-run analysis` used to sit under inert text (the last observation row). The fold
// put a touchable there instead — `Keep it compact` when the grid is open, the strip when
// it is shut — flush against it, with no margin and no container gap between them. Two
// controls with facing hitSlop at a zero gap overlap, and the overlap is asymmetric in
// the worst direction: `Re-run analysis` costs an API call and replaces the read.
//
// The fix is the one C-5 prescribes for controls that are already flush — grow the BOX,
// drop the slop — so the invariant to pin is that neither side reaches into the other.
describe('VomitAnalysisSection — the fold control and Re-run analysis do not share hit area (C-5)', () => {
  afterEach(async () => {
    mockRow = null;
    await AsyncStorage.clear();
  });

  const READ = row({
    status: 'completed', recommendation: 'monitor', read_text: 'Yellow, foamy, mostly bile.',
    colour: 'yellow', consistency: 'foamy', contents: ['bile'], blood_present: 'none_visible',
  });

  it('neither the expanded fold control nor Re-run analysis reaches toward the other', async () => {
    mockRow = READ;
    const { findByText, getByText } = render(
      <VomitAnalysisSection eventId="ev-1" petId="pet-A" petName="Biscuit" hasPhoto />,
    );
    await findByText('Keep an eye out');
    const fold = owningTouchable(getByText('Keep it compact'));
    const rerun = owningTouchable(getByText('Re-run analysis'));
    expect(fold).not.toBeNull();
    expect(rerun).not.toBeNull();
    // They are separate responders (a shared one would be its own defect — C-6), and the
    // rendered separation between them is zero, so the facing slop must be zero too.
    expect(touchableToken(fold)).not.toBe(touchableToken(rerun));
    expect(facing(fold, 'bottom') + facing(rerun, 'top')).toBe(0);
  });

  it('the strip keeps its whole 44pt box when folded — Re-run does not reach into it', async () => {
    mockRow = READ;
    const { findByText, getByText } = render(
      <VomitAnalysisSection eventId="ev-1" petId="pet-A" petName="Biscuit" hasPhoto />,
    );
    await findByText('Keep an eye out');
    fireEvent.press(getByText('Keep it compact'));
    await waitFor(() => expect(getByText(/4 findings/)).toBeTruthy());
    const strip = owningTouchable(getByText("What's visible"));
    const rerun = owningTouchable(getByText('Re-run analysis'));
    expect(touchableToken(strip)).not.toBe(touchableToken(rerun));
    expect(facing(strip, 'bottom') + facing(rerun, 'top')).toBe(0);
  });

  it('both controls carry the 44pt floor in their own box, since the slop is gone', async () => {
    mockRow = READ;
    const { findByText, getByText } = render(
      <VomitAnalysisSection eventId="ev-1" petId="pet-A" petName="Biscuit" hasPhoto />,
    );
    await findByText('Keep an eye out');
    for (const label of ['Keep it compact', 'Re-run analysis']) {
      expect(flat(owningTouchable(getByText(label))).minHeight).toBe(44);
    }
  });
});

// ── CUL-803 — the two rules the adversarial pass added ────────────────────────
describe('VomitAnalysisSection — an escalation’s facts never fold (§5.3)', () => {
  afterEach(async () => {
    mockRow = null;
    await AsyncStorage.clear();
    // The C-12 test above spies `AsyncStorage.getItem` into rejecting; without this, a
    // later store read answers `null` ("did not answer") and every persistence assertion
    // in this file silently measures the wrong thing.
    jest.restoreAllMocks();
  });

  it('offers no fold on a worth_a_call — the facts justifying it stay on screen', async () => {
    // The named slots go in row order and every builder pushes the descriptive rows
    // first, so Blood / Foreign material are ALWAYS the rows a fold would compress. On an
    // escalation that leaves the verdict on screen with every fact behind a tap, on the
    // one surface D3 exists so an owner can turn the phone around to a vet.
    mockRow = row({
      status: 'completed', recommendation: 'worth_a_call',
      read_text: 'There are streaks that look like blood in this photo.',
      colour: 'brown', consistency: 'chunky', contents: ['undigested_food'],
      blood_present: 'fresh_red', foreign_material_present: 'yes',
      foreign_material_note: 'a piece of green plastic',
    });
    const { findByText, getByText, queryByText } = render(
      <VomitAnalysisSection eventId="ev-1" petId="pet-A" petName="Biscuit" hasPhoto />,
    );
    // CUL-2675 (a): blood on an earlier-rule read says the floor's words.
    await findByText('Call your vet today');
    expect(queryByText('Keep it compact')).toBeNull();
    expect(getByText('Fresh red')).toBeTruthy();
    expect(getByText('a piece of green plastic')).toBeTruthy();
  });

  it('a fold stored before the read escalated is overridden, never honoured', async () => {
    // A re-analysis can turn a folded `monitor` into a `worth_a_call`. The stored fold is
    // still in the blob; the gate has to beat it, not race it.
    await setObservationFold('pet-A', 'ev-1', true, '2026-09-05T12:00:00.000Z');
    mockRow = row({
      status: 'completed', recommendation: 'worth_a_call', read_text: 'Blood is visible.',
      colour: 'brown', consistency: 'liquid', blood_present: 'fresh_red',
    });
    const { findByText, getByText, queryByText } = render(
      <VomitAnalysisSection eventId="ev-1" petId="pet-A" petName="Biscuit" hasPhoto />,
    );
    // CUL-2675 (a): blood on an earlier-rule read says the floor's words.
    await findByText('Call your vet today');
    expect(getByText('Fresh red')).toBeTruthy();
    expect(queryByText(/findings/)).toBeNull();
  });
});

// ── CUL-2142 — an owner-set red flag keeps the facts open, whatever the verdict ──────
//
// An owner edit writes the structured fields and leaves `recommendation` alone, so a
// `monitor` row can carry fresh blood. The fold gate read the verdict only and folded it.
// Each red-flag field is pinned on its own over a quiet verdict, with a stored fold in the
// blob, beside a control that proves the same row without the flag DOES fold.
describe('VomitAnalysisSection — a red flag under a quiet verdict never folds (CUL-2142)', () => {
  let storedFold: jest.SpyInstance | null = null;
  afterEach(async () => {
    // Restored by hand: a spy over AsyncStorage's own jest.fn survives `restoreAllMocks`
    // (the C-12 test's note), and a leaked fold would fold the next suite's grids.
    storedFold?.mockRestore();
    storedFold = null;
    mockRow = null;
    mockEditorSave = null;
    await AsyncStorage.clear();
    jest.restoreAllMocks();
  });

  // The stored fold is served straight from `getItem`. An earlier `restoreAllMocks` in this
  // file can leave AsyncStorage's jest mock writing nowhere, so a fold seeded through
  // `setObservationFold` may never be read back, and every red-flag test below would pass
  // over a grid that was never going to fold. The control test is the proof it does.
  function seedStoredFold(): jest.SpyInstance {
    const blob = JSON.stringify({ 'pet-A': { 'ev-1': { state: 'folded', foldedAtIso: '2026-09-05T12:00:00.000Z' } } });
    storedFold = jest.spyOn(AsyncStorage, 'getItem').mockResolvedValue(blob);
    return storedFold;
  }

  const QUIET = {
    status: 'completed', recommendation: 'monitor', read_text: 'Yellow, foamy, mostly bile.',
    colour: 'yellow', consistency: 'foamy', contents: ['bile'], blood_present: 'none_visible',
    foreign_material_present: 'no',
  };

  it('control: the same quiet row with no red flag honours a stored fold', async () => {
    seedStoredFold();
    mockRow = row(QUIET);
    const { findByText, getByText, queryByText } = render(
      <VomitAnalysisSection eventId="ev-1" petId="pet-A" petName="Biscuit" hasPhoto />,
    );
    await findByText('Keep an eye out');
    await waitFor(() => expect(getByText(/findings/)).toBeTruthy());
    expect(queryByText('Yellow')).toBeNull();
  });

  it.each([
    ['blood_present', 'fresh_red', 'Fresh red'],
    ['blood_present', 'coffee_ground', 'Dark / older blood'],
    ['foreign_material_present', 'yes', 'Possible'],
  ])('%s = %s: a stored fold is overridden and no fold is offered', async (field, value, shown) => {
    const stored = seedStoredFold();
    mockRow = row({ ...QUIET, [field]: value });
    const { findByText, getByText, queryByText } = render(
      <VomitAnalysisSection eventId="ev-1" petId="pet-A" petName="Biscuit" hasPhoto />,
    );
    await findByText(shown);
    // The verdict is untouched: still the quiet card. Only the fold changed.
    expect(getByText('Keep an eye out')).toBeTruthy();
    // Let the stored fold's read answer, then check it was beaten, not raced.
    await waitFor(() => expect(stored).toHaveBeenCalledWith(OBSERVATION_FOLD_STORAGE_KEY));
    await act(async () => {});
    expect(getByText(shown)).toBeTruthy();
    expect(getByText('Yellow')).toBeTruthy();
    expect(queryByText(/findings/)).toBeNull();
    expect(queryByText('Keep it compact')).toBeNull();
  });

  it('the owner editing in fresh blood takes the fold control away at once', async () => {
    mockRow = row(QUIET);
    const { findByText, getByText, queryByText } = render(
      <VomitAnalysisSection eventId="ev-1" petId="pet-A" petName="Biscuit" hasPhoto />,
    );
    await findByText('Keep an eye out');
    expect(getByText('Keep it compact')).toBeTruthy();
    fireEvent.press(getByText('Edit'));
    await waitFor(() => expect(mockEditorSave).not.toBeNull());
    const { deriveEditedFields } = jest.requireMock('../../lib/analysis') as { deriveEditedFields: jest.Mock };
    deriveEditedFields.mockReturnValueOnce(['blood_present']);
    await act(async () => {
      mockEditorSave?.({
        colour: 'yellow', consistency: 'foamy', contents: ['bile'],
        blood_present: 'fresh_red', foreign_material_present: 'no', foreign_material_note: null,
        description: null,
      });
    });
    await findByText('Fresh red');
    // The stored verdict is the owner's to keep (CUL-2141 rules on it); the facts stay open.
    expect(getByText('Keep an eye out')).toBeTruthy();
    expect(queryByText('Keep it compact')).toBeNull();
  });
});

// ── CUL-1356 — an Edit on a stale screen never writes the old read over a newer one ─────
//
// The counterexample: the screen shows W0 (calm, no blood); the photo is replaced and R1
// lands underneath (Worth a call, fresh red) without the section re-reading. The owner taps
// Edit on the stale grid, changes Colour and saves. The save must carry what the screen
// showed, so the compare-and-set (lib/analysis, proven against a fake PostgREST in
// lib/analysis.test.ts) matches nothing; the section then re-reads, shows R1 and says so.
describe('VomitAnalysisSection — an Edit on a stale screen (CUL-1356)', () => {
  const W0 = {
    status: 'completed', recommendation: 'monitor', read_text: 'Yellow, foamy, mostly bile.',
    colour: 'yellow', consistency: 'foamy', contents: ['bile'], blood_present: 'none_visible',
    foreign_material_present: 'no',
  };
  const R1 = {
    ...W0, recommendation: 'worth_a_call', read_text: 'Fresh red blood is worth a call to your vet.',
    blood_present: 'fresh_red', visual_flags: ['fresh_blood'],
  };
  const lib = () => jest.requireMock('../../lib/analysis') as { saveVomitFieldEdits: jest.Mock; deriveEditedFields: jest.Mock };
  afterEach(() => {
    mockRow = null;
    mockEditorSave = null;
    jest.restoreAllMocks();
  });

  async function editOnStaleGrid(answer: { outcome: string; error: string | null }) {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    mockRow = row(W0);
    const tree = render(<VomitAnalysisSection eventId="ev-1" petId="pet-A" petName="Biscuit" hasPhoto />);
    await tree.findByText('Keep an eye out');
    expect(tree.getByText('None visible')).toBeTruthy();
    // R1 lands in the record; nothing tells this screen.
    mockRow = row(R1);
    fireEvent.press(tree.getByText('Edit'));
    await waitFor(() => expect(mockEditorSave).not.toBeNull());
    lib().deriveEditedFields.mockReturnValueOnce(['colour']);
    lib().saveVomitFieldEdits.mockClear().mockResolvedValueOnce(answer);
    await act(async () => {
      mockEditorSave?.({
        colour: 'clear', consistency: 'foamy', contents: ['bile'], blood_present: 'none_visible',
        foreign_material_present: 'no', foreign_material_note: null, description: null,
      });
    });
    return { tree, alert };
  }

  it('the save carries the read on screen, and a refusal shows the newer read and says so', async () => {
    const { tree, alert } = await editOnStaleGrid({ outcome: 'read_changed', error: null });
    // The write was conditioned on W0: its verdict, its words and its no-blood finding.
    expect(lib().saveVomitFieldEdits).toHaveBeenCalledTimes(1);
    const [, , shown] = lib().saveVomitFieldEdits.mock.calls[0];
    expect(shown).toEqual(expect.objectContaining({
      recommendation: 'monitor', read_text: W0.read_text, blood_present: 'none_visible', colour: 'yellow',
    }));
    expect(alert).toHaveBeenCalledWith('This note changed', expect.any(String));
    // R1 is on screen, and the owner's stale "None visible" never replaced it locally either.
    expect(await tree.findByText('Fresh red')).toBeTruthy();
    expect(tree.getByText('Call your vet today')).toBeTruthy();
    // The owner's Colour change is not on screen as if it saved.
    expect(tree.getByText('Yellow')).toBeTruthy();
    expect(tree.queryByText('None visible')).toBeNull();
    expect(tree.queryByText('Keep an eye out')).toBeNull();
  });

  it('a save that failed outright is said as a failure, and the screen is left as it was', async () => {
    const { tree, alert } = await editOnStaleGrid({ outcome: 'failed', error: 'network' });
    expect(alert).toHaveBeenCalledWith('Could not save', 'Try again in a moment.');
    expect(alert).not.toHaveBeenCalledWith('This note changed', expect.any(String));
    expect(tree.getByText('Keep an eye out')).toBeTruthy();
  });

  it('control: a save over the read still in the record commits the edit, and says nothing', async () => {
    const { tree, alert } = await editOnStaleGrid({ outcome: 'written', error: null });
    expect(alert).not.toHaveBeenCalled();
    expect(await tree.findByText('Clear')).toBeTruthy();
    expect(tree.getByText('Keep an eye out')).toBeTruthy();
  });
});

// CUL-1356, adversarial round 1 — the swap can come with the editor OPEN. The wait line's
// re-read (a `call_today` that may wait) puts a newer row on screen without remounting the
// editor, whose draft still holds the old read. The save must compare against the read the
// editor opened on: a compare built from the swapped row matches the record and lands the
// stale "None visible" over fresh red, owner-stamped. Reproduced by the reviewer before the fix.
describe('VomitAnalysisSection — an Edit left open while a newer read swaps in (CUL-1356)', () => {
  const STAMP = ['engines_v3_en3', 'engines_v3_en4'];
  const PHOTO = '6f1c0d2e-1111-4a5b-9c3d-000000000001';
  const AT = new Date(2026, 6, 15, 21, 0);
  const iso = (d: Date) => d.toISOString();
  let nowSpy: jest.SpyInstance;
  const waitRow = (over: Record<string, unknown> = {}) => row({
    recommendation: 'worth_a_call', tier: 'call_today', engine_flags: STAMP, contextual_flags: ['repeated_vomiting'], visual_flags: [],
    colour: 'yellow', consistency: 'foamy', contents: ['bile'], blood_present: 'none_visible', foreign_material_present: 'no',
    read_text: 'Repeated vomiting.',
    may_wait: true, photo_set_key: PHOTO, updated_at: iso(new Date(2026, 6, 15, 21, 30)),
    ai_raw_payload: { appears_to_show_vomit: true, recommendation: 'monitor', read_photo_set_key: PHOTO }, ...over,
  });
  beforeEach(() => {
    nowSpy = jest.spyOn(Date, 'now').mockReturnValue(new Date(2026, 6, 15, 22, 0).getTime());
    usePetStore.setState({
      pets: [{ id: 'pet-1', name: 'Rex', species: 'dog', breed: null, date_of_birth: '2020-01-01', date_of_birth_precision: 'exact', sex: 'male', weight_kg: null, photo_path: null }],
    });
    mockMayWaitFacts = {
      readAt: new Date(2026, 6, 15, 22, 0).getTime(),
      anchorAt: iso(AT), serverAttachmentIds: [PHOTO], localAttachmentIds: [PHOTO], unsynced: false,
      vomits: [{ at: iso(new Date(2026, 6, 15, 15, 0)), confidence: 'witnessed' }, { at: iso(AT), confidence: 'witnessed' }],
      stoolAt: [], lethargyAt: [], meals: [],
    };
  });
  afterEach(() => {
    nowSpy.mockRestore();
    mockRow = null; mockMayWaitFacts = null; mockEditorSave = null;
    act(() => { useMomentStore.setState({ payload: null }); });
    usePetStore.setState({ pets: [] });
    jest.restoreAllMocks();
  });

  it('the save carries the read the editor opened on, so the record refuses the stale draft', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const lib = jest.requireMock('../../lib/analysis') as { saveVomitFieldEdits: jest.Mock; deriveEditedFields: jest.Mock };
    mockRow = waitRow();
    const view = render(<VomitAnalysisSection eventId="v-wait" petId="pet-1" petName="Rex" hasPhoto />);
    await view.findByText(/^Worth a call first thing tomorrow/);
    fireEvent.press(view.getByText('Edit'));
    await waitFor(() => expect(mockEditorSave).not.toBeNull());
    const staleDraft = { colour: 'yellow', consistency: 'foamy', contents: ['bile'], blood_present: 'none_visible', foreign_material_present: 'no', foreign_material_note: null, description: null };
    // A replaced photo's read lands (fresh red, `updated_at` moves) and the wait line's re-read
    // puts it on screen while the editor stays open.
    mockRow = waitRow({ blood_present: 'fresh_red', visual_flags: ['fresh_blood'], read_text: 'Fresh red blood.', updated_at: iso(new Date(2026, 6, 15, 21, 55)) });
    act(() => { useMomentStore.setState({ payload: { kind: 'named' } as never }); });
    await waitFor(() => expect(view.queryByText(/Fresh red blood/)).toBeTruthy());
    lib.deriveEditedFields.mockReturnValueOnce(['blood_present']);
    lib.saveVomitFieldEdits.mockClear().mockResolvedValueOnce({ outcome: 'read_changed', error: null });
    await act(async () => { mockEditorSave?.(staleDraft); });
    expect(lib.saveVomitFieldEdits).toHaveBeenCalledTimes(1);
    const [, , shown] = lib.saveVomitFieldEdits.mock.calls[0];
    expect(shown).toEqual(expect.objectContaining({ blood_present: 'none_visible', read_text: 'Repeated vomiting.', visual_flags: [] }));
    expect(alert).toHaveBeenCalledWith('This note changed', expect.any(String));
    expect(view.getByText('Fresh red')).toBeTruthy();
  });
});

describe('VomitAnalysisSection — the RECORD re-opens a fold (§5.3)', () => {
  afterEach(async () => {
    mockRow = null;
    await AsyncStorage.clear();
    // The C-12 test above spies `AsyncStorage.getItem` into rejecting; without this, a
    // later store read answers `null` ("did not answer") and every persistence assertion
    // in this file silently measures the wrong thing.
    jest.restoreAllMocks();
  });

  const BENIGN = row({
    status: 'completed', recommendation: 'monitor', read_text: 'Yellow, foamy, mostly bile.',
    colour: 'yellow', consistency: 'foamy', contents: ['bile'], blood_present: 'none_visible',
  });

  it('a re-analysis landing NEW findings opens the grid it landed in', async () => {
    // `Re-run analysis` renders in the folded state — it is the control directly under the
    // strip. Without this rule a new blood finding lands behind a summary the owner has
    // already dismissed as read. The verdict was never folded; the FACT was.
    mockRow = BENIGN;
    const { findByText, getByText, queryByText, rerender } = render(
      <VomitAnalysisSection eventId="ev-1" petId="pet-A" petName="Biscuit" hasPhoto />,
    );
    await findByText('Keep an eye out');
    fireEvent.press(getByText('Keep it compact'));
    await waitFor(() => expect(queryByText('Yellow')).toBeNull());

    // The owner presses the control that sits directly under the strip. The re-read
    // carries a finding the folded summary did not.
    mockRow = row({ ...BENIGN, blood_present: 'fresh_red' });
    await act(async () => { fireEvent.press(getByText('Re-run analysis')); });
    // …and the watch it opens resolves with the new row.
    const call = (watchAnalysisRow as jest.Mock).mock.calls.at(-1);
    expect(call).toBeTruthy();
    await act(async () => { await (call![1] as () => Promise<unknown>)(); });
    rerender(<VomitAnalysisSection eventId="ev-1" petId="pet-A" petName="Biscuit" hasPhoto />);

    await waitFor(() => expect(getByText('Fresh red')).toBeTruthy());
    expect(queryByText(/findings/)).toBeNull();
    // …and the store forgets it, so returning later meets the new findings open too.
    await waitFor(async () => expect(await readObservationFold('pet-A', 'ev-1')).toBe(false));
  });

  it('a re-render that changes NOTHING leaves the fold alone', async () => {
    // The other direction, and the one a naive implementation breaks: the fold must
    // survive its own screen re-rendering, and must survive the row arriving at all.
    mockRow = BENIGN;
    const { findByText, getByText, queryByText, rerender } = render(
      <VomitAnalysisSection eventId="ev-1" petId="pet-A" petName="Biscuit" hasPhoto />,
    );
    await findByText('Keep an eye out');
    fireEvent.press(getByText('Keep it compact'));
    await waitFor(() => expect(queryByText('Yellow')).toBeNull());
    rerender(<VomitAnalysisSection eventId="ev-1" petId="pet-A" petName="Biscuit" hasPhoto />);
    rerender(<VomitAnalysisSection eventId="ev-1" petId="pet-A" petName="Biscuit" hasPhoto />);
    expect(getByText(/4 findings/)).toBeTruthy();
  });
});

// ── The read's arrival (CUL-804, §7) ─────────────────────────────────────────
// The pair that decides whether the flourish is earned. Both cases paint the same
// "Reading the photo…" box on their first frame, and only one of them WAITED for
// anything: the section reads its local row on every mount, including the mount that
// happens when an owner opens an incident from History months later.
describe('VomitAnalysisSection — the arrival fires only for a read the screen waited for', () => {
  let configureNext: jest.SpyInstance;
  beforeEach(() => {
    // A reader with motion ON, known before the first render: production's shape once the
    // root gate has the OS answer (CUL-1123). Unseeded, the store is unknown, which reads
    // as still, so the arrival never runs: the positive tests below would fail and the
    // negative ones would pass over nothing.
    useReducedMotionStore.setState({ reduceMotion: false, gateOpen: true });
    configureNext = jest.spyOn(LayoutAnimation, 'configureNext').mockImplementation(() => {});
    (watchAnalysisRow as jest.Mock).mockClear();
  });
  afterEach(() => {
    configureNext.mockRestore();
    mockRow = null;
    // Still mounted here (the renderer's cleanup runs after this hook), so the reset
    // re-renders the section: inside act, or React warns.
    act(() => __resetReducedMotionForTest());
  });

  it('a read already in the record on open: no arrival, not one `configureNext`', async () => {
    mockRow = row({
      status: 'completed',
      recommendation: 'monitor',
      read_text: 'Yellow, foamy, mostly bile.',
    });
    const { findByText } = render(
      <VomitAnalysisSection eventId="old-1" petId="pet-1" petName="Rex" hasPhoto />,
    );
    expect(await findByText('Keep an eye out')).toBeTruthy();
    // PAST beat 2's lag before asserting: the box opens 80ms behind the rail, so an
    // assertion taken the moment the text appears passes whether or not an arrival was
    // started, and would not notice the fetch frame being counted as a wait.
    await act(async () => { await new Promise((r) => setTimeout(r, FOLD_MOTION.railLagMs + 20)); });
    // The fetch frame is not a wait. Nothing animated on the way to this read.
    expect(configureNext).not.toHaveBeenCalled();
  });

  // CUL-827 (adversarial #1). The first-load box is on screen for a frame on every open,
  // and it used to survive in the stage's memory: a re-read over an escalation that never
  // left the screen then "arrived" on landing, clipping the card and fading a ghost
  // "Reading the photo…" over it. Mutation-proven against the re-seed in arrivalMotion.
  it('a re-run over an escalation that stayed on screen does NOT replay the arrival', async () => {
    mockRow = row({ status: 'completed', recommendation: 'worth_a_call', read_text: 'Worth a call to your vet.' });
    const view = render(<VomitAnalysisSection eventId="rr-arr-1" petId="pet-1" petName="Rex" hasPhoto />);
    fireEvent.press(await view.findByText('Re-run analysis'));
    await waitFor(() => expect(watchAnalysisRow as jest.Mock).toHaveBeenCalledTimes(1));
    mockRow = row({ status: 'completed', recommendation: 'worth_a_call', read_text: 'Still worth a call.' });
    const check = (watchAnalysisRow as jest.Mock).mock.calls.at(-1)![1] as () => Promise<boolean>;
    await act(async () => { await check(); });
    expect(view.queryByTestId('incident-read-ghost')).toBeNull();
    expect(view.queryByTestId('incident-read-clip')).toBeNull();
    await act(async () => { await new Promise((r) => setTimeout(r, FOLD_MOTION.railLagMs + 20)); });
    expect(configureNext).not.toHaveBeenCalled();
    expect(view.getByText('Still worth a call.')).toBeTruthy();
  });

  it('…while a re-run over a CALM read, which did show the box, still arrives once', async () => {
    mockRow = row({ status: 'completed', recommendation: 'monitor', read_text: 'Keep an eye on this one.' });
    const view = render(<VomitAnalysisSection eventId="rr-arr-2" petId="pet-1" petName="Rex" hasPhoto />);
    fireEvent.press(await view.findByText('Re-run analysis'));
    await waitFor(() => expect(watchAnalysisRow as jest.Mock).toHaveBeenCalledTimes(1));
    mockRow = row({ status: 'completed', recommendation: 'worth_a_call', read_text: 'Worth a call to your vet.' });
    const check = (watchAnalysisRow as jest.Mock).mock.calls.at(-1)![1] as () => Promise<boolean>;
    await act(async () => { await check(); });
    await act(async () => { await new Promise((r) => setTimeout(r, FOLD_MOTION.railLagMs + 20)); });
    expect(configureNext).toHaveBeenCalledTimes(1);
  });

  it('a read that lands while the screen waits: the box opens once', async () => {
    mockRow = row({ status: 'pending', recommendation: null });
    const { findByText } = render(
      <VomitAnalysisSection eventId="new-1" petId="pet-1" petName="Rex" hasPhoto />,
    );
    await waitFor(() => expect(watchAnalysisRow as jest.Mock).toHaveBeenCalledTimes(1));
    expect(configureNext).not.toHaveBeenCalled();

    mockRow = row({
      status: 'completed',
      recommendation: 'worth_a_call',
      read_text: 'Worth a call to your vet.',
    });
    const check = (watchAnalysisRow as jest.Mock).mock.calls.at(-1)![1] as () => Promise<boolean>;
    await act(async () => { await check(); });
    expect(await findByText('Worth a call')).toBeTruthy();

    // Beat 2 is 80ms behind the rail, and fires exactly once.
    await act(async () => { await new Promise((r) => setTimeout(r, FOLD_MOTION.railLagMs + 20)); });
    expect(configureNext).toHaveBeenCalledTimes(1);
  });

  it('the section wires the CARD\'s own measurement to the rail, not the block\'s', async () => {
    // The motion suite proves the rail must not measure the section block; only this
    // proves the real section actually hands the card's `onMeasure` to the arrival. A
    // section that forgot it would degrade silently to "the rail rides the box".
    mockRow = row({ status: 'pending', recommendation: null });
    const view = render(
      <VomitAnalysisSection eventId="new-2" petId="pet-1" petName="Rex" hasPhoto />,
    );
    await waitFor(() => expect(watchAnalysisRow as jest.Mock).toHaveBeenCalledTimes(1));
    // The pending box's own geometry — without it the rail beat degrades to riding the
    // box, which would make the assertions below pass for the wrong reason.
    await act(async () => {
      fireEvent(view.getByTestId('incident-read-pending'), 'layout', {
        nativeEvent: { layout: { x: 0, y: 22, width: 320, height: 48 } },
      });
    });

    mockRow = row({ status: 'completed', recommendation: 'monitor', read_text: 'Yellow, foamy.' });
    const check = (watchAnalysisRow as jest.Mock).mock.calls.at(-1)![1] as () => Promise<boolean>;
    await act(async () => { await check(); });

    // The card's body is the rail's track (CUL-1912, P4): it is what reports the height.
    await view.findByTestId('incident-read-card');
    const body = view.getByTestId('incident-read-body');
    expect(body.props.onLayout).toBeDefined();
    await act(async () => {
      fireEvent(body, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 320, height: 152 } } });
    });
    // The rail took the track's height — the beat actually ran.
    const rail = StyleSheet.flatten(view.getByTestId('incident-read-rail').props.style as never) as Record<string, unknown>;
    expect(rail.height).toBe(152);
    expect(rail.position).toBe('absolute');
  });
});

// ── CUL-1275 — the landing is SPOKEN ──────────────────────────────────────────
// Nothing told a screen-reader owner the read had landed — including a Worth a call. The
// announcement rides the FACT the arrival rides (a read was being produced, and now is
// not), but none of the arrival's visual gates: the photoless escalation that never shows
// a pending box, and the re-read over an owner's edit that lands un-animated, are the two
// cases a copied gate would have dropped, and both are pinned here.
describe('VomitAnalysisSection — the landing is announced (CUL-1275)', () => {
  const { AccessibilityInfo, Platform } = jest.requireActual<typeof import('react-native')>('react-native');
  let announce: jest.SpyInstance;
  let configureNext: jest.SpyInstance;
  const prevOS = Platform.OS;

  beforeEach(() => {
    mockRow = null;
    (watchAnalysisRow as jest.Mock).mockClear();
    (awaitAnalysisChain as jest.Mock).mockReset().mockResolvedValue(false);
    useReducedMotionStore.setState({ reduceMotion: false, gateOpen: true });
    // RN's jest preset already makes this a `jest.fn`, and `spyOn` over a mock returns
    // THAT mock, calls and all — so every earlier render in the file is still on it.
    announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
    announce.mockClear();
    configureNext = jest.spyOn(LayoutAnimation, 'configureNext').mockImplementation(() => {});
  });
  afterEach(() => {
    announce.mockRestore();
    configureNext.mockRestore();
    Platform.OS = prevOS;
    mockRow = null;
    act(() => __resetReducedMotionForTest());
  });

  // A landed row carries the change marker the server's write bumps (013's trigger), so
  // it reads as WRITTEN; a case about a wait that wrote nothing passes the old marker.
  async function land(next: Record<string, unknown>) {
    mockRow = { updated_at: '2026-09-26T12:00:05.000Z', ...next };
    const check = (watchAnalysisRow as jest.Mock).mock.calls.at(-1)![1] as () => Promise<boolean>;
    await act(async () => { await check(); });
  }

  it('a Worth a call that lands while the record is open is spoken, once', async () => {
    mockRow = row({ status: 'pending', recommendation: null });
    const view = render(<VomitAnalysisSection eventId="an-1" petId="pet-1" petName="Rex" hasPhoto />);
    await waitFor(() => expect(watchAnalysisRow as jest.Mock).toHaveBeenCalledTimes(1));
    expect(announce).not.toHaveBeenCalled();

    await land(row({ recommendation: 'worth_a_call', read_text: 'Blood in it is worth a vet’s eye today.' }));
    expect(await view.findByText('Worth a call')).toBeTruthy();
    expect(announce).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenCalledWith(readLandedCopy('Rex', 'Worth a call'));
    // CUL-1514: the record's pet, by name, in the literal sentence the hook speaks.
    expect(announce).toHaveBeenCalledWith("Rex's read: worth a call.");
  });

  // K2 (CUL-1515), mock §04: the membership is asked while the read is in flight, so the
  // landing is spoken in the card's words, never "keep an eye out" first. Literal string.
  it('a calm read a tracked finding counts lands as "part of a pattern Home is tracking"', async () => {
    mockPattern = { identity: 'reflection:vomit', noun: 'vomiting', href: '/signal/x?pet=pet-1' };
    mockRow = row({ status: 'pending', recommendation: null });
    const view = render(<VomitAnalysisSection eventId="an-k2" petId="pet-1" petName="Rex" hasPhoto />);
    await waitFor(() => expect(watchAnalysisRow as jest.Mock).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(mockReadPattern).toHaveBeenCalled());
    await land(row({ recommendation: 'monitor', tier: 'logged', engine_flags: ['engines_v3_en3'], read_text: 'Yellow, foamy.' }));
    expect(await view.findByText('Part of a pattern')).toBeTruthy();
    expect(announce.mock.calls).toEqual([["Rex's read: part of a pattern Home is tracking."]]);
    mockPattern = null;
    mockReadPattern.mockClear();
  });

  it('a calm read is spoken in the same form — silence must never mean "calm"', async () => {
    mockRow = row({ status: 'pending', recommendation: null });
    render(<VomitAnalysisSection eventId="an-2" petId="pet-1" petName="Rex" hasPhoto />);
    await waitFor(() => expect(watchAnalysisRow as jest.Mock).toHaveBeenCalledTimes(1));
    await land(row({ recommendation: 'monitor', read_text: 'Yellow, foamy, mostly bile.' }));
    expect(announce).toHaveBeenCalledWith(readLandedCopy('Rex', 'Keep an eye out'));
  });

  it('a PHOTOLESS contextual escalation is spoken — it never showed a pending box, so the arrival never runs', async () => {
    // No row yet, no photo: the section stays silent while it waits (B-363) and the
    // escalation "pops in clean". This is the case riding the arrival's edge would drop.
    mockRow = null;
    const view = render(<VomitAnalysisSection eventId="an-3" petId="pet-1" petName="Rex" hasPhoto={false} />);
    await waitFor(() => expect(watchAnalysisRow as jest.Mock).toHaveBeenCalledTimes(1));
    expect(view.toJSON()).toBeNull();

    await land(row({ recommendation: 'worth_a_call', read_text: 'Given the repeated vomiting, a call to your vet is worth it.' }));
    expect(await view.findByText('Worth a call')).toBeTruthy();
    await act(async () => { await new Promise((r) => setTimeout(r, FOLD_MOTION.railLagMs + 20)); });
    expect(configureNext).not.toHaveBeenCalled(); // no arrival…
    expect(announce).toHaveBeenCalledWith(readLandedCopy('Rex', 'Worth a call')); // …and still spoken
  });

  it('a re-read over an owner’s EDIT is spoken — the arrival is suppressed there, the words are still new', async () => {
    mockRow = row({ recommendation: 'monitor', read_text: 'Yellow, foamy.', edited_at: '2026-09-20T10:00:00.000Z' });
    const view = render(<VomitAnalysisSection eventId="an-4" petId="pet-1" petName="Rex" hasPhoto />);
    fireEvent.press(await view.findByText('Re-run analysis'));
    await waitFor(() => expect(watchAnalysisRow as jest.Mock).toHaveBeenCalledTimes(1));
    expect(announce).not.toHaveBeenCalled();

    await land(row({ recommendation: 'worth_a_call', read_text: 'Worth a call.', edited_at: '2026-09-20T10:00:00.000Z' }));
    await act(async () => { await new Promise((r) => setTimeout(r, FOLD_MOTION.railLagMs + 20)); });
    expect(configureNext).not.toHaveBeenCalled();
    expect(announce).toHaveBeenCalledWith(readLandedCopy('Rex', 'Worth a call'));
  });

  it('a failed read is spoken too — the wait ended, and the owner is told how', async () => {
    mockRow = row({ status: 'pending', recommendation: null });
    render(<VomitAnalysisSection eventId="an-5" petId="pet-1" petName="Rex" hasPhoto />);
    await waitFor(() => expect(watchAnalysisRow as jest.Mock).toHaveBeenCalledTimes(1));
    await land(row({ status: 'failed', recommendation: null }));
    expect(announce).toHaveBeenCalledWith(readLandedCopy('Rex', "Couldn't finish reading this one."));
  });

  it('a read already in the record on open says NOTHING — it did not land, it was there', async () => {
    mockRow = row({ recommendation: 'worth_a_call', read_text: 'Worth a call.' });
    const view = render(<VomitAnalysisSection eventId="an-6" petId="pet-1" petName="Rex" hasPhoto />);
    expect(await view.findByText('Worth a call')).toBeTruthy();
    expect(announce).not.toHaveBeenCalled();
  });

  it('a landing whose branch renders nothing says nothing (photoless not_enough_to_say)', async () => {
    mockRow = null;
    const view = render(<VomitAnalysisSection eventId="an-7" petId="pet-1" petName="Rex" hasPhoto={false} />);
    await waitFor(() => expect(watchAnalysisRow as jest.Mock).toHaveBeenCalledTimes(1));
    await land(row({ recommendation: 'not_enough_to_say' }));
    expect(view.toJSON()).toBeNull();
    expect(announce).not.toHaveBeenCalled();
  });

  it('never speaks a STALE read: a photoless re-run that lands on nothing says nothing', async () => {
    // A photoless Worth a call is on screen; the owner re-runs it. The section keeps
    // painting the old card through the wait (a photoless incident has no pending box),
    // then the re-read lands `not_enough_to_say` and the branch renders nothing. The line
    // the stage last reported was "Worth a call" — speaking it now would announce an
    // escalation the record no longer shows. The section's unmount report is what clears it.
    mockRow = row({ recommendation: 'worth_a_call', read_text: 'Given the repeated vomiting, a call is worth it.' });
    const view = render(<VomitAnalysisSection eventId="an-10" petId="pet-1" petName="Rex" hasPhoto={false} />);
    fireEvent.press(await view.findByText('Re-run analysis'));
    await waitFor(() => expect(watchAnalysisRow as jest.Mock).toHaveBeenCalledTimes(1));
    await land(row({ recommendation: 'not_enough_to_say' }));
    expect(view.toJSON()).toBeNull();
    expect(announce).not.toHaveBeenCalled();
  });

  // ── The adversarial pass's three breaks (CUL-1275) ──────────────────────────
  it('the GIVE-UP says nothing — the watch stopped listening, no read landed', async () => {
    // Offline open: no row, the watch exhausts its schedule, the section falls to the
    // not-enough card. Spoken, that is a not_enough_to_say over a record that may hold a
    // Worth a call the client never heard about.
    mockRow = null;
    const view = render(<VomitAnalysisSection eventId="an-11" petId="pet-1" petName="Rex" hasPhoto />);
    await waitFor(() => expect(watchAnalysisRow as jest.Mock).toHaveBeenCalledTimes(1));
    const onGiveUp = (watchAnalysisRow as jest.Mock).mock.calls.at(-1)![2] as () => void;
    await act(async () => { onGiveUp(); });
    expect(await view.findByText(/The photo wasn't read/)).toBeTruthy();
    expect(announce).not.toHaveBeenCalled();
  });

  it('a re-run the server SKIPPED says nothing — the unchanged row is not a new read', async () => {
    // Capped (or flag-off) with a real analysis stored: the server writes nothing, the
    // watch re-reads the same row, and the old verdict must not be announced as fresh.
    const stored = row({ recommendation: 'monitor', read_text: 'Yellow, foamy.', updated_at: '2026-09-20T09:00:00.000Z' });
    mockRow = stored;
    const view = render(<VomitAnalysisSection eventId="an-12" petId="pet-1" petName="Rex" hasPhoto />);
    fireEvent.press(await view.findByText('Re-run analysis'));
    await waitFor(() => expect(watchAnalysisRow as jest.Mock).toHaveBeenCalledTimes(1));
    await land(stored);
    expect(await view.findByText('Keep an eye out')).toBeTruthy();
    expect(announce).not.toHaveBeenCalled();
  });

  it('a read that lands behind an old dismissal is spoken as what the screen shows — never silence', async () => {
    // The owner hid a calm read; a later re-read failed (`dismissed_at` survives a failure
    // write); they tap Try again and a Worth a call lands. The screen says only that the
    // note is hidden, so that is what is spoken: the owner learns a read landed and where
    // it is, without the app speaking what they chose to hide.
    mockRow = row({ status: 'failed', recommendation: 'monitor', dismissed_at: '2026-09-19T08:00:00.000Z' });
    const view = render(<VomitAnalysisSection eventId="an-13" petId="pet-1" petName="Rex" hasPhoto />);
    fireEvent.press(await view.findByText('Try again'));
    await waitFor(() => expect(watchAnalysisRow as jest.Mock).toHaveBeenCalledTimes(1));
    await land(row({ recommendation: 'worth_a_call', read_text: 'Worth a call.', dismissed_at: '2026-09-19T08:00:00.000Z' }));
    expect(await view.findByText('AI note hidden')).toBeTruthy();
    expect(announce).toHaveBeenCalledWith(readLandedCopy('Rex', 'AI note hidden'));
  });

  // ── The second adversarial pass (CUL-1275) ──────────────────────────────────
  it('Show, then a SKIPPED re-run, says nothing — the owner’s own write moved the server’s marker (Q1)', async () => {
    // The local copy keeps the marker it was read with; the server's trigger moves it on
    // Show. Without the re-base, the wait began from the stale local marker and the
    // unchanged row read as written.
    mockRow = row({ recommendation: 'monitor', read_text: 'Yellow, foamy.', dismissed_at: '2026-09-19T08:00:00.000Z', updated_at: '2026-09-20T09:00:00.000Z' });
    const view = render(<VomitAnalysisSection eventId="an-14" petId="pet-1" petName="Rex" hasPhoto />);
    fireEvent.press(await view.findByText('Show'));
    // What the server now holds after the owner's Show (013's trigger bumped it).
    const afterShow = row({ recommendation: 'monitor', read_text: 'Yellow, foamy.', dismissed_at: null, updated_at: '2026-09-26T12:00:01.000Z' });
    mockRow = afterShow;
    fireEvent.press(await view.findByText('Re-run analysis'));
    await waitFor(() => expect(watchAnalysisRow as jest.Mock).toHaveBeenCalledTimes(1));
    await land(afterShow); // capped: the server wrote nothing
    expect(await view.findByText('Keep an eye out')).toBeTruthy();
    expect(announce).not.toHaveBeenCalled();
  });

  it('a Worth a call that lands just AFTER a silent give-up is still spoken (Q3)', async () => {
    mockRow = null;
    const view = render(<VomitAnalysisSection eventId="an-15" petId="pet-1" petName="Rex" hasPhoto />);
    await waitFor(() => expect(watchAnalysisRow as jest.Mock).toHaveBeenCalledTimes(1));
    const [, check, onGiveUp] = (watchAnalysisRow as jest.Mock).mock.calls.at(-1)! as [unknown, () => Promise<boolean>, () => void];
    await act(async () => { onGiveUp(); });
    expect(announce).not.toHaveBeenCalled();
    // The tick that was already inside its re-read when the schedule ran out.
    mockRow = row({ recommendation: 'worth_a_call', read_text: 'Worth a call.', updated_at: '2026-09-26T12:00:40.000Z' });
    await act(async () => { await check(); });
    expect(await view.findByText('Worth a call')).toBeTruthy();
    expect(announce).toHaveBeenCalledWith(readLandedCopy('Rex', 'Worth a call'));
  });

  // ── The third adversarial pass (CUL-1275) ───────────────────────────────────
  it('a Worth a call written where the section was NOT watching is spoken when a skipped re-run surfaces it (R1)', async () => {
    // The screen says "Keep an eye out"; a write it never observed (the photo-add re-read,
    // another device) made the server's row a Worth a call. A capped re-run writes nothing,
    // so the only change is the one the owner has never been shown — and that is a landing.
    mockRow = row({ recommendation: 'monitor', read_text: 'Yellow, foamy.', updated_at: '2026-09-20T09:00:00.000Z' });
    const view = render(<VomitAnalysisSection eventId="an-16" petId="pet-1" petName="Rex" hasPhoto />);
    expect(await view.findByText('Keep an eye out')).toBeTruthy();
    const unseen = row({ recommendation: 'worth_a_call', read_text: 'Worth a call.', updated_at: '2026-09-26T11:00:00.000Z' });
    mockRow = unseen;
    fireEvent.press(view.getByText('Re-run analysis'));
    await waitFor(() => expect(watchAnalysisRow as jest.Mock).toHaveBeenCalledTimes(1));
    await land(unseen); // skipped: nothing new written
    expect(await view.findByText('Worth a call')).toBeTruthy();
    expect(announce).toHaveBeenCalledWith(readLandedCopy('Rex', 'Worth a call'));
  });

  it('…and from the not-enough frame after a give-up (R2)', async () => {
    mockRow = null;
    const view = render(<VomitAnalysisSection eventId="an-17" petId="pet-1" petName="Rex" hasPhoto />);
    await waitFor(() => expect(watchAnalysisRow as jest.Mock).toHaveBeenCalledTimes(1));
    const onGiveUp = (watchAnalysisRow as jest.Mock).mock.calls.at(-1)![2] as () => void;
    await act(async () => { onGiveUp(); });
    const held = row({ recommendation: 'worth_a_call', read_text: 'Worth a call.', updated_at: '2026-09-26T10:00:00.000Z' });
    mockRow = held; // the server had it all along; the client never heard
    fireEvent.press(await view.findByText('Try again'));
    await waitFor(() => expect(watchAnalysisRow as jest.Mock).toHaveBeenCalledTimes(2));
    await land(held);
    expect(await view.findByText('Worth a call')).toBeTruthy();
    expect(announce).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenCalledWith(readLandedCopy('Rex', 'Worth a call'));
  });

  it('a FAILED re-run trigger never parks the section on "Reading the photo…" over a stored Worth a call (R3)', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    mockExpectLanding.mockClear();
    (triggerVomitAnalysis as jest.Mock).mockResolvedValueOnce({ error: 'FunctionsHttpError: 500' });
    mockRow = row({ recommendation: 'worth_a_call', read_text: 'Worth a call.', updated_at: '2026-09-20T09:00:00.000Z' });
    const view = render(<VomitAnalysisSection eventId="an-18" petId="pet-1" petName="Rex" hasPhoto />);
    const rerun = await view.findByText('Re-run analysis');
    await act(async () => { fireEvent.press(rerun); });
    await waitFor(() => expect(alert).toHaveBeenCalledWith('Could not start analysis', 'Try again in a moment.'));
    expect(await view.findByText('Worth a call')).toBeTruthy();
    expect(view.queryByText('Reading the photo…')).toBeNull();
    expect(announce).not.toHaveBeenCalled(); // nothing new: back to what the owner saw
    expect(mockExpectLanding).not.toHaveBeenCalled(); // and nothing expected: the same read
    alert.mockRestore();
  });

  it('a failed trigger that uncovers an UNSEEN Worth a call shows it and speaks it', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    (triggerVomitAnalysis as jest.Mock).mockResolvedValueOnce({ error: 'FunctionsHttpError: 500' });
    mockRow = row({ recommendation: 'monitor', read_text: 'Yellow, foamy.', updated_at: '2026-09-20T09:00:00.000Z' });
    const view = render(<VomitAnalysisSection eventId="an-19" petId="pet-1" petName="Rex" hasPhoto />);
    expect(await view.findByText('Keep an eye out')).toBeTruthy();
    mockRow = row({ recommendation: 'worth_a_call', read_text: 'Worth a call.', updated_at: '2026-09-26T11:00:00.000Z' });
    mockExpectLanding.mockClear();
    await act(async () => { fireEvent.press(view.getByText('Re-run analysis')); });
    expect(await view.findByText('Worth a call')).toBeTruthy();
    expect(announce).toHaveBeenCalledWith(readLandedCopy('Rex', 'Worth a call'));
    // Told outright, so a batched commit cannot drop it (F1).
    expect(mockExpectLanding).toHaveBeenCalledTimes(1);
    alert.mockRestore();
  });

  it('a failed trigger from the not-enough frame shows the SERVER’s read, and speaks it (R4, M1)', async () => {
    // "Not enough to say about this one yet" after a give-up is not a read (CUL-820). The
    // re-run's own fetch found the real row; a failed trigger shows it rather than
    // throwing it away, and never parks on the pending box.
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    mockRow = null;
    const view = render(<VomitAnalysisSection eventId="an-20" petId="pet-1" petName="Rex" hasPhoto />);
    await waitFor(() => expect(watchAnalysisRow as jest.Mock).toHaveBeenCalledTimes(1));
    const onGiveUp = (watchAnalysisRow as jest.Mock).mock.calls.at(-1)![2] as () => void;
    await act(async () => { onGiveUp(); });
    mockRow = row({ recommendation: 'worth_a_call', read_text: 'Worth a call.', updated_at: '2026-09-26T10:00:00.000Z' });
    (triggerVomitAnalysis as jest.Mock).mockResolvedValueOnce({ error: 'offline' });
    const tryIt = await view.findByText('Try again');
    await act(async () => { fireEvent.press(tryIt); });
    await waitFor(() => expect(alert).toHaveBeenCalledWith('Could not start analysis', 'Try again in a moment.'));
    expect(await view.findByText('Worth a call')).toBeTruthy();
    expect(view.queryByText('Reading the photo…')).toBeNull();
    expect(announce).toHaveBeenCalledWith(readLandedCopy('Rex', 'Worth a call'));
    alert.mockRestore();
  });

  it('the owner’s own in-flight Show survives a failed trigger’s restore (M3)', async () => {
    // Show, then Re-run before the Show reached the server: the server's copy still says
    // hidden. The restore must not put the note back behind "AI note hidden".
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const hidden = row({ recommendation: 'worth_a_call', read_text: 'Worth a call.', dismissed_at: '2026-09-19T08:00:00.000Z', updated_at: '2026-09-20T09:00:00.000Z' });
    mockRow = hidden;
    const view = render(<VomitAnalysisSection eventId="an-21" petId="pet-1" petName="Rex" hasPhoto />);
    fireEvent.press(await view.findByText('Show'));
    mockRow = hidden; // the Show's write has not landed server-side yet
    (triggerVomitAnalysis as jest.Mock).mockResolvedValueOnce({ error: 'FunctionsHttpError: 500' });
    const rerun = await view.findByText('Re-run analysis');
    await act(async () => { fireEvent.press(rerun); });
    await waitFor(() => expect(alert).toHaveBeenCalled());
    expect(await view.findByText('Worth a call')).toBeTruthy();
    expect(view.queryByText('AI note hidden')).toBeNull();
    alert.mockRestore();
  });

  // ── The fifth adversarial pass (CUL-1275) ───────────────────────────────────
  // The function's own 500 has usually WRITTEN the attempt's failure first
  // (`buildFailureWrite`: `failed` over any row that is not a Worth a call). A restore from
  // the pre-trigger read would put a calm verdict back in front of a read that just failed.
  function failWritingFailure(written: Record<string, unknown>) {
    (triggerVomitAnalysis as jest.Mock).mockImplementationOnce(async () => {
      mockRow = written;
      return { error: 'FunctionsHttpError: 500' };
    });
  }

  it('from the not-enough frame, a failed attempt shows and speaks the FAILURE, not the calm read it replaced (P1)', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    mockRow = null;
    const view = render(<VomitAnalysisSection eventId="an-22" petId="pet-1" petName="Rex" hasPhoto />);
    await waitFor(() => expect(watchAnalysisRow as jest.Mock).toHaveBeenCalledTimes(1));
    const onGiveUp = (watchAnalysisRow as jest.Mock).mock.calls.at(-1)![2] as () => void;
    await act(async () => { onGiveUp(); });
    mockRow = row({ recommendation: 'monitor', read_text: 'Yellow.', updated_at: '2026-09-26T10:00:00.000Z' });
    failWritingFailure(row({ status: 'failed', recommendation: 'monitor', read_text: 'Yellow.', updated_at: '2026-09-26T12:00:09.000Z' }));
    const tryIt = await view.findByText('Try again');
    await act(async () => { fireEvent.press(tryIt); });
    expect(await view.findByText("Couldn't finish reading this one.")).toBeTruthy();
    expect(view.queryByText('Keep an eye out')).toBeNull();
    expect(announce).not.toHaveBeenCalledWith(readLandedCopy('Rex', 'Keep an eye out'));
    expect(announce).toHaveBeenCalledWith(readLandedCopy('Rex', "Couldn't finish reading this one."));
    alert.mockRestore();
  });

  it('on the card path, a failed attempt over an unseen downgrade shows the failure too (P3)', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    mockRow = row({ recommendation: 'worth_a_call', read_text: 'Worth a call.', updated_at: '2026-09-20T09:00:00.000Z' });
    const view = render(<VomitAnalysisSection eventId="an-23" petId="pet-1" petName="Rex" hasPhoto />);
    expect(await view.findByText('Worth a call')).toBeTruthy();
    mockRow = row({ recommendation: 'monitor', read_text: 'Yellow.', updated_at: '2026-09-26T11:00:00.000Z' });
    failWritingFailure(row({ status: 'failed', recommendation: 'monitor', read_text: 'Yellow.', updated_at: '2026-09-26T12:00:09.000Z' }));
    await act(async () => { fireEvent.press(view.getByText('Re-run analysis')); });
    expect(await view.findByText("Couldn't finish reading this one.")).toBeTruthy();
    expect(announce).not.toHaveBeenCalledWith(readLandedCopy('Rex', 'Keep an eye out'));
    alert.mockRestore();
  });

  // ── The sixth adversarial pass (CUL-1275) ───────────────────────────────────
  // The post-error re-read can fail too (`fetchRow` swallows the error and returns null).
  // Then the pre-trigger copy may stand in only where the asymmetry says it is still true.
  it('when the post-error re-read FAILS, a calm pre-attempt copy is never put back or spoken', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    mockRow = null;
    const view = render(<VomitAnalysisSection eventId="an-24" petId="pet-1" petName="Rex" hasPhoto />);
    await waitFor(() => expect(watchAnalysisRow as jest.Mock).toHaveBeenCalledTimes(1));
    const onGiveUp = (watchAnalysisRow as jest.Mock).mock.calls.at(-1)![2] as () => void;
    await act(async () => { onGiveUp(); });
    mockRow = row({ recommendation: 'monitor', read_text: 'Yellow.', updated_at: '2026-09-26T10:00:00.000Z' });
    (triggerVomitAnalysis as jest.Mock).mockImplementationOnce(async () => {
      mockRow = null; // the function wrote `failed`, and the read after it fails
      return { error: 'FunctionsHttpError: 500' };
    });
    const tryIt = await view.findByText('Try again');
    await act(async () => { fireEvent.press(tryIt); });
    await waitFor(() => expect(alert).toHaveBeenCalled());
    expect(await view.findByText('Try again')).toBeTruthy();
    expect(view.queryByText('Keep an eye out')).toBeNull();
    expect(announce).not.toHaveBeenCalled();
    alert.mockRestore();
  });

  it('…but a pre-attempt Worth a call still stands in, and is spoken — a failure never overwrites one', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    mockRow = row({ recommendation: 'monitor', read_text: 'Yellow.', updated_at: '2026-09-20T09:00:00.000Z' });
    const view = render(<VomitAnalysisSection eventId="an-25" petId="pet-1" petName="Rex" hasPhoto />);
    expect(await view.findByText('Keep an eye out')).toBeTruthy();
    mockRow = row({ recommendation: 'worth_a_call', read_text: 'Worth a call.', updated_at: '2026-09-26T11:00:00.000Z' });
    (triggerVomitAnalysis as jest.Mock).mockImplementationOnce(async () => {
      mockRow = null;
      return { error: 'FunctionsHttpError: 500' };
    });
    await act(async () => { fireEvent.press(view.getByText('Re-run analysis')); });
    expect(await view.findByText('Worth a call')).toBeTruthy();
    expect(announce).toHaveBeenCalledWith(readLandedCopy('Rex', 'Worth a call'));
    alert.mockRestore();
  });

  // ── CUL-1323 — a new read clears the hide (PM-ruled 2026-09-27) ────────────────
  it('a failed Try again behind an old hide does not re-hide a NEW read the server has un-hidden (CUL-1323)', async () => {
    // The owner hid a calm read; a later re-read failed (the failure write keeps the
    // hide), so the screen shows the failed frame over a hidden row. Meanwhile a new read
    // written where this screen was not watching (a replaced photo, another device) is a
    // Worth a call, and since CUL-1323 the server cleared the hide with it. The owner
    // taps Try again and that trigger fails: the restore reads the server, and the
    // screen's older hide belongs to the OLD words — it must not be carried onto new ones.
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    mockRow = row({ status: 'failed', recommendation: 'monitor', read_text: 'Yellow, foamy.', dismissed_at: '2026-09-19T08:00:00.000Z', updated_at: '2026-09-20T09:00:00.000Z' });
    const view = render(<VomitAnalysisSection eventId="an-26" petId="pet-1" petName="Rex" hasPhoto />);
    const tryAgain = await view.findByText('Try again');
    mockRow = row({ recommendation: 'worth_a_call', read_text: 'Worth a call.', dismissed_at: null, updated_at: '2026-09-26T11:00:00.000Z' });
    (triggerVomitAnalysis as jest.Mock).mockResolvedValueOnce({ error: 'FunctionsHttpError: 500' });
    await act(async () => { fireEvent.press(tryAgain); });
    expect(await view.findByText('Worth a call')).toBeTruthy();
    expect(view.queryByText('AI note hidden')).toBeNull();
    expect(announce).toHaveBeenCalledWith(readLandedCopy('Rex', 'Worth a call'));
    alert.mockRestore();
  });

  it('a verdict this build does not know lands spoken as an escalation — the words the card renders (CUL-1277)', async () => {
    // Installed builds outlive the server: off the quiet list is an escalation, on the
    // card and in the ear alike. The announcement reads the same label function the card
    // does, so it can never be quieter than the pixels.
    mockRow = row({ status: 'pending', recommendation: null });
    const view = render(<VomitAnalysisSection eventId="an-27" petId="pet-1" petName="Rex" hasPhoto />);
    await waitFor(() => expect(watchAnalysisRow as jest.Mock).toHaveBeenCalledTimes(1));
    await land(row({ recommendation: 'call_today', read_text: 'Call your vet today.' }));
    expect(await view.findByText('Worth a call')).toBeTruthy();
    expect(announce).toHaveBeenCalledWith(readLandedCopy('Rex', 'Worth a call'));
  });

  it('is spoken on ANDROID too — the section carries no live region to cover it', async () => {
    Platform.OS = 'android';
    mockRow = row({ status: 'pending', recommendation: null });
    render(<VomitAnalysisSection eventId="an-8" petId="pet-1" petName="Rex" hasPhoto />);
    await waitFor(() => expect(watchAnalysisRow as jest.Mock).toHaveBeenCalledTimes(1));
    await land(row({ recommendation: 'worth_a_call', read_text: 'Worth a call.' }));
    expect(announce).toHaveBeenCalledWith(readLandedCopy('Rex', 'Worth a call'));
  });

  it('the section’s label is a heading, so the rotor can jump to the read', async () => {
    mockRow = row({ recommendation: 'monitor', read_text: 'Yellow, foamy.' });
    const view = render(<VomitAnalysisSection eventId="an-9" petId="pet-1" petName="Rex" hasPhoto />);
    expect(await view.findByRole('header', { name: 'AI READ' })).toBeTruthy();
  });
});

// ── EN-3 (CUL-1133): the card speaks the tier-word map ─────────────────────────
describe('VomitAnalysisSection — the tier (EN-3)', () => {
  const EN3 = ['engines_v3_en3'];
  afterEach(() => { mockRow = null; });

  it('a new-rule call now: its words, its action line, the filled rose', async () => {
    mockRow = row({ recommendation: 'worth_a_call', tier: 'call_now', engine_flags: EN3, read_text: 'Dark, gritty material.' });
    const { findByText, getByTestId, queryByText } = render(<VomitAnalysisSection eventId="t1" petId="pet-1" petName="Rex" hasPhoto />);
    await findByText('Call your vet now');
    expect(queryByText("Call your vet now. If they're closed, call an emergency clinic.")).toBeTruthy();
    expect(queryByText('Worth a call')).toBeNull();
    // The filled rose: today's worth-a-call card, not the outline.
    expect(flat(getByTestId('incident-read-card')).backgroundColor).toBe(theme.colorEventSymptomLight);
  });

  // Engines v3 PR-30c (CUL-1739): after its first day a call now quotes the read with its day, and
  // still sends the owner to a vet; inside the day, and while the event's instant is unread, "now".
  it('a call now a day after its event steps to the dated form, keeping the rose and the ask', async () => {
    const vomitAt = new Date(2026, 9, 3, 23, 40);
    mockFloorFacts = { anchor: { at: vomitAt.toISOString(), confidence: 'witnessed' }, vomits: [], courses: [], vomitRows: [], lethargy: [] };
    try {
      mockMinuteNow = vomitAt.getTime() + 24 * 3600_000 - 60_000;
      mockRow = row({ recommendation: 'worth_a_call', tier: 'call_now', engine_flags: EN3, updated_at: vomitAt.toISOString() });
      const first = render(<VomitAnalysisSection eventId="t1d" petId="pet-1" petName="Rex" hasPhoto />);
      await first.findByText('Call your vet now');
      first.unmount();

      mockMinuteNow = vomitAt.getTime() + 24 * 3600_000;
      const later = render(<VomitAnalysisSection eventId="t1e" petId="pet-1" petName="Rex" hasPhoto />);
      await later.findByText('On Oct 3, the read said: call your vet now');
      expect(later.queryByText("If you haven't spoken to your vet since, call them now. If they're closed, call an emergency clinic.")).toBeTruthy();
      expect(later.queryByText('Call your vet now')).toBeNull();
      expect(flat(later.getByTestId('incident-read-card')).backgroundColor).toBe(theme.colorEventSymptomLight);
      later.unmount();

      // A call raised a day later (a re-floor): "now" for a day from the write, then dated by it.
      mockRow = row({ recommendation: 'worth_a_call', tier: 'call_now', engine_flags: EN3, updated_at: new Date(2026, 9, 4, 23, 0).toISOString() });
      const late = render(<VomitAnalysisSection eventId="t1g" petId="pet-1" petName="Rex" hasPhoto />);
      await late.findByText('Call your vet now');
      late.unmount();
      mockMinuteNow = new Date(2026, 9, 5, 23, 0).getTime();
      const lateDated = render(<VomitAnalysisSection eventId="t1h" petId="pet-1" petName="Rex" hasPhoto />);
      await lateDated.findByText('On Oct 4, the read said: call your vet now');
      lateDated.unmount();

      // CUL-1759: a stamped read hidden this morning keeps its date; the Hide moved only updated_at.
      mockMinuteNow = vomitAt.getTime() + 3 * 24 * 3600_000;
      mockRow = row({
        recommendation: 'worth_a_call', tier: 'call_now', engine_flags: EN3,
        call_said_at: vomitAt.toISOString(),
        updated_at: new Date(vomitAt.getTime() + 3 * 24 * 3600_000 - 3600_000).toISOString(),
      });
      const hidden = render(<VomitAnalysisSection eventId="t1i" petId="pet-1" petName="Rex" hasPhoto />);
      await hidden.findByText('On Oct 3, the read said: call your vet now');
      hidden.unmount();

      // The event's instant unread: the loud form stands.
      mockFloorFacts = null;
      const unread = render(<VomitAnalysisSection eventId="t1f" petId="pet-1" petName="Rex" hasPhoto />);
      await unread.findByText('Call your vet now');
    } finally {
      mockFloorFacts = null;
      mockMinuteNow = null;
    }
  });

  it('a new-rule call today: its own words, and the rose OUTLINE on the plain surface', async () => {
    mockRow = row({ recommendation: 'worth_a_call', tier: 'call_today', engine_flags: EN3 });
    const { findByText, getByTestId, queryByText } = render(<VomitAnalysisSection eventId="t2" petId="pet-1" petName="Rex" hasPhoto />);
    await findByText('Call your vet today');
    // No contextual flag on the row, so the call did not come from the record alone: no
    // leave to wait (CUL-1510), call now's after-hours path instead.
    expect(queryByText(/first thing tomorrow/)).toBeNull();
    expect(queryByText("Call your vet today. If they're closed, call an emergency clinic.")).toBeTruthy();
    expect(flat(getByTestId('incident-read-card')).backgroundColor).toBe(theme.colorSurface);
    expect(flat(getByTestId('incident-read-card')).borderColor).toBe(theme.colorEventSymptom);
  });

  it('an earlier-rule call keeps today\'s card: the words, no action line, no disclosure', async () => {
    mockRow = row({ recommendation: 'worth_a_call', read_text: 'Worth a call.', error: 'timeout' });
    const { findByText, queryByTestId, queryByText } = render(<VomitAnalysisSection eventId="t3" petId="pet-1" petName="Rex" hasPhoto />);
    await findByText('Worth a call');
    expect(queryByText(/If they're closed/)).toBeNull();
    expect(queryByTestId('incident-read-disclosure')).toBeNull();
  });

  it('a tier call over a quiet verdict (a rolled-back write) is still the call, at a failed status', async () => {
    mockRow = row({ status: 'failed', recommendation: 'monitor', tier: 'call_today', engine_flags: EN3 });
    const { findByText } = render(<VomitAnalysisSection eventId="t4" petId="pet-1" petName="Rex" hasPhoto />);
    await findByText('Call your vet today');
  });

  it('status ahead of tier: a failed row\'s earlier "logged" is not stood as the read', async () => {
    mockRow = row({ status: 'failed', recommendation: 'monitor', tier: 'logged', engine_flags: EN3, read_text: 'One photo can’t tell you much.' });
    const { findByText, queryByText } = render(<VomitAnalysisSection eventId="t5" petId="pet-1" petName="Rex" hasPhoto />);
    await findByText(/Couldn't finish reading this one\./);
    expect(queryByText('Keep an eye out')).toBeNull();
  });

  it('a call held only in the tier (the verdict NULL) still stands on the record, with a photo and without', async () => {
    mockRow = row({ recommendation: null, tier: 'call_now', engine_flags: EN3 });
    const withPhoto = render(<VomitAnalysisSection eventId="t8" petId="pet-1" petName="Rex" hasPhoto />);
    await withPhoto.findByText('Call your vet now');
    withPhoto.unmount();
    mockRow = row({ recommendation: 'not_enough_to_say', tier: 'call_today', engine_flags: EN3 });
    const photoless = render(<VomitAnalysisSection eventId="t9" petId="pet-1" petName="Rex" hasPhoto={false} />);
    await photoless.findByText('Call your vet today');
  });

  it('an UNSTAMPED quiet verdict beside a call tier draws the rose, never a grey card (round 2)', async () => {
    // A stored call now keeps its words over the flag-off write (CUL-1516, GAP-34); a stale
    // call today on an unstamped row keeps the shipped words.
    for (const [i, [over, words]] of ([
      [{ recommendation: 'monitor', tier: 'call_now', engine_flags: [], read_text: 'Looks like a hairball.' }, 'Call your vet now'],
      [{ recommendation: 'worth_a_call', tier: 'call_now', engine_flags: [] }, 'Call your vet now'],
      [{ recommendation: 'not_enough_to_say', tier: 'call_today', engine_flags: null }, 'Worth a call'],
    ] as const).entries()) {
      mockRow = row(over);
      for (const hasPhoto of [true, false]) {
        const view = render(<VomitAnalysisSection eventId={`u${i}${hasPhoto}`} petId="pet-1" petName="Rex" hasPhoto={hasPhoto} />);
        await view.findByText(words);
        expect(view.queryByText('Worth a call') === null).toBe(words !== 'Worth a call');
        expect(flat(view.getByTestId('incident-read-card')).backgroundColor).toBe(theme.colorEventSymptomLight);
        view.unmount();
      }
    }
  });

  it('CUL-819 (a): a new-rule call whose latest run did not finish says so, and its facts are the earlier read\'s (CUL-1509)', async () => {
    // An error-only write over a finished call (status stays completed) and a rescue (failed).
    for (const [i, over] of [{ status: 'completed', error: 'timeout' }, { status: 'failed', error: 'Claude API error 529' }].entries()) {
      mockRow = row({ recommendation: 'worth_a_call', tier: 'call_today', engine_flags: EN3, blood_present: 'none_visible', ...over });
      const view = render(<VomitAnalysisSection eventId={`h${i}`} petId="pet-1" petName="Rex" hasPhoto />);
      await view.findByText('Call your vet today');
      expect(view.getByTestId('incident-read-disclosure').props.children).toBe(HELD_CALL_DISCLOSURE);
      expect(view.queryByText(EARLIER_READ_LABEL)).toBeTruthy();
      expect(view.queryByText("What's visible")).toBeNull();
      view.unmount();
    }
  });

  it('CUL-819 (a) says nothing once the error is cleared, on an earlier-rule call, or on a quiet read', async () => {
    for (const [i, over] of [
      // The hold cleared it (CUL-1509): the read finished, so the line goes.
      { recommendation: 'worth_a_call', tier: 'call_today', engine_flags: EN3, error: null },
      // Earlier-rule row: dark until the key is on.
      { recommendation: 'worth_a_call', error: 'timeout' },
      // A quiet read is not a held call.
      { recommendation: 'monitor', tier: 'logged', engine_flags: EN3, error: 'timeout' },
    ].entries()) {
      mockRow = row({ blood_present: 'none_visible', ...over });
      const view = render(<VomitAnalysisSection eventId={`n${i}`} petId="pet-1" petName="Rex" hasPhoto />);
      await view.findByText("What's visible");
      expect(view.queryByTestId('incident-read-disclosure')).toBeNull();
      expect(view.queryByText(EARLIER_READ_LABEL)).toBeNull();
      view.unmount();
    }
  });
});

// ── CUL-1510: the floor's words on the record ───────────────────────────────────
describe('VomitAnalysisSection — the floor\'s words (CUL-1510)', () => {
  const STAMP = ['engines_v3_en3', 'engines_v3_en4'];
  // Built from LOCAL components so the hour the line resolves against is the same in
  // every zone the suite runs in (B-514).
  const VOMIT = new Date(2026, 5, 10, 13, 0);
  const NOW = new Date(2026, 5, 10, 14, 0).getTime();
  const anchor = { at: VOMIT.toISOString(), confidence: 'witnessed' };
  let nowSpy: jest.SpyInstance;

  beforeEach(() => {
    nowSpy = jest.spyOn(Date, 'now').mockReturnValue(NOW);
    usePetStore.setState({
      pets: [{ id: 'pet-1', name: 'Rex', species: 'dog', breed: null, date_of_birth: '2020-01-01', date_of_birth_precision: 'exact', sex: 'male', weight_kg: null, photo_path: null }],
    });
    mockFloorFacts = { anchor, vomits: [anchor], courses: ['prednisone'], vomitRows: [], lethargy: [] };
  });
  afterEach(() => {
    nowSpy.mockRestore();
    mockRow = null;
    mockFloorFacts = null;
    usePetStore.setState({ pets: [] });
  });

  it('a call today: no leave to wait at any hour, and what to tell them', async () => {
    mockRow = row({ recommendation: 'worth_a_call', tier: 'call_today', engine_flags: STAMP, contextual_flags: ['repeated_vomiting'], visual_flags: [] });
    const view = render(<VomitAnalysisSection eventId="f1" petId="pet-1" petName="Rex" hasPhoto />);
    // CUL-2667: repeat vomiting is not a floor reason, so the ask is the deferential one.
    await view.findByText('Worth a call today');
    expect(view.queryByText('This is the kind of thing vets like to hear about the same day. If yours is closed, an emergency clinic can talk it through.')).toBeTruthy();
    expect(view.queryByText(/first thing/)).toBeNull();
    expect(view.queryByText('What to tell them:')).toBeTruthy();
    expect(view.queryByText('Rex vomited at 1 PM; on prednisone.')).toBeTruthy();
  });

  it('a call today over a photo finding names only the finding that is present', async () => {
    mockRow = row({
      recommendation: 'worth_a_call', tier: 'call_today', engine_flags: STAMP, contextual_flags: [], visual_flags: ['blood'],
      blood_present: 'coffee_ground', foreign_material_present: 'unsure', foreign_material_note: 'a hair tie',
    });
    const view = render(<VomitAnalysisSection eventId="f2" petId="pet-1" petName="Rex" hasPhoto />);
    await view.findByText('Call your vet today');
    expect(view.queryByText(/first thing tomorrow/)).toBeNull();
    expect(view.queryByText("Call your vet today. If they're closed, call an emergency clinic.")).toBeTruthy();
    expect(view.queryByText('Rex vomited at 1 PM; dark, gritty material in the photo that can be digested blood; on prednisone.')).toBeTruthy();
    // The model's note never reaches the line (Pattern 10).
    expect(view.queryByText(/hair tie/)).toBeNull();
  });

  it('a calm read the floor wrote carries the watch-for list, a dog the bloat line first', async () => {
    mockRow = row({ recommendation: 'monitor', tier: 'logged', engine_flags: STAMP, read_text: 'One photo can’t tell you much.' });
    const view = render(<VomitAnalysisSection eventId="f3" petId="pet-1" petName="Rex" hasPhoto />);
    await view.findByText('Keep an eye out');
    expect(view.getByTestId('incident-read-watch-for')).toBeTruthy();
    expect(view.queryByText(/^Go to your vet or an emergency clinic now if Rex retches/)).toBeTruthy();
    expect(view.queryByText(/^Call your vet now if you see Rex vomit twice more by 5 PM/)).toBeTruthy();
    expect(view.queryByText(/^Worth a call today if Rex vomits again by 1 PM tomorrow/)).toBeTruthy();
    expect(view.queryByText('What to tell them:')).toBeNull();
  });

  it('a photoless vomit the floor wrote: "Not enough to say yet" with its list, and no retry', async () => {
    mockRow = row({ recommendation: 'not_enough_to_say', tier: 'not_enough_to_say', engine_flags: STAMP, read_text: 'Without a photo there’s not much I can read.' });
    const view = render(<VomitAnalysisSection eventId="f4" petId="pet-1" petName="Rex" hasPhoto={false} />);
    await view.findByText('Not enough to say yet');
    expect(view.getByTestId('incident-read-watch-for')).toBeTruthy();
    expect(view.queryByText('Try again')).toBeNull();
    expect(view.queryByText('Re-run analysis')).toBeNull();
  });

  it('a photoless vomit the floor did not write keeps today\'s empty frame', async () => {
    mockRow = row({ recommendation: 'not_enough_to_say', tier: 'not_enough_to_say', engine_flags: ['engines_v3_en3'] });
    const view = render(<VomitAnalysisSection eventId="f5" petId="pet-1" petName="Rex" hasPhoto={false} />);
    await waitFor(() => expect(view.toJSON()).toBeNull());
  });

  it('an earlier-rule read draws none of the floor\'s words', async () => {
    mockRow = row({ recommendation: 'worth_a_call', contextual_flags: ['repeated_vomiting'], visual_flags: [] });
    const view = render(<VomitAnalysisSection eventId="f6" petId="pet-1" petName="Rex" hasPhoto />);
    await view.findByText('Worth a call');
    expect(view.queryByText(/If they're closed/)).toBeNull();
    expect(view.queryByText('What to tell them:')).toBeNull();
    expect(view.queryByTestId('incident-read-watch-for')).toBeNull();
  });
});

describe('VomitAnalysisSection — the dated correction beside a stored read (CUL-1406)', () => {
  afterEach(() => { mockRow = null; });
  const OLD = "Nyx has been vomiting and hasn't eaten a full meal recently. In cats that combination is worth a call to your vet sooner rather than later.";

  it('shows the stored words, then the correction, under the same Worth a call', async () => {
    mockRow = row({
      recommendation: 'worth_a_call', read_text: OLD,
      intake_correction_at: '2026-10-07T12:00:00Z', intake_correction_meals: 6, intake_correction_unrated: 5, intake_correction_most_or_all: 0,
    });
    const { findByText, getByText } = render(<VomitAnalysisSection eventId="c1" petId="pet-1" petName="Nyx" hasPhoto />);
    expect(await findByText(OLD)).toBeTruthy();
    // The date is the reader's local date (lib/readCorrection.test.ts pins zones); CI runs
    // UTC+14 and −10, so only its shape is asserted here (C-29).
    expect(getByText(/^From the meal log, [A-Z][a-z]{2} \d{1,2}, 2026$/)).toBeTruthy(); // 9/22's shape is a record line (R-6, O-iii)
    expect(getByText(/Of the 6 meals logged for Nyx in the 24 hours before I read this, 1 was marked below Most and 5 weren't rated/)).toBeTruthy();
    expect(getByText('Worth a call')).toBeTruthy();
  });

  it('a read with no correction draws no correction', async () => {
    mockRow = row({ recommendation: 'worth_a_call', read_text: OLD });
    const { findByText, queryByTestId } = render(<VomitAnalysisSection eventId="c2" petId="pet-1" petName="Nyx" hasPhoto />);
    expect(await findByText(OLD)).toBeTruthy();
    expect(queryByTestId('incident-read-correction')).toBeNull();
  });

  it('a hidden note hides its correction with it', async () => {
    mockRow = row({
      recommendation: 'worth_a_call', read_text: OLD, dismissed_at: '2026-10-07T13:00:00Z',
      intake_correction_at: '2026-10-07T12:00:00Z', intake_correction_meals: 6, intake_correction_unrated: 5, intake_correction_most_or_all: 0,
    });
    const { findByText, queryByText } = render(<VomitAnalysisSection eventId="c3" petId="pet-1" petName="Nyx" hasPhoto />);
    expect(await findByText('AI note hidden')).toBeTruthy();
    expect(queryByText(/^(Corrected|From the meal log)/)).toBeNull();
  });
});

// ── Engines v3 PR-28b (CUL-1436): the phone's own floor on the record (§8.5) ────────────
describe('VomitAnalysisSection — the offline preview (PR-28b)', () => {
  const VOMIT = new Date(2026, 9, 8, 13, 0);
  const vomitRow = { id: 'p1', at: VOMIT.toISOString(), confidence: 'witnessed' };
  const lethargy = [{ id: 'l1', at: new Date(2026, 9, 8, 9, 0).toISOString() }];
  const anchor = { at: VOMIT.toISOString(), confidence: 'witnessed' };
  let nowSpy: jest.SpyInstance;

  beforeEach(() => {
    nowSpy = jest.spyOn(Date, 'now').mockReturnValue(new Date(2026, 9, 8, 14, 0).getTime());
    usePetStore.setState({
      pets: [{ id: 'pet-1', name: 'Rex', species: 'dog', breed: null, date_of_birth: '2020-01-01', date_of_birth_precision: 'exact', sex: 'male', weight_kg: null, photo_path: null }],
    });
    mockFloorFacts = { anchor, vomits: [anchor], courses: [], vomitRows: [vomitRow], lethargy };
    mockRecordShown.mockClear();
  });
  afterEach(() => {
    nowSpy.mockRestore();
    mockRow = null;
    mockFloorFacts = null;
    mockFloorOn = false;
    mockShownTier = null;
    usePetStore.setState({ pets: [] });
  });

  it('flag off: the same record (lethargy beside a photoless vomit) shows nothing new', async () => {
    const view = render(<VomitAnalysisSection eventId="p1" petId="pet-1" petName="Rex" hasPhoto={false} />);
    await waitFor(() => expect(view.toJSON()).toBeNull());
    expect(view.queryByText('Call your vet now')).toBeNull();
    expect(mockRecordShown).not.toHaveBeenCalled();
  });

  it('flag on, no stored read yet: the call, where it came from, and no Hide', async () => {
    mockFloorOn = true;
    const view = render(<VomitAnalysisSection eventId="p1" petId="pet-1" petName="Rex" hasPhoto={false} />);
    await view.findByText('Call your vet now');
    expect(view.getByText("Worked out on this phone. It's saved when Rex's record syncs.")).toBeTruthy();
    expect(view.getByText("Call your vet now. If they're closed, call an emergency clinic.")).toBeTruthy();
    expect(view.queryByText('Hide')).toBeNull();
    expect(mockRecordShown).toHaveBeenCalledWith([{ eventId: 'p1', petId: 'pet-1', tier: 'call_now', source: 'device' }]);
  });

  it('flag on, a stored read as loud: the stored read, with no phone line', async () => {
    mockFloorOn = true;
    mockRow = row({ recommendation: 'worth_a_call', tier: 'call_now', engine_flags: ['engines_v3_en3', 'engines_v3_en4'], contextual_flags: ['concurrent_lethargy'] });
    const view = render(<VomitAnalysisSection eventId="p1" petId="pet-1" petName="Rex" hasPhoto={false} />);
    await view.findByText('Call your vet now');
    expect(view.queryByText(/Worked out on this phone/)).toBeNull();
    expect(mockRecordShown).toHaveBeenCalledWith([{ eventId: 'p1', petId: 'pet-1', tier: 'call_now', source: 'server' }]);
  });

  it('flag on, a stored read quieter than the phone’s floor: the preview stands over it', async () => {
    mockFloorOn = true;
    mockRow = row({ recommendation: 'monitor', tier: 'logged', engine_flags: ['engines_v3_en3', 'engines_v3_en4'], read_text: 'Foamy.' });
    const view = render(<VomitAnalysisSection eventId="p1" petId="pet-1" petName="Rex" hasPhoto />);
    await view.findByText('Call your vet now');
    expect(view.queryByText('Keep an eye out')).toBeNull();
  });

  it('flag on, a stored call now marked pending (a Re-run) is never stood over by a quieter preview', async () => {
    mockFloorOn = true;
    // A dog with two vomits in 24 h: the phone's floor gives call today (T6), no lethargy.
    const second = { id: 'p0', at: new Date(2026, 9, 8, 11, 0).toISOString(), confidence: 'witnessed' };
    mockFloorFacts = { anchor, vomits: [anchor], courses: [], vomitRows: [second, vomitRow], lethargy: [] };
    mockRow = row({ status: 'pending', recommendation: 'worth_a_call', tier: 'call_now', engine_flags: ['engines_v3_en3', 'engines_v3_en4'] });
    const view = render(<VomitAnalysisSection eventId="p1" petId="pet-1" petName="Rex" hasPhoto />);
    await waitFor(() => expect(view.queryByText(/Worked out on this phone/)).toBeNull());
    expect(view.queryByText('Call your vet today')).toBeNull();
  });

  it('flag on, nothing on the record meets a row: the phone says nothing calm', async () => {
    mockFloorOn = true;
    mockFloorFacts = { anchor, vomits: [anchor], courses: [], vomitRows: [vomitRow], lethargy: [] };
    const view = render(<VomitAnalysisSection eventId="p1" petId="pet-1" petName="Rex" hasPhoto={false} />);
    await waitFor(() => expect(view.toJSON()).toBeNull());
    expect(mockRecordShown).not.toHaveBeenCalled();
  });
});

// ── CUL-1629: "first thing tomorrow" only on the server's stored fact ───────────────────────
describe('VomitAnalysisSection — call today\'s wait line (CUL-1629)', () => {
  const STAMP = ['engines_v3_en3', 'engines_v3_en4'];
  const PHOTO = '6f1c0d2e-1111-4a5b-9c3d-000000000001';
  const AT = new Date(2026, 6, 15, 21, 0);
  const iso = (d: Date) => d.toISOString();
  let nowSpy: jest.SpyInstance;
  const waitRow = (over: Record<string, unknown> = {}) => row({
    recommendation: 'worth_a_call', tier: 'call_today', engine_flags: STAMP, contextual_flags: ['repeated_vomiting'], visual_flags: [],
    may_wait: true, photo_set_key: PHOTO, updated_at: iso(new Date(2026, 6, 15, 21, 30)),
    ai_raw_payload: { appears_to_show_vomit: true, recommendation: 'monitor', read_photo_set_key: PHOTO }, ...over,
  });
  beforeEach(() => {
    nowSpy = jest.spyOn(Date, 'now').mockReturnValue(new Date(2026, 6, 15, 22, 0).getTime());
    usePetStore.setState({
      pets: [{ id: 'pet-1', name: 'Rex', species: 'dog', breed: null, date_of_birth: '2020-01-01', date_of_birth_precision: 'exact', sex: 'male', weight_kg: null, photo_path: null }],
    });
    mockMayWaitFacts = {
      readAt: new Date(2026, 6, 15, 22, 0).getTime(),
      anchorAt: iso(AT), serverAttachmentIds: [PHOTO], localAttachmentIds: [PHOTO], unsynced: false,
      vomits: [{ at: iso(new Date(2026, 6, 15, 15, 0)), confidence: 'witnessed' }, { at: iso(AT), confidence: 'witnessed' }],
      stoolAt: [], lethargyAt: [], meals: [],
    };
  });
  afterEach(() => {
    nowSpy.mockRestore();
    mockRow = null;
    mockMayWaitFacts = null;
    mockReadQueue = null;
    usePetStore.setState({ pets: [] });
  });

  it('a stored TRUE at 10 PM: first thing tomorrow, the call-now signs named as the exception', async () => {
    mockRow = waitRow();
    const view = render(<VomitAnalysisSection eventId="v-wait" petId="pet-1" petName="Rex" hasPhoto />);
    await view.findByText('Worth a call today');
    // The wait line lands after the fresh re-read answers (an async gate), so wait for it rather
    // than racing it: under a loaded run the assertion could land a tick before the answer.
    expect(await view.findByText(/^Worth a call first thing tomorrow, or an emergency clinic tonight /)).toBeTruthy();
    expect(view.queryByText('This is the kind of thing vets like to hear about the same day. If yours is closed, an emergency clinic can talk it through.')).toBeNull();
  });

  it.each([false, null, undefined])('may_wait = %p keeps the louder line', async (value) => {
    mockRow = waitRow({ may_wait: value });
    const view = render(<VomitAnalysisSection eventId="v-wait" petId="pet-1" petName="Rex" hasPhoto />);
    await view.findByText('Worth a call today');
    expect(view.queryByText('This is the kind of thing vets like to hear about the same day. If yours is closed, an emergency clinic can talk it through.')).toBeTruthy();
    expect(view.queryByText(/first thing/)).toBeNull();
  });

  it('a TRUE before the phone\'s read answers keeps the louder line', async () => {
    mockRow = waitRow();
    mockMayWaitFacts = null;
    const view = render(<VomitAnalysisSection eventId="v-wait" petId="pet-1" petName="Rex" hasPhoto />);
    await view.findByText('Worth a call today');
    expect(view.queryByText(/first thing/)).toBeNull();
  });

  it('a take-back the server writes while the record is open reaches it (adversarial finding 2)', async () => {
    mockRow = waitRow();
    const view = render(<VomitAnalysisSection eventId="v-wait" petId="pet-1" petName="Rex" hasPhoto />);
    await view.findByText(/^Worth a call first thing tomorrow/);
    // A neighbour's blood photo is read; the server lowers this row's leave (090, revalidate).
    mockRow = waitRow({ may_wait: null, updated_at: new Date(2026, 6, 15, 21, 50).toISOString() });
    // The owner logged that neighbour over this record: the completion card's payload moves.
    act(() => { useMomentStore.setState({ payload: { kind: 'named' } as never }); });
    await view.findByText('This is the kind of thing vets like to hear about the same day. If yours is closed, an emergency clinic can talk it through.');
    expect(view.queryByText(/first thing/)).toBeNull();
    act(() => { useMomentStore.setState({ payload: null }); });
  });

  // ── The wiring the third adversarial pass found unpinned (T1) ──────────────────────────
  const LOUD = 'This is the kind of thing vets like to hear about the same day. If yours is closed, an emergency clinic can talk it through.';
  const WAIT = /^Worth a call first thing tomorrow/;
  const at = (min: number) => new Date(2026, 6, 15, 22, min).getTime();
  const freshFacts = (readAt: number) => { mockMayWaitFacts = { ...mockMayWaitFacts!, readAt }; };

  it('a fresh-row read that hangs past two minutes leaves the louder line, not the old answer', async () => {
    mockRow = waitRow();
    const view = render(<VomitAnalysisSection eventId="v-wait" petId="pet-1" petName="Rex" hasPhoto />);
    await view.findByText(WAIT);
    mockReadQueue = [];
    nowSpy.mockReturnValue(at(3));
    freshFacts(at(3));
    view.rerender(<VomitAnalysisSection eventId="v-wait" petId="pet-1" petName="Rex" hasPhoto />);
    await view.findByText(LOUD);
    mockReadQueue = null;
  });

  it('an answer read before a log this phone just committed leaves the louder line', async () => {
    mockRow = waitRow();
    const view = render(<VomitAnalysisSection eventId="v-wait" petId="pet-1" petName="Rex" hasPhoto />);
    await view.findByText(WAIT);
    nowSpy.mockReturnValue(at(0) + 10_000);
    // The facts were read at 22:00; the log lands ten seconds later.
    act(() => { useMomentStore.setState({ payload: { kind: 'named' } as never }); });
    await view.findByText(LOUD);
    act(() => { useMomentStore.setState({ payload: null }); });
  });

  it('back from the background, the record re-reads at once rather than standing on old answers', async () => {
    // Every subscriber hears the change, as on the device (the section holds several).
    const handlers: ((s: string) => void)[] = [];
    const onChange = (state: string) => handlers.forEach((h) => h(state));
    // Swapped by hand, not spied: the test environment's AppState listener is itself a mock, and
    // restoring a spy over it leaves the next test's `useAppActive` with nothing to call.
    const target = AppState as unknown as { addEventListener: unknown };
    const original = target.addEventListener;
    target.addEventListener = (_t: string, h: (s: string) => void) => {
      handlers.push(h);
      return { remove: () => undefined };
    };
    try {
      mockRow = waitRow();
      // The minute clock stands still while backgrounded: only the foreground itself re-reads.
      mockMinuteNow = at(0);
      const view = render(<VomitAnalysisSection eventId="v-wait" petId="pet-1" petName="Rex" hasPhoto />);
      await view.findByText(WAIT);
      act(() => { onChange('background'); });
      nowSpy.mockReturnValue(at(3));
      freshFacts(at(3));
      // Foreground: the old fresh-row answer is 3 minutes old; a new read answers at once.
      act(() => { onChange('active'); });
      await view.findByText(WAIT);
    } finally {
      target.addEventListener = original;
      mockMinuteNow = null;
    }
  });

  it('an older fresh-row read landing after a newer one never replaces it', async () => {
    mockRow = waitRow();
    const view = render(<VomitAnalysisSection eventId="v-wait" petId="pet-1" petName="Rex" hasPhoto />);
    await view.findByText(WAIT);
    mockReadQueue = [];
    nowSpy.mockReturnValue(at(1));
    freshFacts(at(1));
    view.rerender(<VomitAnalysisSection eventId="v-wait" petId="pet-1" petName="Rex" hasPhoto />); // read A
    nowSpy.mockReturnValue(at(2));
    freshFacts(at(2));
    view.rerender(<VomitAnalysisSection eventId="v-wait" petId="pet-1" petName="Rex" hasPhoto />); // read B
    const [a, b] = mockReadQueue;
    await act(async () => { b({ data: mockRow, error: null }); });
    await view.findByText(WAIT);
    // A, started first, answers last with the leave gone and the same stamp: it is older news.
    await act(async () => { a({ data: { ...(mockRow as object), may_wait: null }, error: null }); });
    expect(view.queryByText(WAIT)).toBeTruthy();
    mockReadQueue = null;
  });

  it('a TRUE over an owner edit keeps the louder line', async () => {
    mockRow = waitRow({ edited_at: iso(new Date(2026, 6, 15, 21, 45)) });
    const view = render(<VomitAnalysisSection eventId="v-wait" petId="pet-1" petName="Rex" hasPhoto />);
    await view.findByText('Worth a call today');
    expect(view.queryByText(/first thing/)).toBeNull();
  });
});

// ── CUL-1513 (tiers spec §5): the go-live day's lines on the record ─────────────
describe('VomitAnalysisSection — the go-live day (CUL-1513)', () => {
  const EN3 = ['engines_v3_en3'];
  const BEFORE = new Date(2026, 8, 22, 1, 30).toISOString();
  afterEach(() => {
    mockRow = null;
    mockLiveSince = null;
    mockSeamReads = [];
    mockReadSeam.mockClear();
  });

  it('an earlier-rule read keeps its card and gains one meta line, only once the day is seeded', async () => {
    mockRow = row({ recommendation: 'worth_a_call', read_text: 'Worth a call.', updated_at: BEFORE });
    const dark = render(<VomitAnalysisSection eventId="g1" petId="pet-1" petName="Rex" hasPhoto />);
    await dark.findByText('Worth a call');
    expect(dark.queryByTestId('incident-read-rule-note')).toBeNull();
    dark.unmount();
    mockLiveSince = '2026-10-20';
    const lit = render(<VomitAnalysisSection eventId="g1" petId="pet-1" petName="Rex" hasPhoto />);
    await lit.findByText('Worth a call');
    expect(lit.getByTestId('incident-read-rule-note').props.children).toBe('Read under the earlier rule, before Oct 20.');
    // No read of the pet's record is issued for an earlier-rule read.
    expect(mockReadSeam).not.toHaveBeenCalled();
  });

  it("the pet's first new-rule read says what changed; a later one does not", async () => {
    mockLiveSince = '2026-10-20';
    mockSeamReads = [
      { event_id: 'old', occurred_at: '2026-09-22T05:30:00.000Z', updated_at: BEFORE, status: 'completed', recommendation: 'worth_a_call', tier: null, engine_flags: '[]' },
      { event_id: 'g2', occurred_at: '2026-10-21T00:05:00.000Z', updated_at: new Date(2026, 9, 21).toISOString(), status: 'completed', recommendation: 'monitor', tier: 'logged', engine_flags: JSON.stringify(EN3) },
      { event_id: 'g3', occurred_at: '2026-10-23T00:05:00.000Z', updated_at: new Date(2026, 9, 23).toISOString(), status: 'completed', recommendation: 'worth_a_call', tier: 'call_today', engine_flags: JSON.stringify(EN3) },
    ];
    mockRow = row({ recommendation: 'monitor', tier: 'logged', engine_flags: EN3, updated_at: new Date(2026, 9, 21).toISOString() });
    const first = render(<VomitAnalysisSection eventId="g2" petId="pet-1" petName="Rex" hasPhoto />);
    await waitFor(() =>
      expect(first.getByTestId('incident-read-rule-note').props.children).toBe(
        "New since Oct 20: reads say how soon to call. Rex's earlier reads keep the words they had.",
      ),
    );
    first.unmount();
    mockRow = row({ recommendation: 'worth_a_call', tier: 'call_today', engine_flags: EN3, updated_at: new Date(2026, 9, 23).toISOString() });
    const later = render(<VomitAnalysisSection eventId="g3" petId="pet-1" petName="Rex" hasPhoto />);
    await later.findByText('Call your vet today');
    await waitFor(() => expect(mockReadSeam).toHaveBeenCalledTimes(2));
    expect(later.queryByTestId('incident-read-rule-note')).toBeNull();
  });
});

// ── K2 (CUL-1515): "Part of a pattern" on a calm read a tracked finding counts ─────────
describe('VomitAnalysisSection — "Part of a pattern" (K2)', () => {
  const EN3 = ['engines_v3_en3'];
  const PATTERN = { identity: 'reflection:vomit', noun: 'vomiting', href: '/signal/reflection%3Avomit?pet=pet-1' };
  afterEach(() => {
    mockRow = null;
    mockPattern = null;
    mockReadPattern.mockClear();
    mockRouterPush.mockClear();
  });

  it('a new-rule logged read in a tracked finding says it, with the line and the door', async () => {
    mockPattern = PATTERN;
    mockRow = row({ recommendation: 'monitor', tier: 'logged', engine_flags: EN3, read_text: 'Yellow, foamy.' });
    const view = render(<VomitAnalysisSection eventId="p1" petId="pet-1" petName="Rex" hasPhoto />);
    expect(await view.findByText('Part of a pattern')).toBeTruthy();
    expect(view.getByText("Home is tracking Rex's vomiting, and this one is part of it.")).toBeTruthy();
    expect(view.queryByText('Keep an eye out')).toBeNull();
    expect(mockReadPattern).toHaveBeenCalledWith({ petId: 'pet-1', eventId: 'p1', eventType: 'vomit' });
    fireEvent.press(view.getByText('See what Home is tracking'));
    expect(mockRouterPush).toHaveBeenCalledWith(PATTERN.href);
  });

  it('no tracked finding: "Keep an eye out", as shipped', async () => {
    mockRow = row({ recommendation: 'monitor', tier: 'logged', engine_flags: EN3, read_text: 'Yellow, foamy.' });
    const view = render(<VomitAnalysisSection eventId="p2" petId="pet-1" petName="Rex" hasPhoto />);
    expect(await view.findByText('Keep an eye out')).toBeTruthy();
    await waitFor(() => expect(mockReadPattern).toHaveBeenCalledTimes(1));
    expect(view.queryByText('Part of a pattern')).toBeNull();
  });

  it('an earlier-rule monitor never asks and never takes it, finding or not', async () => {
    mockPattern = PATTERN;
    mockRow = row({ recommendation: 'monitor', read_text: 'Yellow, foamy.' });
    const view = render(<VomitAnalysisSection eventId="p3" petId="pet-1" petName="Rex" hasPhoto />);
    expect(await view.findByText('Keep an eye out')).toBeTruthy();
    expect(view.queryByText('Part of a pattern')).toBeNull();
    expect(mockReadPattern).not.toHaveBeenCalled();
  });

  it('a call never asks: its own ask stands', async () => {
    mockPattern = PATTERN;
    mockRow = row({ recommendation: 'worth_a_call', tier: 'call_today', engine_flags: EN3 });
    const view = render(<VomitAnalysisSection eventId="p4" petId="pet-1" petName="Rex" hasPhoto />);
    expect(await view.findByText('Call your vet today')).toBeTruthy();
    expect(view.queryByText('Part of a pattern')).toBeNull();
    expect(mockReadPattern).not.toHaveBeenCalled();
  });

  it('not_enough_to_say never asks', async () => {
    mockPattern = PATTERN;
    mockRow = row({ recommendation: 'not_enough_to_say', tier: 'not_enough_to_say', engine_flags: EN3, read_text: 'Too blurry.' });
    const view = render(<VomitAnalysisSection eventId="p5" petId="pet-1" petName="Rex" hasPhoto />);
    await waitFor(() => expect(view.queryByText('Not enough to say yet')).toBeTruthy());
    expect(view.queryByText('Part of a pattern')).toBeNull();
    expect(mockReadPattern).not.toHaveBeenCalled();
  });
});

// ── CUL-1912: the event detail round's defects, built ──────────────────────────────
describe('VomitAnalysisSection — the ruled states (CUL-1912)', () => {
  const REASSURE = /\b(fine|okay|ok|healthy|normal|unremarkable|all clear|nothing (?:to worry|concerning|alarming))\b/i;
  afterEach(() => { mockRow = null; mockReadQueue = null; });

  it('D-820: a photo with no read says it was not read, with the vet line and Try again', async () => {
    mockRow = row({ recommendation: null });
    (triggerVomitAnalysis as jest.Mock).mockClear();
    const view = render(<VomitAnalysisSection eventId="d820" petId="pet-1" petName="Rex" hasPhoto />);
    expect(await view.findByText("The photo wasn't read")).toBeTruthy();
    const body = view.getByText("This photo hasn't been read yet. It's saved on Rex's record, and Try again sends it now.");
    const vet = view.getByText("If Rex keeps vomiting, brings up something unusual, or seems unwell, call your vet.");
    // Never heard as a verdict on a photo nobody read: no calm words, no "Not enough".
    for (const t of ["The photo wasn't read", body.props.children, vet.props.children]) {
      expect(REASSURE.test(String(t))).toBe(false);
      expect(String(t)).not.toContain('!');
    }
    expect(view.queryByText(/Not enough to say/)).toBeNull();
    expect(view.getByText('AI READ').props.accessibilityRole).toBe('header');
    await act(async () => { fireEvent.press(view.getByTestId('incident-read-try-again')); });
    expect(triggerVomitAnalysis as jest.Mock).toHaveBeenCalled();
  });

  it('D-820: the failed frame carries the vet line too', async () => {
    mockRow = row({ status: 'failed', recommendation: null, error: 'x' });
    const view = render(<VomitAnalysisSection eventId="d820f" petId="pet-1" petName="Rex" hasPhoto />);
    expect(await view.findByText("Couldn't finish reading this one.")).toBeTruthy();
    expect(view.getByText("If Rex keeps vomiting, brings up something unusual, or seems unwell, call your vet.")).toBeTruthy();
    expect(view.getByTestId('incident-read-failed')).toBeTruthy();
  });

  it('D-823: on a declined account the off frame paints while the stored row is still loading', async () => {
    mockConsent = 'declined';
    mockReadQueue = [];
    const view = render(<VomitAnalysisSection eventId="d823a" petId="pet-1" petName="Rex" hasPhoto />);
    expect(view.getByTestId('record-consent-off')).toBeTruthy();
    expect(view.queryByTestId('incident-read-pending')).toBeNull();
    // P3: the off frame sits on the dashed edge, its heading inside the frame.
    expect(StyleSheet.flatten(view.getByTestId('incident-read-consent').props.style).borderStyle).toBe('dashed');
    expect(view.getAllByText('AI READ')).toHaveLength(1);
  });

  it('D-823: a first read asked of the server on a declined account shows the off frame, never the tick', async () => {
    mockConsent = 'declined';
    mockRow = null;
    const view = render(<VomitAnalysisSection eventId="d823b" petId="pet-1" petName="Rex" hasPhoto />);
    await waitFor(() => expect(watchAnalysisRow as jest.Mock).toHaveBeenCalled());
    expect(view.getByTestId('record-consent-off')).toBeTruthy();
    expect(view.queryByTestId('incident-read-pending')).toBeNull();
    // A check that needs no photo can still come back as a call, and it lands over the frame.
    mockRow = row({ recommendation: 'worth_a_call', contextual_flags: ['repeated_vomiting'], read_text: 'Repeated.' });
    const check = (watchAnalysisRow as jest.Mock).mock.calls.at(-1)![1] as () => Promise<boolean>;
    await act(async () => { await check(); });
    expect(await view.findByText('Worth a call')).toBeTruthy();
  });

  it('D-823: a Re-run under a stored call on a declined account keeps the call on screen (CUL-827)', async () => {
    // Adversarial pass 1: `retrying` falls before the watch starts, and the local copy is
    // marked pending, so a rule keyed on either painted the off frame over the call.
    mockConsent = 'declined';
    mockRow = row({ recommendation: 'worth_a_call', read_text: 'Repeated.', ai_raw_payload: { x: 1 } });
    (watchAnalysisRow as jest.Mock).mockClear();
    const view = render(<VomitAnalysisSection eventId="d823r" petId="pet-1" petName="Rex" hasPhoto />);
    expect(await view.findByText('Worth a call')).toBeTruthy();
    await act(async () => { fireEvent.press(view.getByText('Re-run analysis')); });
    await waitFor(() => expect(watchAnalysisRow as jest.Mock).toHaveBeenCalled());
    expect(view.getByText('Worth a call')).toBeTruthy();
    expect(view.queryByTestId('record-consent-off')).toBeNull();
  });

  it('D-823: the same waits on an account that said yes keep the tick (the non-vacuity half)', async () => {
    mockConsent = 'granted';
    mockReadQueue = [];
    const view = render(<VomitAnalysisSection eventId="d823c" petId="pet-1" petName="Rex" hasPhoto />);
    expect(view.getByTestId('incident-read-pending')).toBeTruthy();
    expect(view.queryByTestId('record-consent-off')).toBeNull();
  });

  it('D-828: a folded strip labels an absence keyed on the stored enum', async () => {
    mockRow = row({ recommendation: 'monitor', read_text: 'x', colour: 'yellow', blood_present: 'none_visible' });
    const view = render(<VomitAnalysisSection eventId="d828" petId="pet-1" petName="Rex" hasPhoto />);
    fireEvent.press(await view.findByText('Keep it compact'));
    expect(await view.findByText(' · Yellow, blood: none visible')).toBeTruthy();
  });
});

// ── CUL-2667: the call's words follow its reason, and a cat re-checks the 24 h predicate ──────
describe('VomitAnalysisSection — the reason picks the words (CUL-2667)', () => {
  const STAMP = ['engines_v3_en3', 'engines_v3_en4'];
  const NOW = new Date(2026, 10, 8, 20, 0).getTime();
  let nowSpy: jest.SpyInstance;
  const callRow = (over: Record<string, unknown> = {}) =>
    row({ recommendation: 'worth_a_call', tier: 'call_today', engine_flags: STAMP, contextual_flags: ['repeated_vomiting'], visual_flags: [], ...over });
  const facts = (meals: { at: string; rating: string | null }[]) => ({
    readAt: NOW, anchorAt: new Date(NOW - 3_600_000).toISOString(), serverAttachmentIds: [], localAttachmentIds: [],
    unsynced: false, vomits: [], stoolAt: [], lethargyAt: [], meals,
  });
  const hoursAgo = (h: number) => new Date(NOW - h * 3_600_000).toISOString();
  const setSpecies = (species: string | null) =>
    usePetStore.setState({
      pets: species === null ? [] : [{ id: 'pet-1', name: 'Pixel', species, breed: null, date_of_birth: '2020-01-01', date_of_birth_precision: 'exact', sex: 'female', weight_kg: null, photo_path: null } as never],
    });
  beforeEach(() => { nowSpy = jest.spyOn(Date, 'now').mockReturnValue(NOW); });
  afterEach(() => { nowSpy.mockRestore(); mockRow = null; mockMayWaitFacts = null; });

  it('a dog\'s repeat vomiting is deferential; blood beside it is the floor', async () => {
    setSpecies('dog');
    mockRow = callRow();
    const soft = render(<VomitAnalysisSection eventId="r1" petId="pet-1" petName="Pixel" hasPhoto />);
    expect(await soft.findByText('Worth a call today')).toBeTruthy();
    soft.unmount();
    mockRow = callRow({ blood_present: 'fresh_red', visual_flags: ['blood'] });
    const loud = render(<VomitAnalysisSection eventId="r2" petId="pet-1" petName="Pixel" hasPhoto />);
    expect(await loud.findByText('Call your vet today')).toBeTruthy();
  });

  it('a cat 25 h past its last Most/All meal is the floor; 23 h is deferential', async () => {
    setSpecies('cat');
    mockRow = callRow();
    mockMayWaitFacts = facts([{ at: hoursAgo(25), rating: 'all' }, { at: hoursAgo(10), rating: 'some' }]);
    const late = render(<VomitAnalysisSection eventId="c1" petId="pet-1" petName="Pixel" hasPhoto />);
    expect(await late.findByText('Call your vet today')).toBeTruthy();
    late.unmount();
    mockMayWaitFacts = facts([{ at: hoursAgo(23), rating: 'all' }]);
    const fed = render(<VomitAnalysisSection eventId="c2" petId="pet-1" petName="Pixel" hasPhoto />);
    expect(await fed.findByText('Worth a call today')).toBeTruthy();
  });

  it('a cat whose facts have not answered, and a pet the store does not hold, keep the floor', async () => {
    setSpecies('cat');
    mockRow = callRow();
    mockMayWaitFacts = null;
    const loading = render(<VomitAnalysisSection eventId="c3" petId="pet-1" petName="Pixel" hasPhoto />);
    expect(await loading.findByText('Call your vet today')).toBeTruthy();
    loading.unmount();
    setSpecies(null);
    const unknown = render(<VomitAnalysisSection eventId="c4" petId="pet-1" petName="Pixel" hasPhoto />);
    expect(await unknown.findByText('Call your vet today')).toBeTruthy();
  });

  it('the model\'s own "none" beside its blood flag is not the owner\'s word; the owner\'s change of that sign is', async () => {
    setSpecies('dog');
    // The suite stubs the diff; this case needs the real one (C-34: drive the real function).
    const mocked = jest.requireMock('../../lib/analysis') as { deriveEditedFields: jest.Mock; extractEditableFromPayload: jest.Mock };
    const real = jest.requireActual('../../lib/analysis') as typeof import('../../lib/analysis');
    const diff = mocked.deriveEditedFields;
    diff.mockImplementation(real.deriveEditedFields);
    mocked.extractEditableFromPayload.mockImplementation(real.extractEditableFromPayload);
    const model = { colour: 'yellow', consistency: 'foamy', contents: ['foam'], blood_present: 'none_visible', foreign_material_present: 'no', foreign_material_note: null, description: null };
    // The owner changed only the colour: the photo's blood flag still stands (adversarial pass 2).
    mockRow = callRow({ ...model, colour: 'brown', visual_flags: ['blood'], edited_at: '2026-11-08T10:00:00.000Z', ai_raw_payload: model });
    const colourOnly = render(<VomitAnalysisSection eventId="o1" petId="pet-1" petName="Pixel" hasPhoto />);
    expect(await colourOnly.findByText('Call your vet today')).toBeTruthy();
    colourOnly.unmount();
    // The owner changed blood itself from unsure to none: their account of that sign stands.
    mockRow = callRow({ ...model, visual_flags: ['blood'], edited_at: '2026-11-08T10:00:00.000Z', ai_raw_payload: { ...model, blood_present: 'unsure' } });
    const ownerSaid = render(<VomitAnalysisSection eventId="o2" petId="pet-1" petName="Pixel" hasPhoto />);
    expect(await ownerSaid.findByText('Worth a call today')).toBeTruthy();
    diff.mockImplementation(() => []);
    mocked.extractEditableFromPayload.mockImplementation(() => null);
  });

  it('an earlier-rule blood photo says the floor\'s words and service line (CUL-2675 (a))', async () => {
    setSpecies('dog');
    mockRow = row({ recommendation: 'worth_a_call', blood_present: 'fresh_red' });
    const view = render(<VomitAnalysisSection eventId="e1" petId="pet-1" petName="Pixel" hasPhoto />);
    expect(await view.findByText('Call your vet today')).toBeTruthy();
    expect(view.queryByText("Call your vet today. If they're closed, call an emergency clinic.")).toBeTruthy();
  });
});

// CUL-1104 — the screen floors the owner's non-answer before its no-op check and hands the
// save the photo read, so what it writes and shows is the held value (the code-reviewer's
// wiring gap: the rest of this suite stubs lib/analysis wholesale).
describe('CUL-1104 — Unclear never clears a red flag, through the screen', () => {
  const lib = () => jest.requireMock('../../lib/analysis') as {
    saveVomitFieldEdits: jest.Mock; deriveEditedFields: jest.Mock; extractEditableFromPayload: jest.Mock;
  };
  const real = jest.requireActual('../../lib/analysis') as typeof import('../../lib/analysis');
  afterEach(() => {
    mockRow = null;
    mockEditorSave = null;
    lib().extractEditableFromPayload.mockImplementation(() => null);
    lib().deriveEditedFields.mockImplementation(() => []);
  });

  it.each([
    ['a photo positive under an earlier Unclear', 'unsure', 'fresh_red'],
    ['a positive on the record with none in the photo read', 'fresh_red', 'none_visible'],
  ])('%s: the save carries fresh_red', async (_label, onRow, inPayload) => {
    lib().extractEditableFromPayload.mockImplementation(real.extractEditableFromPayload);
    lib().deriveEditedFields.mockImplementation(real.deriveEditedFields);
    const payload = { colour: 'yellow', blood_present: inPayload, foreign_material_present: 'no' };
    mockRow = row({
      recommendation: 'worth_a_call', read_text: 'Worth a call.', colour: 'yellow',
      blood_present: onRow, foreign_material_present: 'no', ai_raw_payload: payload,
    });
    const tree = render(<VomitAnalysisSection eventId="ev-1104" petId="pet-1" petName="Pixel" hasPhoto />);
    fireEvent.press(await tree.findByText('Edit'));
    await waitFor(() => expect(mockEditorSave).not.toBeNull());
    lib().saveVomitFieldEdits.mockClear();
    await act(async () => {
      mockEditorSave?.({
        colour: 'clear', consistency: null, contents: null, blood_present: 'unsure',
        foreign_material_present: 'no', foreign_material_note: null, description: null,
      });
    });
    expect(lib().saveVomitFieldEdits).toHaveBeenCalledTimes(1);
    const [, edits, , photo] = lib().saveVomitFieldEdits.mock.calls[0];
    expect(edits.blood_present).toBe('fresh_red');
    expect(photo).toEqual(real.extractEditableFromPayload(payload));
    tree.unmount();
  });
});
