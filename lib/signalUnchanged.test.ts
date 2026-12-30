// CUL-3537: a saved Signal with nothing wrong reads exactly as it did before a damaged one was said better.
// Over the engine's own cards: the real pipeline, its corpus, and every screen's reading of the row.
jest.mock('./supabase', () => ({ supabase: { from: jest.fn(), functions: { invoke: jest.fn() } } }));
jest.mock('./db', () => ({ getDb: () => ({}) }));
jest.mock('./sync', () => ({}));
jest.mock('./getReadySignal', () => ({ readScreenSentences: jest.fn(async () => new Map()) }));
jest.mock('./screenMasking', () => ({ ...jest.requireActual('./screenMasking'), loadMaskingRecord: jest.fn(async () => null) }));
jest.mock('./getReady', () => ({ ...jest.requireActual('./getReady'), buildWorthRaising: jest.fn(jest.requireActual('./getReady').buildWorthRaising) }));
jest.mock('./readCopy', () => ({ readNearBuild: jest.fn(async () => null) }));
jest.mock('./vetVisits', () => ({ visitMovedNearBuild: jest.fn(async () => null) }));
jest.mock('./signalUnseen', () => ({ readSignalUnseenToken: jest.fn(async () => null), visitPushInFlight: () => false }));
jest.mock('expo-router', () => ({ useFocusEffect: (cb: () => void | (() => void)) => require('react').useEffect(cb, [cb]) }));

import { act, renderHook } from '@testing-library/react-native';
import { useCrossPetSafetyBanner } from '../hooks/useSignal';
import { usePetStore } from '../store/petStore';
import { runSignalPipeline, templatePayload } from '../supabase/functions/generate-signal/pipeline';
import { EMPTY_CARE_RECORD, SIGNAL_PIPELINE_CORPUS } from '../supabase/functions/_shared/engineCorpus/signalPipeline.corpus';
import { buildWorthRaising } from './getReady';
import { buildForAppointment } from './getReadyBuild';
import type { Rundown } from './rundown';
import { cancelPendingSignalRegens, lastAnsweredSignal, readSignalCache, type CachedFinding } from './signal';
import { bannerCopy, selectCrossPetSafetyFinding } from './signalCopy';
import { readEntries } from './signalEntry';
import { supabase } from './supabase';

const NOW = Date.parse(SIGNAL_PIPELINE_CORPUS[0].nowIso);
const NYX = { id: 'pet-1', name: 'Nyx', photo_path: null } as never;
const MOCHI = { id: 'pet-2', name: 'Mochi', photo_path: null } as never;
const flags = { on: ['engines_v3_en1', 'engines_v3_en3', 'engines_v3_en5'], readOk: true };
/** Each case as the server saves it, with the keys off and with several on. */
const saved = SIGNAL_PIPELINE_CORPUS.flatMap((c) => [{ on: [], readOk: true }, flags].map((engineFlags, i): [string, CachedFinding[]] => [
  `${c.name}${i ? ', keys on' : ''}`,
  JSON.parse(JSON.stringify(templatePayload(runSignalPipeline({
    rows: c.rows, incompletePulls: [], prior: c.prior, priorReadFailed: false, nowMs: Date.parse(c.nowIso), engineFlags, careRecord: EMPTY_CARE_RECORD, careContextFacts: null, weightFacts: null,
  } as Parameters<typeof runSignalPipeline>[0])).findings)),
]));
/** A warning an older row held, which a whole row takes down. */
const older = { rank: 0, text: 'OLDER', finding: { type: 'symptom_worsening', priorityClass: 'safety', symptomType: 'skin_reaction', currentCount: 5, priorCount: 2, currentDays: 4, priorDays: 1, trigger: 'more_episodes', tier: 'firm', windowDays: 7 } };
let findings: unknown = [];
let hoursAgo = 0;

beforeAll(() => { jest.spyOn(Date, 'now').mockReturnValue(NOW); });
afterAll(() => { jest.restoreAllMocks(); });
beforeEach(() => {
  cancelPendingSignalRegens();
  (supabase.functions.invoke as jest.Mock).mockReset().mockImplementation(() => new Promise(() => {}));
  (supabase.from as jest.Mock).mockImplementation(() => {
    const at = (h: number) => new Date(NOW - h * 3_600_000).toISOString();
    const chain: Record<string, unknown> = { maybeSingle: async () => ({ data: { signal_text: null, is_building: false, findings, coverage: [], engine_flags: null, generated_at: at(hoursAgo), expires_at: at(-1) }, error: null }) };
    for (const k of ['select', 'eq', 'order', 'limit']) chain[k] = () => chain;
    return chain;
  });
  usePetStore.setState({ pets: [NYX, MOCHI], activePet: NYX });
});

it('the corpus holds warnings, calm cards and empty sets', () => {
  const all = saved.flatMap(([, f]) => f);
  expect(all.filter((f) => f.finding.priorityClass === 'safety').length).toBeGreaterThan(5);
  expect(all.filter((f) => f.finding.priorityClass === 'insight').length).toBeGreaterThan(5);
  expect(saved.some(([, f]) => f.length === 0)).toBe(true);
});

it.each(saved)('%s', async (_name, engine) => {
  // The reader: every entry comes back as itself, in its place.
  const read = readEntries(engine, NOW);
  expect(read.unreadable).toBe(false);
  expect(read.findings).toHaveLength(engine.length);
  read.findings.forEach((f, i) => expect(f).toBe(engine[i]));

  // Over an older warning in hand, the row drawn is this one alone.
  for (const [h, f] of [[2, [older]], [0, engine]] as const) {
    [hoursAgo, findings] = [h, f];
    await readSignalCache('pet-2');
  }
  expect(lastAnsweredSignal('pet-2')?.row?.findings).toEqual(engine);

  // The banner: the warning it chose before, in the same words, or nothing.
  const { result, unmount } = renderHook(() => useCrossPetSafetyBanner());
  await act(async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); });
  const chosen = selectCrossPetSafetyFinding([{ pet: { id: 'pet-2' }, findings: engine }], NOW);
  const words = chosen && bannerCopy(chosen.finding, 'Mochi', NOW);
  expect(result.current).toEqual(words && { petId: 'pet-2', petName: 'Mochi', photoPath: null, text: words.text, rest: words.rest });
  unmount();

  // Get ready: the engine's own cards go in, and no row is marked or named unread.
  const out = await buildForAppointment({ petName: 'Mochi', tiles: [], pastMedications: [], facts: { courses: [], medItemNames: new Map(), lastVisitAt: null, weighIns: [] } } as unknown as Rundown, 'pet-gone', 1, { current: 1 });
  expect((buildWorthRaising as jest.Mock).mock.calls.at(-1)[0].findings).toEqual(engine);
  expect(out).toEqual({ ...(buildWorthRaising as jest.Mock).mock.results.at(-1)?.value, trialUnavailable: true, changesAtMs: out.changesAtMs });
  expect(out.rows.some((r) => r.fromBefore)).toBe(false);
  expect(out.signalUnavailable).toBe(false);
});
