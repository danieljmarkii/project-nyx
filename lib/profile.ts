// User-profile reads/writes (B-085 timezone stamp + the owner display name).
// Kept in its own module so the auth/session bootstrap (app/_layout.tsx) and the
// Profile tab have a small, testable seam to call.

import { supabase } from './supabase';
import type { User } from '@supabase/supabase-js';
import { ownerNameFromMetadata, type OwnerNameMetadata } from './emailConfirm';
import { dropTypedName, readTypedName } from './typedName';

// A row of user_profiles as the app consumes it. Replaces the ad-hoc inlined
// shapes at each call site (the report reads display_name, the engine reads
// timezone, onboarding routing reads onboarding_completed_at, personalization
// reads first/last). TIMESTAMPTZ arrives as an ISO string over the wire.
// first_name / last_name / onboarding_completed_at were added in migration 027
// (B-251 PR 1); every field is nullable except timezone, which carries a
// NOT NULL DEFAULT in the schema.
export interface UserProfile {
  first_name: string | null;
  last_name: string | null;
  display_name: string | null;
  timezone: string;
  onboarding_completed_at: string | null;
}

export type TimezoneSyncResult =
  | { status: 'written'; timezone: string }
  | { status: 'unchanged'; timezone: string }
  // No resolvable device zone — we never guess one (see getDeviceTimezone).
  | { status: 'skipped' }
  | { status: 'error' };

// The device's IANA timezone (e.g. 'America/New_York'), or null when the runtime
// can't supply one. Some JS engines return '' / undefined for resolvedOptions().
// timeZone, and Intl can throw if it isn't built in — in every such case we
// return null and write nothing, mirroring the engine's "absent ⇒ stay silent,
// never guess UTC" guard (detector ⑥, descriptive-signals spec §4.2). Guessing a
// zone here would feed the clustering detector a wrong clock, which is worse than
// leaving it silent.
export function getDeviceTimezone(): string | null {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return typeof tz === 'string' && tz.length > 0 ? tz : null;
  } catch {
    return null;
  }
}

// Stamp the device's IANA timezone into user_profiles.timezone so the detection
// engine has the owner's local clock to work from. Without this the column is
// never populated for real users — the signup trigger (migration 002) inserts
// only `id`, so detector ⑥ (time-of-day clustering) is permanently silent, and
// B-084's local-day bucketing has no zone either. The engine reads this column
// per-request (generate-signal/index.ts) and only consumes it as input; it is
// never shown to the owner verbatim and must stay out of the vet-report / share
// surfaces (an IANA zone is coarse-location-adjacent — Trust & Safety, B-085).
//
// Upsert, not update: an account created before the signup trigger existed (the
// dogfood account is exactly this — it has no user_profiles row at all) would
// match zero rows on an UPDATE and the write would silently do nothing. Upsert on
// the `id` primary key creates the row when absent and overwrites when present —
// last-write-wins, no merge (CLAUDE.md sync rule). RLS (user_profiles_owner,
// auth.uid() = id) guarantees a client can only ever write its own row.
//
// Read-first so a foreground that hasn't crossed a timezone is a cheap no-op
// rather than a needless write (and updated_at churn); a changed zone — travel,
// a device-setting change — falls through to the upsert. A missing row also
// falls through (data === null) and gets created.
export async function syncUserTimezone(userId: string): Promise<TimezoneSyncResult> {
  const timezone = getDeviceTimezone();
  if (!timezone) return { status: 'skipped' };

  const { data, error } = await supabase
    .from('user_profiles')
    .select('timezone')
    .eq('id', userId)
    .maybeSingle();

  if (error) {
    console.warn('[timezone] profile read failed:', error.message);
    return { status: 'error' };
  }

  // Already current — nothing to write. (A null row, i.e. no profile yet, is not
  // "current": it falls through to the upsert below, which creates it.)
  if (data?.timezone === timezone) return { status: 'unchanged', timezone };

  const { error: upsertError } = await supabase
    .from('user_profiles')
    .upsert({ id: userId, timezone }, { onConflict: 'id' });

  if (upsertError) {
    console.warn('[timezone] profile write failed:', upsertError.message);
    return { status: 'error' };
  }

  return { status: 'written', timezone };
}

// ── Owner display name ────────────────────────────────────────────────────────
// The vet report's "Owner:" line (PIMS filing identity, vet-report spec §7.1) reads
// user_profiles.display_name — but until 2026-07-03 nothing in the app ever WROTE the
// column (the signup trigger inserts only `id`), so every report said "Owner: not
// recorded". These helpers back the Profile tab's "Your name" row. Server-side,
// generate-report falls back to the account email when the name is unset.

export type DisplayNameReadResult =
  | { status: 'ok'; displayName: string | null }
  | { status: 'error' };

// Waits for a sign up name still being claimed, so Settings never opens on an empty field
// that is about to be filled.
export function fetchDisplayName(userId: string): Promise<DisplayNameReadResult> {
  return oneAtATime(() => readDisplayName(userId));
}

async function readDisplayName(userId: string): Promise<DisplayNameReadResult> {
  const { data, error } = await supabase
    .from('user_profiles')
    .select('display_name')
    .eq('id', userId)
    .maybeSingle();

  if (error) {
    console.warn('[profile] display_name read failed:', error.message);
    return { status: 'error' };
  }
  const raw = data?.display_name;
  return { status: 'ok', displayName: typeof raw === 'string' && raw.trim() ? raw.trim() : null };
}

// The owner's surname for the v2 report's filename (CUL-2292, spec §5.7 and §8). ONLY
// `last_name`: never display_name, never the email fallback the report's v1 "Owner:" line
// takes. And only while first + last still spell the name she goes by (CUL-3436): a row an
// older build saved kept its sign up surname under a changed or cleared name. Null when unset,
// blank, stale, or the read fails: the filename then omits it, which is the spec's "omitted
// when empty" and costs the vet nothing a wrong name would.
export async function fetchOwnerSurname(userId: string): Promise<string | null> {
  const { data, error } = await supabase
    .from('user_profiles')
    .select('display_name, first_name, last_name')
    .eq('id', userId)
    .maybeSingle();

  if (error) {
    console.warn('[profile] last_name read failed:', error.message);
    return null;
  }
  const last = textOf(data?.last_name);
  const spelled = deriveDisplayName(textOf(data?.first_name), last);
  return last && spelled === textOf(data?.display_name) ? last : null;
}

const textOf = (raw: unknown): string => (typeof raw === 'string' ? raw.trim() : '');

// ── Saving the owner's name (CUL-3440, CUL-3436) ───────────────────────────────
// One name sits in three columns (`display_name`, which v1 prints, and `first_name` /
// `last_name`, which v2's colophon and filename take) plus a copy `signUp` parks in the auth
// user's metadata. Everything that writes or clears it is below, so the copies cannot
// disagree: every write sets all three columns, and the parked copy is used once and removed.
// A parked copy that outlived its use would make a name she cleared look exactly like one
// that was never saved, and the next sign in would print it again.

export type DisplayNameWriteResult =
  | { status: 'written'; displayName: string | null }
  | { status: 'error' };

// Trimmed first + last joined by a single space, a missing part dropped, or null when both
// are blank. Exported for direct unit testing of the derivation.
export function deriveDisplayName(firstName: string, lastName: string): string | null {
  return [firstName.trim(), lastName.trim()].filter(Boolean).join(' ') || null;
}

// Every auth call below acts on whoever is signed in NOW, so each first asks whether that is
// still her: an account switch mid-claim must not take the next owner's name.
async function stillSignedIn(userId: string): Promise<boolean> {
  const { data } = await supabase.auth.getSession();
  if (data.session?.user.id === userId) return true;
  console.warn('[profile] owner name: the account changed');
  return false;
}

// Read from the server, never the stored session: this phone's cached user can still hold a
// name another phone has already used and removed.
async function readParkedUser(userId: string) {
  if (!(await stillSignedIn(userId))) return null;
  const { data, error } = await supabase.auth.getUser();
  if (error || data.user?.id !== userId) {
    console.warn('[profile] sign up name read failed:', error?.message ?? 'the account changed');
    return null;
  }
  return data.user;
}

// Null removes a metadata key (GoTrue merges `data` into what it holds).
async function removeSignUpCopies(user: User): Promise<boolean> {
  if (ownerNameFromMetadata(user.user_metadata)) {
    if (!(await stillSignedIn(user.id))) return false;
    const { error } = await supabase.auth.updateUser({ data: { first_name: null, last_name: null } });
    if (error) {
      console.warn('[profile] sign up name removal failed:', error.message);
      return false;
    }
  }
  await dropTypedName(user.email);
  return true;
}

// One name change at a time on this phone. On a slow connection the claim can still be running
// when she saves in Settings, and landing second it would put the sign up name over the newer one.
let nameWrites: Promise<unknown> = Promise.resolve();

function oneAtATime<T>(job: () => Promise<T>): Promise<T> {
  const result = nameWrites.then(job);
  nameWrites = result.catch(() => undefined);
  return result;
}

// Settings' "Your name". Trims; an empty string clears the name (writes NULL, and the report
// falls back to the account email). The one field is stored whole in `first_name`: splitting
// it would guess at a surname ("van der Berg"), and v2 joins the two parts anyway.
//
// A CLEAR removes the sign up copies first and stops if it cannot, so a clear she was told about
// is one no sign in can undo. Upsert, not update, for the same reason as syncUserTimezone: a
// pre-trigger account has no row. RLS (auth.uid() = id) scopes the write to her own row.
export function saveOwnerName(userId: string, name: string): Promise<DisplayNameWriteResult> {
  return oneAtATime(() => saveName(userId, name)).catch(failed);
}

// auth-js can throw as well as answer with an error (a lock timeout), and storage can too.
function failed(e: unknown): { status: 'error' } {
  console.warn('[profile] owner name save threw:', e);
  return { status: 'error' };
}

async function saveName(userId: string, name: string): Promise<DisplayNameWriteResult> {
  const displayName = name.trim() || null;
  if (!displayName) {
    const user = await readParkedUser(userId);
    if (!user || !(await removeSignUpCopies(user))) return { status: 'error' };
  }
  const { error } = await supabase
    .from('user_profiles')
    .upsert(
      { id: userId, first_name: displayName, last_name: null, display_name: displayName },
      { onConflict: 'id' },
    );

  if (error) {
    console.warn('[profile] owner name write failed:', error.message);
    return { status: 'error' };
  }
  return { status: 'written', displayName };
}

export type ClaimNameResult =
  // The parked name is now her profile's name.
  | { status: 'written' }
  // Nothing was waiting, or her profile already answers.
  | { status: 'settled' }
  // Try again later. The parked copy may still be there.
  | { status: 'error' };

// Moves the name typed at sign up into the profile, once, whichever way she signed in
// (hooks/useClaimSignUpName.ts runs it; no screen does). `sessionUser` is the stored session's
// copy: a name is parked at sign up and only ever removed, so with none here and none held on
// this phone an ordinary launch costs no request.
//
// ONLY BEFORE SETTINGS CAN OPEN. An empty profile looks the same whether her name never
// arrived or she cleared it in Settings, on this build or an older one. `decideOnboarding`
// (lib/onboarding.ts) opens the app once onboarding is marked done or she has a pet, so before
// both an empty profile is one that was never filled. After either it is left alone and the
// report shows her email, as Settings says. Archived pets count: she had the app open.
export async function claimSignUpName(
  userId: string,
  sessionUser: Pick<User, 'email' | 'user_metadata'> | null,
): Promise<ClaimNameResult> {
  try {
    if (!ownerNameFromMetadata(sessionUser?.user_metadata) && !(await readTypedName(sessionUser?.email))) {
      return { status: 'settled' };
    }
    return await oneAtATime(() => claimName(userId));
  } catch (e) {
    return failed(e);
  }
}

// True when it filled the profile. Throws when it could not tell, and the claim is tried again.
async function fillEmptyProfile(userId: string, name: OwnerNameMetadata, displayName: string): Promise<boolean> {
  const { data: pets, error: petsError } = await supabase
    .from('pets').select('id').eq('user_id', userId).limit(1);
  if (petsError || !pets) throw new Error(petsError?.message ?? 'no answer about her pets');
  if (pets.length > 0) return false;
  // One statement checks and fills, so a name saved, or cleared, on another phone a moment ago
  // is not undone.
  const { data, error } = await supabase
    .from('user_profiles')
    .update({ first_name: name.firstName || null, last_name: name.lastName || null, display_name: displayName })
    .eq('id', userId)
    .is('onboarding_completed_at', null)
    .is('display_name', null)
    .is('first_name', null)
    .is('last_name', null)
    .select('id');
  if (error) throw new Error(error.message);
  return (data ?? []).length > 0;
}

async function claimName(userId: string): Promise<ClaimNameResult> {
  const user = await readParkedUser(userId);
  if (!user) return { status: 'error' };

  const name = (await readTypedName(user.email)) ?? ownerNameFromMetadata(user.user_metadata);
  const displayName = name && deriveDisplayName(name.firstName, name.lastName);
  let written = false;
  if (name && displayName) {
    written = await fillEmptyProfile(userId, name, displayName);
    if (!written) {
      // Not filled must mean her profile already answers, not that it could not be seen (a
      // request sent without her session matches nothing and reports no error).
      const { data: row, error } = await supabase
        .from('user_profiles').select('display_name, first_name, last_name').eq('id', userId).maybeSingle();
      if (error || !row) throw new Error(error?.message ?? 'no profile row seen');
      // Still empty: lost or cleared, and nothing says which. Not printed, and not erased
      // either: it may be the only copy of a name she gave. A clear in Settings removes it.
      if (![row.display_name, row.first_name, row.last_name].some(textOf)) return { status: 'settled' };
    }
  }
  if (!(await removeSignUpCopies(user))) return { status: 'error' };
  return { status: written ? 'written' : 'settled' };
}

// ── Onboarding completion gate (B-251 PR 10) ───────────────────────────────────
// The durable "onboarding is finished" marker (§6 / D12). Written once, when the
// "All set" screen (app/onboarding/done.tsx) is reached, so decideOnboarding
// (lib/onboarding.ts) can gate on a real flag instead of the fragile "has >=1 pet"
// inference that silently treated a mid-flow quit as done.

export type OnboardingCompleteResult =
  | { status: 'written'; completedAt: string }
  | { status: 'error' };

// Marks onboarding complete by stamping user_profiles.onboarding_completed_at.
//
// The value is a client-side ISO timestamp, not a server now(): decideOnboarding
// only ever reads this column for truthiness (set ⇒ complete, null ⇒ not), so the
// exact instant is not load-bearing and clock skew is irrelevant — not worth an
// RPC round-trip to have Postgres generate it. A valid ISO string is all the gate
// needs.
//
// Upsert on `id`, not update — same rationale as saveOwnerName above: the write
// only ever touches this one column, so ON CONFLICT DO UPDATE leaves first/last/
// display_name/timezone untouched, and an account with no profile row yet still
// gets one. RLS (auth.uid() = id) scopes the write to the caller's own row.
//
// A failure here is non-fatal by design: the §6 legacy rule treats a has-pet /
// null-completion account as complete, so an owner who finishes the flow but whose
// completion write fails is never re-onboarded — they just fall through the legacy
// path on the next cold start. We still surface the error (no silent failure) so
// the miss is visible, rather than pretending the durable flag was set.
export async function markOnboardingComplete(
  userId: string,
): Promise<OnboardingCompleteResult> {
  const completedAt = new Date().toISOString();
  const { error } = await supabase
    .from('user_profiles')
    .upsert({ id: userId, onboarding_completed_at: completedAt }, { onConflict: 'id' });

  if (error) {
    console.warn('[profile] onboarding-complete write failed:', error.message);
    return { status: 'error' };
  }
  return { status: 'written', completedAt };
}
