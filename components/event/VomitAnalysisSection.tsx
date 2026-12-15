// Per-incident vomit AI analysis, rendered on the event detail screen (B-027,
// under B-013). Self-contained: reads the event_ai_analysis row from Supabase
// (written server-side by the analyze-vomit Edge Function), triggers analysis
// lazily if none exists yet, and polls while it runs.
//
// Scope of THIS component: display the AI read + structured observations,
// dismiss/undismiss the read, retry on failure, the pending / uncertain /
// failed states, AND owner editing of the structured fields with a per-field
// "edited" marker + a single calm "Edited [date]" line (B-028). The n=1 read
// (recommendation/read_text) stays DISMISSIBLE, never editable; only the facts
// that feed the vet report are editable. An owner edit is the more-trusted value
// (human-reviewed > raw AI) and re-analysis never clobbers it (Edge Function).
//
// Guardrail (Dr. Chen, B-013): the read ESCALATES on a visible/contextual red
// flag and NEVER reassures on absence. The recommendation enum has no
// reassuring value, so this component never renders an "all clear".
import { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { View, StyleSheet, TouchableOpacity, Alert } from 'react-native';
import { colorRoles, textStyles, theme } from '../../constants/theme';
import { supabase } from '../../lib/supabase';
import {
  writeAnalysisDismissal,
  shownRead,
  sameShown,
  rowAfterSavedEdit,
  type ShownRead,
  VOMIT_DISMISSAL_COLUMNS,
  READ_CHANGED_TITLE,
  READ_CHANGED_BODY,
} from '../../lib/analysisDismissal';
import {
  triggerVomitAnalysis,
  awaitAnalysisChain,
  watchAnalysisRow,
  saveVomitFieldEdits,
  deriveEditedFields,
  extractEditableFromPayload,
  normalizeVomitEdits,
  VomitEditableFields,
  EditableVomitField,
} from '../../lib/analysis';
import { holdVomitRedFlags, vomitRedFlagFloor } from '../../lib/photoRedFlagHold';
import {
  escalationSurvivesFailure,
  escalationSurvivesReRead,
  incidentReadLabel,
  raisedCallActionOf,
  quietVerdictUnfinished,
} from '../../lib/incidentReadState';
import { isQuietVerdict } from '../../lib/incidentVerdict';
import {
  EARLIER_READ_LABEL,
  heldCallDisclosureOf,
  isCallRow,
  isTieredRow,
  TIER_WORDS,
  tierDisplayOf,
} from '../../lib/incidentTierWords';
import { recordDatedCallNow } from '../../lib/callNowDated';
import {
  floorRanOn,
  phoneWorkedOutLine,
  tellThem,
  vomitFindings,
  vomitRedFlagPresent,
  watchForList,
} from '../../lib/incidentFloorWords';
import { FLOOR_FACTS_REFRESH_MS, useIncidentFloorFacts, useMinuteNow } from '../../hooks/useIncidentFloorFacts';
import { useMayWaitFacts } from '../../hooks/useMayWaitFacts';
import { useMomentStore } from '../../store/momentStore';
import { callTodayActionOf, catNoGoodMeal24hOf } from '../../lib/mayWaitLine';
import { askLevelOf } from '../../lib/incidentAskWords';
import { usePetStore } from '../../store/petStore';
import { VomitFieldsEditor } from './VomitFieldsEditor';
import { vomitCapCopy } from '../../constants/monetizationCopy';
import {
  labelFor,
  COLOUR_OPTIONS,
  CONTENT_OPTIONS,
  CONSISTENCY_OPTIONS,
  BLOOD_OPTIONS,
} from './vomitFields';
import { ThemedText } from '../ui/ThemedText';
import { PrimaryButton } from '../ui/PrimaryButton';
import { Tick } from '../surfaces/waits/Tick';
import { intakeCorrectionDisplay, type IntakeCorrectionColumns } from '../../lib/readCorrection';
import {
  IncidentReadCard, IncidentReadFrame, RAIL_TICK_HEIGHT, INCIDENT_READ_FAILED_LINE,
  INCIDENT_RE_READING_PHOTO_LINE, INCIDENT_RE_READING_LINE,
} from './IncidentReadCard';
import { useReadLandingAnnouncement } from './useReadLandingAnnouncement';
import { useFloorOn } from '../../hooks/useFloorOn';
import { useEn3LiveSince } from '../../hooks/useEn3LiveSince';
import { useNewSinceLine } from '../../hooks/useNewSinceLine';
import { earlierRuleLineOf } from '../../lib/ruleSeam';
import { previewForRead } from '../../lib/incidentFloorPreview';
import { recordShownTiers } from '../../lib/incidentTierShown';
import { useShownTier } from '../../hooks/useShownTier';
import { effectiveTierRank, TIER_RANK } from '../../lib/incidentTier';
import type { FloorTier } from '../../lib/incidentFloor';
import { IncidentReadSection, ReadSectionInset } from './IncidentReadSection';
import { ObservationGrid } from './ObservationGrid';
import { useIncidentArrival } from '../motion/arrivalMotion';
import { useAppActive } from '../../hooks/useAppActive';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { useObservationFold } from './useObservationFold';
import { router } from 'expo-router';
import { usePatternMembership } from '../../hooks/usePatternMembership';
import { PATTERN_WORDS, patternActionLine } from '../../lib/incidentPattern';
import { useRecordConsent } from '../../hooks/useRecordConsent';
import {
  besideCallOf,
  cappedFrameOf,
  photoUnreadUnderCall,
  unreadFrameOf,
  type UnreadFrame,
} from '../../lib/recordConsent';
import { RecordAskCard, RecordOffBesideCall, RecordUnreadStatus } from '../consent/RecordConsentFrames';
import {
  RECORD_ASK_TITLE,
  RECORD_NOT_READ_YET_HEADING,
  RECORD_OFF_HEADING,
  RECORD_TRY_AGAIN,
  RECORD_UNREAD_HEADING,
  recordUnreadRetryBody,
  recordVetLine,
} from '../../constants/aiConsentCopy';

// 'capped' / 'read_disabled' are the two states the analyze-vomit function writes
// into the row when the DESCRIPTIVE read is skipped (cap hit / flag off) AND no
// contextual escalation flags fired (§4.5). If a flag HAD fired, the function writes
// a normal 'completed' escalation instead — so these two never carry a red flag, and
// the never-reassure invariant survives the cap by construction (there is no path
// from either to a reassuring verdict).
type Status = 'pending' | 'completed' | 'failed' | 'uncertain' | 'capped' | 'read_disabled';

interface AnalysisRow extends IntakeCorrectionColumns {
  status: Status;
  // Text, not the shipped three-value union (CUL-1277): the server can hold a verdict this
  // build has never seen, and a type that says otherwise is what let `REC_LABEL[rec]`
  // render a blank label. Every read of it goes through `lib/incidentVerdict.ts`.
  recommendation: string | null;
  /** EN-3's tier beside the verdict (migration 079), written only under the Engines v3
   *  key. Read only through the tier-word map (`lib/incidentTierWords.ts`). */
  tier?: string | null;
  read_text: string | null;
  description: string | null;
  colour: string | null;
  contents: string[] | null;
  consistency: string | null;
  blood_present: string | null;
  bile_present: string | null;
  foreign_material_present: string | null;
  foreign_material_note: string | null;
  ai_raw_payload: Record<string, unknown> | null;
  edited_at: string | null;
  dismissed_at: string | null;
  /** Bumped by trigger on every write (013). The landing announcement reads it to tell a
   *  read that was written from a wait that ended with nothing written (CUL-1275). */
  updated_at?: string | null;
  /** CUL-1759: when this read's call was said (migration 099); NULL before then. */
  call_said_at?: string | null;
  error: string | null;
  /** CUL-1611: the server's leave for call today to say "first thing tomorrow" (087). Only
   *  TRUE grants it, and only through `lib/mayWaitLine.ts`'s gates. */
  may_wait?: boolean | null;
  may_wait_decided_at?: string | null;
  /** The photo set the row's last write was stamped over (075). */
  photo_set_key?: string | null;
  /** The Engines keys the read was written under: a new-rule read speaks its tier. */
  engine_flags?: string[] | null;
  /** CUL-2667: the read's reasons, which pick floor or deferential words (`lib/incidentAskWords.ts`). */
  contextual_flags?: string[] | null;
  visual_flags?: string[] | null;
}

/** Two copies of the row hold the same READ: the same state, verdict and words. The
 *  owner's Hide / Show is not part of it — that is what a copy may differ in while the
 *  owner's own write is in flight. */
function sameRead(a: AnalysisRow, b: AnalysisRow): boolean {
  return (
    a.status === b.status &&
    a.recommendation === b.recommendation &&
    (a.tier ?? null) === (b.tier ?? null) &&
    a.read_text === b.read_text
  );
}

/** Two copies of the row SHOW the same thing: the same read, equally hidden or shown.
 *  Decides whether a re-run's wait may re-base on the server's copy (CUL-1275 — see
 *  `handleRetry`). */
function showsSameRead(a: AnalysisRow, b: AnalysisRow): boolean {
  return sameRead(a, b) && !!a.dismissed_at === !!b.dismissed_at;
}

/** The hidden note's line: rendered, and spoken when a read lands behind it. */
const DISMISSED_LINE = 'AI note hidden';

const SELECT_COLS =
  'status, recommendation, read_text, description, colour, contents, consistency, ' +
  'blood_present, bile_present, foreign_material_present, foreign_material_note, ' +
  'ai_raw_payload, edited_at, dismissed_at, updated_at, call_said_at, error, tier, engine_flags, ' +
  // CUL-2667: the reasons behind a call, so the words follow the reason, not the tier.
  'contextual_flags, visual_flags, ' +
  // CUL-1406: the facts behind a dated correction beside stored words (migration 085).
  'intake_correction_at, intake_correction_meals, intake_correction_unrated, intake_correction_most_or_all, ' +
  // CUL-1629: the server's leave to wait, and the photo set the row was stamped over (087, 075).
  'may_wait, may_wait_decided_at, photo_set_key';

function floorTierRank(tier: FloorTier): number {
  return tier === 'call_now' ? TIER_RANK.call_now : TIER_RANK.call_today;
}

function callTierOfRank(rank: number): FloorTier | null {
  if (rank === TIER_RANK.call_now) return 'call_now';
  if (rank === TIER_RANK.call_today) return 'call_today';
  return null;
}

export function VomitAnalysisSection(
  { eventId, petId, petName, hasPhoto }:
  { eventId: string; petId: string; petName?: string | null; hasPhoto: boolean },
) {
  const [row, setRow] = useState<AnalysisRow | null | undefined>(undefined); // undefined = first load
  const [working, setWorking] = useState(false); // analysis in flight (triggered or awaiting realtime)
  const [retrying, setRetrying] = useState(false);
  const [editing, setEditing] = useState(false);
  // CUL-1356 (adversarial round 1) — the read the editor OPENED on. The editor seeds its draft
  // once, but a re-read (the wait line's tick) can swap the row underneath while it is open, so
  // the save compares against what the draft came from, never the row at save time: a compare
  // built from the swapped row would match the record and land the stale draft over it.
  const editBase = useRef<{ shown: ShownRead; editable: VomitEditableFields } | null>(null);
  const [saving, setSaving] = useState(false);
  const cancelled = useRef(false);
  // The row as the screen holds it NOW, for a handler that awaits across a render. A re-run
  // over an escalation leaves the card (and its Hide) on screen for the whole wait, so the
  // owner can change the hide mid-flight; a restore that read only the tap-time copy would
  // quietly undo that (CUL-827, adversarial #3).
  const latestRow = useRef<AnalysisRow | null | undefined>(undefined);
  latestRow.current = row;
  const watchTeardown = useRef<(() => void) | null>(null);
  // CUL-1835 — the owner's AI consent, for what sits where an unread photo's read would.
  const consent = useRecordConsent();
  // Not now on the ask card: hidden for this visit, nothing written (D13).
  const [askDismissed, setAskDismissed] = useState(false);
  const clockNow = useMinuteNow();
  // CUL-1510: the record around this vomit, for the floor's words under the read. Re-read
  // when the row moves, so a read raised by a neighbouring log counts that log.
  const floorFacts = useIncidentFloorFacts(eventId, petId, `${row?.updated_at ?? row?.status ?? ''}|${Math.floor(clockNow / FLOOR_FACTS_REFRESH_MS)}`);
  // CUL-1629: the phone's read behind call today's wait line, only when the stored fact could
  // grant it (a new-rule call today with `may_wait` TRUE); every other read costs nothing.
  // Re-read every minute and on every log this phone commits (the completion card's payload
  // moves on each), so a vomit or lethargy logged over this record reaches the line at once.
  const waitCandidate = !!row && row.tier === 'call_today' && row.may_wait === true && isTieredRow(row);
  const lastLogged = useMomentStore((s) => s.payload);
  // When that log landed: an answer read before it cannot have seen it (the `stale` gate).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const lastLoggedAt = useMemo(() => (lastLogged ? Date.now() : null), [lastLogged]);
  // Back from the background re-reads and re-renders at once, never on the next interval.
  const waitActive = useAppActive();
  const waitTick = `${Math.floor(clockNow / 60_000)}|${waitActive}`;
  // CUL-2667: a cat's call today re-checks the live 24 h intake predicate (D3), which can only
  // add the floor, so the same read of the record also runs for a cat's call today.
  // A pet the store does not hold (archived, or before the list answers) has an unknown species,
  // and an unknown fails toward the floor: it runs the cat check rather than skipping it.
  const recordSpecies = usePetStore((s) => s.pets.find((p) => p.id === petId)?.species ?? null);
  const catCallToday = !!row && (recordSpecies === 'cat' || recordSpecies === null) && tierDisplayOf(row) === 'call_today';
  const mayWaitFacts = useMayWaitFacts(eventId, petId, `${row?.updated_at ?? row?.status ?? ''}`, waitTick, lastLogged, waitCandidate || catCallToday);
  // CUL-1513 (tiers spec §5): the go-live day's lines. Both null until the key's own
  // `app_config` value carries a day for this owner, so the card is today's to the byte.
  const liveSince = useEn3LiveSince();
  const newSince = useNewSinceLine(eventId, petId, petName, row ?? null, `${row?.updated_at ?? row?.status ?? ''}`);
  // The RECORD's pet (C-9): species and birthday decide which clauses its list carries.
  const recordPet = usePetStore((s) => s.pets.find((p) => p.id === petId) ?? null);
  // K2 (CUL-1515): a new-rule `logged` read that a finding Home is tracking counts among its
  // episodes says "Part of a pattern" (`lib/incidentPattern.ts`). Asked only for such a read,
  // and again when the read moves. Null until it answers: the read keeps "Keep an eye out".
  const patternMembership = usePatternMembership(
    { petId, eventId, eventType: 'vomit' },
    // Asked while a read is in flight too: whether the finding counts this record does not
    // depend on the verdict, so the answer is in hand on the landing's commit and the landing
    // is spoken in the words the card then shows (mock §04), never "keep an eye out" first.
    !!row && !row.dismissed_at && (working || row.status === 'pending' || tierDisplayOf(row) === 'logged'),
    `${row?.updated_at ?? row?.status ?? ''}`,
  );

  // Engines v3 PR-28b (CUL-1436; spec §8.5, §8.7) — the phone's own floor over its rows for
  // THIS read, shown where it is louder than the stored read (offline, or before the
  // re-check lands), and the tier this phone already showed, which a landing must rise
  // above to arrive. Both are null with the floor's keys off: nothing here changes then.
  const floorOn = useFloorOn();
  const shownTier = useShownTier(eventId, floorOn);
  const previewTier =
    floorOn && floorFacts && recordPet
      ? previewForRead({
          eventId,
          vomits: floorFacts.vomitRows,
          lethargy: floorFacts.lethargy,
          species: recordPet.species,
          birthDate: recordPet.date_of_birth,
        })
      : null;
  // A pending row keeps the rank of the tier it carries: a Re-run marks the stored row
  // pending while it reads, and a stored call stays on screen through that (CUL-827), so a
  // quieter preview must never stand over it (the adversarial pass on PR-28b).
  const storedRank = row ? effectiveTierRank(row) : TIER_RANK.quiet;
  // Not before the first fetch has answered (`row` undefined): a stored read as loud would
  // otherwise be preceded by a frame of "Worked out on this phone". Offline, the fetch
  // answers with no row, and the preview stands.
  const preview = row !== undefined && previewTier && floorTierRank(previewTier) > storedRank ? previewTier : null;
  // A landing at or below what this phone already said arrives silently (§8.7): no rail,
  // no announcement. The read still renders; only its arrival is withheld.
  const landingSaysNothingNew = floorOn && shownTier !== null && !!row && effectiveTierRank(row) <= floorTierRank(shownTier);

  // §5.3 — the observations fold, device-local per pet per event. Held here rather than in
  // the grid so a re-render of the block never resets what the owner folded, and fed the
  // observation set so the RECORD can re-open it: `Re-run analysis` renders in the folded
  // state, so a re-analysis landing a new blood or foreign-material finding must not land
  // it behind a strip. Derived from `row` on every render rather than mirrored into state
  // (C-9's derive-in-the-render-body rule) — it is one join over at most six short values.
  // `null`, NOT '', while the row has not loaded: the hook must be able to tell "not known
  // yet" from "known to be empty", or the row's own arrival — nothing loaded, then four
  // findings — reads as a change and releases every restored fold on mount.
  const observationFingerprint = row ? buildObservations(row).map((o) => o.value).join('|') : null;
  const [folded, setFolded] = useObservationFold(petId, eventId, observationFingerprint);

  // §7 — the read's arrival. Called above every early return: the rules of hooks require
  // it, and the phase has to survive the branch change that IS the arrival (every branch
  // roots at `IncidentReadSection`, so React reconciles that node rather than remounting
  // it, and the beats keep running across the swap).
  const reducedMotion = useReducedMotion();
  const appActive = useAppActive();
  // NOT the union of the two pending-box branches below. The first of them — `row`
  // undefined — is this component reading the local row, which it also does when the read
  // landed weeks ago; treating that as a wait would replay the arrival every time an owner
  // opened an old incident from History. `working` is set only where the server has
  // actually been asked, which is the wait §7 means.
  //
  // And NOT `&& hasPhoto`: removing the photo mid-wait would make this fall with no read
  // having landed. Whether a pending box was ever on screen is the STAGE's half of the
  // edge, and it is the half that owns every question about which branch is rendering.
  const awaitingRead = working || row?.status === 'pending';
  const arrival = useIncidentArrival({
    awaitingRead,
    // §7: a re-analysis after an owner edit swaps un-animated. A read the owner has
    // corrected did not ARRIVE, it was answered. `edited_at` survives a re-analysis (the
    // Edge Function never clobbers a human review), so it is still set when the re-read
    // lands — which is exactly the case the rule names.
    suppressed: !!row?.edited_at || landingSaysNothingNew,
    reducedMotion,
    appActive,
    identity: eventId,
    tickHeight: RAIL_TICK_HEIGHT,
  });
  // CUL-1275 — the landing's screen-reader half. The same FACT as the arrival
  // (`awaitingRead`) but not its gates: it speaks a re-read over an owner edit, and a
  // photoless contextual escalation that never showed a pending box — see the hook.
  const announcer = useReadLandingAnnouncement({
    awaitingRead,
    identity: eventId,
    version: row?.updated_at ?? null,
    petName,
    suppressed: landingSaysNothingNew,
  });

  // What this record showed, for the next landing's baseline (§8.7). Only calls, only under
  // the floor's keys; raise-only in SQL, so a quieter write never steps it down.
  const recordedCall = preview ?? (floorOn && row && row.status !== 'pending' ? callTierOfRank(effectiveTierRank(row)) : null);
  const recordedSource = preview ? 'device' : 'server';
  useEffect(() => {
    if (!recordedCall) return;
    void recordShownTiers([{ eventId, petId, tier: recordedCall, source: recordedSource }]);
  }, [eventId, petId, recordedCall, recordedSource]);

  const fetchRow = useCallback(async (): Promise<AnalysisRow | null> => {
    const { data } = await supabase
      .from('event_ai_analysis')
      .select(SELECT_COLS)
      .eq('event_id', eventId)
      .maybeSingle();
    return (data as AnalysisRow | null) ?? null;
  }, [eventId]);

  // CUL-1629: the stored fact re-read from the server on the same cadence, for the wait line
  // alone. A resolved row is otherwise fetched once, so a take-back the server writes for a
  // neighbour's finding (088–092) would never reach an open record. The line stands only
  // while this copy and the one on screen agree; a newer one is shown, not just obeyed.
  const [freshWait, setFreshWait] = useState<{ row: AnalysisRow | null; readAt: number } | null>(null);
  // Cleared when the row on screen moves, never on the tick: the line does not blink to the
  // louder words every minute over a copy that still agrees. A read is never cancelled by
  // the next tick either (a slow network would then starve every answer); each answer carries
  // the time its read started, and the newest started read wins.
  const freshSeq = useRef(0);
  const latestFreshSeq = useRef(0);
  const freshScope = useRef(0);
  useEffect(() => {
    // A new question: every read already in flight answers the old one. Defense in depth: an
    // old-scope answer would also fail the gate's `updated_at` match, so this only ever spares
    // the line a louder blink (adversarial pass 3, mutant M1).
    freshScope.current = freshSeq.current;
    setFreshWait(null);
  }, [eventId, waitCandidate, row?.updated_at]);
  useEffect(() => {
    if (!waitCandidate) return;
    const seq = ++freshSeq.current;
    const readAt = Date.now();
    void fetchRow().then((next) => {
      if (cancelled.current || seq <= freshScope.current || seq < latestFreshSeq.current) return;
      latestFreshSeq.current = seq;
      setFreshWait({ row: next, readAt });
      const shown = latestRow.current;
      if (next && next.status !== 'pending' && shown && next.updated_at !== shown.updated_at) setRow(next);
    });
  }, [waitCandidate, row?.updated_at, waitTick, lastLogged, fetchRow]);

  // Re-read the row and resolve if the analysis has moved off 'pending'. Returns
  // true once resolved — the realtime watch tears down on true. Guards its state
  // writes against an unmount mid-read via `cancelled`.
  const checkResolved = useCallback(async (): Promise<boolean> => {
    const next = await fetchRow();
    if (cancelled.current) return true; // unmounted — stop the watch
    if (next && next.status !== 'pending') {
      // ONE commit, row first (React batches the two). The landing announcement reads the
      // row at the instant `working` falls: a fall that lands before the row would find the
      // change marker unmoved and say nothing about the read that follows it (CUL-1275).
      setRow(next);
      setWorking(false);
      return true;
    }
    return false;
  }, [fetchRow]);

  // Watch the row over realtime (with a bounded fallback) until it resolves.
  // Replaces the old 3s×12 poll: instant on the common path, no 36s cliff, and a
  // dropped socket still degrades to the same manual-retry floor (CUL-171).
  const beginWatch = useCallback(() => {
    watchTeardown.current?.();
    watchTeardown.current = watchAnalysisRow(eventId, checkResolved, () => {
      if (!cancelled.current) setWorking(false);
    });
  }, [eventId, checkResolved]);

  const start = useCallback(async () => {
    cancelled.current = false;
    const first = await fetchRow();
    if (cancelled.current) return;

    if (first && first.status !== 'pending') {
      setRow(first);
      return;
    }
    // No row yet, or a stale 'pending'. CUL-801 — the LOG path may already own
    // this event's first read (it claims before its upload starts), so await that
    // chain rather than starting a second one: two invocations burn two units of
    // the daily cap and race each other's write-back, and a second call that
    // crosses the cap can write 'capped' over the first call's real read.
    // awaitAnalysisChain resolves false when no chain is outstanding, and false
    // when one settled WITHOUT ever invoking (its upload failed) — then, and only
    // then, we trigger, so a suppressed trigger can never leave this incident
    // with no read and no escalation.
    setRow(first ?? null);
    setWorking(true);
    const readAlreadyRunning = await awaitAnalysisChain(eventId);
    if (!readAlreadyRunning) {
      // The invoke is a SERVER-side side effect and must OUTLIVE this screen, so
      // it is issued whether or not we are still mounted. Guarding it on
      // `cancelled` here is what the adversarial pass broke: the wait can run for
      // the whole upload, an owner who glances at the photo and taps back inside
      // it would bail before the call, and a chain that then settled false (its
      // upload failed) would leave the incident with NO read and no deterministic
      // contextual escalation — the one outcome await-not-skip exists to prevent.
      // Only the state writes and the watch below are guarded.
      const { error } = await triggerVomitAnalysis(eventId);
      if (error) console.warn('[vomit-analysis] trigger error:', error);
    }
    if (cancelled.current) return;
    // Either way the realtime watch carries the result. Its fallback schedule
    // starts HERE, after the chain settles, so a slow upload no longer eats the
    // give-up budget.
    beginWatch();
  }, [eventId, fetchRow, beginWatch]);

  useEffect(() => {
    start();
    return () => {
      cancelled.current = true;
      watchTeardown.current?.();
      watchTeardown.current = null;
    };
  }, [start]);

  async function handleRetry() {
    setRetrying(true);
    cancelled.current = false;
    // What the owner is looking at when they tap — the render this handler came from.
    const shown = row ?? null;
    // CUL-1275 — WHERE THE WAIT STARTS. The landing announcement compares the row's
    // `updated_at` from the start of the wait to its end, so the row the pending mark is
    // written over decides the baseline. Two failures bound the choice (the adversarial
    // pass, rounds 2 and 3):
    //   · the LOCAL copy alone is stale after the owner's own writes (Hide / Show, a field
    //     edit move the server's marker, not this copy's), so a re-run the server then
    //     SKIPS read as written and re-spoke the old verdict;
    //   · the SERVER copy alone treats "the server already had it" as "the owner already
    //     saw it" — a Worth a call written by a path this section was not watching (the
    //     photo-add re-read, another device) then arrives on screen through a skipped
    //     re-run and is never spoken.
    // So the wait re-bases on the server's row only when it SHOWS what the screen already
    // shows; otherwise the local baseline stands and anything new counts as a landing.
    // Caught, like every read below: a throw here would leave `retrying` set, and that is a
    // re-read that never ends (CUL-827). A failed read re-bases on the screen's own copy.
    const fresh = await fetchRow().catch(() => null);
    if (cancelled.current) return;
    const base = fresh && shown && showsSameRead(fresh, shown) ? fresh : shown;
    if (base) setRow({ ...base, status: 'pending', error: null });
    // A REJECTED invoke is a refused one (CUL-827). The trigger catches its own throws
    // today, but the pending mark above must come off on every path that did not start a
    // read, not only on the ones that return an error: a throw here would skip the restore
    // below and leave `retrying` set, which renders as a re-read that never ends.
    // CUL-1835: every path here is a tap (Read this photo, Allow, Re-run, Try again), so the
    // server may read a photo logged before the owner's current yes.
    const { error } = await triggerVomitAnalysis(eventId, { ownerTap: true }).catch((e: unknown) => ({
      error: e instanceof Error ? e.message : String(e),
    }));
    // Navigated away mid-trigger — don't setState or open a watch on an
    // unmounted instance (mirrors start()'s guard after the same await).
    if (cancelled.current) return;
    if (error) {
      // `error` is the raw functions.invoke message (lib/analysis.ts) — a
      // transport string, not owner copy. Log it, show the calm retry line — at once,
      // not behind the re-read below (which can hang for a fetch timeout).
      console.warn('[vomit-analysis] retry failed:', error);
      Alert.alert('Could not start analysis', 'Try again in a moment.');
      // The pending mark comes off — before CUL-1275 it stayed, parking the section on
      // "Reading the photo…" with nothing watching and a stored Worth a call out of sight
      // for the rest of the visit. Back onto the server's row AS IT IS NOW: an error is
      // usually the function's own 500, which has already written the attempt's failure
      // (`buildFailureWrite` records `failed` over any row that is not a Worth a call), so
      // the copy read BEFORE the trigger would put a calm verdict back in front of a read
      // that just failed — the pairing `escalationSurvivesFailure` exists to refuse
      // (adversarial round 5). Re-read, and let the render's own rules decide. From the
      // not-enough frame too, whose "Not enough to say" is not a read (CUL-820).
      //
      // If the re-read ITSELF fails, the pre-trigger copy may stand in only where the
      // asymmetry says it is still true — a Worth a call, which a failure never
      // overwrites. A calm copy is never put back after a failure the client could not
      // confirm (round 6); the owner keeps what they already saw, and nothing is spoken.
      //
      // The owner's own latest Hide / Show is kept — but only over the SAME read (it may
      // not have reached the server yet). A NEW read takes the server's: since CUL-1323
      // (PM-ruled 2026-09-27) a real read clears the hide server-side, because a
      // dismissal belongs to the words the owner read, so carrying this screen's older
      // hide onto new words would re-hide what the server has just shown. A read the
      // owner has not been shown is a landing, told to the announcer outright rather than
      // left to the pending write and this one committing apart (round 4, F1).
      const after = await fetchRow().catch(() => null);
      if (cancelled.current) return;
      const server = after ?? (escalationSurvivesFailure(fresh) ? fresh : null);
      const keepScreenHide = !!shown && !!server && sameRead(server, shown);
      // The screen's hide as it is NOW, not at the tap: over an escalation the card stayed
      // up through the wait, and a Hide or Show made during it is the owner's latest word.
      const screenHide = latestRow.current ? latestRow.current.dismissed_at : shown?.dismissed_at ?? null;
      const back = server
        ? { ...server, dismissed_at: keepScreenHide ? screenHide : server.dismissed_at }
        : base && { ...base, dismissed_at: screenHide };
      if (back) {
        if (server && !(shown && showsSameRead(server, shown))) announcer.expectLanding();
        setRow(back);
      }
      // Held until the row is back, so Re-run cannot be pressed into a second retry
      // while the first is still restoring.
      setRetrying(false);
      return;
    }
    setRetrying(false);
    setWorking(true);
    beginWatch();
  }

  // CUL-1323 — Hide and Show write only over the read on screen, its words and its
  // red-flag observations (lib/analysisDismissal). When the read changed underneath
  // (a replaced photo, a second device), the record is shown and said, never hidden
  // unseen.
  async function setDismissed(dismiss: boolean) {
    if (!row) return;
    const shown = row;
    const nextIso = dismiss ? new Date().toISOString() : null;
    setRow({ ...shown, dismissed_at: nextIso }); // optimistic
    const seen = shownRead(shown, VOMIT_DISMISSAL_COLUMNS);
    const outcome = await writeAnalysisDismissal(eventId, seen, nextIso);
    if (outcome === 'written') return;
    const latest = outcome === 'read_changed' ? await fetchRow() : null;
    if (latest && !sameShown(latest, seen)) {
      setRow(latest);
      Alert.alert(READ_CHANGED_TITLE, READ_CHANGED_BODY);
      return;
    }
    // Roll back the HIDE only, over the row as it is now (CUL-827, adversarial round 2):
    // over an escalation the card stays up through a re-run, so `shown` may be the re-run's
    // pending-marked copy, and putting it back whole would re-mark a row whose restore has
    // already landed. Over different words, what is on screen already stands.
    setRow((cur) =>
      cur && cur.recommendation === shown.recommendation && cur.read_text === shown.read_text
        ? { ...cur, dismissed_at: shown.dismissed_at }
        : cur ?? shown,
    );
    Alert.alert('Could not update', 'Try again in a moment.');
  }

  // Persist owner edits to the structured fields (B-028). A no-op save (nothing
  // changed vs the persisted values) just closes the editor — it never stamps
  // edited_at, so the never-clobber guard stays armed only by a real edit.
  async function handleSaveEdits(draft: VomitEditableFields) {
    if (!row) return;
    const base = editBase.current ?? { shown: shownRead(row, VOMIT_DISMISSAL_COLUMNS), editable: currentEditable(row) };
    // CUL-1104 — "Unclear" (or a cleared chip) never writes over a red flag the photo
    // raised or the row already holds: the edit keeps that value, and the save below floors
    // the same way (off the same opened values, the compare-and-set base).
    // Floored here first, so the screen shows what lands. A row already holding Unclear over
    // a photo positive (written before this rule) floors to the photo's value, so even an
    // unchanged Save writes it back: that is the repair, and the value it stamps as the
    // owner's is the photo's own.
    const photo = extractEditableFromPayload(row.ai_raw_payload);
    const next = holdVomitRedFlags(draft, vomitRedFlagFloor(photo, base.editable));
    if (deriveEditedFields(next, base.editable).length === 0) {
      editBase.current = null;
      setEditing(false);
      return;
    }
    setSaving(true);
    const norm = normalizeVomitEdits(next);
    // CUL-1356 — the edit writes back every field, so it writes only over the read the
    // editor opened on. A newer read underneath (a replaced photo, a second device) is
    // shown and said; the old observations never land on it as the owner's.
    const seen = base.shown;
    const { outcome } = await saveVomitFieldEdits(eventId, norm, seen, photo);
    if (outcome !== 'written') {
      const latest = outcome === 'read_changed' ? await fetchRow() : null;
      setSaving(false);
      if (cancelled.current) return;
      if (latest && !sameShown(latest, seen)) {
        setRow(latest);
        editBase.current = null;
        setEditing(false);
        Alert.alert(READ_CHANGED_TITLE, READ_CHANGED_BODY);
        return;
      }
      Alert.alert('Could not save', 'Try again in a moment.');
      return;
    }
    setSaving(false);
    // Optimistic local commit — mirror the DB write (fields + provenance stamp), over the
    // row on screen now, not the one Save was pressed on: a newer read can have landed
    // while the save was in flight, and it must not be replaced by the old one (CUL-2773).
    const saved = rowAfterSavedEdit({
      onScreen: latestRow.current, pressedOn: row, seen, edits: norm, editedAt: new Date().toISOString(),
    });
    setRow(saved.row);
    editBase.current = null;
    setEditing(false);
    if (!saved.current) {
      // The read under the edit changed: show the stored row. If that read does not
      // answer, the merge above stands, with the owner's saved fields on it.
      const stored = await fetchRow().catch(() => null);
      if (cancelled.current) return;
      if (stored) setRow(stored);
    }
  }

  // ── Render states ──

  // Engines v3 PR-28b (§8.5) — the phone's own floor gives this read a call the stored read
  // does not hold yet (offline, or before the re-check lands). Said here, on the record, with
  // the line that says where it came from, and never on History, the month or Home. It
  // stands over every other state, a pending one included, because each of those says less.
  // No Hide: nothing stored is behind it. It goes the moment the stored read is as loud.
  if (preview) {
    const words = TIER_WORDS[preview];
    const previewTellThem = floorFacts?.anchor
      ? tellThem({
          petName,
          kind: 'vomit',
          anchor: floorFacts.anchor,
          vomits: floorFacts.vomits,
          findings: row ? vomitFindings(row) : [],
          courses: floorFacts.courses,
          nowMs: clockNow,
        })
      : null;
    const phoneLine = phoneWorkedOutLine(petName);
    return (
      <IncidentReadSection
        arrival={arrival}
        announcer={announcer}
        announcement={`${words.label}. ${phoneLine}`}
        pending={false}
      >
        <IncidentReadCard
          verdict="worth_a_call"
          label={words.label}
          tone={words.tone}
          action={words.action}
          disclosure={phoneLine}
          tellThem={previewTellThem}
          arrival={arrival.rail}
          onMeasure={arrival.onContentLayout}
        />
      </IncidentReadSection>
    );
  }

  const status: Status | undefined = row?.status;

  // CUL-1835 — what sits where an unread photo's read would: the ask (frame D), a recorded
  // no (F), a yes over a photo still unread (H), or, while the consent is not known, the
  // heading and the vet line. A status, never a verdict.
  const consentPet = petName?.trim() || null;
  function unreadSlot(frame: UnreadFrame) {
    if (frame === 'ask' && !askDismissed) {
      return (
        <IncidentReadSection arrival={arrival} announcer={announcer} announcement={RECORD_ASK_TITLE} pending={false} labelAbove>
          <ReadSectionInset>
            <RecordAskCard kind="vomit" petName={consentPet} onAllowed={handleRetry} onNotNow={() => setAskDismissed(true)} />
          </ReadSectionInset>
        </IncidentReadSection>
      );
    }
    const variant = frame === 'ask' ? 'unread' : frame;
    const heading =
      variant === 'off' ? RECORD_OFF_HEADING
      : variant === 'read_this' ? RECORD_NOT_READ_YET_HEADING
      : RECORD_UNREAD_HEADING;
    return (
      <IncidentReadSection arrival={arrival} announcer={announcer} announcement={heading} pending={false}>
        {/* P3: the unread frames take the dashed edge every state that is not a read takes. */}
        <IncidentReadFrame surface="dashed" testID="incident-read-consent">
          <RecordUnreadStatus
            kind="vomit"
            variant={variant}
            petName={consentPet}
            onTurnOn={() => router.push('/settings/ai-reading')}
            onRead={handleRetry}
            reading={retrying}
            framed
          />
        </IncidentReadFrame>
      </IncidentReadSection>
    );
  }

  // A read is being produced: the server was asked and is being watched (`working`), or
  // the owner's Re-run is under way (`retrying`, from the tap: its first step is a read
  // that can hang for a fetch timeout, and a calm verdict must not stand beside a re-read
  // cue for it — adversarial #2). NOT `status === 'pending'` alone (CUL-827): the pending mark outlives a watch that gave
  // up, and keyed on it the section rendered "Reading the photo…" for the rest of the
  // visit with nothing watching and no control to press. A row still marked pending with
  // nothing in flight falls through to the frames below, each of which carries a retry.
  const reading = working || retrying;


  // CUL-823 (D-823): on an account that said no, the answer is on this phone, so the off
  // frame paints on the first frame instead of a tick that promises a read the server will
  // not run. Two waits qualify: the stored row still loading, and a first read the server
  // was just asked for with NO row behind it (it can still return a check that needs no
  // photo, which then lands over this frame as a call, spoken by the announcer as any
  // landing is). Never over a row already here: the server never writes `pending`, so a
  // pending row is this phone's own Re-run, and over a stored call that must stay on screen
  // through the re-read (CUL-827). `retrying` falls before the watch starts, so it cannot
  // be what guards that (adversarial pass 1 on CUL-1912).
  const offBeforeRow =
    hasPhoto && consent === 'declined' && !retrying &&
    (row === undefined || (working && row === null));
  if (offBeforeRow) return unreadSlot('off');

  // First load, nothing known yet. Only shown WITH a photo — a photoless event
  // stays silent until it resolves (to an escalation, or to nothing), so the
  // section never appears-then-vanishes on the common photoless path (B-363).
  if (hasPhoto && row === undefined && !working) {
    return <IncidentReadSection arrival={arrival} announcer={announcer} pending />;
  }

  // Pending / actively working — UNLESS the record already holds an escalation, which
  // stays on screen through the re-read with the re-read shown in place beside it
  // (CUL-827; see escalationSurvivesReRead for why a calm verdict does not). Same
  // photoless rule: no spinner for a photoless event — a contextual escalation pops in
  // clean when it resolves (B-363).
  if (hasPhoto && reading && !escalationSurvivesReRead(row)) {
    return <IncidentReadSection arrival={arrival} announcer={announcer} pending working />;
  }

  // Failed — UNLESS the record already holds an escalation, which outlives a failed
  // re-read (CUL-812). Showing "Couldn't finish reading this one" over a live
  // worth_a_call reads to an owner as nothing was found; the escalation falls through
  // to the card below instead. A benign read is deliberately NOT rescued — see
  // escalationSurvivesFailure for why the rule is asymmetric.
  if (status === 'failed' && !escalationSurvivesFailure(row)) {
    return (
      <IncidentReadSection
        arrival={arrival}
        announcer={announcer}
        announcement={INCIDENT_READ_FAILED_LINE}
        pending={false}
      >
        {/* The dashed frame every non-read shares (P3), and the vet line rides it, as it
            rides every state that is not a read (D-820 extends it to this frame). */}
        <IncidentReadFrame surface="dashed" testID="incident-read-failed">
          <ThemedText style={styles.frameText}>{INCIDENT_READ_FAILED_LINE}</ThemedText>
          <ThemedText style={styles.frameText}>{recordVetLine('vomit', consentPet)}</ThemedText>
          <PrimaryButton label="Try again" variant="secondary" onPress={handleRetry} loading={retrying} style={styles.frameButton} />
        </IncidentReadFrame>
      </IncidentReadSection>
    );
  }

  // Descriptive read flagged off with NO escalation flags fired (§4.5) → render
  // nothing. No dead "Try again", no empty frame. (If a flag had fired, the row is a
  // normal 'completed' escalation and falls through to the render below.)
  // Only over a photo: the consent frames speak about a photo, and a photoless record
  // keeps its shipped silence (the server gates only photographed reads).
  if (status === 'read_disabled') {
    return hasPhoto ? unreadSlot(unreadFrameOf(consent)) : null;
  }

  // Cap reached with NO escalation flags fired → the calm §7.3 cap state. Never
  // error styling, never a retry, never a Premium mention, never reassurance. The
  // read runs tomorrow; everything logged is saved; the "when to call your vet"
  // guidance is in the copy. The row carries no daily/monthly discriminator, so we
  // use the daily wording — the monthly cap (200) is effectively unreachable at the
  // daily cap of 10.
  // A cap's copy promises a read tomorrow. Under a no it will not run, and unanswered the
  // next run is gated, so those take the unread frames instead (capped then declined).
  const cappedFrame = status === 'capped' && hasPhoto ? cappedFrameOf(consent) : null;
  if (cappedFrame) return unreadSlot(cappedFrame);
  if (status === 'capped') {
    return (
      <IncidentReadSection
        arrival={arrival}
        announcer={announcer}
        announcement={vomitCapCopy(petName, 'daily')}
        pending={false}
      >
        <IncidentReadFrame surface="dashed" testID="incident-read-capped">
          <ThemedText style={styles.frameText}>{vomitCapCopy(petName, 'daily')}</ThemedText>
        </IncidentReadFrame>
      </IncidentReadSection>
    );
  }

  // A photoless vomit can never produce a descriptive read: with no photo the
  // escalation floor collapses to not_enough_to_say (a real CONTEXTUAL escalation —
  // repeated vomiting, concurrent lethargy — still returns worth_a_call and falls
  // through to the render below, never suppressed). So suppress the dead "Not enough
  // to say · Try analysis" frame and its looping retry when there's no photo —
  // re-running without one just loops back to the same empty read. The detail screen
  // shows an "Add photo" empty hero directly above this section; once a photo is
  // added the section un-suppresses (hasPhoto flips) and a real read is one tap on
  // its retry away (the add-photo flow also kicks a re-analysis). Analysis still
  // fires on mount regardless of photo (the trigger is unchanged), so a photoless
  // contextual escalation is never hidden. Auto-refreshing the section the instant a
  // photo lands is a tracked follow-up (B-370). Matches the read_disabled branch: no
  // dead affordance, no empty frame (B-363).
  //
  // A QUIET verdict stands only on a read that FINISHED (CUL-1277): on a status this
  // build does not know, it is no read at all, which is the same frame a row with no
  // verdict takes (here, nothing; below, the honest retry). An escalation is never held
  // to this: presence escalates at any status.
  const unfinishedQuiet = quietVerdictUnfinished(row);
  // A call in EITHER column is never suppressed here (EN-3: the louder column, the same
  // max every other surface reads); only a row with no call reaches these two frames.
  const callStands = isCallRow(row);
  if (!hasPhoto && !callStands && (!row?.recommendation || row.recommendation === 'not_enough_to_say' || unfinishedQuiet)) {
    // CUL-1510 (spec §2, §3): under EN-4 every photoless vomit is floored, and one with no
    // call is "Not enough to say yet" with its watch-for list. That frame carries no retry
    // (B-363's dead loop stays gone): it is the read's words and what would change them.
    // Earlier-rule rows, and rows the floor did not write, keep today's empty frame.
    const photolessList =
      row && isTieredRow(row) && floorRanOn(row) && tierDisplayOf(row) === 'not_enough_to_say' &&
      floorFacts?.anchor && recordPet
        ? watchForList({
            petName,
            species: recordPet.species,
            birthDate: recordPet.date_of_birth,
            anchor: floorFacts.anchor,
            vomits: floorFacts.vomits,
            nowMs: clockNow,
          })
        : null;
    if (!row || !photolessList) return null;
    return (
      <IncidentReadSection
        arrival={arrival}
        announcer={announcer}
        announcement={row.dismissed_at ? DISMISSED_LINE : TIER_WORDS.not_enough_to_say.label}
        pending={false}
        labelAbove={!!row.dismissed_at}
      >
        {row.dismissed_at ? (
          <ReadSectionInset>
            <View style={styles.dismissedRow}>
              <ThemedText style={styles.dismissedText}>{DISMISSED_LINE}</ThemedText>
              <TouchableOpacity onPress={() => setDismissed(false)} hitSlop={16}>
                <ThemedText style={styles.linkText}>Show</ThemedText>
              </TouchableOpacity>
            </View>
          </ReadSectionInset>
        ) : (
          <IncidentReadCard
            verdict="not_enough_to_say"
            label={TIER_WORDS.not_enough_to_say.label}
            tone={TIER_WORDS.not_enough_to_say.tone}
            readText={row.read_text}
            correction={intakeCorrectionDisplay(row, petName)}
            watchFor={photolessList}
            onHide={() => setDismissed(true)}
            arrival={arrival.rail}
            onMeasure={arrival.onContentLayout}
          />
        )}
      </IncidentReadSection>
    );
  }

  // No analysis and not working (e.g. gave up, or an unclear/unsynced photo). Only
  // reached WITH a photo now — the retry is legitimate (the photo may not have
  // synced yet, the documented race triggerVomitAnalysis guards against).
  if (!row || (!row.recommendation && !callStands) || unfinishedQuiet) {
    return (
      <IncidentReadSection
        arrival={arrival}
        announcer={announcer}
        announcement={RECORD_UNREAD_HEADING}
        pending={false}
      >
        {/* CUL-820 (D-820, ruled B): the consent family's unread frame. It says no read
            happened and names no cause this branch cannot know (an unsynced photo, a watch
            that gave up), so it is never heard as a verdict on a photo nobody read; the vet
            line and Try again ride it. */}
        <IncidentReadFrame surface="dashed" testID="incident-read-unread">
          <ThemedText style={styles.frameHeadline}>{RECORD_UNREAD_HEADING}</ThemedText>
          <ThemedText style={styles.frameText}>{recordUnreadRetryBody(consentPet)}</ThemedText>
          <ThemedText style={styles.frameText}>{recordVetLine('vomit', consentPet)}</ThemedText>
          {/* Never `disabled`: a tap that starts a read routes this section to the pending
              wait at once, so no frame of this state is ever on screen mid-retry (C-7). */}
          <TouchableOpacity
            onPress={handleRetry}
            accessibilityRole="button"
            style={styles.frameLink}
            testID="incident-read-try-again"
          >
            <ThemedText style={styles.frameLinkText}>{RECORD_TRY_AGAIN}</ThemedText>
          </TouchableOpacity>
        </IncidentReadFrame>
      </IncidentReadSection>
    );
  }

  // The verdict that picks the card's tone. A call held in the TIER beside a null or quiet
  // verdict (a writer bug, a rolled-back build's write) is still a call, and on an
  // unstamped row no tier tone is passed, so the verdict itself must say so: otherwise the
  // card draws grey under "Worth a call" (adversarial pass on PR-27, round 2).
  const rec = callStands && (row.recommendation === null || isQuietVerdict(row.recommendation))
    ? 'worth_a_call'
    : (row.recommendation ?? 'worth_a_call');
  const dismissed = !!row.dismissed_at;
  // EN-3 (CUL-1133): which words stand, through the one map. Null on an earlier-rule read's
  // tone/action (it keeps today's card), never null for a call.
  const tiered = isTieredRow(row);
  const display = tiered ? tierDisplayOf(row) : null;
  // One meta line about the rule: the first new-rule read's "New since", or an earlier-rule
  // read's "before {date}" (that one only when the read was last written before the day).
  const ruleNote = tiered ? newSince : earlierRuleLineOf(row, liveSince);
  // CUL-819 (a): a call whose latest run did not finish says so beside the verdict, never
  // reverted. True only since the server's hold clears a stale `error` (CUL-1509): before
  // that, a later run that finished calm and was held left the old error standing, and the
  // line would have outlived a read that worked.
  const heldDisclosure = heldCallDisclosureOf(row);
  // CUL-1510: the floor's words. Each is a new-rule surface only (`display` is null on an
  // earlier-rule read, which keeps today's card to the byte).
  const nowMs = clockNow;
  const findings = vomitFindings(row);
  const isCall = display === 'call_now' || display === 'call_today';
  const tellThemLine =
    isCall && floorFacts?.anchor
      ? tellThem({
          petName,
          kind: 'vomit',
          anchor: floorFacts.anchor,
          vomits: floorFacts.vomits,
          findings,
          courses: floorFacts.courses,
          nowMs,
        })
      : null;
  const watchFor =
    (display === 'logged' || display === 'not_enough_to_say') && floorRanOn(row) && floorFacts?.anchor && recordPet
      ? watchForList({
          petName,
          species: recordPet.species,
          birthDate: recordPet.date_of_birth,
          anchor: floorFacts.anchor,
          vomits: floorFacts.vomits,
          nowMs,
        })
      : null;

  // K2: "Part of a pattern", on a new-rule `logged` read only, beside the finding that counts it.
  const pattern =
    display === 'logged' && patternMembership
      ? {
          line: patternActionLine(petName, patternMembership.noun),
          door: PATTERN_WORDS.door,
          onOpen: () => router.push(patternMembership.href),
        }
      : null;
  // PR-30c (CUL-1739): a call now steps to its dated form a day after it was said: the later of
  // the event (the floor read's anchor) and when this row's call was said: its own stamp
  // (`call_said_at`, migration 099, CUL-1759), else its last write. A call raised late keeps "now"
  // for its own day, and a Hide or an edit never restarts it. An unanswered read keeps "now" (loud).
  const datedCall = display === 'call_now' ? recordDatedCallNow(floorFacts?.anchor?.at ?? null, row.call_said_at ?? row.updated_at ?? null, clockNow) : null;
  // CUL-2667: the call's words follow its reason. A cat's facts not yet read count as the cat
  // floor (it can only add the floor, so the loud words stand until the record answers).
  // The owner's own edits (the diff against the model's payload) are the only thing that can
  // silence the photo's flag, and only on the sign they changed.
  const askOpts = {
    catNoGoodMeal24h: catNoGoodMeal24hOf(catCallToday, mayWaitFacts, clockNow),
    ownerEdited: deriveEditedFields(currentEditable(row), extractEditableFromPayload(row.ai_raw_payload)),
  };
  const askLevel = askLevelOf(row, askOpts);
  const callLabel = datedCall?.label ?? incidentReadLabel(row, askOpts);
  const readLabel = pattern ? PATTERN_WORDS.label : callLabel;

  const besideCall = isCallRow(row) && photoUnreadUnderCall(row, hasPhoto) ? besideCallOf(consent) : null;

  const observations = buildObservations(row);
  const canEdit = !dismissed && (row.status === 'completed' || row.status === 'uncertain');
  const editedSet = new Set<EditableVomitField>(
    deriveEditedFields(currentEditable(row), extractEditableFromPayload(row.ai_raw_payload)),
  );

  return (
    <IncidentReadSection
      arrival={arrival}
      announcer={announcer}
      // The verdict, in the enum's own words — or, over a hidden note, what the screen
      // says: that it is hidden. NOT silence. Since CUL-1323 a new read clears the hide
      // server-side, so this line is reached when the row moved WITHOUT new words — an
      // error-only write over a hidden Worth a call — or before that server change is
      // live. Saying "hidden" tells the owner something landed and where to find it,
      // without speaking what they chose to hide.
      announcement={
        dismissed ? DISMISSED_LINE
        : heldDisclosure ? `${callLabel}. ${heldDisclosure}`
        : pattern ? PATTERN_WORDS.spoken
        : callLabel
      }
      pending={false}
      labelAbove={dismissed}
    >
      {dismissed ? (
        <ReadSectionInset>
          <View style={styles.dismissedRow}>
            <ThemedText style={styles.dismissedText}>{DISMISSED_LINE}</ThemedText>
            <TouchableOpacity onPress={() => setDismissed(false)} hitSlop={16}>
              <ThemedText style={styles.linkText}>Show</ThemedText>
            </TouchableOpacity>
          </View>
        </ReadSectionInset>
      ) : (
        <IncidentReadCard
          verdict={rec}
          // The words live in lib/incidentReadState.ts since D2-4 (CUL-1066), so Home's spine
          // node and this card cannot name one verdict two ways; a verdict this build does
          // not know is spoken as the escalation, never blank (CUL-1277).
          label={readLabel}
          // EN-3: the tier's tone and action line from the map; both absent on an
          // earlier-rule read, which draws today's card.
          tone={display ? TIER_WORDS[display].tone : undefined}
          action={
            display === 'call_today'
              // CUL-1629: "first thing tomorrow" only on the server's stored fact, and only
              // while every gate the phone can check still holds; else the louder line.
              ? callTodayActionOf({
                  row,
                  facts: mayWaitFacts,
                  freshRow: freshWait?.row ?? null,
                  freshReadAt: freshWait?.readAt ?? null,
                  lastLoggedAt,
                  kind: 'vomit',
                  petName,
                  species: recordPet?.species ?? null,
                  birthDate: recordPet?.date_of_birth ?? null,
                  // The live clock, not the minute tick: a phone back from the background
                  // must not judge the night's end on the minute it was put away.
                  nowMs: Date.now(),
                }, askLevel)
              : datedCall
                ? datedCall.action
                : display
                  ? TIER_WORDS[display].action
                  : raisedCallActionOf(row, askOpts)
          }
          disclosure={heldDisclosure}
          pattern={pattern}
          ruleNote={ruleNote}
          tellThem={tellThemLine}
          watchFor={watchFor}
          readText={row.read_text}
            correction={intakeCorrectionDisplay(row, petName)}
          onHide={() => setDismissed(true)}
          arrival={arrival.rail}
          onMeasure={arrival.onContentLayout}
        />
      )}

      {/* Everything under the card sits back on the record's edge (P4). */}
      <ReadSectionInset>
        {/* CUL-1835, frame G — a check that needs no photo fired while the photo went unread.
            The call above leads exactly as before; under it, the off line (no Turn on link
            under a warning) or, with no answer yet, the ask card. Shown over a hidden note too:
            it says what happened to the photo, not what the read said. */}
        {besideCall === 'off_line' ? <RecordOffBesideCall petName={consentPet} /> : null}
        {besideCall === 'ask' && !askDismissed ? (
          <View style={styles.besideCallAsk}>
            <RecordAskCard kind="vomit" petName={consentPet} besideCall onAllowed={handleRetry} onNotNow={() => setAskDismissed(true)} />
          </View>
        ) : null}

        {!dismissed && (observations.length > 0 || canEdit) ? (
          <ObservationGrid
            rows={observations.map((o) => ({
              key: o.field,
              label: o.label,
              value: o.value,
              edited: isObsRowEdited(editedSet, o.field),
              absence: o.absence,
            }))}
            description={row.description}
            descriptionEdited={editedSet.has('description')}
            editedAtLabel={row.edited_at ? `Edited ${formatEditedDate(row.edited_at)}` : null}
            onEdit={!editing && canEdit ? () => {
              editBase.current = { shown: shownRead(row, VOMIT_DISMISSAL_COLUMNS), editable: currentEditable(row) };
              setEditing(true);
            } : null}
            editLabel={observations.length > 0 ? 'Edit' : 'Add details'}
            editor={editing ? (
              <VomitFieldsEditor
                initial={currentEditable(row)}
                redFlagFloor={vomitRedFlagFloor(extractEditableFromPayload(row.ai_raw_payload), currentEditable(row))}
                saving={saving}
                onSave={handleSaveEdits}
                onCancel={() => {
                  editBase.current = null;
                  setEditing(false);
                }}
              />
            ) : undefined}
            // Any verdict off the quiet list, one this build does not know included: its
            // facts never fold (CUL-1277). Nor do they under a quiet verdict whose fields
            // carry a red flag, the owner's own edit included (CUL-2142).
            escalating={isCallRow(row) || vomitRedFlagPresent(row)}
            heading={heldDisclosure ? EARLIER_READ_LABEL : undefined}
            folded={folded}
            onToggleFold={setFolded}
          />
        ) : null}

        {/* CUL-803 — no `hitSlop`. This control's previous sibling used to be inert text
            (the last observation row), and is now a touchable: the grid's `Keep it compact`
            when open, the fold strip when shut, both flush against it with no separation.
            Two slopped controls facing each other at a zero gap overlap (C-5), and the fix
            for controls already flush is to grow the BOX — `rerunRow` carries the 44pt
            floor in `minHeight` instead. */}
        {/* CUL-827 — over an escalation a re-read no longer swaps the card for the pending
            box, so the re-read is shown HERE, in place, and the control is unavailable for
            as long as it runs (its label says why). Once nothing is in flight — the read
            landed, the invoke was refused, or the watch gave up — it is `Re-run analysis`
            again, so no path leaves an escalation beside a wait with no way on. */}
        {!dismissed && !editing ? (
          <TouchableOpacity
            onPress={handleRetry}
            disabled={retrying || reading}
            accessibilityRole="button"
            style={[styles.rerunRow, retrying || reading ? styles.rerunRowReading : null]}
          >
            {retrying || reading ? (
              <>
                <Tick working />
                <ThemedText style={styles.rerunReadingText}>
                  {hasPhoto ? INCIDENT_RE_READING_PHOTO_LINE : INCIDENT_RE_READING_LINE}
                </ThemedText>
              </>
            ) : (
              <ThemedText style={styles.linkText}>Re-run analysis</ThemedText>
            )}
          </TouchableOpacity>
        ) : null}
      </ReadSectionInset>
    </IncidentReadSection>
  );
}

interface Observation {
  field: EditableVomitField;
  label: string;
  value: string;
  /** The stored value is the field's absence enum (CUL-828): read off the enum, never the
   *  words, so the folded strip keeps the label beside it. */
  absence?: boolean;
}

function buildObservations(row: AnalysisRow): Observation[] {
  const out: Observation[] = [];
  const colour = labelFor(COLOUR_OPTIONS, row.colour);
  if (colour) out.push({ field: 'colour', label: 'Colour', value: colour });
  const consistency = labelFor(CONSISTENCY_OPTIONS, row.consistency);
  if (consistency) out.push({ field: 'consistency', label: 'Consistency', value: consistency });
  if (row.contents && row.contents.length > 0) {
    const labels = row.contents.map((c) => labelFor(CONTENT_OPTIONS, c) ?? c).filter(Boolean);
    if (labels.length > 0) out.push({ field: 'contents', label: 'Contents', value: labels.join(', ') });
  }
  // Blood is clinically central — show it even when none is visible (a factual
  // observation feeding the report, distinct from the n=1 read's reassurance ban).
  const blood = labelFor(BLOOD_OPTIONS, row.blood_present);
  if (blood) out.push({ field: 'blood_present', label: 'Blood', value: blood, absence: row.blood_present === 'none_visible' });
  // Foreign material. The 'yes' path shows the model's own note. Since CUL-534 (the
  // analyze-stool parity) analyze-vomit's parse DERIVES the suspected_foreign_material
  // visual flag from foreign_material_present === 'yes', so a 'yes' the model wrote reaches
  // this row on a worth_a_call card. That is NOT full Pattern-10 compliance: the note is not
  // gated on the model's OWN escalation, so when the floor escalated on the derived flag
  // over a model 'monitor', the note is text the model wrote for a monitor call and can
  // minimise ("a piece of string, usually passes"). Gating it is CUL-1318. Three rows can
  // also show 'yes' beside a non-escalated verdict: one analysed before CUL-534 deployed;
  // one the OWNER edited to 'yes' (an edit refreshes the field, never the cached
  // recommendation — Pattern 7); and one re-run after any owner edit, where the verdict
  // comes from the fresh read while this row shows the frozen fields (CUL-409). On
  // 'unsure' the card is
  // 'monitor', and CUL-240 (B-042) surfaces the previously-hidden finding there — but the
  // note is model-authored FREE TEXT with no schema constraint, no parse gate, and no
  // post-floor gate, so the RAW note must NOT reach a non-worth_a_call card
  // (clinical-guardrails Pattern 10 / B-060 / CUL-152: an 'unsure' note can carry a
  // diagnosis or a reassurance, e.g. "looks like bone, usually passes on its own", which
  // an '(unclear)' suffix would not neutralise). So the note's PRESENCE is the trigger — a
  // deterministic signal the model saw a describable non-food fragment — while its CONTENT
  // is never rendered here: the 'unsure' row shows a DETERMINISTIC label. That delivers the
  // whole visibility win (the owner learns a possible, unidentified non-food fragment was
  // flagged) present-direction, never reassuring, with zero free-text leak, and works on
  // the existing rows with no Edge Function change. A bare 'unsure' with no note stays
  // hidden — nothing specific to surface.
  const foreignNote = row.foreign_material_note?.trim();
  if (row.foreign_material_present === 'yes') {
    out.push({
      field: 'foreign_material_present',
      label: 'Foreign material',
      value: foreignNote || 'Possible',
    });
  } else if (row.foreign_material_present === 'unsure' && foreignNote) {
    out.push({
      field: 'foreign_material_present',
      label: 'Foreign material',
      value: 'Possible — not identified',
    });
  }
  return out;
}

// The 'Foreign material' row is driven by presence but shows the note, so an
// edit to EITHER marks the row.
function isObsRowEdited(editedSet: Set<EditableVomitField>, field: EditableVomitField): boolean {
  if (field === 'foreign_material_present') {
    return editedSet.has('foreign_material_present') || editedSet.has('foreign_material_note');
  }
  return editedSet.has(field);
}

// The live editable fields, pulled off the analysis row for the editor + the
// vs-AI diff.
function currentEditable(row: AnalysisRow): VomitEditableFields {
  return {
    colour: row.colour,
    consistency: row.consistency,
    contents: row.contents,
    blood_present: row.blood_present,
    foreign_material_present: row.foreign_material_present,
    foreign_material_note: row.foreign_material_note,
    description: row.description,
  };
}

function formatEditedDate(iso: string): string {
  const d = new Date(iso);
  // Add the year only when it isn't the current one — "Jun 22" stays clean for a
  // recent edit but a year-old correction reads unambiguously on the vet's clock.
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString([], {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  });
}

const styles = StyleSheet.create({
  // The non-read frames' words (P3): body type, the frame's own heading above them.
  frameText: {
    fontSize: theme.textMD,
    color: theme.colorTextPrimary,
    lineHeight: theme.lineHeightBody,
  },
  // The unread frame's headline: the verdict's size and weight, in the quiet grey, so it
  // reads as the same card speaking and never as a call.
  frameHeadline: {
    ...textStyles.subheading,
    color: theme.colorTextSecondary,
  },
  frameButton: {
    marginTop: theme.space0_5,
  },
  // Try again in the frame's foot (D-820): the box carries the 44pt floor, no slop.
  frameLink: {
    minHeight: theme.hitTarget,
    justifyContent: 'center',
    alignSelf: 'flex-end',
  },
  frameLinkText: {
    fontSize: theme.textSM,
    color: colorRoles.action.onLight,
    fontWeight: theme.fontWeightMedium,
  },
  besideCallAsk: {
    marginTop: theme.space2,
  },
  linkText: {
    fontSize: theme.textSM,
    color: colorRoles.action.onLight,
    fontWeight: theme.fontWeightMedium,
    marginTop: theme.space0_75,
  },
  rerunRow: {
    paddingVertical: theme.space1,
    alignSelf: 'flex-start',
    justifyContent: 'center',
    // Pinned explicitly because the 44pt floor depends on it and the slop that used to
    // reach it is gone (C-5).
    minHeight: theme.hitTarget,
  },
  // The in-place re-read (CUL-827): the spinner and its line side by side, in the row's
  // own box so the 44pt floor above still holds.
  rerunRowReading: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space1,
  },
  rerunReadingText: {
    fontSize: theme.textSM,
    color: theme.colorTextSecondary,
  },
  dismissedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: theme.space1,
  },
  dismissedText: {
    fontSize: theme.textSM,
    color: theme.colorTextTertiary,
  },
});
