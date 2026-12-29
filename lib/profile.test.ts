import {
  claimSignUpName,
  deriveDisplayName,
  fetchDisplayName,
  fetchOwnerSurname,
  getDeviceTimezone,
  markOnboardingComplete,
  saveOwnerName,
  syncUserTimezone,
} from './profile';
import { supabase } from './supabase';
import { clearTypedName, holdTypedName, readTypedName } from './typedName';

// Mock the Supabase client module wholesale — replacing it before profile.ts
// imports it also dodges the real module's fail-fast env-var check + AppState
// wiring, neither of which belongs in a unit test.
jest.mock('./supabase', () => ({
  supabase: { from: jest.fn(), auth: { getSession: jest.fn(), getUser: jest.fn(), updateUser: jest.fn() } },
}));

const mockedFrom = supabase.from as jest.Mock;

const DEVICE_TZ = 'America/New_York';
const USER_ID = 'user-1';

// Build a chainable stand-in for `from('user_profiles')`. Both the read chain
// (.select('timezone').eq('id', id).maybeSingle()) and the write (.upsert(...))
// hang off the single object that .from() returns, matching supabase-js.
function mockProfileTable(opts: {
  read?: { data: { timezone: string | null } | null; error: { message: string } | null };
  upsertResult?: { error: { message: string } | null };
}) {
  const maybeSingle = jest
    .fn()
    .mockResolvedValue(opts.read ?? { data: null, error: null });
  const eq = jest.fn(() => ({ maybeSingle }));
  const select = jest.fn(() => ({ eq }));
  const upsert = jest.fn().mockResolvedValue(opts.upsertResult ?? { error: null });
  mockedFrom.mockReturnValue({ select, upsert });
  return { select, eq, maybeSingle, upsert };
}

// Control the device's resolved IANA zone. `undefined` models a runtime that
// can't supply one (some JS engines return '' / undefined).
function setDeviceTz(tz: string | undefined) {
  jest.spyOn(Intl, 'DateTimeFormat').mockReturnValue({
    resolvedOptions: () => ({ timeZone: tz }),
  } as unknown as Intl.DateTimeFormat);
}

beforeEach(() => {
  jest.restoreAllMocks(); // undo the Intl spy from the previous test
  mockedFrom.mockReset();
});

describe('getDeviceTimezone', () => {
  it('returns the resolved IANA zone', () => {
    setDeviceTz(DEVICE_TZ);
    expect(getDeviceTimezone()).toBe(DEVICE_TZ);
  });

  it('returns null when the runtime supplies no zone — never guesses', () => {
    setDeviceTz('');
    expect(getDeviceTimezone()).toBeNull();
    setDeviceTz(undefined);
    expect(getDeviceTimezone()).toBeNull();
  });

  it('returns null (never throws) when Intl itself throws', () => {
    jest.spyOn(Intl, 'DateTimeFormat').mockImplementation(() => {
      throw new Error('Intl unavailable');
    });
    expect(getDeviceTimezone()).toBeNull();
  });
});

describe('syncUserTimezone', () => {
  it('creates the row via upsert when the profile does not exist yet (the dogfood case)', async () => {
    setDeviceTz(DEVICE_TZ);
    // maybeSingle → { data: null } is exactly what a missing profile row returns;
    // an UPDATE would match zero rows here, which is why the write must upsert.
    const t = mockProfileTable({ read: { data: null, error: null } });

    const result = await syncUserTimezone(USER_ID);

    expect(result).toEqual({ status: 'written', timezone: DEVICE_TZ });
    expect(t.select).toHaveBeenCalledWith('timezone');
    expect(t.eq).toHaveBeenCalledWith('id', USER_ID);
    expect(t.upsert).toHaveBeenCalledTimes(1);
    expect(t.upsert).toHaveBeenCalledWith(
      { id: USER_ID, timezone: DEVICE_TZ },
      { onConflict: 'id' },
    );
  });

  it('writes when the stored zone differs (travel / device change)', async () => {
    setDeviceTz(DEVICE_TZ);
    const t = mockProfileTable({
      read: { data: { timezone: 'Europe/London' }, error: null },
    });

    const result = await syncUserTimezone(USER_ID);

    expect(result).toEqual({ status: 'written', timezone: DEVICE_TZ });
    expect(t.upsert).toHaveBeenCalledWith(
      { id: USER_ID, timezone: DEVICE_TZ },
      { onConflict: 'id' },
    );
  });

  it('does NOT write when the stored zone already matches (idempotent)', async () => {
    setDeviceTz(DEVICE_TZ);
    const t = mockProfileTable({
      read: { data: { timezone: DEVICE_TZ }, error: null },
    });

    const result = await syncUserTimezone(USER_ID);

    expect(result).toEqual({ status: 'unchanged', timezone: DEVICE_TZ });
    expect(t.upsert).not.toHaveBeenCalled();
  });

  it('is idempotent across calls: a second sync after a write is a no-op', async () => {
    setDeviceTz(DEVICE_TZ);

    // First call: no row yet → writes.
    const first = mockProfileTable({ read: { data: null, error: null } });
    const r1 = await syncUserTimezone(USER_ID);
    expect(r1).toEqual({ status: 'written', timezone: DEVICE_TZ });
    expect(first.upsert).toHaveBeenCalledTimes(1);

    // Second call: the row now reads back the just-written zone → no second write.
    const second = mockProfileTable({
      read: { data: { timezone: DEVICE_TZ }, error: null },
    });
    const r2 = await syncUserTimezone(USER_ID);
    expect(r2).toEqual({ status: 'unchanged', timezone: DEVICE_TZ });
    expect(second.upsert).not.toHaveBeenCalled();
  });

  it('skips entirely (no read, no write) when the device zone is unresolvable', async () => {
    setDeviceTz(undefined);
    const t = mockProfileTable({ read: { data: null, error: null } });

    const result = await syncUserTimezone(USER_ID);

    expect(result).toEqual({ status: 'skipped' });
    expect(mockedFrom).not.toHaveBeenCalled();
    expect(t.upsert).not.toHaveBeenCalled();
  });

  it('returns error (and does not write) when the read fails — no silent failure', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    setDeviceTz(DEVICE_TZ);
    const t = mockProfileTable({
      read: { data: null, error: { message: 'boom' } },
    });

    const result = await syncUserTimezone(USER_ID);

    expect(result).toEqual({ status: 'error' });
    expect(t.upsert).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalled();
  });

  it('returns error when the upsert fails — no silent failure', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    setDeviceTz(DEVICE_TZ);
    mockProfileTable({
      read: { data: null, error: null },
      upsertResult: { error: { message: 'rls denied' } },
    });

    const result = await syncUserTimezone(USER_ID);

    expect(result).toEqual({ status: 'error' });
    expect(warn).toHaveBeenCalled();
  });
});

// ── Owner display name (vet-report §7.1 — the "Owner:" line) ────────────────────

// The read chain differs from the timezone one only in the selected column; reuse
// the same chainable stand-in shape.
function mockNameTable(opts: {
  read?: { data: { display_name: string | null } | null; error: { message: string } | null };
  upsertResult?: { error: { message: string } | null };
}) {
  const maybeSingle = jest.fn().mockResolvedValue(opts.read ?? { data: null, error: null });
  const eq = jest.fn(() => ({ maybeSingle }));
  const select = jest.fn(() => ({ eq }));
  const upsert = jest.fn().mockResolvedValue(opts.upsertResult ?? { error: null });
  mockedFrom.mockReturnValue({ select, upsert });
  return { select, eq, maybeSingle, upsert };
}

describe('fetchDisplayName', () => {
  it('returns the trimmed name', async () => {
    mockNameTable({ read: { data: { display_name: '  Daniel Mark ' }, error: null } });
    expect(await fetchDisplayName(USER_ID)).toEqual({ status: 'ok', displayName: 'Daniel Mark' });
  });

  it('missing row / blank name → null (the report then falls back to the email)', async () => {
    mockNameTable({ read: { data: null, error: null } });
    expect(await fetchDisplayName(USER_ID)).toEqual({ status: 'ok', displayName: null });
    mockNameTable({ read: { data: { display_name: '   ' }, error: null } });
    expect(await fetchDisplayName(USER_ID)).toEqual({ status: 'ok', displayName: null });
  });

  it('read failure → error status, no silent failure', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    mockNameTable({ read: { data: null, error: { message: 'boom' } } });
    expect(await fetchDisplayName(USER_ID)).toEqual({ status: 'error' });
    expect(warn).toHaveBeenCalled();
  });
});

// CUL-2292 — the v2 filename's surname: `last_name` only, and nothing on a failed read.
describe('fetchOwnerSurname', () => {
  const row = (r: Record<string, unknown> | null) => mockNameTable({ read: { data: r as never, error: null } });

  it('is last_name, trimmed, while the parts spell her name', async () => {
    const t = row({ display_name: 'Ana Reyes', first_name: 'Ana', last_name: '  Reyes ' });
    expect(await fetchOwnerSurname(USER_ID)).toBe('Reyes');
    expect(t.eq).toHaveBeenCalledWith('id', USER_ID);
  });

  it.each([
    ['no row', null],
    ['a blank surname', { display_name: 'Ana', first_name: 'Ana', last_name: '   ' }],
    ['no surname', { display_name: 'Ana', first_name: 'Ana', last_name: null }],
    // CUL-3436: saved by a build that wrote display_name alone.
    ['a name changed since', { display_name: 'Ana Silva', first_name: 'Ana', last_name: 'Reyes' }],
    ['a name cleared since', { display_name: null, first_name: 'Ana', last_name: 'Reyes' }],
  ])('%s → null, so the filename omits it', async (_case, r) => {
    row(r);
    expect(await fetchOwnerSurname(USER_ID)).toBeNull();
  });

  it('a read failure is warned and reads as no surname, never a throw', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    mockNameTable({ read: { data: null, error: { message: 'boom' } } });
    expect(await fetchOwnerSurname(USER_ID)).toBeNull();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

// ── Owner first / last name (onboarding account step, B-251 PR 1) ────────────────

describe('deriveDisplayName', () => {
  it('joins a trimmed first + last with a single space', () => {
    expect(deriveDisplayName('  Daniel ', ' Mark ')).toBe('Daniel Mark');
  });

  it('drops a missing part rather than leaving a stray space', () => {
    // "First " || " Last" semantics: a blank half must not produce " Mark" / "Daniel ".
    expect(deriveDisplayName('Daniel', '')).toBe('Daniel');
    expect(deriveDisplayName('', 'Mark')).toBe('Mark');
    expect(deriveDisplayName('Daniel', '   ')).toBe('Daniel');
    expect(deriveDisplayName('   ', 'Mark')).toBe('Mark');
  });

  it('both parts blank → null (report then falls back to the email)', () => {
    expect(deriveDisplayName('', '')).toBeNull();
    expect(deriveDisplayName('   ', '  ')).toBeNull();
  });

  it('preserves internal spacing / multi-part names', () => {
    expect(deriveDisplayName('Mary Jane', 'van der Berg')).toBe('Mary Jane van der Berg');
  });
});

// ── Saving the name (CUL-3440, CUL-3436) ─────────────────────────────────────────
// A small stateful stand-in, not call assertions: the bug lived BETWEEN the copies (metadata,
// the three columns), so the tests drive sign up, Settings and sign in over one account.

type Row = { display_name: string | null; first_name: string | null; last_name: string | null };
const EMPTY: Row = { display_name: null, first_name: null, last_name: null };

function account(start: { parked?: Record<string, unknown>; row?: Row | null; signedInAs?: string }) {
  const a = {
    signedInAs: start.signedInAs ?? USER_ID,
    beforeWrite: async () => {},
    parked: { ...(start.parked ?? {}) } as Record<string, unknown>,
    row: (start.row === undefined ? { ...EMPTY } : start.row) as Row | null,
    fail: new Set<'getUser' | 'updateUser' | 'write'>(),
    calls: [] as string[],
  };
  const err = (op: 'getUser' | 'updateUser' | 'write') => {
    a.calls.push(op);
    return a.fail.has(op) ? { message: `${op} failed` } : null;
  };
  (supabase.auth.getSession as jest.Mock).mockImplementation(async () => ({ data: { session: { user: { id: a.signedInAs } } } }));
  (supabase.auth.getUser as jest.Mock).mockImplementation(async () => {
    const error = err('getUser');
    return { data: { user: error ? null : { id: a.signedInAs, user_metadata: { ...a.parked } } }, error };
  });
  (supabase.auth.updateUser as jest.Mock).mockImplementation(async ({ data }: { data: Record<string, unknown> }) => {
    const error = err('updateUser');
    // GoTrue merges `data`, and null removes the key.
    if (!error) for (const [k, v] of Object.entries(data)) { if (v === null) delete a.parked[k]; else a.parked[k] = v; }
    return { data: {}, error };
  });
  mockedFrom.mockImplementation(() => ({
    // The claim's one statement: an update filtered on the row's id and on columns being null.
    update: (cols: Row) => {
      const nulls: (keyof Row)[] = [];
      const q = {
        eq: (col: string, id: string) => { expect([col, id]).toEqual(['id', USER_ID]); return q; },
        is: (col: keyof Row, v: null) => { expect(v).toBeNull(); nulls.push(col); return q; },
        select: async () => {
          await a.beforeWrite();
          const error = err('write');
          const hit = !error && a.row && nulls.every((c) => a.row?.[c] === null);
          if (hit) a.row = { ...cols };
          return { data: error ? null : hit ? [{ id: USER_ID }] : [], error };
        },
      };
      return q;
    },
    upsert: async (values: Row & { id: string }) => {
      const error = err('write');
      const { id, ...cols } = values;
      expect(id).toBe(USER_ID);
      if (!error) a.row = { ...(a.row ?? EMPTY), ...cols };
      return { error };
    },
  }));
  return a;
}

const ADA = { first_name: 'Ada', last_name: 'Okafor', name_to_claim: true };
const OLD_BUILD_ADA = { first_name: 'Ada', last_name: 'Okafor' };
const ADA_ROW: Row = { display_name: 'Ada Okafor', first_name: 'Ada', last_name: 'Okafor' };

describe('the owner name, across sign up, sign in and Settings', () => {
  beforeEach(async () => { jest.spyOn(console, 'warn').mockImplementation(() => {}); await clearTypedName(); });

  it('a name typed at sign up reaches all three columns on the first sign in, and its copy goes', async () => {
    const a = account({ parked: { ...ADA, theme: 'kept' } });
    expect(await claimSignUpName(USER_ID, ADA)).toEqual({ status: 'written' });
    expect(a.row).toEqual(ADA_ROW);
    expect(a.parked).toEqual({ theme: 'kept' });
  });

  it('a first name alone is written', async () => {
    const a = account({ parked: { first_name: ' Sam ', last_name: '', name_to_claim: true } });
    await claimSignUpName(USER_ID, a.parked);
    expect(a.row).toEqual({ display_name: 'Sam', first_name: 'Sam', last_name: null });
  });

  it('no mark in the session costs no request; a marked blank name just loses its mark', async () => {
    const a = account({ parked: { first_name: '', last_name: '', name_to_claim: true } });
    expect(await claimSignUpName(USER_ID, {})).toEqual({ status: 'settled' });
    expect(a.calls).toEqual([]);
    expect(await claimSignUpName(USER_ID, a.parked)).toEqual({ status: 'settled' });
    expect(a.row).toEqual(EMPTY);
    expect(a.parked).toEqual({});
  });

  it('a name corrected on a second sign up wins over the one the server kept', async () => {
    const a = account({ parked: ADA });
    await holdTypedName(USER_ID, { firstName: 'Ada', lastName: 'Okafo' }, { firstName: 'Ada', lastName: 'Okafor' });
    expect(await claimSignUpName(USER_ID, ADA)).toEqual({ status: 'written' });
    expect(a.row).toEqual({ display_name: 'Ada Okafo', first_name: 'Ada', last_name: 'Okafo' });
    expect(await readTypedName(USER_ID)).toBeNull();
  });

  it('a name taken out on a second sign up is not written, and one held for another account is ignored', async () => {
    const a = account({ parked: ADA });
    await holdTypedName(USER_ID, { firstName: '', lastName: '' }, { firstName: 'Ada', lastName: 'Okafor' });
    expect(await claimSignUpName(USER_ID, ADA)).toEqual({ status: 'settled' });
    expect(a.row).toEqual(EMPTY);

    const b = account({ parked: ADA });
    await holdTypedName('user-2', { firstName: 'Bo', lastName: '' }, null);
    await claimSignUpName(USER_ID, ADA);
    expect(b.row).toEqual(ADA_ROW);
  });

  it('never writes over a name she already has', async () => {
    const row = { display_name: 'Ada Bello', first_name: 'Ada Bello', last_name: null };
    const a = account({ parked: ADA, row });
    expect(await claimSignUpName(USER_ID, ADA)).toEqual({ status: 'settled' });
    expect(a.row).toEqual(row);
    expect(a.parked).toEqual({});
  });

  it('a name cleared in Settings stays cleared on the next sign in, this phone or another', async () => {
    // Set in Settings before the claim ever ran, so the copy is still parked at the clear.
    const a = account({ parked: ADA, row: ADA_ROW });
    expect(await saveOwnerName(USER_ID, '  ')).toEqual({ status: 'written', displayName: null });
    expect(a.row).toEqual(EMPTY);
    // The other phone's stored session still carries the name.
    expect(await claimSignUpName(USER_ID, ADA)).toEqual({ status: 'settled' });
    expect(a.row).toEqual(EMPTY);
  });

  it('a name cleared on an older build never comes back, whichever columns it left', async () => {
    // Never arrived, then saved and cleared in that build's Settings: all null, copy still parked.
    const a = account({ parked: OLD_BUILD_ADA });
    expect(await claimSignUpName(USER_ID, OLD_BUILD_ADA)).toEqual({ status: 'settled' });
    expect(a.row).toEqual(EMPTY);
    // Cleared over the sign up columns, on a marked account.
    const row = { ...ADA_ROW, display_name: null };
    const b = account({ parked: ADA, row });
    expect(await claimSignUpName(USER_ID, ADA)).toEqual({ status: 'settled' });
    expect(b.row).toEqual(row);
  });

  it("another phone's save during the claim is kept", async () => {
    const a = account({ parked: ADA });
    const saved = { display_name: 'Ada Bello', first_name: 'Ada Bello', last_name: null };
    a.beforeWrite = async () => { a.row = saved; };
    expect(await claimSignUpName(USER_ID, ADA)).toEqual({ status: 'settled' });
    expect(a.row).toEqual(saved);
  });

  it("an account switch during the claim leaves the next owner's name alone", async () => {
    const a = account({ parked: ADA });
    a.beforeWrite = async () => { a.signedInAs = 'user-2'; };
    expect(await claimSignUpName(USER_ID, ADA)).toEqual({ status: 'error' });
    expect(a.parked).toEqual(ADA);
  });

  it('a thrown auth call is an error, never a rejection', async () => {
    account({ parked: ADA });
    (supabase.auth.getUser as jest.Mock).mockRejectedValue(new Error('lock timeout'));
    expect(await saveOwnerName(USER_ID, '')).toEqual({ status: 'error' });
    expect(await claimSignUpName(USER_ID, ADA)).toEqual({ status: 'error' });
  });

  it.each(['getUser', 'updateUser', 'write'] as const)('a clear that fails at %s is told as a failure, name kept', async (op) => {
    const a = account({ parked: ADA, row: ADA_ROW });
    a.fail.add(op);
    expect(await saveOwnerName(USER_ID, '')).toEqual({ status: 'error' });
    expect(a.row).toEqual(ADA_ROW);
  });

  it('a new name in Settings replaces every column', async () => {
    const a = account({ row: ADA_ROW });
    expect(await saveOwnerName(USER_ID, ' Ada van der Berg ')).toEqual({ status: 'written', displayName: 'Ada van der Berg' });
    expect(a.row).toEqual({ display_name: 'Ada van der Berg', first_name: 'Ada van der Berg', last_name: null });
  });

  it.each(['getUser', 'write'] as const)('a claim that fails at %s keeps the copy and works next time', async (op) => {
    const a = account({ parked: ADA });
    a.fail.add(op);
    expect(await claimSignUpName(USER_ID, ADA)).toEqual({ status: 'error' });
    expect(a.parked).toEqual(ADA);
    expect(a.row).toEqual(EMPTY);
    a.fail.clear();
    expect(await claimSignUpName(USER_ID, ADA)).toEqual({ status: 'written' });
    expect(a.row).toEqual(ADA_ROW);
  });

  it('a copy that could not be removed is an error, so it is tried again', async () => {
    const a = account({ parked: ADA });
    a.fail.add('updateUser');
    expect(await claimSignUpName(USER_ID, ADA)).toEqual({ status: 'error' });
    a.fail.clear();
    expect(await claimSignUpName(USER_ID, ADA)).toEqual({ status: 'settled' });
    expect(a.parked).toEqual({});
  });

  it("never takes another account's name", async () => {
    const a = account({ parked: ADA, signedInAs: 'user-2' });
    expect(await claimSignUpName(USER_ID, ADA)).toEqual({ status: 'error' });
    expect(a.row).toEqual(EMPTY);
    expect(a.parked).toEqual(ADA);
  });

  it('a Settings save or read during a slow claim waits for it', async () => {
    const a = account({ parked: ADA });
    let release = () => {};
    let reached = () => {};
    const writing = new Promise<void>((r) => { reached = r; });
    a.beforeWrite = () => { reached(); return new Promise<void>((r) => { release = r; }); };
    const claim = claimSignUpName(USER_ID, ADA);
    await writing;
    const save = saveOwnerName(USER_ID, 'Ada Bello');
    await new Promise((r) => setTimeout(r, 0));
    expect(a.row).toEqual(EMPTY); // the save has not gone out under the claim
    release();
    expect(await claim).toEqual({ status: 'written' });
    await save;
    expect(a.row?.display_name).toBe('Ada Bello');
  });
});
