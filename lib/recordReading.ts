// The owner's yes to AI reading the record (CUL-3339; docs/nyx-record-requirements.md §6.4;
// migration 137 §6). One answer for two features, Record's summary and the notes Ask reads
// (PM, 2026-12-28, "Q-2 A"), on top of the app's AI permission (`ai_boundary`, lib/aiConsent.ts):
// the server needs both (`_shared/aiConsent.ts` `readRecordReadingConsent`).
//
// lib/aiConsent.ts's binding rules hold here, for the same reasons: remote first, never the sync
// queue; every yes mints its `legal_acceptances` row BEFORE the state row; reads name their
// columns; a failed read is its own state, never a no and never an ask.
//
// A NO IS KEPT, whatever wording it was given to: it is never asked again, and Settings changes
// it. A YES counts only for today's words, as the server counts it; one given to older words asks
// again.

import type { AiConsentSource } from './aiConsent';
import type { AiConsentRow } from './aiConsentTypes';
import { supabase } from './supabase';
import { RECORD_READING_COPY_VERSION } from '../constants/aiConsentCopy';

export const RECORD_READING_SCOPE = 'record_reading';
export const RECORD_READING_DOCUMENT = 'record_reading_consent';

const UNIQUE_VIOLATION = '23505';
const COLUMNS = 'granted, copy_version, source, decided_at';

export type ReadingAnswer = 'granted' | 'ask' | 'declined';

export function readingAnswerOf(row: AiConsentRow | null): ReadingAnswer {
  if (row === null) return 'ask';
  if (!row.granted) return 'declined';
  return row.copyVersion === RECORD_READING_COPY_VERSION ? 'granted' : 'ask';
}

export type ReadingRead = { status: 'ok'; row: AiConsentRow | null } | { status: 'error' };

interface DbRow { granted: boolean; copy_version: string; source: string; decided_at: string }
const toRow = (r: DbRow): AiConsentRow => ({ granted: r.granted, copyVersion: r.copy_version, source: r.source, decidedAt: r.decided_at });

export async function fetchRecordReading(userId: string): Promise<ReadingRead> {
  try {
    const { data, error } = await supabase.from('ai_consent').select(COLUMNS).eq('user_id', userId).eq('scope', RECORD_READING_SCOPE).maybeSingle();
    if (error) {
      console.warn('[recordReading] read failed:', error.message);
      return { status: 'error' };
    }
    return { status: 'ok', row: data ? toRow(data as DbRow) : null };
  } catch (e) {
    console.warn('[recordReading] read threw:', e);
    return { status: 'error' };
  }
}

/** Saves a yes or a no. Null when it did not land: nothing then changed that the server acts on. */
export async function writeRecordReading(userId: string, granted: boolean, source: AiConsentSource): Promise<AiConsentRow | null> {
  try {
    if (granted) {
      // Plain insert, never upsert: legal_acceptances has no UPDATE policy, and the first yes
      // under a copy version is the record that stands (migration 032).
      const { error } = await supabase.from('legal_acceptances').insert({ user_id: userId, document: RECORD_READING_DOCUMENT, version: RECORD_READING_COPY_VERSION });
      if (error && error.code !== UNIQUE_VIOLATION) {
        console.warn('[recordReading] acceptance record failed:', error.message);
        return null;
      }
    }
    const { data, error } = await supabase
      .from('ai_consent')
      .upsert({ user_id: userId, scope: RECORD_READING_SCOPE, granted, copy_version: RECORD_READING_COPY_VERSION, source }, { onConflict: 'user_id,scope' })
      .select(COLUMNS)
      .single();
    if (error || !data) {
      console.warn('[recordReading] write failed:', error?.message ?? 'no row returned');
      return null;
    }
    return toRow(data as DbRow);
  } catch (e) {
    console.warn('[recordReading] write threw:', e);
    return null;
  }
}
