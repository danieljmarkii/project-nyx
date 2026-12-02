// A saved visit that was really a call, text or email (CUL-2835), moved off the retired How
// did it go? screen by Correct the visit row 13 (CUL-2825). The ORDER is the invariant: the
// answers come back before the channel is written, so a failure leaves the louder half.

const mockCalls: string[] = [];
let mockRetracted: string[] = [];
let mockUpdateFails = false;
jest.mock('./careAnswers', () => ({
  retractVisitCareAnswers: jest.fn(async () => {
    mockCalls.push('retract');
    return mockRetracted;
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
    mockRetracted = ['vomit'];
    expect(await turnVisitIntoContact('v1', channel)).toEqual(['vomit']);
    expect(mockCalls).toEqual(['retract', 'push', `channel:${channel}`]);
    expect(updateVisitDetails).toHaveBeenCalledWith('v1', { channel });
  });

  it('with no answer standing it pushes nothing and still writes the channel', async () => {
    expect(await turnVisitIntoContact('v1', 'phone')).toEqual([]);
    expect(mockCalls).toEqual(['retract', 'channel:phone']);
  });

  it('a channel write that fails leaves the answers taken back: the louder half', async () => {
    mockRetracted = ['vomit'];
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
