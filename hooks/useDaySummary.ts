// The Day Summary screen's loader (B-661 PR 4).
//
// The read half of the pure `buildDaySummary` (`lib/daySummary.ts`): it fetches
// each pet's TODAY rows from the local mirror and folds them into the model the
// `/day-summary` screen renders. Local-first on purpose — the summary is opened
// from a lock-screen notification, often offline, so it reads the SQLite the sync
// layer keeps (the same choice the trial card, med strip and Today zone made),
// never a live Supabase round-trip.
//
// Multi-pet by construction (§5.3: one screen, sectioned per pet, active pet
// first): it loads EVERY pet, ordered active-first via the shipped
// `orderPetsActiveFirst`, and hands them to the builder in that order. Recompute
// triggers mirror the other Home loaders — the pet set, the active pet, and every
// hydration tick (an event another device pushed changes what "today" holds) — plus
// the Today store, for a log saved from the sheet over this screen.
import { useEffect, useState } from 'react';
import { getTimeline } from '../lib/db';
import {
  buildAnchoredDaySummary,
  localDayBoundsIso,
  resolveDaySummaryAnchorMs,
  type DaySummaryModel,
  type DaySummaryPetInput,
} from '../lib/daySummary';
import { loadTrialPredicateFacts } from '../lib/dietTrialFacts';
import { loadMedStripInput } from '../lib/medStripFacts';
import { usePetStore, orderPetsActiveFirst, type Pet } from '../store/petStore';
import { useSyncStore } from '../store/syncStore';
import { useEventStore } from '../store/eventStore';

// A day's events for one pet is a small set — at most two days here (the fire-day
// anchor's fallback window spans the fired-for day through today); the local-day
// bounds clip the query and this cap only guards a pathological backfill.
const DAY_ROW_LIMIT = 500;

export type DaySummaryState =
  | { status: 'loading'; model: null }
  | { status: 'ready'; model: DaySummaryModel; anchorMs: number }
  | { status: 'error'; model: null };

/**
 * @param firedForMs The instant the opening notification FIRED (its delivery time,
 *   ms), when this screen was reached by a notification tap (B-672). The summary
 *   anchors "today" to that day — clamped to now when it is stale (see
 *   `resolveDaySummaryAnchorMs`). Omit / null when opened outside a tap → today.
 */
export function useDaySummary(firedForMs?: number | null): DaySummaryState {
  const pets = usePetStore((s) => s.pets);
  const activePetId = usePetStore((s) => s.activePet?.id ?? null);
  const hydrationTick = useSyncStore((s) => s.hydrationTick);
  // The log sheet is an overlay, so a save from "Log an event" here never re-focused or
  // re-mounted this screen, and it went on saying "Nothing in {pet}'s record today" over
  // the row the owner had just added. The sheet's save prepends to the Today store and
  // Undo removes from it, so its count and newest id move on both. Read as primitives,
  // not the array: Home re-sets the array on every reload and a patch rebuilds it, and
  // each re-run of the read below starts from the loading state.
  const todayCount = useEventStore((s) => s.todayEvents.length);
  const todayHeadId = useEventStore((s) => s.todayEvents[0]?.id ?? null);
  const [state, setState] = useState<DaySummaryState>({ status: 'loading', model: null });

  useEffect(() => {
    let cancelled = false;
    setState({ status: 'loading', model: null });

    (async () => {
      try {
        // Bake the instant once, so the SQL prefetch and the builder's clip measure
        // the rendered day from the same moment (the accepted load-time snapshot
        // behaviour of useDietTrial / useMedStrips). B-672: the summary anchors to the
        // notification's fired-for day when opened from a tap (clamped to now if stale),
        // otherwise now.
        const nowMs = Date.now();
        const anchorMs = resolveDaySummaryAnchorMs({ firedForMs, nowMs });
        // Fetch the anchor day THROUGH today (one query), so buildAnchoredDaySummary's
        // empty-fired-day fallback can render today's rows without a second read.
        // anchorMs is always today or a PAST day (the clamp sends a future instant to
        // now), so [anchor-day start, today end] spans both candidate days — and is
        // just today when they coincide.
        const { after } = localDayBoundsIso(anchorMs);
        const { before } = localDayBoundsIso(nowMs);
        // Active pet first (§5.3). A generic {id} helper, so the Pet[] passes through.
        const ordered = orderPetsActiveFirst(pets, activePetId);

        const perPet: DaySummaryPetInput[] = await Promise.all(
          ordered.map(async (p: Pet) => ({
            pet: { id: p.id, name: p.name, species: p.species },
            // getTimeline already filters deleted_at IS NULL; the builder re-filters
            // it (and re-clips the day) as the single enforcement point.
            rows: await getTimeline(p.id, DAY_ROW_LIMIT, 0, null, after, before),
          })),
        );
        if (cancelled) return;

        // The rich single-pet recap inputs. ONE trial read: `loadTrialPredicateFacts`
        // returns BOTH the protein-named trial (`{ ...trial, trialProtein }`, its own
        // return) AND `facts.exposures.items` (the classified feedings for the today
        // count + the "Trial diet" sub-lines), so `loadDietTrialFacts` — which merely
        // wraps it and re-flattens the same facts — is not needed here (dropping it
        // also drops the two loaders reading the same predicate twice per tick). Plus
        // the med-strip input. Loaded ONLY for a single-pet account WITH rows: the
        // multi-pet frames render plain spines (mock §2), and a zero-log day renders
        // the empty state, so its rich block would be built and thrown away — skip the
        // reads. Each read is DEFENSIVE — a failure degrades that pet to "no strip /
        // no sub-lines" rather than blanking the recap; the error state is reserved
        // for a failed ROW read (below).
        //
        // The reads take `nowMs` (real now) for the WIDEST data window — feedings span
        // the whole trial, doses look back far enough to cover the anchored day. The
        // builder then computes every day-dependent fact against the RENDERED day, so a
        // stale after-midnight tap that anchors to yesterday reads yesterday's trial
        // day, meal count AND med course — never today's on a yesterday-dated screen.
        if (perPet.length === 1 && perPet[0].rows.length > 0) {
          const p = ordered[0];
          const factsPet = { id: p.id, name: p.name, species: p.species, sex: p.sex };
          const [trialFacts, medInput] = await Promise.all([
            loadTrialPredicateFacts(factsPet, nowMs).catch((e) => {
              console.error('[DaySummary] trial facts load failed:', e);
              return null;
            }),
            loadMedStripInput({ id: p.id, species: p.species }, nowMs).catch((e) => {
              console.error('[DaySummary] med strip load failed:', e);
              return null;
            }),
          ]);
          if (cancelled) return;
          perPet[0] = {
            ...perPet[0],
            trial: trialFacts?.trial ?? null,
            trialItems: trialFacts?.facts?.exposures.items ?? null,
            ...(trialFacts?.unreadParts ? { trialMealsUnread: true as const } : {}),
            medInput,
          };
        }

        // Applies the staleness clamp AND the empty-fired-day fallback; `renderedMs` is
        // the day actually shown (the date header names it).
        const { model, renderedMs } = buildAnchoredDaySummary({ pets: perPet, firedForMs, nowMs });
        setState({ status: 'ready', model, anchorMs: renderedMs });
      } catch (e) {
        // Honest degradation: a failed read shows the error state, NEVER an empty
        // "nothing logged today" (a silent read failure read as a false all-clear —
        // the §11 #2 / clinical-guardrails rule the DayEventsSheet also follows).
        console.error('[DaySummary] load failed:', e);
        if (!cancelled) setState({ status: 'error', model: null });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [pets, activePetId, hydrationTick, firedForMs, todayCount, todayHeadId]);

  return state;
}
