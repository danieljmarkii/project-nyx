// CUL-2982: a page built with no pet routes its declines through `visitDeclinesFor`, so no decline
// reaches the visit page without its floor or its below-floor ask. Only the leaf reads are replaced;
// the builder and `visitDeclinesFor` are the real ones.

jest.mock('./supabase', () => ({ supabase: {} }));
jest.mock('../store/petStore', () => ({
  ...jest.requireActual('../store/petStore'),
  usePetStore: { getState: () => ({ pets: [] }) },
}));
jest.mock('./signal', () => {
  const readSignalCache = jest.fn(async () => null);
  const readSignalCacheOrLast = async (id: string) => ({ row: await (readSignalCache as jest.Mock)(id), lastWord: true, fromLast: false });
  return { ...jest.requireActual('./signal'), readSignalCache, readSignalCacheOrLast };
});
jest.mock('./dietTrialFacts', () => ({
  ...jest.requireActual('./dietTrialFacts'),
  loadDietTrialFacts: jest.fn(),
  loadTrialPredicateFacts: jest.fn(),
}));
jest.mock('./getReadyIntake', () => {
  const actual = jest.requireActual('./getReadyIntake');
  return { ...actual, readVisitIntakeDecline: jest.fn(), visitDeclinesFor: jest.fn(actual.visitDeclinesFor) };
});
jest.mock('./getReady', () => {
  const actual = jest.requireActual('./getReady');
  return { ...actual, buildWorthRaising: jest.fn(() => ({ rows: [], signalUnavailable: false, intakeUnavailable: false })) };
});

import { buildForAppointment } from './getReadyBuild';
import { buildWorthRaising } from './getReady';
import { loadDietTrialFacts } from './dietTrialFacts';
import { readSignalCache } from './signal';
import { readVisitIntakeDecline, visitDeclinesFor } from './getReadyIntake';
import type { Rundown } from './rundown';

// This proves the ROUTE only. With no pet, production reads no trial input and no pet declines, so
// the real `visitDeclinesFor(null, null, …)` is `[]` today; the floor and ask a no-pet page would give
// a decline are proven in `lib/getReadyIntake.test.ts` ("no pet (species unknown)").
describe('a page built with no pet (CUL-2982)', () => {
  it('routes its declines through visitDeclinesFor, with the species unknown, and states what that returns', async () => {
    const floored = [{ trigger: null, refusedFoodLabel: null, headline: 'x.', floor: { sentence: 'x. Call your vet today.', signalTail: ' Call your vet today.' } }];
    (visitDeclinesFor as jest.Mock).mockReturnValueOnce(floored);
    const loadId = { current: 1 };
    await buildForAppointment({ petName: '' } as unknown as Rundown, 'pet-gone', 1, loadId);

    // No pet: no pet read and no trial read ran, and the page's one decline route did.
    expect(loadDietTrialFacts).not.toHaveBeenCalled();
    expect(readVisitIntakeDecline).not.toHaveBeenCalled();
    expect(visitDeclinesFor).toHaveBeenCalledWith(null, null, null, '');
    const input = (buildWorthRaising as jest.Mock).mock.calls[0][0];
    expect(input.intakeDecline).toBe(floored);
    expect(input.intakeUnavailable).toBe(true);
  });
});

// CUL-3471: a saved set read only in part is never a quiet record on the page before a vet.
it.each([[true, true], [undefined, false]])('findingsUnreadable %s: the Signal is said to be unread %s', async (findingsUnreadable, said) => {
  (readSignalCache as jest.Mock).mockResolvedValueOnce({ findings: [], findingsUnreadable, generatedAt: null, engineFlags: null });
  const out = await buildForAppointment({ petName: '' } as unknown as Rundown, 'pet-gone', 1, { current: 1 });
  expect(out.signalUnavailable).toBe(said);
});
