// Client-side reader for the server-flippable `app_config` product flags (B-329,
// monetization spec §4.2). This is the RENDER-ONLY half of the flag mechanism: it
// shapes UI (hide a dead affordance, skip the paywall) but is NEVER authoritative.
// Every gate/cap decision is re-checked server-side in the Edge Function (B-252),
// so a stale or spoofed client value can only ever change what's shown, not what's
// allowed. See docs/monetization-and-throttling-requirements.md §4.2 / §6.
//
// Two mechanisms live here, both pure + testable:
//   • App-config flags — fetched from `app_config`, cached last-known-good, and
//     resolved against per-key SHIPPED DEFAULTS when unreachable (AI keys fail
//     OPEN so a config blip never dark-holes a working feature; `paywall_enabled`
//     fails CLOSED so a dead trial CTA can't ship — §4.2).
//   • The typed function-response decoder — turns the §4.5 `{ cap_reached }` /
//     `{ feature_disabled }` 200 bodies into a small discriminated union the
//     capture screens render designed states from, instead of parsing error
//     strings. (Deliberately lightweight; the full mandated shared decoder is
//     parked pending a PM call — spec §4 review note.)
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from './supabase';

export interface AppConfigValues {
  ai_food_extraction_enabled: boolean;
  ai_med_extraction_enabled: boolean;
  ai_vomit_read_enabled: boolean;
  ai_signal_phrasing_enabled: boolean;
  paywall_enabled: boolean;
}

export type AppConfigKey = keyof AppConfigValues;

// ── The experimental-flag allowlist primitive (Ask spec §8) ──────────────────────
// A SECOND flag shape that lives in the same `app_config` table but resolves
// against the caller, not just on/off for everyone. A value MAY be either a plain
// boolean (every existing key — unchanged) OR
//   { "enabled": bool, "allowlist": ["<user-uuid>", …] }
// Resolution (identical on client + server — the server half is
// `supabase/functions/_shared/flags.ts`, which A4's `ask` function reuses):
//   • plain bool            → that bool (back-compat)
//   • enabled === true      → on for everyone (allowlist ignored)
//   • enabled === false     → on iff the caller's uid is in the allowlist
//   • anything malformed    → the caller's `fallback`
// The Ask keys pass `fallback = false` so a missing / unreachable / malformed
// value fails CLOSED — a broken or un-seeded experiment hides its affordance, it
// never dark-holes or half-enables. Implemented once; reusable for every future
// experiment (zero schema — the shape rides the existing JSONB `value`).

// `ask_enabled` / `ask_general_enabled` gate the Ask surface (037).
//
// Ten keys that once lived here have GRADUATED to GA and been retired client-side.
// `signal_design_v2` (the Signal/Home design uplift, migration 055) and `signals_v2`
// (the Signals-v2 lanes, migration 057) went first (CUL-546 Phase 1 / CUL-547 +
// CUL-548): the uplift + the v2 lanes now render unconditionally. Their `app_config`
// rows survive for old builds until GA-4 deletes them, and `signals_v2`'s SERVER
// eligibility gate in `generate-signal` (B-777) stays until GA-3. The log-picker
// redesign (B-745, migration 056) and the event-taxonomy expansion (B-756, migration
// 061) followed (CUL-960 / CUL-962): the grouped event grid with the Breathing family
// is the only picker, on the sheet and on `/log`. Their rows were flipped to
// `{"enabled": true}` for installed builds (CUL-961) and are deleted by CUL-963 once
// the GA build is installed — neither was ever read server-side. The vet-visit
// companion's rollout flag (Vet visits — the appointment companion, VV-0, migration
// 065) went last (CUL-905): the Pet-tab card, the visit screens, the Home strip, Get
// ready and the History row render for every account, and the old write-only visit
// form went with it. Its row was flipped to `{"enabled": true}` (CUL-1081) and is
// deleted by CUL-1082 once the GA build is installed — it too was never read
// server-side. Noticed's `daily_look` (migration 063) followed (CUL-876): the look on
// Home, its Patterns card, its History filter and the report's notes switch render for
// every account whose pet the look has words for (cat and dog). Its row is deleted by a
// data-only migration once this client no longer reads it; it was never read
// server-side. The diet trial's own screen, `trial_screen` (migration 073), followed
// (CUL-1307): `/trial/[pet]` and its doors (Home's strip, the Pet tab's door row, the Day
// Summary, Get ready's recheck) render for every account. Its row goes with the same
// data-only clean-up; it was never read server-side. History v2's `history_v2` (migration
// 071) followed (CUL-1175): the record you can read is the History tab for every account,
// Home's first paint draws its spine wherever Design v2 does, and v1's History screen is
// deleted. Its row goes with the same data-only clean-up; it was never read server-side.
// Design v2's `design_v2` (migration 070) went last (CUL-1071): the new Home, the Signal's
// own screen, the month on Patterns and the waits are the app for every account, and the
// old surfaces are deleted. Its row stays for builds that still read it and goes with the
// same data-only clean-up; it was never read server-side. Not to be confused with
// `signal_design_v2` above, the 2026-08 uplift. The Home Screen widget's `widget_enabled`
// (migration 054) graduated at 1.2.0 (CUL-1842, D8): every signed-in account publishes
// its real data, and the local beta opt-in retired with it. Its row is retired by the PM
// once this client is the installed build; it was never read server-side. Links' `links`
// (migration 132, CUL-3189) went live in code (CUL-3265): the record's section, the add
// sheet, Home's copied-link offer, the food link, the visit block and History's link row
// and mark render for every account. Its row stays until CUL-3226 retires it once this
// client is the installed build; it was never read server-side. None of the eleven belongs
// in this client-side union any more.
//
// `engines_v3_en14` (Engines v3 PR-36, CUL-1419) is EN-14's client half: "I've called" on a
// call-tier read, the call record in Vet visits and History, the follow-up and its
// notification. EN-F's own keys are resolved server-side (`_shared/engineFlags.ts`); this one
// is read on the phone because nothing in EN-14 runs on the server. The same value shape and
// the same fail-closed resolution, so the PM's allowlist step is one row. NOT SEEDED: absent
// reads as off. PMD-12 (CUL-1313) keeps it to the PM's account until the published purpose.
//
// `engines_v3_en4` and `engines_v3_en3` (Engines v3 PR-28b, CUL-1436) are read on the phone
// for EN-4's client half: the durable re-check marker on every vomit, lethargy and meal log,
// and the floor's offline preview (lib/incidentFloorQueue.ts). The server resolves the same
// two rows for the record's owner (`_shared/engineFlags.ts`) and runs the floor only when
// BOTH are on, so the phone asks the same question (`floorOnNow`) and never queues a check
// the server would refuse, nor previews a tier the server's rule cannot write. NOT SEEDED:
// absent reads as off, and with either off the phone writes and draws nothing new.
//
// `engines_v3_en5` (Engines v3 PR-30q, CUL-1724) is read on the phone for EN-5's question
// under a vomit read ("Has she eaten since …?"); the server resolves the same row for the
// vomit read's intake arm. SEEDED OFF by migration 097. With it off nothing draws and
// nothing is read.
//
// `report_composer_v2` and `report_document_v2` (Vet report v2 PR-08, CUL-2288) are the two
// report rollout flags, SEEDED OFF by migration 111: the new flow after "Vet report" and the
// new document, one Early access switch each, no nested inverse (spec §12, R-8). The server
// checks `report_document_v2` on every report request (that check lands with VR2-10). Both
// are care surfaces: never a tier gate (spec §13, `careSurface` in lib/betaFeatures.ts).
export const ALLOWLIST_FLAG_KEYS = [
  'ask_enabled',
  'ask_general_enabled',
  'engines_v3_en14',
  'engines_v3_en3',
  'engines_v3_en4',
  'engines_v3_en5',
  // CUL-3360 The opening. Client only and never a card on the shelf: the owner's own switch is
  // the Settings row. Read off the phone's memory at launch (lib/opening.ts), since this
  // answer comes back after the first frame. No row yet, so it is off for every account.
  'opening_film',
  // CUL-3324 Record: History and Patterns as one page (`record`) and the AI trial on it
  // (`record_ai`), two switches so the page never waits on the AI (Record spec T-1). Both
  // seeded off by migration 136, neither a card on the shelf. Nothing reads either yet; the
  // first reader of `record` also retires RECORD_PAGE_OPEN (lib/historyDoors.ts). The server
  // resolves `record_ai` again before any model call.
  'record',
  'record_ai',
  'report_composer_v2',
  'report_document_v2',
  // CUL-2765 Vet contacts — a call, text or email that was not an exam. Seeded off with an
  // empty allowlist (migration 122). Gates the SURFACES only: the exam-only readers filter
  // on `channel` whatever this says, so a contact from an allowlisted device can never
  // anchor a window on any device (spec §5.2).
  'vet_contacts_enabled',
  // CUL-3026 Visit summary — the screens. An allowlist, the PM's account only until PR-10
  // (spec §9); the server resolves the same row for every request (summarize-visit's gate).
  // With it off no row, no card and no request: acceptance 7.
  'visit_summary',
] as const;
export type AllowlistFlagKey = (typeof ALLOWLIST_FLAG_KEYS)[number];

// Raw, UN-coerced allowlist-flag values (a bool, an { enabled, allowlist } object,
// or `undefined` when the row is absent). Unlike the plain-bool product flags these
// can't be flattened to a boolean at fetch time — resolution needs the caller's uid
// — so the store keeps the raw value and resolves per caller via useAllowlistFlag.
export type AllowlistFlagValues = Record<AllowlistFlagKey, unknown>;

// The "no experiment seeded / config unreachable" baseline — every key unset, so
// every key resolves to its fail-closed `fallback`.
export const ALLOWLIST_FLAGS_UNSET: AllowlistFlagValues = {
  ask_enabled: undefined,
  ask_general_enabled: undefined,
  engines_v3_en14: undefined,
  engines_v3_en3: undefined,
  engines_v3_en4: undefined,
  engines_v3_en5: undefined,
  opening_film: undefined,
  record: undefined,
  record_ai: undefined,
  report_composer_v2: undefined,
  report_document_v2: undefined,
  vet_contacts_enabled: undefined,
  visit_summary: undefined,
};

// The pure primitive. `userId` is the signed-in caller's uid (null when unknown /
// signed out — an allowlist can never match, so an allowlist-gated flag stays off).
// Pure; no I/O. Mirrored verbatim server-side.
export function resolveAllowlistFlag(
  raw: unknown,
  userId: string | null,
  fallback: boolean,
): boolean {
  // Plain-bool back-compat: an existing on/off key run through this resolver keeps
  // its meaning (on/off for everyone), allowlist inapplicable.
  if (typeof raw === 'boolean') return raw;
  if (raw && typeof raw === 'object') {
    const v = raw as Record<string, unknown>;
    if (typeof v.enabled === 'boolean') {
      if (v.enabled) return true; // enabled for everyone — allowlist ignored
      // Gated: on only for allow-listed callers. A missing/non-array allowlist or an
      // unknown caller ⇒ off (not fallback — this is a well-formed "gated" value).
      if (Array.isArray(v.allowlist) && typeof userId === 'string' && userId.length > 0) {
        return v.allowlist.includes(userId);
      }
      return false;
    }
    // Object present but no boolean `enabled` ⇒ malformed ⇒ fail to fallback.
  }
  // null / undefined / number / string / malformed object ⇒ fallback.
  return fallback;
}

// Pull the raw allowlist-flag values out of an `app_config` SELECT (rows of
// { key, value }). Only the known experimental keys are picked; unknown keys and a
// null/absent result yield the unset baseline. Pure — no resolution here (that
// needs the caller's uid).
export function extractAllowlistFlags(
  rows: { key: string; value: unknown }[] | null | undefined,
): AllowlistFlagValues {
  const out: AllowlistFlagValues = { ...ALLOWLIST_FLAGS_UNSET };
  if (!rows) return out;
  const keys = ALLOWLIST_FLAG_KEYS as readonly string[];
  for (const r of rows) {
    if (keys.includes(r.key)) out[r.key as AllowlistFlagKey] = r.value;
  }
  return out;
}

// Decode cached allowlist values (a parsed AsyncStorage blob) back to the raw map,
// tolerating a legacy cache that predates this shape (⇒ unset baseline). Pure.
export function coerceAllowlistFlags(source: unknown): AllowlistFlagValues {
  const src = source && typeof source === 'object' ? (source as Record<string, unknown>) : {};
  const out: AllowlistFlagValues = { ...ALLOWLIST_FLAGS_UNSET };
  for (const key of ALLOWLIST_FLAG_KEYS) {
    if (key in src) out[key] = src[key];
  }
  return out;
}

// The per-key CLIENT fallback (§4.2 "Client fallback when config is unreachable"
// column) — used on first-ever run with no cache, and as the base every partial
// fetch/cache fills in over. NOT the seeded server values: the server seeds
// `paywall_enabled = true` (ship-dark), but the client's *fallback* is false so a
// config-unreachable build never shows a non-functional trial CTA.
export const APP_CONFIG_DEFAULTS: AppConfigValues = {
  ai_food_extraction_enabled: true,   // fail-open
  ai_med_extraction_enabled: true,    // fail-open
  ai_vomit_read_enabled: true,        // fail-open (gates the DESCRIPTIVE read only,
                                      //           never the deterministic escalation)
  ai_signal_phrasing_enabled: true,   // fail-open (off = template phrasing, invisible)
  paywall_enabled: false,             // fail-CLOSED (§4.2 — a dead CTA is a rejection risk)
};

const APP_CONFIG_KEYS = Object.keys(APP_CONFIG_DEFAULTS) as AppConfigKey[];

const CACHE_KEY = '__culprit_app_config_v1';

// Coerce an arbitrary object (a cached blob, or a { key: value } map) into a
// fully-populated AppConfigValues: each key takes the source's boolean if present,
// else the shipped default. A malformed/partial source can only ever yield the
// safe defaults — never an undefined flag. Pure.
export function coerceAppConfig(
  source: unknown,
  defaults: AppConfigValues = APP_CONFIG_DEFAULTS,
): AppConfigValues {
  const src = source && typeof source === 'object' ? (source as Record<string, unknown>) : {};
  const out = { ...defaults };
  for (const key of APP_CONFIG_KEYS) {
    const raw = src[key];
    if (typeof raw === 'boolean') out[key] = raw;
  }
  return out;
}

// Resolve the `app_config` SELECT result (rows of { key, value }) into config
// values. Missing rows and non-boolean values fall back to the defaults per key —
// so a server that hasn't seeded a flag yet is treated as fail-open/closed exactly
// like an unreachable config. Pure.
export function resolveAppConfigFromRows(
  rows: { key: string; value: unknown }[] | null | undefined,
  defaults: AppConfigValues = APP_CONFIG_DEFAULTS,
): AppConfigValues {
  if (!rows) return { ...defaults };
  const obj: Record<string, unknown> = {};
  for (const r of rows) obj[r.key] = r.value;
  return coerceAppConfig(obj, defaults);
}

// Both projections of one `app_config` fetch — the plain-bool product flags and the
// raw experimental allowlist values — travel together so the store fetches/caches
// the config ONCE and derives both. `useAppConfig()` still projects `.values`
// unchanged; `useAllowlistFlag()` resolves `.allowlist` per caller.
export interface AppConfigBundle {
  values: AppConfigValues;
  allowlist: AllowlistFlagValues;
}

// Fetch fresh config from Supabase. Returns null on ANY failure (offline, RLS
// denial for an unauthenticated caller, timeout) so the caller can hold on to the
// last-known-good cache instead of snapping back to defaults mid-session. One
// SELECT feeds both projections.
export async function fetchAppConfig(): Promise<AppConfigBundle | null> {
  try {
    const { data, error } = await supabase.from('app_config').select('key, value');
    if (error || !data) return null;
    const rows = data as { key: string; value: unknown }[];
    return { values: resolveAppConfigFromRows(rows), allowlist: extractAllowlistFlags(rows) };
  } catch {
    return null;
  }
}

// Last-known-good cache read. Returns null when nothing has been cached yet (the
// first-ever-run-offline case → caller uses shipped defaults + fail-closed
// experiments). Tolerates a legacy cache blob that predates the bundle shape (a
// flat AppConfigValues): the values coerce as before and the allowlist decodes to
// its unset baseline (⇒ experiments hidden until the next fetch).
export async function loadCachedAppConfig(): Promise<AppConfigBundle | null> {
  try {
    const raw = await AsyncStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const src =
      parsed && typeof parsed === 'object' && 'values' in parsed
        ? (parsed as Record<string, unknown>)
        : { values: parsed, allowlist: undefined };
    return { values: coerceAppConfig(src.values), allowlist: coerceAllowlistFlags(src.allowlist) };
  } catch {
    return null;
  }
}

// B-402 — drop the cached bundle on sign-out. The values themselves are global
// product config, not health data, but the cache also carries the experimental
// ALLOWLIST: a list of other people's user UUIDs, persisted on a device that may
// now be in someone else's hands. Losing the cache costs only the offline
// cold-start optimization — the next launch falls back one level to the shipped
// per-key defaults (AI keys fail open, `paywall_enabled` fails closed), which is
// the same state a fresh install starts in. Best-effort: never throws.
export async function clearCachedAppConfig(): Promise<void> {
  try {
    await AsyncStorage.removeItem(CACHE_KEY);
  } catch {
    // Nothing to recover: the values are render-only and the server re-checks
    // every gate authoritatively, so a stuck cache can't widen access.
  }
}

export async function persistAppConfig(bundle: AppConfigBundle): Promise<void> {
  try {
    await AsyncStorage.setItem(CACHE_KEY, JSON.stringify(bundle));
  } catch {
    // A cache-write failure is non-fatal: the in-memory value still drives this
    // session; next launch just falls back one level to shipped defaults.
  }
}

// ── Typed function-response decoder (§4.5) ───────────────────────────────────────
// The extraction functions return HTTP 200 with a typed body for the two product
// states, so the client must branch on the BODY, not on `error` (which stays a
// genuine-fault channel). `resets_at` is ISO; null-tolerated for a defensive
// decode.

export type GateResponse =
  | { kind: 'ok' }
  | { kind: 'cap_reached'; cap: 'daily' | 'monthly'; resetsAt: string | null }
  | { kind: 'feature_disabled' };

export function parseGateResponse(data: unknown): GateResponse {
  if (data && typeof data === 'object') {
    const d = data as Record<string, unknown>;
    if (d.cap_reached === true) {
      const cap: 'daily' | 'monthly' = d.cap === 'monthly' ? 'monthly' : 'daily';
      const resetsAt = typeof d.resets_at === 'string' ? d.resets_at : null;
      return { kind: 'cap_reached', cap, resetsAt };
    }
    if (d.feature_disabled === true) return { kind: 'feature_disabled' };
  }
  return { kind: 'ok' };
}
