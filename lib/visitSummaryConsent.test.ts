// The visit summary's own permission (CUL-3026; spec §7.1): a yes only to the current words, the
// legal record before the state row, and the phone's copy version pinned to the server's.

import * as fs from 'fs';
import * as path from 'path';

const calls: string[] = [];
const mockInsert = jest.fn();
const mockUpsertSingle = jest.fn();
const mockMaybeSingle = jest.fn();
jest.mock('./supabase', () => ({
  supabase: {
    from: (table: string) => ({
      insert: (row: unknown) => {
        calls.push(`insert ${table}`);
        return mockInsert(row);
      },
      upsert: (row: unknown, opts: unknown) => {
        calls.push(`upsert ${table}`);
        return { select: () => ({ single: () => mockUpsertSingle(row, opts) }) };
      },
      select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: () => mockMaybeSingle() }) }) }),
    }),
  },
}));

import { consentOf, grantVisitSummaryConsent, readVisitSummaryConsent, VISIT_SUMMARY_SCOPE } from './visitSummaryConsent';
import { VISIT_SUMMARY_COPY_VERSION } from '../constants/visitSummaryCopy';

beforeEach(() => {
  calls.length = 0;
  mockInsert.mockReset();
  mockUpsertSingle.mockReset();
  mockMaybeSingle.mockReset();
});

it('the copy version is the server\'s: a yes the phone saves is a yes the gate accepts', () => {
  const gate = fs.readFileSync(path.join(__dirname, '..', 'supabase', 'functions', 'summarize-visit', 'gate.ts'), 'utf8');
  const server = /export const VISIT_SUMMARY_COPY_VERSION = '([^']+)'/.exec(gate)?.[1];
  expect(server).toBe(VISIT_SUMMARY_COPY_VERSION);
  expect(gate).toContain(`export const VISIT_SUMMARY_SCOPE = '${VISIT_SUMMARY_SCOPE}'`);
});

describe('consentOf', () => {
  it('asks on no row and on a yes to older words; a no is a no under any words', () => {
    expect(consentOf(null)).toBe('ask');
    expect(consentOf({ granted: true, copy_version: VISIT_SUMMARY_COPY_VERSION })).toBe('granted');
    expect(consentOf({ granted: true, copy_version: '2020-01-01' })).toBe('ask');
    expect(consentOf({ granted: false, copy_version: '2020-01-01' })).toBe('declined');
    expect(consentOf({ granted: 'true', copy_version: VISIT_SUMMARY_COPY_VERSION })).toBe('declined');
  });
});

describe('readVisitSummaryConsent', () => {
  it('a failed read is unreadable, never an ask or a no', async () => {
    mockMaybeSingle.mockResolvedValueOnce({ data: null, error: { message: 'x' } });
    expect(await readVisitSummaryConsent('u')).toBe('unreadable');
    mockMaybeSingle.mockRejectedValueOnce(new Error('offline'));
    expect(await readVisitSummaryConsent('u')).toBe('unreadable');
  });
});

describe('grantVisitSummaryConsent', () => {
  it('writes the legal record first, then the state row, under the current copy', async () => {
    mockInsert.mockResolvedValueOnce({ error: null });
    mockUpsertSingle.mockResolvedValueOnce({ data: { granted: true, copy_version: VISIT_SUMMARY_COPY_VERSION }, error: null });
    expect(await grantVisitSummaryConsent('u1')).toBe('saved');
    expect(calls).toEqual(['insert legal_acceptances', 'upsert ai_consent']);
    expect(mockInsert).toHaveBeenCalledWith({ user_id: 'u1', document: 'visit_summary_consent', version: VISIT_SUMMARY_COPY_VERSION });
    expect(mockUpsertSingle).toHaveBeenCalledWith(
      { user_id: 'u1', scope: 'visit_summary', granted: true, copy_version: VISIT_SUMMARY_COPY_VERSION, source: 'backstop' },
      { onConflict: 'user_id,scope' },
    );
  });

  it('a failed legal record writes no state row', async () => {
    mockInsert.mockResolvedValueOnce({ error: { code: '42501', message: 'denied' } });
    expect(await grantVisitSummaryConsent('u1')).toBe('error');
    expect(calls).toEqual(['insert legal_acceptances']);
  });

  it('a repeat yes under the same words (23505) still saves the state', async () => {
    mockInsert.mockResolvedValueOnce({ error: { code: '23505', message: 'dup' } });
    mockUpsertSingle.mockResolvedValueOnce({ data: { granted: true, copy_version: VISIT_SUMMARY_COPY_VERSION }, error: null });
    expect(await grantVisitSummaryConsent('u1')).toBe('saved');
  });

  it('a failed state write is an error, so the sheet stays up', async () => {
    mockInsert.mockResolvedValueOnce({ error: null });
    mockUpsertSingle.mockResolvedValueOnce({ data: null, error: { message: 'x' } });
    expect(await grantVisitSummaryConsent('u1')).toBe('error');
  });
});
