// CUL-3554 (with CUL-3549, CUL-3553): a part of a diet trial the phone could not read is "we don't
// know", on every screen that shows the trial. Through the real loader, card, screen, row, ledger
// and memory; only the database and the eating check are stood in for, and a failed read is a query
// that throws, as `expo-sqlite` throws it.

jest.mock('./feedingArrangements', () => ({ getActiveArrangementsForPet: jest.fn().mockResolvedValue([]) }));
const mockDb = {
  trial: null as Record<string, unknown> | null,
  allowed: [] as Array<Record<string, unknown>>,
  feedings: [] as Array<Record<string, unknown>>,
  events: [] as Array<Record<string, unknown>>,
  /** A table name whose reads throw. */
  fails: [] as string[],
};
const mockAsk = (sql: string) => {
  for (const f of mockDb.fails) if (sql.includes(f)) throw new Error('database is locked');
};
jest.mock('./db', () => ({
  getDb: () => ({
    getFirstAsync: jest.fn(async (sql: string) => { mockAsk(sql); return sql.includes('diet_trials') ? mockDb.trial : null; }),
    getAllAsync: jest.fn(async (sql: string) => {
      mockAsk(sql);
      if (sql.includes('diet_trial_foods')) return mockDb.allowed;
      if (sql.includes('FROM meals m')) return mockDb.feedings;
      if (sql.includes('SELECT event_type, occurred_at FROM events')) return mockDb.events;
      return [];
    }),
  }),
}));
jest.mock('./supabase', () => ({ supabase: { from: jest.fn() } }));
jest.mock('./sync', () => ({}));
jest.mock('./analytics', () => ({
  ...jest.requireActual('./analytics'),
  getIntakeDecline: jest.fn(async () => ({ status: 'none', flags: [] })),
}));
jest.mock('./trialContaminant', () => ({
  loadTrialProteinContext: jest.fn(async () => ({})),
  trialDietNote: jest.fn().mockReturnValue(null),
  antigenPausedNote: jest.fn(() => ({ title: 'paused', body: 'paused' })),
}));

import { getIntakeDecline } from './analytics';
import { isAnimalNotEating, notEatingFact, refusalRank, resolveTrialStrip, trialGapLine, vomitLineMayReassure, type TrialCardInput } from './dietTrialCard';
import { loadDietTrialFacts, loadTrialPredicateFacts } from './dietTrialFacts';
import { notifySignedOut } from './signOutEpoch';
import { UNKNOWN_ALLOWED_SET } from './trialAllowedSet';
import { loadTrialProteinContext, trialDietNote } from './trialContaminant';
import { buildTrialDoorRow } from './trialDoorRow';
import { buildTrialScreenModel, type TrialScreenTrial } from './trialScreenModel';
import { toLocalDayKey } from './utils';
import { beginTrialRead, clearTrialWarnings, forgetTrialFindings, knownOverUnreadTrial, latestFindings, overShownTrial, rememberNoTrial, rememberTrialWarnings, shownAfterFailedRead, withKnownTrialWarnings } from './trialWarningMemory';

const NOW = new Date(2026, 6, 12, 20).getTime();
const MEALS = 'FROM meals m';
const COUNTS = 'SELECT event_type, occurred_at FROM events';
type Species = 'cat' | 'dog';

const RABBIT = {
  food_item_id: 'f1', role: 'primary_diet', food_label: 'Royal Canin Rabbit', allowed_from: '2026-07-03', allowed_until: null,
  brand: 'Royal Canin', product_name: 'Rabbit', primary_protein: 'rabbit', proteins: '["rabbit"]',
};
const meal = (id: string, day: number, hour: number, rating: string, food = 'f1') => ({
  event_id: id, occurred_at: new Date(2026, 6, day, hour).toISOString(), food_item_id: food,
  brand: food === 'f1' ? 'Royal Canin' : 'Tuna Co', product_name: food === 'f1' ? 'Rabbit' : 'Tuna',
  food_type: 'meal', proteins: food === 'f1' ? '["rabbit"]' : '["tuna"]', intake_rating: rating,
});
/** `inTrial` vomits in the trial's ten days against ten in the 49 before. */
const vomits = (inTrial: number, before = 10) => [
  ...Array.from({ length: before }, (_, i) => ({ event_type: 'vomit', occurred_at: new Date(2026, 5, 3 + i * 3, 9).toISOString() })),
  ...Array.from({ length: 50 }, (_, i) => ({ event_type: 'meal', occurred_at: new Date(2026, 4, 25 + i, 8).toISOString() })),
  ...Array.from({ length: inTrial }, (_, i) => ({ event_type: 'vomit', occurred_at: new Date(2026, 6, 3 + i, 9).toISOString() })),
];
function seed(rating: string, over: Record<string, unknown> = {}) {
  mockDb.fails = [];
  mockDb.allowed = [RABBIT];
  mockDb.events = vomits(1);
  mockDb.trial = {
    id: 't1', started_at: '2026-07-03', target_duration_days: 56, target_duration_days_initial: null, target_duration_set_at: null,
    status: 'active', ended_at: null, completed_at: null, stopped_reason: null, outcome: null, indication: 'gi',
    food_label: 'Royal Canin Rabbit', target_protein: null, ...over,
  };
  mockDb.feedings = Array.from({ length: 10 }, (_, i) => meal(`m${i}`, 3 + i, 8, rating));
}

/** A fresh read, then what each screen would draw. `known`: through the memory, as the hook does. */
async function draw(species: Species = 'cat', known = true) {
  const pet = { id: 'pet-1', name: 'Mochi', species, sex: 'female' as const };
  const read = await loadDietTrialFacts({ pet, signalsV2: true, nowMs: NOW, rethrowUnreadable: true });
  const input: TrialCardInput = known ? withKnownTrialWarnings(pet.id, read) : read;
  const core = await loadTrialPredicateFacts(pet, NOW);
  const screen = buildTrialScreenModel({
    petId: pet.id, pet, petsLoaded: true, petName: pet.name,
    trial: { status: 'loaded', input, inputIsForPet: true },
    facts: { status: 'ready', trialId: 't1', facts: core?.facts ?? null },
    allowedSet: UNKNOWN_ALLOWED_SET, appointment: null,
  }) as TrialScreenTrial;
  return { input, screen, strip: resolveTrialStrip(input), row: buildTrialDoorRow(input) };
}

beforeEach(() => {
  clearTrialWarnings();
  (getIntakeDecline as jest.Mock).mockResolvedValue({ status: 'none', flags: [] });
  (loadTrialProteinContext as jest.Mock).mockResolvedValue({});
  (trialDietNote as jest.Mock).mockReturnValue(null);
  jest.useFakeTimers({ now: NOW, doNotFake: ['setTimeout', 'clearTimeout', 'setImmediate', 'nextTick', 'queueMicrotask'] });
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); });

const CALL = 'needs a call today';
const fail = (table: string) => () => { mockDb.fails = [table]; };
/** Each part the refusal is worked out from, failing alone: how, what the screen says, the clause. */
const PARTS: Array<[string, () => void, string, string]> = [
  ['the eating check', () => { (getIntakeDecline as jest.Mock).mockRejectedValue(new Error('database is locked')); },
    'I couldn’t check how Mochi has been eating just now.', 'couldn’t check eating'],
  ['the feedings', fail(MEALS), 'I couldn’t read the meals for Mochi’s trial just now.', 'couldn’t read the meals'],
  ['the food list', fail('diet_trial_foods'), 'I couldn’t read the food list for Mochi’s trial just now.', 'couldn’t read the food list'],
  ['the doses', fail('medication_administrations'), 'I couldn’t read the medicines for Mochi’s trial just now.', 'couldn’t read the medicines'],
  ['the bowls', fail('feeding_arrangements'), 'I couldn’t read the bowls for Mochi’s trial just now.', 'couldn’t read the bowls'],
  ['an empty food list', () => { mockDb.allowed = []; }, 'The food list for Mochi’s trial isn’t on this phone yet, so I can’t tell which meals were the trial food.', 'food list not on this phone yet'],
];
const BOTH: Species[] = ['cat', 'dog'];
const CASES = BOTH.flatMap((s) => PARTS.map((p) => [s, ...p] as const));

describe('one part of a running trial could not be read', () => {
  it.each(CASES)('%s, %s: no fall, the count stays, and the gap is said', async (species, _n, breakIt, line, clause) => {
    seed('all');
    const good = await draw(species);
    expect(good.screen).toMatchObject({ gap: null, notEating: false });
    expect(good.screen.vomiting).toContain('10 in the 49 days before');
    clearTrialWarnings();
    breakIt();
    const { input, screen, strip, row } = await draw(species);
    expect(notEatingFact(input)).toBeNull();
    // Ignorance raises no alarm (the emergency door reads the positive fact alone).
    expect(isAnimalNotEating(input)).toBe(false);
    expect(strip?.trialResponseLine).toBe("Vomiting: 1 in the trial's 10 days.");
    expect(screen.vomiting).toBe("Vomiting: 1 in the trial's 10 days.");
    expect(screen.gap).toBe(`${line} If Mochi has been leaving the trial food, it may not show here, so tell your vet.`);
    expect(screen.ledger).toBeNull();
    expect(strip?.cardLine).toContain(` · ${clause}`);
    expect(row?.subline).toContain(` · ${clause}`);
    expect(row?.accessibilityLabel).toContain(clause);
  });

  it.each(PARTS)('%s: 9 against 10 keeps its 9, and a rise is said whole', async (_n, breakIt) => {
    seed('all');
    mockDb.events = vomits(9);
    breakIt();
    expect((await draw()).screen.vomiting).toBe("Vomiting: 9 in the trial's 10 days.");
    mockDb.events = vomits(9, 2);
    expect((await draw()).screen.vomiting).toContain("Vomiting: 9 in the trial's 10 days · 2 in the 49 days before");
  });

  it.each(CASES)('%s, %s: a refusal already read stays, and says it is from before', async (species, _n, breakIt, line) => {
    seed('refused');
    const before = await draw(species);
    expect(before.screen.safety).not.toBeNull();
    breakIt();
    const { screen, row, input } = await draw(species);
    // An empty list words today's refusal over every meal, since it cannot name the trial food;
    // everything else is the same lines.
    const ask = species === 'cat' ? CALL : 'worth a call to your vet';
    expect(screen.safety?.join(' ')).toContain(ask);
    expect(row?.alert?.join(' ')).toContain(ask);
    if (_n !== 'an empty food list') expect(screen.safety).toEqual(before.screen.safety);
    expect(screen.vomiting).toBeNull();
    const kept = input.keptWarnings !== undefined;
    // The eating check is not where this refusal comes from, so today's read found it again.
    // So does the meal record, while every meal logged was refused.
    expect(kept).toBe(!['the eating check', 'an empty food list'].includes(_n));
    expect(screen.gap).toBe(kept ? `${line} What this says about Mochi’s eating is from the last time I could.` : line);
    expect(row?.subline?.endsWith(', so this is from earlier')).toBe(kept);
    // Through a second failure too.
    expect((await draw(species)).screen.safety).toEqual(screen.safety);
    // And a read that answers is the record.
    seed('all');
    (getIntakeDecline as jest.Mock).mockResolvedValue({ status: 'none', flags: [] });
    expect((await draw(species)).screen).toMatchObject({ safety: null, gap: null });
  });

  it('an eating decline already read stays past a check that failed', async () => {
    seed('all');
    (getIntakeDecline as jest.Mock).mockResolvedValue({
      status: 'watch', flags: [{ trigger: 'consecutive_low', refusedFoodLabel: null, daysBelowBaseline: 1 }],
    });
    const before = await draw();
    (getIntakeDecline as jest.Mock).mockRejectedValue(new Error('database is locked'));
    const { screen, strip } = await draw();
    expect(screen.safety).toEqual(before.screen.safety);
    // Home's card carries no line under a decline, except what could not be read.
    expect(before.strip?.cardLine).toBeNull();
    expect(strip?.cardLine).toBe('Couldn’t check eating');
  });

  it('two parts at once are both named', async () => {
    seed('all');
    mockDb.fails = [MEALS, 'medication_administrations'];
    const { screen, strip } = await draw();
    expect(screen.gap).toContain('I couldn’t read the meals or the medicines for Mochi’s trial just now.');
    expect(strip?.cardLine).toContain('couldn’t read all of the trial');
  });
});

describe('a food list with nothing usable on it (CUL-3553)', () => {
  /** Every trial meal refused, and three tuna meals a day eaten: the tuna hides the refusal. */
  const tuna = () => {
    seed('refused');
    mockDb.feedings.push(...Array.from({ length: 30 }, (_, i) => meal(`t${i}`, 3 + Math.floor(i / 3), 10 + (i % 3), 'all', 'f2')));
  };

  it('a refusal the tuna would hide stays if it was known, and the list is named if it was not', async () => {
    tuna();
    const before = await draw();
    expect(before.screen.safety?.join(' ')).toContain(CALL);
    mockDb.allowed = [];
    const kept = await draw();
    expect(kept.screen.safety).toEqual(before.screen.safety);
    expect(kept.screen.gap).toContain('from the last time I could');
    clearTrialWarnings();
    const cold = await draw();
    expect(cold.screen.safety).toBeNull();
    expect(cold.screen.gap).toContain('isn’t on this phone yet');
    expect(cold.screen.gap).toContain('tell your vet');
    expect(cold.screen.vomiting).not.toContain('before');
  });

  it('a sharper refusal held over a weaker one today’s read found is not called an earlier one', async () => {
    tuna();
    const input = (await draw()).input;
    expect(input.trialDietRefusal).not.toBeNull();
    const weaker = { ...input, trialDietRefusal: null, unreadParts: ['food_list_missing' as const] };
    expect(weaker.rangeRefusal).not.toBeNull();
    // Today's says it in the present tense: the span guard met, nothing eaten since.
    Object.assign(weaker, { rangeRefusalSpansEpisodes: true, recentRatedFeedings: 0, recentFinishedFeedings: 0 });
    const out = withKnownTrialWarnings('pet-1', weaker);
    expect(out.trialDietRefusal).toEqual(input.trialDietRefusal);
    expect(out.keptWarnings).toBeUndefined();
    expect(resolveTrialStrip(out)?.trialResponseLine).toBeNull();
  });

  it('a refusal held over one today’s read only finds in the past is called an earlier one', async () => {
    tuna();
    const input = (await draw()).input;
    const past = {
      ...input, trialDietRefusal: null, rangeRefusalSpansEpisodes: false, unreadParts: ['food_list_missing' as const],
    };
    const out = withKnownTrialWarnings('pet-1', past);
    expect(out.trialDietRefusal).toEqual(input.trialDietRefusal);
    expect(trialGapLine(out)).toContain('from the last time I could');
    // Today's read says not eating too, so no vomiting line, as on main.
    expect(resolveTrialStrip(out)?.trialResponseLine).toBeNull();
  });

  it('extras alone are no trial food', async () => {
    tuna();
    mockDb.allowed = [{ ...RABBIT, role: 'permitted_treat' }];
    expect((await draw()).input.unreadParts).toEqual(['food_list_missing']);
  });

  it('a list whose food matches no meal was read: no gap, for as long as the trial runs', async () => {
    seed('all');
    mockDb.allowed = [{ ...RABBIT, food_item_id: 'f9', brand: 'Old Bag', product_name: 'Old Name', food_label: 'Old Name' }];
    const { input, screen, strip } = await draw();
    expect(input.allowedSetUnavailable).toBe(true);
    expect(input.unreadParts).toBeUndefined();
    expect(screen.gap).toBeNull();
    expect(screen.facts.map((f) => f.text).join(' ')).toContain('can’t match these against the food list');
    expect(strip?.trialResponseLine).toContain('10 in the 49 days before');
  });
});

describe('a part that says nothing about eating', () => {
  it('the vomiting count: the gap is said, and an old count never stands in for today’s', async () => {
    seed('all');
    await draw();
    mockDb.fails = [COUNTS];
    const { screen, input } = await draw();
    expect(notEatingFact(input)).toBe(false);
    expect(screen.vomiting).toBeNull();
    expect(screen.gap).toBe('I couldn’t read the vomiting for Mochi’s trial just now.');
  });

  it('the trial food’s own warning stays', async () => {
    seed('all');
    (trialDietNote as jest.Mock).mockReturnValue({ title: 'Also lists Beef', body: 'b' });
    await draw();
    (loadTrialProteinContext as jest.Mock).mockResolvedValue(null);
    const { screen } = await draw();
    expect(screen.standingNote?.title).toBe('Also lists Beef');
    const paused = { title: 'Antigen check paused', body: 'b' };
    const read = { ...(await draw('cat', false)).input, standingNote: paused };
    expect(withKnownTrialWarnings('pet-1', read).standingNote?.title).toBe('Also lists Beef');
    expect(screen.gap).toBe('I couldn’t read the trial food’s ingredients for Mochi’s trial just now.');
  });
});

describe('a trial that is not running', () => {
  it.each(PARTS)('%s, just ended: the refusal stays and the gap is said', async (_n, breakIt) => {
    seed('refused');
    await draw();
    seed('refused', { status: 'abandoned', ended_at: '2026-07-12' });
    breakIt();
    const { screen, strip } = await draw();
    expect(screen.safety?.join(' ')).toContain(CALL);
    expect(screen.gap).not.toBeNull();
    expect(strip).toBeNull();
  });

  it.each(PARTS)('%s, past its window: the gap leads the decision', async (_n, breakIt) => {
    seed('all', { target_duration_days: 5 });
    breakIt();
    const { screen } = await draw();
    expect(screen.state).toBe('overrun');
    expect(screen.gap).not.toBeNull();
  });

  it('dated tomorrow, with every read good: nothing is missing', async () => {
    seed('all', { started_at: '2026-07-13' });
    mockDb.feedings = [];
    const { input, screen } = await draw();
    expect(input.unreadParts).toBeUndefined();
    expect(screen.gap).toBeNull();
  });

  it('no trial: nothing to say', async () => {
    seed('refused');
    await draw();
    mockDb.trial = null;
    const none = await loadDietTrialFacts({ pet: { id: 'pet-1', name: 'Mochi', species: 'cat' }, nowMs: NOW });
    expect(withKnownTrialWarnings('pet-1', none)).toEqual(none);
    expect(none.trial).toBeNull();
  });
});

describe('what is remembered', () => {
  const partial = async (id = 't1') => {
    seed('all', { id });
    mockDb.fails = [MEALS];
    return (await draw('cat', false)).input;
  };
  it('is another trial’s: never', async () => {
    seed('refused');
    await draw();
    expect(withKnownTrialWarnings('pet-1', await partial('t2')).trialDietRefusal).toBeNull();
  });
  it('is another pet’s: never', async () => {
    seed('refused');
    await draw();
    expect(withKnownTrialWarnings('pet-2', await partial()).trialDietRefusal).toBeNull();
  });
  const LOW = { status: 'watch', flags: [{ trigger: 'consecutive_low', refusedFoodLabel: null, daysBelowBaseline: 1 }] };

  it('a decline is the pet’s: it stays when the trial is replaced', async () => {
    seed('all');
    (getIntakeDecline as jest.Mock).mockResolvedValue(LOW);
    const before = await draw();
    seed('all', { id: 't2' });
    (getIntakeDecline as jest.Mock).mockRejectedValue(new Error('database is locked'));
    const input = (await draw()).input;
    expect(input.intakeDeclineHeadline).toBe(before.input.intakeDeclineHeadline);
    expect(input.keptWarnings).toEqual(['decline']);
  });

  it('a decline read today is never called an earlier one, whatever is held beneath it', async () => {
    seed('refused');
    await draw();
    (getIntakeDecline as jest.Mock).mockResolvedValue(LOW);
    mockDb.fails = [MEALS];
    const { input, screen } = await draw();
    expect(input.keptWarnings).toEqual(['refusal']);
    expect(screen.safety?.join(' ')).toContain('has eaten less than usual today');
    expect(screen.gap).toBe('I couldn’t read the meals for Mochi’s trial just now.');
  });

  // Adversarial pass 2.
  it('a decline held from before never covers a refusal read today, and is still there after it', async () => {
    seed('all');
    (getIntakeDecline as jest.Mock).mockResolvedValue(LOW);
    await draw();
    seed('refused');
    (getIntakeDecline as jest.Mock).mockRejectedValue(new Error('database is locked'));
    const { screen } = await draw();
    expect(screen.safety?.join(' ')).toContain('trial-diet feedings you rated');
    expect(screen.gap).toBe('I couldn’t check how Mochi has been eating just now.');
    seed('all');
    expect((await draw()).screen.safety?.join(' ')).toContain('has eaten less than usual today');
  });

  it.each([['decline', () => { seed('all'); (getIntakeDecline as jest.Mock).mockResolvedValue(LOW); }, () => { (getIntakeDecline as jest.Mock).mockRejectedValue(new Error('x')); }],
    ['refusal', () => seed('refused'), () => { mockDb.fails = [MEALS]; }]] as Array<[string, () => void, () => void]>)(
    'beside a %s only held from before: a rise is said, a fall keeps its count alone', async (_n, first, breakIt) => {
      first();
      mockDb.events = vomits(7, 0);
      // Read today: the rise is said there too (CUL-3660), and a fall is not.
      expect((await draw()).strip?.trialResponseLine).toBe("Vomiting: 7 in the trial's 10 days · 0 in the 49 days before, a longer stretch.");
      mockDb.events = vomits(1);
      expect((await draw()).strip?.trialResponseLine).toBeNull();
      mockDb.events = vomits(7, 0);
      await draw();
      breakIt();
      const rise = await draw();
      expect(rise.strip?.trialResponseLine).toContain("Vomiting: 7 in the trial's 10 days · 0 in the 49 days before");
      expect(rise.screen.vomiting).toBe(rise.strip?.trialResponseLine);
      mockDb.events = vomits(1);
      expect((await draw()).strip?.trialResponseLine).toBe("Vomiting: 1 in the trial's 10 days.");
    });

  it('a full read overtaken by a later one that failed is still known', async () => {
    seed('refused');
    const full = (await draw('cat', false)).input;
    mockDb.fails = [MEALS];
    const failed = (await draw('cat', false)).input;
    clearTrialWarnings();
    const [older, newer] = [beginTrialRead(), beginTrialRead()];
    rememberTrialWarnings('pet-1', failed, newer);
    rememberTrialWarnings('pet-1', full, older);
    expect(withKnownTrialWarnings('pet-1', failed).trialDietRefusal).toEqual(full.trialDietRefusal);
  });

  it('a read that began first and finished last does not replace a newer one', async () => {
    seed('all');
    const calm = (await draw('cat', false)).input;
    seed('refused');
    const refusing = (await draw('cat', false)).input;
    clearTrialWarnings();
    const [older, newer] = [beginTrialRead(), beginTrialRead()];
    rememberTrialWarnings('pet-1', refusing, newer);
    rememberTrialWarnings('pet-1', calm, older);
    expect(withKnownTrialWarnings('pet-1', { ...calm, unreadParts: ['meals'] }).trialDietRefusal).not.toBeNull();
  });

  it('goes at sign-out, and a read still running then adds nothing', async () => {
    seed('refused');
    const { input } = await draw();
    const began = beginTrialRead();
    notifySignedOut();
    clearTrialWarnings();
    rememberTrialWarnings('pet-1', input, began);
    expect(withKnownTrialWarnings('pet-1', await partial()).trialDietRefusal).toBeNull();
  });
});

it('the ledger’s own read coming back empty beside a card read whole is said', async () => {
  seed('all');
  const { input } = await draw();
  const screen = buildTrialScreenModel({
    petId: 'pet-1', pet: { id: 'pet-1', name: 'Mochi' }, petsLoaded: true, petName: 'Mochi',
    trial: { status: 'loaded', input, inputIsForPet: true },
    facts: { status: 'ready', trialId: 't1', facts: null }, allowedSet: UNKNOWN_ALLOWED_SET, appointment: null,
  }) as TrialScreenTrial;
  expect(screen.ledgerUnreadable).toContain('week-by-week');
});

// CUL-3574: the trial's own row could not be read, so there is no trial to lay the warning over.
describe('the trial’s own row could not be read', () => {
  const pet = { id: 'pet-1', name: 'Mochi', species: 'cat' as const, sex: 'female' as const };
  const read = () => loadDietTrialFacts({ pet, signalsV2: true, nowMs: NOW, rethrowUnreadable: true, knownWhenUnreadable: true });
  const cold = async (facts: object = { status: 'unreadable' }, shown: TrialCardInput | null = null) => {
    const input = withKnownTrialWarnings(pet.id, overShownTrial(shown, await read()));
    const screen = buildTrialScreenModel({
      petId: pet.id, pet, petsLoaded: true, petName: pet.name,
      trial: { status: 'loaded', input, inputIsForPet: true },
      facts: facts as never, allowedSet: UNKNOWN_ALLOWED_SET, appointment: null,
    }) as TrialScreenTrial;
    return { input, screen, strip: resolveTrialStrip(input), row: buildTrialDoorRow(input) };
  };
  const checkFails = () => (getIntakeDecline as jest.Mock).mockRejectedValue(new Error('database is locked'));
  const watch = () => (getIntakeDecline as jest.Mock).mockResolvedValue({ status: 'watch', flags: [{ trigger: 'consecutive_low', refusedFoodLabel: null, daysBelowBaseline: 1 }] });
  const PULL = 'I couldn’t pull Mochi’s trial just now.';
  const EARLIER = 'What this says about Mochi’s eating is from the last time I could.';

  it('a refusal known: the same words and call on every screen, marked, over the gap, and nothing counted', async () => {
    seed('refused');
    const before = await draw();
    fail('FROM diet_trials')();
    const { input, screen, strip, row } = await cold();
    expect(screen.safety).toEqual(before.screen.safety);
    expect(screen.safety?.join(' ')).toContain(CALL);
    expect(screen.gap).toBe(`${PULL} ${EARLIER}`);
    expect(screen.retry).toBe(true);
    expect(screen).toMatchObject({ vomiting: null, ledger: null, notEating: true });
    expect(row?.alert?.join(' ')).toContain(CALL);
    expect(row?.subline).toContain('couldn’t read all of the trial, so this is from earlier');
    expect(strip?.trialResponseLine).toBeNull();
    expect(input).toMatchObject({ unreadParts: ['trial'], keptWarnings: ['refusal'] });
    expect(input.exposures ?? input.coverage ?? input.trialResponse ?? null).toBeNull();
    // A second failure says the same, and a read that answers is the record.
    checkFails();
    expect((await cold()).screen.safety).toEqual(before.screen.safety);
    (getIntakeDecline as jest.Mock).mockResolvedValue({ status: 'none', flags: [] });
    seed('all');
    expect((await draw()).screen).toMatchObject({ safety: null, gap: null, retry: false });
  });

  it('a decline known: held while the check fails, gone when it answers, and today’s is not called old', async () => {
    seed('all');
    watch();
    await draw();
    fail('FROM diet_trials')();
    expect((await cold()).screen.gap).toBe(PULL);
    expect((await cold()).screen.safety).not.toBeNull();
    checkFails();
    const held = await cold();
    expect(held.screen.safety?.join(' ')).toContain(CALL);
    expect(held.screen.gap).toBe(`I couldn’t check how Mochi has been eating just now. ${PULL} ${EARLIER}`);
    (getIntakeDecline as jest.Mock).mockResolvedValue({ status: 'none', flags: [] });
    await expect(read()).rejects.toThrow('database is locked');
  });

  it.each([
    ['nothing was read before', () => undefined],
    ['only a calm trial was', async () => { seed('all'); await draw(); }],
    ['the pet signed out since', async () => { seed('refused'); await draw(); clearTrialWarnings(); }],
    ['a read since found no trial', async () => { seed('refused'); await draw(); mockDb.trial = null; await read(); }],
  ])('it still rejects when %s', async (_n, first) => {
    seed('refused');
    await first();
    fail('FROM diet_trials')();
    checkFails();
    await expect(read()).rejects.toThrow('database is locked');
  });

  it('a calm screen that takes the warning keeps its vomiting rise and off diet count', async () => {
    seed('all');
    mockDb.events = vomits(10, 4);
    mockDb.feedings.push(meal('t1', 5, 12, 'all', 'f2'), meal('t2', 6, 12, 'all', 'f2'));
    const calm = await draw();
    expect(calm.screen.safety).toBeNull();
    expect(calm.screen.vomiting).toContain('10 in the trial\'s 10 days · 4 in the 49 days before');
    // A decline read today: the screen a full read of it would draw, and the gap.
    watch();
    const whole = await draw();
    clearTrialWarnings();
    (getIntakeDecline as jest.Mock).mockResolvedValue({ status: 'none', flags: [] });
    await draw();
    fail('FROM diet_trials')();
    watch();
    const { input, screen, strip } = await cold(undefined, calm.input);
    expect(screen.safety).toEqual(whole.screen.safety);
    expect(screen.safety?.join(' ')).toContain(CALL);
    expect(screen.facts).toEqual(whole.screen.facts);
    expect(screen.exposures).toEqual(whole.screen.exposures);
    expect(screen.exposures).not.toBeNull();
    // The rise is said beside it either way (CUL-3660), and one held from before says so.
    const EARLIER_RISE = `${calm.screen.vomiting} This is from the last time I could check.`;
    expect(whole.screen.vomiting).toBe(calm.screen.vomiting);
    expect(screen.vomiting).toBe(EARLIER_RISE);
    expect(strip?.trialResponseLine).toBe(EARLIER_RISE);
    expect(input.exposures).toMatchObject({ offDiet: 2, mayStateRecordClean: false });
    // Its check then failing, the decline is held and marked, and the rise stays beside it.
    checkFails();
    const after = await cold(undefined, input);
    expect(after.screen.safety?.join(' ')).toContain(CALL);
    expect(after.screen.gap).toContain(EARLIER);
    expect(after.screen.vomiting).toBe(EARLIER_RISE);
    expect(after.strip?.trialResponseLine).toBe(EARLIER_RISE);
  });

  it('a clean record and a fall in vomiting say nothing calm once the warning is laid over them', async () => {
    seed('all');
    const calm = await draw();
    fail('FROM diet_trials')();
    watch();
    const { screen, strip } = await cold(undefined, calm.input);
    expect(screen.vomiting ?? '').not.toContain('before');
    expect(strip?.trialResponseLine ?? '').not.toContain('before');
    expect(JSON.stringify([screen.facts, strip])).not.toMatch(/all \d+ matched|days logged|Meals logged/i);
  });

  it('the trial replaced since, the ledger answering for the new one: the warning, the gap and the retry, never a skeleton', async () => {
    seed('refused');
    await draw();
    fail('FROM diet_trials')();
    const { screen } = await cold({ status: 'ready', trialId: 't2', facts: null });
    expect(screen.kind).toBe('trial');
    expect(screen.safety?.join(' ')).toContain(CALL);
    expect(screen).toMatchObject({ retry: true, ledger: null });
  });

  it('a decline found while the row failed is known to the next screen, whose check fails too', async () => {
    seed('all');
    await draw();
    fail('FROM diet_trials')();
    watch();
    await cold();
    checkFails();
    const { screen } = await cold();
    expect(screen.safety?.join(' ')).toContain(CALL);
    expect(screen.gap).toContain(EARLIER);
  });

  it('a read that found no trial never drops a decline a slower read brings, nor lets an older trial back', async () => {
    seed('all');
    const calm = (await draw()).input;
    const slow = beginTrialRead();
    const none = beginTrialRead();
    rememberNoTrial(pet.id, none);
    rememberTrialWarnings(pet.id, { ...calm, intakeDeclineHeadline: 'Mochi has eaten less than usual today.' }, slow);
    const today = { ...calm, intakeDeclineUnknown: true };
    expect(withKnownTrialWarnings(pet.id, today).intakeDeclineHeadline).toContain('less than usual');
    expect(knownOverUnreadTrial(pet.id, today)).toBeNull();
    // Nor when nothing was held as that read answered.
    clearTrialWarnings();
    rememberNoTrial(pet.id, none);
    rememberTrialWarnings(pet.id, { ...calm, intakeDeclineHeadline: 'Mochi has eaten less than usual today.' }, slow);
    expect(knownOverUnreadTrial(pet.id, today)).toBeNull();
  });

  it('a caller that did not ask for it still gets the rejection', async () => {
    seed('refused');
    await draw();
    fail('FROM diet_trials')();
    await expect(loadDietTrialFacts({ pet, nowMs: NOW, rethrowUnreadable: true })).rejects.toThrow('database is locked');
  });
});

// CUL-3636, CUL-3637: what else was found about a trial stays when its row fails: the trial food's own
// note and a rise in vomiting. Never a fall, a ratio or a count that went down.
describe('the trial’s own row could not be read: the food note and a rise in vomiting', () => {
  const pet = { id: 'pet-1', name: 'Mochi', species: 'cat' as const, sex: 'female' as const };
  const MARK = 'This is from the last time I could check.';
  const NOTE = { title: 'The trial food lists chicken', body: 'Worth a note for your vet.' };
  const RISE = "Vomiting: 10 in the trial's 10 days · 4 in the 49 days before, a longer stretch.";
  const read = (id = pet.id) =>
    loadDietTrialFacts({ pet: { ...pet, id }, signalsV2: true, nowMs: NOW, rethrowUnreadable: true, knownWhenUnreadable: true });
  const rowFails = () => { mockDb.fails = ['FROM diet_trials']; };
  const checkFailsNow = () => (getIntakeDecline as jest.Mock).mockRejectedValue(new Error('database is locked'));
  const model = (input: TrialCardInput, facts: object = { status: 'unreadable' }) =>
    buildTrialScreenModel({
      petId: pet.id, pet, petsLoaded: true, petName: pet.name,
      trial: { status: 'loaded', input, inputIsForPet: true },
      facts: facts as never, allowedSet: UNKNOWN_ALLOWED_SET, appointment: null,
    });
  const cold = async (facts?: object, shown: TrialCardInput | null = null) => {
    const input = withKnownTrialWarnings(pet.id, overShownTrial(shown, await read()));
    return { input, screen: model(input, facts) as TrialScreenTrial, strip: resolveTrialStrip(input), row: buildTrialDoorRow(input) };
  };
  const noted = () => { seed('all'); (trialDietNote as jest.Mock).mockReturnValue(NOTE); };
  const rising = () => { seed('all'); mockDb.events = vomits(10, 4); };

  it('a note known: it is there, marked, under the line that says the trial could not be read', async () => {
    noted();
    expect((await draw()).screen.standingNote).toEqual(NOTE);
    rowFails();
    for (let n = 0; n < 2; n += 1) {
      const { screen, row } = await cold();
      expect(screen.standingNote).toEqual({ title: NOTE.title, body: `${NOTE.body} ${MARK}` });
      expect(screen.gap).toContain('I couldn’t pull Mochi’s trial just now.');
      expect(screen).toMatchObject({ retry: true, notEating: null, vomiting: null, ledger: null });
      expect(row?.subline).toContain('couldn’t read all of the trial');
    }
  });

  it('a rise known: it is said, marked, on the trial’s screen and Home, twice over', async () => {
    rising();
    expect((await draw()).screen.vomiting).toBe(RISE);
    rowFails();
    for (let n = 0; n < 2; n += 1) {
      const { screen, strip } = await cold();
      expect(screen.vomiting).toBe(`${RISE} ${MARK}`);
      expect(strip?.trialResponseLine).toBe(`${RISE} ${MARK}`);
    }
  });

  it('a rise known, and only the vomiting counts fail: it is said, marked', async () => {
    rising();
    await draw();
    fail(COUNTS)();
    const { screen } = await draw();
    expect(screen.vomiting).toBe(`${RISE} ${MARK}`);
    expect(screen.gap).toContain('I couldn’t read the vomiting for Mochi’s trial just now.');
  });

  it('9 in 10 days against 10 in the 49 before is a rise a day: its 9 stays, never the comparison', async () => {
    seed('all');
    mockDb.events = vomits(9);
    await draw();
    rowFails();
    for (let n = 0; n < 2; n += 1) {
      const { input, screen } = await cold();
      expect(screen.vomiting).toBe(`Vomiting: 9 in the trial's 10 days. ${MARK}`);
      expect(vomitLineMayReassure(input.trialResponse)).toBe(false);
    }
  });

  it('under a held refusal: the call, and the vomits beside it, both from earlier', async () => {
    seed('refused');
    mockDb.events = vomits(7, 0);
    await draw();
    rowFails();
    const { screen } = await cold();
    expect(screen.safety?.join(' ')).toContain(CALL);
    expect(screen.vomiting).toBe(`Vomiting: 7 in the trial's 10 days · 0 in the 49 days before, a longer stretch. ${MARK}`);
    expect(screen.forTheCall?.vomiting).toContain('(read earlier)');
  });

  it.each([1, 10, 56, 70])('day %s: the trial it is drawn on says nothing calm, and asks for no decision', async (day) => {
    noted();
    mockDb.trial = { ...mockDb.trial, started_at: toLocalDayKey(new Date(2026, 6, 13 - day, 12)) };
    mockDb.allowed = [{ ...RABBIT, allowed_from: '2026-01-01' }];
    await draw();
    rowFails();
    const { screen, input } = await cold();
    expect(screen.kind).toBe('trial');
    expect(screen).toMatchObject({ facts: [], decision: null, headline: null, actions: [] });
    expect(JSON.stringify([screen, resolveTrialStrip(input)])).not.toMatch(/to go|No meals logged|window you set is done|Still running|Meals logged/);
  });

  it.each([
    ['another pet', async () => undefined, 'pet-2'],
    ['a trial that has ended', async () => { mockDb.trial = { ...mockDb.trial, status: 'completed', ended_at: '2026-07-12' }; await read(); }, 'pet-1'],
    ['a trial that has been replaced', async () => {
      seed('all', { id: 't2' }); (trialDietNote as jest.Mock).mockReturnValue(null); await read();
    }, 'pet-1'],
    ['a later read with neither', async () => { seed('all'); (trialDietNote as jest.Mock).mockReturnValue(null); await read(); }, 'pet-1'],
    ['a later read that found no trial', async () => { mockDb.trial = null; await read(); }, 'pet-1'],
    ['a sign-out', async () => { notifySignedOut(); clearTrialWarnings(); }, 'pet-1'],
  ])('never for %s', async (_n, later, id) => {
    noted();
    mockDb.events = vomits(10, 4);
    await read();
    await later();
    rowFails();
    await expect(read(id)).rejects.toThrow('database is locked');
  });

  it('the ledger’s own read saying the trial was replaced, has ended or is gone: not drawn, and it still says it could not read', async () => {
    noted();
    await draw();
    rowFails();
    const { input } = await cold();
    for (const facts of [
      { status: 'ready', trialId: 't2', facts: null }, { status: 'no_trial' },
      { status: 'ready', trialId: 't1', trialStatus: 'completed', facts: null },
    ]) {
      expect(model(input, facts).kind).toBe('unreadable');
    }
    // A refusal known too keeps its place, without the old trial's note.
    seed('refused');
    await draw();
    rowFails();
    const { screen } = await cold({ status: 'ready', trialId: 't2', facts: null });
    expect(screen.safety?.join(' ')).toContain(CALL);
    expect(screen.standingNote).toBeNull();
  });

  it('a read that does not count vomiting, as the widget’s, does not lose the rise', async () => {
    rising();
    await draw();
    await loadDietTrialFacts({ pet, nowMs: NOW, rethrowUnreadable: true });
    rowFails();
    expect((await cold()).screen.vomiting).toBe(`${RISE} ${MARK}`);
  });

  // Reads overlap: Home, a trial screen and the widget all read one pet.
  it.each([
    ['the widget’s, which counts nothing', undefined, undefined],
    ['one that failed on the vomiting', null, ['vomiting']],
    ['one that failed on the whole row', undefined, ['trial']],
  ])('a slow read’s 10 vomits are not lost to an older count under a quicker read, %s', async (_n, trialResponse, unreadParts) => {
    rising();
    const slow = beginTrialRead();
    const quick = beginTrialRead();
    const shown = await loadDietTrialFacts({ pet, signalsV2: true, nowMs: NOW });
    clearTrialWarnings();
    rememberTrialWarnings(pet.id, { ...shown, trialResponse: { ...shown.trialResponse!, trialCount: 5 } }, { ...slow, order: slow.order - 1 });
    rememberTrialWarnings(pet.id, { ...shown, trialResponse, unreadParts } as TrialCardInput, quick);
    rememberTrialWarnings(pet.id, shown, slow);
    rowFails();
    for (const on of [shown, null]) expect((await cold(undefined, on)).screen.vomiting).toBe(`${RISE} ${MARK}`);
  });

  it('a slow read that finds no rise and no note takes down the ones held, whatever failed since', async () => {
    noted();
    mockDb.events = vomits(10, 4);
    await draw();
    const slow = beginTrialRead();
    rowFails();
    await cold();
    seed('all');
    (trialDietNote as jest.Mock).mockReturnValue(null);
    const calm = await loadDietTrialFacts({ pet: { ...pet, id: 'elsewhere' }, signalsV2: true, nowMs: NOW });
    rememberTrialWarnings(pet.id, calm, slow);
    rowFails();
    await expect(read()).rejects.toThrow('database is locked');
  });

  it('an open screen showing a calm count takes the rise another screen found since', async () => {
    seed('all');
    const calm = (await draw()).input;
    mockDb.events = vomits(10, 4);
    await draw();
    rowFails();
    expect((await cold(undefined, calm)).screen.vomiting).toBe(`${RISE} ${MARK}`);
  });

  it('an open screen drops the rise and the note a newer read elsewhere no longer found', async () => {
    noted();
    mockDb.events = vomits(10, 4);
    const shown = (await draw()).input;
    seed('all');
    (trialDietNote as jest.Mock).mockReturnValue(null);
    await draw();
    rowFails();
    const input = shownAfterFailedRead(pet.id, shown, await read().catch((e: unknown) => e));
    expect(model(input)).toMatchObject({ kind: 'trial', standingNote: null, vomiting: null });
    expect(trialGapLine(input)).toContain('I couldn’t pull Mochi’s trial just now.');
  });

  // The second adversarial pass: a quick read that failed put a replaced trial back as the last one.
  it.each([null, 'What Mochi ate'])('a replaced trial brought back by a quick failed read never takes the new one’s findings (eating: %s)', async (decline) => {
    rising();
    const t1 = (await draw()).input;
    seed('refused', { id: 't2' });
    mockDb.events = vomits(9, 2);
    (trialDietNote as jest.Mock).mockReturnValue(NOTE);
    const slow = beginTrialRead();
    const t2 = await loadDietTrialFacts({ pet: { ...pet, id: 'elsewhere' }, signalsV2: true, nowMs: NOW });
    const quick = beginTrialRead();
    rememberTrialWarnings(pet.id, { petName: 'Mochi', nowMs: NOW, trial: t1.trial, unreadParts: ['trial'], intakeDeclineHeadline: decline }, quick);
    rememberTrialWarnings(pet.id, t2, slow);
    rowFails();
    checkFailsNow();
    for (const on of [t2, null]) {
      const { screen } = await cold(undefined, on);
      expect(screen.standingNote?.body).toBe(`${NOTE.body} ${MARK}`);
      // The refusal read by the slow one, or the decline the quick one found: neither is lost.
      expect(screen.safety).not.toBeNull();
      if (decline) expect(screen.safety?.join(' ')).toContain(decline);
      else expect(screen.vomiting).toBe(`Vomiting: 9 in the trial's 10 days · 2 in the 49 days before, a longer stretch. ${MARK}`);
    }
  });

  it('a decline still held when a slow read names a new trial is not lost', async () => {
    seed('all');
    const t1 = (await draw()).input;
    const t2 = { ...t1, trial: { ...t1.trial!, id: 't2' } };
    const slow = beginTrialRead();
    const unread = { petName: 'Mochi', nowMs: NOW, trial: t1.trial, unreadParts: ['trial' as const] };
    rememberTrialWarnings(pet.id, { ...unread, intakeDeclineHeadline: 'Mochi has eaten less than usual today.' }, beginTrialRead());
    rememberTrialWarnings(pet.id, { ...unread, intakeDeclineUnknown: true }, beginTrialRead());
    rememberTrialWarnings(pet.id, t2, slow);
    rowFails();
    checkFailsNow();
    expect((await cold()).screen.safety?.join(' ')).toContain('less than usual');
  });

  it('a note that the checks are paused, read without the ingredients, stays on an open screen', async () => {
    seed('all');
    const PAUSED = { title: 'Protein checks are paused', body: 'For part of this trial.' };
    const whole = (await draw()).input;
    const part = { ...whole, standingNote: PAUSED, unreadParts: ['ingredients' as const] };
    rememberTrialWarnings(pet.id, part, beginTrialRead());
    // Today's own, so it is not called old, until the row fails too.
    expect(withKnownTrialWarnings(pet.id, part).keptNote).toBeUndefined();
    const renamed = { ...part, standingNote: { ...PAUSED, body: 'For two foods.' } };
    rememberTrialWarnings(pet.id, renamed, beginTrialRead());
    expect(withKnownTrialWarnings(pet.id, renamed)).toMatchObject({ standingNote: renamed.standingNote });
    rememberTrialWarnings(pet.id, { ...part, standingNote: { ...PAUSED } }, beginTrialRead());
    expect(withKnownTrialWarnings(pet.id, { ...part, standingNote: { ...PAUSED } }).keptNote).toBeUndefined();
    rowFails();
    expect((await cold(undefined, part)).screen.standingNote).toEqual({ ...PAUSED, body: `${PAUSED.body} ${MARK}` });
    // Never over something found about the food itself.
    noted();
    await draw();
    rememberTrialWarnings(pet.id, part, beginTrialRead());
    expect(withKnownTrialWarnings(pet.id, part).standingNote).toEqual(NOTE);
  });

  it('a slow answer of no trial is not lost to a quicker read that failed', async () => {
    noted();
    await draw();
    const none = beginTrialRead();
    rowFails();
    await cold();
    rememberNoTrial(pet.id, none);
    await expect(read()).rejects.toThrow('database is locked');
  });

  it('the trial ended here while its first read was still out: that read brings nothing back', async () => {
    noted();
    const first = beginTrialRead();
    const facts = await loadDietTrialFacts({ pet: { ...pet, id: 'elsewhere' }, signalsV2: true, nowMs: NOW });
    forgetTrialFindings('t1');
    rememberTrialWarnings(pet.id, facts, first);
    rowFails();
    await expect(read()).rejects.toThrow('database is locked');
  });

  it('an open screen that could not refresh does not count down to the end of the trial', async () => {
    seed('all');
    const shown = (await draw()).input;
    expect(JSON.stringify((await draw()).screen.facts)).toContain('to go');
    rowFails();
    const input = shownAfterFailedRead(pet.id, shown, await read().catch((e: unknown) => e));
    expect(JSON.stringify(model(input))).not.toContain('to go');
  });

  it('the owner ends the trial on this phone and the read after fails: its note and rise are gone', async () => {
    noted();
    mockDb.events = vomits(10, 4);
    await draw();
    forgetTrialFindings('t1');
    rowFails();
    await expect(read()).rejects.toThrow('database is locked');
  });

  // Hand-picked orders missed a case in every review of this change, so: any reads, finishing in any order,
  // leave the phone knowing what it would had each finished before the next began.
  it('which read finishes first never changes what is known', async () => {
    seed('refused');
    const refused = (await draw()).input;
    seed('all');
    const calm = (await draw()).input;
    // The range fact alone: past tense, or the present.
    const range = (now: boolean): TrialCardInput => ({
      ...calm, rangeRefusal: { ...refused.trialDietRefusal!, history: { firstUnfinishedDayIndex: 20640, lastUnfinishedDayIndex: 20641, ratedSince: 0, unfinishedInRecentWindow: now, unfinishedSinceElsewhere: false } } as never,
      rangeRefusalSpansEpisodes: true, recentFinishedFeedings: 0, recentRatedFeedings: 0,
    });
    const numbered = (input: TrialCardInput, id: number): TrialCardInput => ({
      ...input,
      ...(input.trialDietRefusal ? { trialDietRefusal: { ...input.trialDietRefusal, refusedFeedings: id } } : {}),
      ...(input.rangeRefusal ? { rangeRefusal: { ...input.rangeRefusal, refusedFeedings: id } } : {}),
    });
    let n = 7;
    const pick = <T,>(of: readonly T[]): T => { n = (n * 48271) % 2147483647; return of[n % of.length]; };
    const one = (): TrialCardInput | null => {
      const eating = pick([{}, { intakeDeclineHeadline: `decline ${n}` }, { intakeDeclineUnknown: true }]);
      const base = { ...numbered(pick([refused, calm, range(true), range(false)]), n), ...eating };
      const failed = pick([[], [], ['trial'], ['meals'], ['vomiting'], ['ingredients']] as const);
      if (failed[0] === 'trial') return { petName: 'Mochi', nowMs: NOW, trial: null, unreadParts: ['trial'], ...eating };
      if (pick([0, 0, 0, 0, 0, 0, 0, 1])) return null;
      return {
        ...base, trial: { ...base.trial!, id: pick(['t1', 't2']) },
        standingNote: pick([null, { title: `note ${n}`, body: 'b' }]),
        trialResponse: failed[0] === 'vomiting' ? null : pick([undefined, { ...calm.trialResponse!, trialCount: pick([0, 1, 9, 12]) }]),
        ...(failed.length > 0 ? { unreadParts: failed } : {}),
      };
    };
    const known = () => {
      const today = { petName: 'Mochi', nowMs: NOW, trial: null, intakeDeclineUnknown: true };
      const held = knownOverUnreadTrial(pet.id, today);
      const partly = (id: string) => withKnownTrialWarnings(pet.id, { ...calm, trial: { ...calm.trial!, id }, standingNote: null, trialResponse: null, intakeDeclineUnknown: true, unreadParts: ['meals', 'vomiting', 'ingredients'] });
      return JSON.stringify([held && withKnownTrialWarnings(pet.id, held), partly('t1'), partly('t2'), latestFindings(pet.id)]);
    };
    const seen = new Set<string>();
    for (let round = 0; round < 1500; round += 1) {
      const done = Array.from({ length: pick([2, 3, 4, 5]) }, () => ({ input: one(), began: beginTrialRead() }));
      const land = (all: typeof done) => {
        clearTrialWarnings();
        for (const { input, began } of all) if (input) rememberTrialWarnings(pet.id, input, began); else rememberNoTrial(pet.id, began);
        return known();
      };
      const inOrder = land(done);
      seen.add(inOrder);
      const shuffled = done.map((d) => ({ d, k: pick([1, 2, 3, 4, 5, 6, 7, 8, 9]) })).sort((a, b) => a.k - b.k).map(({ d }) => d);
      expect(land(shuffled)).toBe(inOrder);
      expect(land([...done].reverse())).toBe(inOrder);
      // The newest eating check that answered is the one held.
      const eating = [...done].reverse().find(({ input }) => input && !input.intakeDeclineUnknown)?.input;
      // The refusal held is the strongest since the last read that had every part, the newest of equals.
      const of1 = done.flatMap(({ input }) => (input?.trial?.id === 't1' ? [input] : []));
      const whole = of1.map((i) => !i.unreadParts?.includes('meals')).lastIndexOf(true);
      const since = of1.slice(Math.max(0, whole));
      const best = Math.max(0, ...since.map(refusalRank));
      const said = [...since].reverse().find((i) => refusalRank(i) === best);
      const id = (i: TrialCardInput | undefined) => (i?.trialDietRefusal ?? i?.rangeRefusal)?.refusedFeedings ?? null;
      expect(id((JSON.parse(inOrder) as TrialCardInput[])[1])).toBe(best > 0 ? id(said) : null);
      if (eating?.intakeDeclineHeadline) expect(inOrder).toContain(eating.intakeDeclineHeadline);
      else expect(inOrder).not.toContain('decline ');
    }
    expect(seen.size).toBeGreaterThan(200);
  });

  it('refused again since a past refusal, found by a read whose food list was missing: the present tense stands', async () => {
    seed('all');
    const calm = (await draw()).input;
    const range = (now: boolean, n: number, over = {}): TrialCardInput => ({
      ...calm, rangeRefusal: { population: 'trial_diet', refusedFeedings: n, ratedFeedings: n, days: 2, spanDays: 2, history: { firstUnfinishedDayIndex: 20640, lastUnfinishedDayIndex: 20641, ratedSince: 0, unfinishedInRecentWindow: now, unfinishedSinceElsewhere: false } } as never,
      rangeRefusalSpansEpisodes: true, recentFinishedFeedings: 0, recentRatedFeedings: 0, ...over,
    });
    const past = beginTrialRead();
    const now = beginTrialRead();
    for (const order of [[0, 1], [1, 0]]) {
      clearTrialWarnings();
      for (const i of order) {
        if (i === 0) rememberTrialWarnings(pet.id, range(false, 4), past);
        else rememberTrialWarnings(pet.id, range(true, 6, { unreadParts: ['food_list_missing'] }), now);
      }
      const held = withKnownTrialWarnings(pet.id, { ...calm, rangeRefusal: null, unreadParts: ['meals'] });
      expect(held.rangeRefusal?.refusedFeedings).toBe(6);
      // Nor does a later read missing its meals soften it to the past tense.
      expect(withKnownTrialWarnings(pet.id, range(false, 4, { unreadParts: ['meals'] })).rangeRefusal?.refusedFeedings).toBe(6);
    }
  });

  it('found about the food, then the checks paused by a quicker, later read: what was found stays', async () => {
    seed('all');
    const whole = (await draw()).input;
    const slow = beginTrialRead();
    rememberTrialWarnings(pet.id, { ...whole, standingNote: { title: 'paused', body: 'p' }, unreadParts: ['ingredients'] }, beginTrialRead());
    rememberTrialWarnings(pet.id, { ...whole, standingNote: NOTE }, slow);
    rowFails();
    expect((await cold()).screen.standingNote?.title).toBe(NOTE.title);
  });

  it('a calm trial alone still brings nothing back', async () => {
    seed('all');
    await draw();
    rowFails();
    await expect(read()).rejects.toThrow('database is locked');
  });
});
