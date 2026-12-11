// The visit summary's own permission (CUL-3026; spec §7.1; migration 129 §5).
//
// TWO ANSWERS, BOTH YES. The shipped AI permission (`ai_boundary`, lib/aiConsent.ts) is the gate
// and fails closed; this second answer (`visit_summary`) is asked once, at first use, because the
// shipped words do not cover visit notes or a clinic's paperwork. The server reads both
// (summarize-visit/gate.ts `consentGranted`) and refuses with `consent_needed` unless both are
// `granted === true`, this one under the CURRENT copy version.
//
// lib/aiConsent.ts's binding rules hold here unchanged, for the same reasons:
//  - Remote first, never the sync queue: a yes in a queue is a yes the server never saw.
//  - Every yes mints a `legal_acceptances` row (document 'visit_summary_consent', version = the
//    copy the owner saw) BEFORE the state row, so a yes the server acts on always has its words
//    on record.
//  - Not now writes nothing. Only Allow writes (there is no "Don't allow" on B1: declining is
//    Not now, and turning it off later is Settings', PR-10).
//  - `source` is 'backstop', the in-context door (migration 100's closed set).
// Reads name their columns. A failed read is its own state: never a no, never an ask.

import { supabase } from './supabase';
import { VISIT_SUMMARY_COPY_VERSION } from '../constants/visitSummaryCopy';

export const VISIT_SUMMARY_SCOPE = 'visit_summary';
export const VISIT_SUMMARY_DOCUMENT = 'visit_summary_consent';

const UNIQUE_VIOLATION = '23505';

/** 'granted' only on a yes to the current words. A yes to older words asks again, as the server would refuse it. */
export type VisitSummaryConsent = 'granted' | 'ask' | 'declined' | 'unreadable';

export function consentOf(row: { granted?: unknown; copy_version?: unknown } | null): Exclude<VisitSummaryConsent, 'unreadable'> {
  if (!row) return 'ask';
  if (row.granted !== true) return 'declined';
  return row.copy_version === VISIT_SUMMARY_COPY_VERSION ? 'granted' : 'ask';
}

export async function readVisitSummaryConsent(userId: string): Promise<VisitSummaryConsent> {
  try {
    const { data, error } = await supabase
      .from('ai_consent')
      .select('granted, copy_version')
      .eq('user_id', userId)
      .eq('scope', VISIT_SUMMARY_SCOPE)
      .maybeSingle();
    if (error) return 'unreadable';
    return consentOf((data as { granted?: unknown; copy_version?: unknown } | null) ?? null);
  } catch {
    return 'unreadable';
  }
}

/** Allow summaries. Resolves 'saved' only when the server holds the yes. */
export async function grantVisitSummaryConsent(userId: string): Promise<'saved' | 'error'> {
  try {
    // Plain insert, never upsert: legal_acceptances has no UPDATE policy, and the first yes
    // under a copy version is the record that stands (migration 032).
    const { error: legalError } = await supabase.from('legal_acceptances').insert({
      user_id: userId,
      document: VISIT_SUMMARY_DOCUMENT,
      version: VISIT_SUMMARY_COPY_VERSION,
    });
    if (legalError && legalError.code !== UNIQUE_VIOLATION) return 'error';

    const { data, error } = await supabase
      .from('ai_consent')
      .upsert(
        {
          user_id: userId,
          scope: VISIT_SUMMARY_SCOPE,
          granted: true,
          copy_version: VISIT_SUMMARY_COPY_VERSION,
          source: 'backstop',
        },
        { onConflict: 'user_id,scope' },
      )
      .select('granted, copy_version')
      .single();
    if (error || !data) return 'error';
    return consentOf(data as { granted?: unknown; copy_version?: unknown }) === 'granted' ? 'saved' : 'error';
  } catch {
    return 'error';
  }
}
