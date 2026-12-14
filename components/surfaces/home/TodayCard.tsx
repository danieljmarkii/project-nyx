// Today — the look as the header, the day's count, the spine (Design v2 — the whole
// day, D2-4 / CUL-1066; the round-4 page §01; Principle 3 as two jobs, §07: Home
// answers "is she okay" and "what happened today", in that order — this card is the
// second job).
//
// ── WHAT IT READS, AND HOW EACH READ FAILS ────────────────────────────────────
//   • Today's rows — the store (`useEvents`), clipped to the pet and the local day. Its
//     read state (`todayRead`, C-12) gives the three states below "has rows": a skeleton
//     until the read answers for THIS pet, an error line with a retry on a failed read,
//     and the quiet day's designed empty state only once the read answered with nothing.
//   • The photo set, the feedings and the free-fed spans — local SQLite
//     (`lib/spineReads.ts`), re-read whenever the row set or the sync tick changes. A
//     failed read leaves the previous facts in place; a node without them is a node
//     without a glyph or a timing, never a wrong one.
//   • The reads — the phone's copy of each verdict (`lib/readCopy.ts`, HV-5), OBSERVED,
//     never triggered (the issue: "an observe-only read … never a trigger"). Issued for
//     every row whose record can hold a read, whatever its tint (CUL-1197: a photographed
//     normal stool is not rose-tinted, and its read can be worth a call), so a day of
//     meals and doses alone issues no read at all. A row that can carry a read gets its photo
//     handed to the pipeline only once this read has ANSWERED for it (C-12): since H-4b
//     every read slot is a claim, so before the copy lands a grey "No read yet" says no
//     check happened and a glyph over nothing says it was calm. Until then the row is drawn
//     as one with no photo, which claims neither; a failed read answers nothing, and the
//     card keeps the last answer it had (a rose it drew stays drawn, CUL-1198 item 1).
//   • The `working` fact — `analysisChainOutstanding` per photographed row (C-30). While a
//     chain is outstanding the node shows the breathing tick; when it settles the rows are
//     re-read and the read lands ON that node. A row the server left at `pending` is
//     watched the way the sections watch it (`watchAnalysisRow`), then re-read.
//
// The model is pure (`buildDay`, `lib/dayNodes.ts` — the pipeline History v2 shares) and
// the states are the card's; nothing here decides a clinical fact.
//
// ── THE FIRST PAINT (History v2 HV-10 / CUL-1167; spec §5.6) ─────────────────────
// The spine is History v2's `HomeSpine`: the first paint and the run's open in place. It
// draws wherever this card does (History v2 went to every account first, HV-14 /
// CUL-1175; Design v2 followed, CUL-1071). This card holds the PAINT LEDGER, because it is the
// one that knows when today's read first answered: the ledger opens for the identity (the
// pet and the day) on the render that first has the answer and is sealed after that commit.
// So the spine draws once when Home first shows the day, never again as rows are logged, and
// a day that answered empty draws nothing when its first row arrives (that moment is the
// completion card's).
//
// ── THE DAY RECEIVES THE LOG (Delight PR-04, CUL-3161) ───────────────────────────
// While a completion presentation is up (or asked for and about to reveal), its event is
// HELD out of the day: the count and the spine are the day before the log. When the
// presentation leaves, the event arrives once: one commit on the fold's settle puts it in
// (rows above and below move with it), the count's digits roll, the row lands at its own
// time and its node lands last (`dayArrival.ts` decides which; `dayArrivalMotion.ts` moves
// it). A held event that would be the day's only node is never held: the quiet line must not
// say "Nothing logged yet" under a card naming the log. Only this device's commits present,
// so a synced row never holds or plays; Undo lands while the card is up, so an undone log
// never arrives and the count never moves.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Animated, LayoutAnimation, Pressable, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { router } from 'expo-router';
import { colorRoles, theme } from '../../../constants/theme';
import { useEvents } from '../../../hooks/useEvents';
import { lookCardLive, todayMealNudge, todayNudgeKind } from '../../../lib/lookCard';
import { isLookRow } from '../../../lib/lookDisplay';
import { analysisChainOutstanding, awaitAnalysisChain, watchAnalysisRow } from '../../../lib/analysis';
import { DEFAULT_MEAL_TIMING_CONFIG } from '../../../lib/mealTiming';
import { countLine, mayCarryRead, type SpineAnalysisRow } from '../../../lib/spineNode';
import { buildDay } from '../../../lib/dayNodes';
import { carryRosesAcrossFailedLook, type ReadsOnScreen } from '../../../lib/readState';
import {
  readAnalysisCopy,
  readAnalysisRows,
  readFeedingsSince,
  readFreeFedSpans,
  readPhotographedIds,
  readVomitOnsetsSince,
  type FreeFedSpan,
} from '../../../lib/spineReads';
import type { OnsetConfidence } from '../../../lib/mealTiming';
import type { FeedingRow } from '../../../lib/patternsTiming';
import { toLocalDayKey } from '../../../lib/utils';
import { usePhotoReadingOff } from '../../../hooks/usePhotoReadingOff';
import { useEventStore } from '../../../store/eventStore';
import { usePetStore } from '../../../store/petStore';
import { useSyncStore } from '../../../store/syncStore';
import { useMomentStore } from '../../../store/momentStore';
import { reducedMotionNow } from '../../../store/reducedMotionStore';
import { useReducedMotion } from '../../../hooks/useReducedMotion';
import { arrivalsOnLeave, heldEventIds } from './dayArrival';
import { DAY_ARRIVAL_LAYOUT, DAY_ARRIVAL_TOTAL_MS, startCountRoll, type RowArrival } from '../../motion/dayArrivalMotion';
import { HomeCard, ZONE_LABEL_SPACING } from './HomeCard';
import { SectionLabel } from '../../ui/SectionLabel';
import { Rows } from '../waits/Silhouette';
import { ThemedText } from '../../ui/ThemedText';
import { HomeSpine } from '../../historyV2/HomeSpine';
import { createPaintLedger } from '../../motion/threadMotion';
import { LookHeader } from './LookHeader';

/** The quiet day (Principle 5) — says what to do, without a nudge. `nyx-voice`: plain,
 *  warm, no exclamation, no claim about how she is. The last sentence rides only when
 *  the look is on the card. */
export const TODAY_PLUS_LINE = 'Meals, symptoms and medication go in with the + button.';
export const TODAY_EMPTY_LINE = `Nothing logged yet today. ${TODAY_PLUS_LINE}`;
export const TODAY_EMPTY_LOOK_LINE = 'The look above is enough to start.';
/** After the meal nudge: a bowl left alone is logged too (intake is not preference), so
 *  the sentence invites the refusal as plainly as the meal. `nyx-voice`, CUL-1220. */
export const TODAY_MEAL_TAIL = 'Eaten or not, it goes in with the + button.';

/**
 * The quiet day's sentence (CUL-1220, BRK-21). A look is not a spine node, so a day with
 * only a look reaches the empty branch — and "Nothing logged yet" under an answered look
 * is the app forgetting her answer one line later. The branch is Today's shipped nudge
 * rule (`todayNudgeKind`) over the header's own gate (`lookCardLive`), both imported:
 *   • the look is not on Home → the plain empty line, pointing at nothing above it;
 *   • the look is on Home, unanswered → the empty line and the pointer to the look;
 *   • the look is answered → the day is not empty: ask about the bowl.
 */
export function todayQuietLine(params: { lookLive: boolean; hasLookToday: boolean; petName: string }): string {
  const kind = todayNudgeKind({ hasNonLookEvents: false, lookLive: params.lookLive, hasLookToday: params.hasLookToday });
  if (kind === 'meal') return `${todayMealNudge(params.petName)} ${TODAY_MEAL_TAIL}`;
  if (kind === 'none') return `${TODAY_EMPTY_LINE} ${TODAY_EMPTY_LOOK_LINE}`;
  return TODAY_EMPTY_LINE;
}
export const TODAY_FAILED_LINE = 'Couldn’t read today’s log.';
export const TODAY_RETRY = 'Try again';

interface Props {
  trialNotEating?: boolean | null;
  /** The card's own position in Home's scroll content, and the look header's inside
   *  the card — composed by Home into the pinned exits' rect (T-21, BRK-16). */
  onLayout?: (e: LayoutChangeEvent) => void;
  onLookLayout?: (e: LayoutChangeEvent) => void;
  /** Overridable navigation for the spine's rows. */
  onOpenEvent?: (id: string) => void;
}

interface Facts {
  petId: string;
  photographed: Set<string>;
  feedings: FeedingRow[];
  freeFedSpans: FreeFedSpan[];
  /** Vomit onsets BEFORE the day inside the lane's episode gap (`lib/spineNode.ts`). */
  priorOnsets: { ms: number; confidence: OnsetConfidence | null }[];
}

export function TodayCard({ trialNotEating = null, onLayout, onLookLayout, onOpenEvent }: Props) {
  const activePet = usePetStore((s) => s.activePet);
  const petId = activePet?.id ?? null;
  const { todayEvents, loadTodayEvents } = useEvents();
  const todayRead = useEventStore((s) => s.todayRead);
  const hydrationTick = useSyncStore((s) => s.hydrationTick);

  // The local day's start, once per mount (the retired TodayZone's guard against a backdated row
  // the optimistic prepend put in the store).
  const dayStartMs = useMemo(() => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  }, []);

  const rows = useMemo(
    () =>
      todayEvents.filter(
        (e) => e.pet_id === petId && Date.parse(e.occurred_at) >= dayStartMs,
      ),
    [todayEvents, petId, dayStartMs],
  );
  // The ids that can carry a read (`mayCarryRead`, the pipeline's own gate, CUL-1197):
  // never the rose tint, because a `stool_normal` is outside the symptom set and inside
  // `hasPerIncidentRead`, and a row re-typed after its read landed keeps the rose the one
  // predicate stands. Read as a stable key so the effects below re-run on a change in the
  // SET, not on every store reference.
  const readableIds = useMemo(
    () => rows.filter((e) => mayCarryRead(e.event_type)).map((e) => e.id).sort(),
    [rows],
  );
  const rowKey = useMemo(() => rows.map((e) => e.id).sort().join('|'), [rows]);

  const [facts, setFacts] = useState<Facts | null>(null);
  // The phone's copy of the reads, and the ids that read has ANSWERED for (header).
  const [copy, setCopy] = useState<ReadsOnScreen<SpineAnalysisRow>>(
    () => ({ answered: new Set(), rows: new Map() }),
  );
  // The last read issued, and the last one whose answer was applied.
  const copyIssued = useRef(0);
  const copyApplied = useRef(0);
  const [working, setWorking] = useState<Set<string>>(() => new Set());
  const activePetIdRef = useRef<string | null>(null);
  activePetIdRef.current = petId;

  // ── The day receives the log (CUL-3161) ───────────────────────────────────────
  // The presentations' hold, mirrored from the moment store's own transitions so the hold
  // and the arrival land in one commit. `withheldRef` is what the last render actually held
  // back: only those arrive (a held look, or a backdated row outside today, has no row).
  const [held, setHeld] = useState<ReadonlySet<string>>(() => heldEventIds(useMomentStore.getState()));
  const [arrivals, setArrivals] = useState<ReadonlyMap<string, RowArrival>>(NO_ARRIVALS);
  const [rollToken, setRollToken] = useState(0);
  const withheldRef = useRef<ReadonlySet<string>>(NO_IDS);
  useEffect(() => {
    // The store may have moved between the first render's read and this subscription.
    const now = heldEventIds(useMomentStore.getState());
    setHeld((cur) => (sameIds(cur, now) ? cur : now));
    return useMomentStore.subscribe((next, prev) => {
      const landed = arrivalsOnLeave(prev, next).filter((a) => withheldRef.current.has(a.eventId));
      const nextHeld = heldEventIds(next);
      setHeld((cur) => (sameIds(cur, nextHeld) ? cur : nextHeld));
      if (landed.length === 0) return;
      const still = reducedMotionNow();
      // The commit that puts the row in the list moves the day on the fold's settle, so
      // every row above and below moves with the open. Reduce Motion: nothing moves.
      if (!still) LayoutAnimation.configureNext(DAY_ARRIVAL_LAYOUT);
      setArrivals((cur) => {
        const n = new Map(cur);
        for (const a of landed) n.set(a.eventId, { wash: a.tone === 'celebrate', reducedMotion: still });
        return n;
      });
      setRollToken((t) => t + 1);
    });
  }, []);
  // An arrival is read by its row on mount; once it has played it is dropped, so a row that
  // remounts later (a pet switch and back) draws plainly and never replays.
  useEffect(() => {
    if (arrivals.size === 0) return;
    const timer = setTimeout(() => setArrivals(NO_ARRIVALS), DAY_ARRIVAL_TOTAL_MS);
    return () => clearTimeout(timer);
  }, [arrivals]);

  // ── The local facts: photos, feedings, spans ─────────────────────────────────
  useEffect(() => {
    if (!petId) return;
    let cancelled = false;
    const ids = rowKey ? rowKey.split('|') : [];
    const since = new Date(dayStartMs - DEFAULT_MEAL_TIMING_CONFIG.feedingLookbackHours * 3_600_000).toISOString();
    // The onsets the collapse must see before the day windows it: the episode gap back.
    const gapSince = new Date(dayStartMs - DEFAULT_MEAL_TIMING_CONFIG.episodeGapHours * 3_600_000).toISOString();
    Promise.all([
      readPhotographedIds(ids),
      readFeedingsSince(petId, since),
      readFreeFedSpans(petId),
      readVomitOnsetsSince(petId, gapSince),
    ])
      .then(([photographed, feedings, freeFedSpans, onsets]) => {
        if (cancelled || activePetIdRef.current !== petId) return;
        setFacts({
          petId,
          photographed,
          feedings,
          freeFedSpans,
          priorOnsets: onsets.filter((o) => o.ms < dayStartMs),
        });
      })
      .catch((e) => console.warn('[TodayCard] facts read failed:', e));
    return () => {
      cancelled = true;
    };
  }, [petId, rowKey, dayStartMs, hydrationTick]);

  // ── The reads, observed ───────────────────────────────────────────────────────
  // For EVERY row that can carry a read, not only the ones the local attachment read says
  // have a photo: a read row exists only for a photographed incident (or a photoless
  // stool's contextual read), so the photo fact is redundant as a gate, and fragile, since
  // a failed or lagging attachment read would otherwise hide a `worth_a_call` sitting in
  // the record (the D2-4 adversarial pass, F5). A day of meals and doses reads nothing.
  const photographedKey = readableIds.join('|');

  const refreshAnalysis = useCallback(async (ids: string[]) => {
    const seq = ++copyIssued.current;
    // A day with nothing that can carry a read asks nothing at all (C-41).
    const rows = ids.length === 0 ? new Map<string, SpineAnalysisRow>() : await readAnalysisCopy(ids);
    // An answer yields only to a NEWER one already applied, never to one merely issued: a
    // newer read that then fails must not have thrown away an older answer that carried the
    // rose (the HV-6 second adversarial pass). A read for the previous pet never lands.
    if (seq < copyApplied.current || activePetIdRef.current !== petId) return;
    // A failed look answers nothing: a rose the card had stays drawn (CUL-1198 item 1, Home's
    // half), and every other row it asked about goes back to unanswered, as a row it never
    // answered for is: no photo claimed, and never a calm kept over a photo the owner may have
    // replaced since (CUL-1585). It moves no applied mark, so an older answer still lands.
    if (rows === null) {
      setCopy((prev) => carryRosesAcrossFailedLook(prev, ids));
      return;
    }
    copyApplied.current = seq;
    setCopy({ answered: new Set(ids), rows });
  }, [petId]);

  useEffect(() => {
    const ids = photographedKey ? photographedKey.split('|') : [];
    let cancelled = false;
    void refreshAnalysis(ids);
    // The working fact per row (C-30), and the settle that re-reads.
    const outstanding = ids.filter((id) => analysisChainOutstanding(id));
    setWorking(new Set(outstanding));
    for (const id of outstanding) {
      void awaitAnalysisChain(id).then(async () => {
        if (cancelled) return;
        // Re-read FIRST, then drop the working fact. Dropped first, the node spent the
        // re-read's round trip on the copy from BEFORE the read landed: a frame of "Photo not
        // read", its tick unmounted, and the rose then arriving on a new rail with no
        // announcement (the HV-6 second adversarial pass). Kept until the copy answers, the
        // read lands on the node that waited (C-30).
        await refreshAnalysis(ids);
        if (cancelled) return;
        setWorking((prev) => {
          const n = new Set(prev);
          n.delete(id);
          return n;
        });
      });
    }
    return () => {
      cancelled = true;
    };
  }, [photographedKey, refreshAnalysis, hydrationTick]);

  // A row the server left at `pending` — watched as the sections watch it, then re-read.
  useEffect(() => {
    const pendingIds = [...copy.rows.values()].filter((r) => r.status === 'pending').map((r) => r.event_id);
    if (pendingIds.length === 0) return;
    const ids = photographedKey ? photographedKey.split('|') : [];
    const teardowns = pendingIds.map((id) =>
      watchAnalysisRow(
        id,
        async () => {
          const next = await readAnalysisRows([id]);
          const row = next.get(id);
          if (row && row.status !== 'pending') {
            void refreshAnalysis(ids);
            return true;
          }
          return false;
        },
        () => {},
      ),
    );
    return () => teardowns.forEach((t) => t());
  }, [copy.rows, photographedKey, refreshAnalysis]);

  // The photo set the pipeline sees: every photo but a readable row's whose copy has not
  // answered (header). A meal's photo, which carries no read, goes at once: it breaks a run.
  const readable = useMemo(() => new Set(readableIds), [readableIds]);
  const photographed = useMemo(() => {
    if (!facts || facts.petId !== petId) return new Set<string>();
    return new Set([...facts.photographed].filter((id) => !readable.has(id) || copy.answered.has(id)));
  }, [facts, petId, readable, copy.answered]);

  // A recorded no leaves an unread photo's row unmarked (H-4b, CUL-1174).
  const readingOff = usePhotoReadingOff();

  // The day's pipeline (`lib/dayNodes.ts`, History v2 HV-1) — the one History's day
  // cards call too. The facts are this pet's or they are empty: a read that answered
  // for the previous pet is never handed over.
  // The held event is left out of the day's rows (CUL-3161) unless that would empty the
  // day: then nothing is held, and the row appears with its card as it always has.
  const { model, withheld } = useMemo(() => {
    const build = (dayRows: typeof rows) =>
      buildDay(dayRows, {
        reads: {
          photographed,
          analysis: copy.rows,
          working,
          readingOff,
        },
        timings: {
          feedings: facts && facts.petId === petId ? facts.feedings : [],
          freeFedSpans: facts && facts.petId === petId ? facts.freeFedSpans : [],
          priorOnsets: facts && facts.petId === petId ? facts.priorOnsets : [],
        },
      });
    const holding = rows.filter((e) => held.has(e.id)).map((e) => e.id);
    if (holding.length > 0) {
      const without = build(rows.filter((e) => !held.has(e.id)));
      if (without.nodes.length > 0) return { model: without, withheld: new Set(holding) as ReadonlySet<string> };
    }
    return { model: build(rows), withheld: NO_IDS };
  }, [rows, held, facts, petId, photographed, copy.rows, working, readingOff]);
  withheldRef.current = withheld;
  const reducedMotion = useReducedMotion();

  const readState: 'loading' | 'ready' | 'failed' =
    todayRead && todayRead.petId === petId ? todayRead.state : 'loading';
  const line = countLine(model);

  // History v2's first paint on Home (the header): opened by the render that first has the
  // day's answer for this pet, sealed once that commit is on screen.
  // The look header's gate, read here too so the quiet line can never point at a header
  // that is not drawn (BRK-21; `lookCardLive` is the one predicate, never restated).
  const lookLive = lookCardLive({ species: activePet?.species });
  const ledger = useRef(createPaintLedger()).current;
  const dayKey = useMemo(() => toLocalDayKey(new Date(dayStartMs)), [dayStartMs]);
  if (readState === 'ready' && petId) ledger.open(JSON.stringify([petId, dayKey]));
  useLayoutEffect(() => {
    if (readState === 'ready') ledger.seal();
  });

  return (
    <HomeCard testID="today-card" onLayout={onLayout}>
      <SectionLabel label="Today" header style={ZONE_LABEL_SPACING} />
      <LookHeader trialNotEating={trialNotEating} onLayout={onLookLayout} />

      {readState === 'loading' ? (
        <Rows count={3} leadingSize={11} paddingHorizontal={0} testID="today-silhouette" />
      ) : readState === 'failed' ? (
        <View style={styles.failed} testID="today-failed">
          <ThemedText style={styles.failedText}>{TODAY_FAILED_LINE}</ThemedText>
          <Pressable
            onPress={() => void loadTodayEvents()}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={TODAY_RETRY}
            style={styles.retry}
          >
            <ThemedText style={styles.retryText}>{TODAY_RETRY}</ThemedText>
          </Pressable>
        </View>
      ) : model.nodes.length === 0 ? (
        <ThemedText style={styles.empty} testID="today-empty">
          {todayQuietLine({
            lookLive,
            hasLookToday: rows.some(isLookRow),
            petName: activePet?.name ?? '',
          })}
        </ThemedText>
      ) : (
        <>
          {line ? (
            <CountLine total={model.total} line={line} rollToken={rollToken} reducedMotion={reducedMotion} />
          ) : null}
          <HomeSpine
            nodes={model.nodes}
            onOpen={onOpenEvent}
            drawToken={ledger.peek(dayKey)}
            claimDraw={ledger.claim}
            arrivals={arrivals}
          />
        </>
      )}
    </HomeCard>
  );
}

const NO_IDS: ReadonlySet<string> = new Set();
const NO_ARRIVALS: ReadonlyMap<string, RowArrival> = new Map();

function sameIds(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false;
  for (const id of a) if (!b.has(id)) return false;
  return true;
}

/**
 * The day's count line. At rest, one line of text, as it always was. When an arrival moves
 * the total (`rollToken`), the digits roll for the length of the roll: the old number leaves
 * upward as the new one rises into its place; under Reduce Motion the new number fades in
 * where it stands. Any other change (a sync, a refresh) just shows the new number.
 */
function CountLine({
  total,
  line,
  rollToken,
  reducedMotion,
}: {
  total: number;
  line: string;
  rollToken: number;
  reducedMotion: boolean;
}) {
  const rest = line.slice(String(total).length);
  const shown = useRef({ total, rollToken });
  const [roll, setRoll] = useState<{ from: number } | null>(null);
  const progress = useRef(new Animated.Value(1)).current;

  // During render, so the first frame of the new total is already the roll's: a frame of the
  // new number at rest before it rolls would be the jump this exists to remove. A render React
  // discards after this ran loses the roll, never the number: the total still lands, unrolled.
  if (shown.current.rollToken !== rollToken || shown.current.total !== total) {
    const from = shown.current.total;
    const rolls = shown.current.rollToken !== rollToken && from !== total;
    shown.current = { total, rollToken };
    if (rolls) {
      progress.setValue(0);
      setRoll({ from });
    } else if (roll) setRoll(null);
  }

  useEffect(() => {
    if (!roll) return;
    const anim = startCountRoll(progress, reducedMotion);
    const timer = setTimeout(() => setRoll(null), DAY_ARRIVAL_TOTAL_MS);
    return () => {
      anim.stop();
      clearTimeout(timer);
    };
  }, [roll, progress, reducedMotion]);

  if (!roll) {
    return (
      <ThemedText style={styles.count} testID="today-count-line">
        <ThemedText style={styles.countNum}>{total}</ThemedText>
        {rest}
      </ThemedText>
    );
  }
  const lh = theme.lineHeightSM;
  const leave = reducedMotion
    ? { opacity: progress.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }) }
    : {
        opacity: progress.interpolate({ inputRange: [0, 1], outputRange: [1, 0], extrapolate: 'clamp' }),
        transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [0, -lh] }) }],
      };
  const enter = reducedMotion
    ? { opacity: progress }
    : { transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [lh, 0] }) }] };
  return (
    <View style={styles.countRow} accessible accessibilityLabel={line} testID="today-count-line">
      <View style={styles.countDigits}>
        {/* The new number holds the width; the old one leaves over it. */}
        <Animated.View style={enter} testID="today-count-roll-to">
          <ThemedText style={[styles.count, styles.countNum, styles.countFlush]}>{total}</ThemedText>
        </Animated.View>
        <Animated.View style={[styles.countLeaving, leave]} testID="today-count-roll-from">
          <ThemedText style={[styles.count, styles.countNum, styles.countFlush]}>{roll.from}</ThemedText>
        </Animated.View>
      </View>
      <ThemedText style={[styles.count, styles.countFlush, styles.countRest]}>{rest}</ThemedText>
    </View>
  );
}

/** Overridable so a test opens a row without a router. */
export function openEvent(id: string): void {
  router.push({ pathname: '/event/[id]', params: { id } });
}

const styles = StyleSheet.create({
  count: {
    fontSize: theme.textSM,
    color: theme.colorTextSecondary,
    lineHeight: theme.lineHeightSM,
    marginTop: theme.space1,
  },
  countNum: { fontWeight: theme.weightSemibold, color: theme.colorTextPrimary },
  // The roll's frame: the count's own line, one line high, clipping the digits as they pass.
  countRow: { flexDirection: 'row', marginTop: theme.space1 },
  countDigits: { height: theme.lineHeightSM, overflow: 'hidden' },
  countLeaving: { position: 'absolute', left: 0, top: 0 },
  countFlush: { marginTop: 0 },
  countRest: { flexShrink: 1 },
  empty: {
    marginTop: theme.space1,
    fontSize: theme.textMD,
    color: theme.colorTextSecondary,
    lineHeight: theme.lineHeightBody,
  },
  failed: { marginTop: theme.space1, gap: theme.space0_5 },
  failedText: { fontSize: theme.textMD, color: theme.colorTextSecondary, lineHeight: theme.lineHeightBody },
  // 28 + 2 × the 8pt slop = the 44pt floor (C-5), spelled out as the chips do.
  retry: { alignSelf: 'flex-start', paddingVertical: theme.space1, minHeight: 44 - 16, justifyContent: 'center' },
  retryText: { fontSize: theme.textSM, fontWeight: theme.weightMedium, color: colorRoles.action.onLight },
});
