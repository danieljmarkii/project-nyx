// The owner's yes to AI reading the record (CUL-3339; docs/nyx-record-requirements.md §6.4).
import * as fs from 'fs';
import * as path from 'path';

const mockCalls: [string, string, unknown][] = [];
let mockLegal: { error: unknown } = { error: null };
let mockSaved: { data: unknown; error: unknown };
let mockRead: () => Promise<{ data: unknown; error: unknown }>;
jest.mock('./supabase', () => ({
  supabase: {
    from: (table: string) => ({
      insert: async (row: unknown) => {
        mockCalls.push(['insert', table, row]);
        return mockLegal;
      },
      upsert: (row: unknown) => {
        mockCalls.push(['upsert', table, row]);
        return { select: () => ({ single: async () => mockSaved }) };
      },
      select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: () => mockRead() }) }) }),
    }),
  },
}));

import { RECORD_READING_COPY_VERSION, recordReadingCopy, recordReadingSettingsBody } from '../constants/aiConsentCopy';
import { useAskStore } from '../store/askStore';
import { useAuthStore } from '../store/authStore';
import { loadRecordReading, saveRecordReading, useRecordReadingStore } from '../store/recordReadingStore';
import { useRecordSummaryStore } from '../store/recordSummaryStore';
import { fetchRecordReading, readingAnswerOf, RECORD_READING_SCOPE, writeRecordReading } from './recordReading';

const read = (rel: string) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
const dbRow = (granted: boolean, copy_version = RECORD_READING_COPY_VERSION) => ({ granted, copy_version, source: 'backstop', decided_at: '2026-12-30T12:00:00Z' });
const slot = { petId: 'p', answer: { summary: [], more: [], chapters: [], notes: [] }, asOfMs: 0, tz: 'UTC', signalAt: 'x', vouched: new Set<string>(), drawn: null };

beforeEach(() => {
  mockCalls.length = 0;
  mockLegal = { error: null };
  mockSaved = { data: dbRow(true), error: null };
  mockRead = async () => ({ data: null, error: null });
  useAuthStore.setState({ user: { id: 'u' } } as never);
  useRecordReadingStore.getState().reset();
  useRecordSummaryStore.setState({ slot });
});

it('the words’ version and scope are the server’s, so a yes given here is a yes there', () => {
  expect(/export const RECORD_READING_COPY_VERSION = '([^']+)'/.exec(read('supabase/functions/summarize-record/gate.ts'))?.[1]).toBe(RECORD_READING_COPY_VERSION);
  expect(/export const RECORD_READING_SCOPE = '([^']+)'/.exec(read('supabase/functions/_shared/aiConsent.ts'))?.[1]).toBe(RECORD_READING_SCOPE);
});

it('the ask names both features, who gets it, and every kind of thing the two functions send', () => {
  const copy = recordReadingCopy('Nyx');
  const all = JSON.stringify(copy);
  // `summarize-record/model.ts` WHAT IS SENT, and the two columns and the notes `ask` adds on the yes.
  for (const named of [
    /summary at the top of Record/, /lets Ask read/, /Nyx's name/, /she, he or they/, /counts and dates/, /symptoms/, /how much was eaten/, /doses/, /weights/,
    /diet trial's dates/, /dates of vet visits/, /notes on symptoms/, /warning is showing, its words/,
    /notes on the entries/, /What it looked like/, /What was it\?/, /Never used to train AI/, /can't tell you Nyx is fine/, /Turning it off deletes the summary/,
  ]) expect(all).toMatch(named);
  // CUL-3529: neither request the summary makes holds one (CUL-3445), and the policy says the same.
  const policy = read('docs/legal/privacy-policy.md').split('**The summary on Record**')[1].split('**Ask, reading')[0];
  for (const words of [copy.sent[0].body, policy]) {
    expect(words).not.toMatch(/food and medicine names|trial's name/i);
    expect(words).toMatch(/diet trial's dates, and the dates of vet visits/);
  }
  expect(copy.sent[0].body).not.toMatch(/\bfoods?\b|medicine names?/i);
  expect(policy).toContain('its words, with any food or medicine name taken out;');
  // Ask still sends them, so the line that covers both features keeps them.
  expect(recordReadingSettingsBody('Nyx')).toContain('food and medicine names');
  expect(recordReadingCopy(null).title).toBe("Let AI read your pet's record");
});

it('asks on no row and on a yes to older words; a no is kept whatever it was given to', () => {
  const row = (granted: boolean, copyVersion: string) => ({ granted, copyVersion, source: 'backstop', decidedAt: '' });
  expect(readingAnswerOf(null)).toBe('ask');
  expect(readingAnswerOf(row(true, RECORD_READING_COPY_VERSION))).toBe('granted');
  expect(readingAnswerOf(row(true, '2026-12-29'))).toBe('ask');
  // The words that still named foods, medicines and a trial (CUL-3529).
  expect(readingAnswerOf(row(true, '2026-12-30'))).toBe('ask');
  expect(readingAnswerOf(row(false, '2020-01-01'))).toBe('declined');
});

it('a yes puts its words on record before the server can act on it; a no writes only the answer', async () => {
  expect(await writeRecordReading('u', true, 'backstop')).not.toBeNull();
  expect(mockCalls).toEqual([
    ['insert', 'legal_acceptances', { user_id: 'u', document: 'record_reading_consent', version: RECORD_READING_COPY_VERSION }],
    ['upsert', 'ai_consent', { user_id: 'u', scope: 'record_reading', granted: true, copy_version: RECORD_READING_COPY_VERSION, source: 'backstop' }],
  ]);
  mockCalls.length = 0;
  await writeRecordReading('u', false, 'settings');
  expect(mockCalls.map((c) => c[1])).toEqual(['ai_consent']);
  mockCalls.length = 0;
  mockLegal = { error: { code: '500', message: 'x' } };
  expect(await writeRecordReading('u', true, 'backstop')).toBeNull();
  expect(mockCalls.map((c) => c[1])).toEqual(['legal_acceptances']);
  mockLegal = { error: { code: '23505', message: 'given before' } };
  expect(await writeRecordReading('u', true, 'backstop')).not.toBeNull();
});

it('a failed read is neither a no nor an ask', async () => {
  mockRead = async () => ({ data: null, error: { message: 'x' } });
  expect(await fetchRecordReading('u')).toEqual({ status: 'error' });
  mockRead = async () => { throw new Error('offline'); };
  expect(await fetchRecordReading('u')).toEqual({ status: 'error' });
});

describe('the phone’s copy', () => {
  it('a no takes the summary off the phone; a failed no leaves both as they were', async () => {
    mockSaved = { data: null, error: { message: 'offline' } };
    expect(await saveRecordReading('u', false, 'settings')).toBe(false);
    expect([useRecordReadingStore.getState().row, useRecordSummaryStore.getState().slot]).toEqual([undefined, slot]);
    mockSaved = { data: dbRow(false), error: null };
    expect(await saveRecordReading('u', false, 'settings')).toBe(true);
    expect([(useRecordReadingStore.getState().row as { granted: boolean }).granted, useRecordSummaryStore.getState().slot]).toEqual([false, null]);
  });

  it('a no given on another phone does the same when it is read', async () => {
    mockRead = async () => ({ data: dbRow(false), error: null });
    await loadRecordReading('u');
    expect(useRecordSummaryStore.getState().slot).toBeNull();
  });

  // CUL-3456: a tapped suggestion can quote a note, and is sent again as the owner's own question.
  it('a yes taken back here or on another phone ends the open Ask conversation; a failed no and an owner with no yes keep it', async () => {
    const talk = () => { useAskStore.getState().startNew(); useAskStore.getState().pushQuestion('Was there blood like you noted on Tuesday?'); };
    const turns = () => useAskStore.getState().askTurns().length;
    talk();
    // Not read yet, so there may be a yes to take back.
    mockSaved = { data: dbRow(false), error: null };
    await saveRecordReading('u', false, 'settings');
    expect(turns()).toBe(0);

    // *Not now* with no answer on file, and a no said again.
    talk();
    await loadRecordReading('u');
    for (let i = 0; i < 2; i++) {
      useRecordReadingStore.getState().set('u', i === 0 ? null : (useRecordReadingStore.getState().row as null));
      await saveRecordReading('u', false, 'backstop');
      expect(turns()).toBe(1);
    }

    mockSaved = { data: dbRow(true), error: null };
    await saveRecordReading('u', true, 'settings');
    mockSaved = { data: null, error: { message: 'offline' } };
    await saveRecordReading('u', false, 'settings');
    expect(turns()).toBe(1);
    mockSaved = { data: dbRow(false), error: null };
    await saveRecordReading('u', false, 'settings');
    expect(turns()).toBe(0);

    mockRead = async () => ({ data: dbRow(true), error: null });
    await loadRecordReading('u');
    talk();
    await loadRecordReading('u');
    expect(turns()).toBe(1);
    mockRead = async () => ({ data: dbRow(false), error: null });
    await loadRecordReading('u');
    expect(turns()).toBe(0);
    talk();
    await loadRecordReading('u');
    expect(turns()).toBe(1);
  });

  it('a read that began before a write never puts the older answer back, and another account’s never lands', async () => {
    let answer: (v: { data: unknown; error: unknown }) => void = () => {};
    mockRead = () => new Promise((r) => { answer = r; });
    const reading = loadRecordReading('u');
    mockSaved = { data: dbRow(false), error: null };
    await saveRecordReading('u', false, 'settings');
    answer({ data: dbRow(true), error: null });
    await reading;
    expect((useRecordReadingStore.getState().row as { granted: boolean }).granted).toBe(false);

    useRecordReadingStore.getState().reset();
    const other = loadRecordReading('u');
    useAuthStore.setState({ user: { id: 'someone else' } } as never);
    answer({ data: dbRow(true), error: null });
    await other;
    expect(useRecordReadingStore.getState().row).toBeUndefined();
  });

  it('a failed read keeps an answer in hand, and says so when there is none', async () => {
    mockRead = async () => ({ data: null, error: { message: 'x' } });
    await loadRecordReading('u');
    expect(useRecordReadingStore.getState().row).toBe('unread');
    await saveRecordReading('u', true, 'settings');
    await loadRecordReading('u');
    expect((useRecordReadingStore.getState().row as { granted: boolean }).granted).toBe(true);
  });
});
