// A saved visit that was really a call, text or email (CUL-2835), moved off the retired How
// did it go? screen by Correct the visit row 13 (CUL-2825). The ORDER is the invariant: the
// answers come back before the channel is written, so a failure leaves the louder half.

const mockCalls: string[] = [];
// What each take-back finds, in call order: before the channel write, then after it.
let mockRetracted: string[][] = [];
let mockUpdateFails = false;
jest.mock('./careAnswers', () => ({
  retractVisitCareAnswers: jest.fn(async () => {
    mockCalls.push('retract');
    return mockRetracted.shift() ?? [];
  }),
  pushCareAnswers: jest.fn(async () => {
    mockCalls.push('push');
  }),
}));
jest.mock('./vetVisits', () => ({
  updateVisitDetails: jest.fn(async (_id: string, patch: { channel: string }) => {
    mockCalls.push(`channel:${patch.channel}`);
    if (mockUpdateFails) throw new Error('refused');
  }),
}));

import { HOME_KEEPS_ASKING, turnVisitIntoContact } from './visitChannel';
import { updateVisitDetails } from './vetVisits';

beforeEach(() => {
  mockCalls.length = 0;
  mockRetracted = [];
  mockUpdateFails = false;
  jest.clearAllMocks();
});

describe('turnVisitIntoContact', () => {
  it.each(['phone', 'text', 'email'] as const)('%s: takes the answers back first, then writes the channel', async (channel) => {
    mockRetracted = [['vomit']];
    expect(await turnVisitIntoContact('v1', channel)).toEqual(['vomit']);
    expect(mockCalls).toEqual(['retract', 'push', `channel:${channel}`, 'retract']);
    expect(updateVisitDetails).toHaveBeenCalledWith('v1', { channel });
  });

  it('with no answer standing it pushes nothing and still writes the channel', async () => {
    expect(await turnVisitIntoContact('v1', 'phone')).toEqual([]);
    expect(mockCalls).toEqual(['retract', 'channel:phone', 'retract']);
  });

  // Adversarial pass 2: an answer can land between the first take-back and the channel
  // write. Once the record says contact none can, so the sweep after it is the last word.
  it('an answer that landed in the gap is taken back by the sweep after the channel write', async () => {
    mockRetracted = [['vomit'], ['cough', 'vomit']];
    expect(await turnVisitIntoContact('v1', 'phone')).toEqual(['vomit', 'cough']);
    expect(mockCalls).toEqual(['retract', 'push', 'channel:phone', 'retract', 'push']);
  });

  it('the sweep runs AFTER the channel is written, never only before it', async () => {
    await turnVisitIntoContact('v1', 'text');
    expect(mockCalls.indexOf('channel:text')).toBeLessThan(mockCalls.lastIndexOf('retract'));
  });

  it('a channel write that fails leaves the answers taken back: the louder half', async () => {
    mockRetracted = [['vomit']];
    mockUpdateFails = true;
    await expect(turnVisitIntoContact('v1', 'phone')).rejects.toThrow('refused');
    expect(mockCalls.slice(0, 2)).toEqual(['retract', 'push']);
  });

  it('refuses in_clinic: this writer only ever makes a contact, and writes nothing', async () => {
    await expect(turnVisitIntoContact('v1', 'in_clinic')).rejects.toThrow(/not a call/);
    expect(mockCalls).toEqual([]);
  });

  it('the words do not say the concern is closed', () => {
    expect(`${HOME_KEEPS_ASKING.title} ${HOME_KEEPS_ASKING.body}`).not.toMatch(/handled|done|all set|!/i);
  });
});
