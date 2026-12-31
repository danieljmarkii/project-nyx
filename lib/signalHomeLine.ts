// The Signal row on Home (Design v2, CUL-1270 · D1 = B; design authority
// `docs/culprit-design-v2-device-mockups.html` §01).
//
// Every Signal card on Home is a headline, the ask, and a door to the finding's own screen.
// The reading — the sentence, the receipts, "not a diagnosis" — moved to the screen; the
// zone states the disclaimer once, at its foot. This module composes the row's words.
//
// ONE SOURCE PER NUMBER. Every line here is composed from the finding's structured fields —
// the SAME fields the server's sentence is composed from (`generate-signal/phrasing.ts`) —
// and never by cutting or splitting `cached.text`. A truncated sentence is a different
// sentence (the ask is the first thing a length cap drops, C-28), and a split one ties Home
// to whatever the model phrased. Composed from the fields, the row and the screen count from
// one source: `signalHomeLine.test.ts` renders the server template for every finding it
// builds and asserts that every number on the row appears in it, and that the ask is the
// sentence's own words.
//
// THE ASK STAYS ON HOME, IN WORDS (clinical-guardrails; S1). A safety row always carries
// its ask — the server's own vet phrase, verbatim, never the strip's compressed verb.
// Benign rows carry none (the PM's ruling on CUL-1270, build
// call ii): an ask on a benign row would be the escalation S1 reserves for the safety lane,
// and the timing card's "worth mentioning to your vet" lives on its screen.
//
// The headline IS `signalTitle` — the screen's title — so the owner lands on the screen
// they tapped, by name.

import { DEFERENTIAL_ASK, FLOOR_ASK } from './incidentAskWords';
import { bookedVisitCallBeforeAsk, bookedVisitOf, careStateQuietsAsk } from './careState';
import { isEatingMisnamed } from './savedInsight';
import type { SignalFinding } from './signal';
import { countedHomeCount, isCountedFinding } from './signalCounts';
import { callFromOtherRead, incidentCallNowDated, incidentRedFlagAsk, intakeMeetsCatFloor, isCallOnlyFinding, laterCallTodayIsoOf, refusedThenVomitedOf, stripDayLocal, sustainedRefusalOf, symptomWord, UNKNOWN_INTAKE_COPY } from './signalCopy';
import { riseKeptSentence } from './screenMasking';
import { localCallDay } from './callNowDated';
import type { SignalScreenModel } from './signalScreen';
import { hasSignalTitleRule, signalTitle } from './signalTitle';
import { damagedTrialWent, trialNumbersOf } from './trialNumbers';
import type { SignalTrialWindow } from './signalWindows';
import { isWeightFinding, weightAsk, weightDetail, weightRecheckDetail } from './weightFinding';

export interface SignalHomeLine {
  /** A small line above the headline — the photo read's date, or "Weight". Null on every other type. */
  eyebrow: string | null;
  /** The finding's claim — `signalTitle`, the same string the screen's title prints. */
  headline: string;
  /** The count that backs the claim, in the sentence's own numbers. Null when the headline
   *  already carries every number the finding states. */
  count: string | null;
  /** The ask, lower-case and verbatim from the sentence ("worth a call to your vet"). Safety
   *  rows only; null on every benign row. The renderer capitalises it when it stands alone. */
  ask: string | null;
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** The phrasing module's `numWord` — intake's sentence spells small day counts out. */
function numWord(n: number): string {
  return ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven'][n] ?? String(n);
}

/**
 * The ask, verbatim from each template's own vet clause. The server strings, for the
 * reviewer (and the parity test proves each is a substring of the rendered sentence):
 *   chronicity   firm "worth booking a vet visit" · else "worth a word with your vet"
 *   worsening    firm "worth booking a vet visit soon" · soft "worth keeping an eye on, and a
 *                word with your vet if it carries on" · standard "worth a word with your vet"
 *   intake       "worth keeping an eye on, and a word with your vet if it carries on" (both);
 *                an all-refused card or a sustained refusal for any species but a dog: the floor,
 *                "call your vet today" (CUL-2593, CUL-2667); a dog's sustained refusal "worth a call
 *                to your vet today"
 * The conditional asks keep their lead-in: cut to "a word with your vet if it carries on"
 * they read as a fragment with no verb (pm-feature-review).
 *   red flag     the floor, "call your vet today" (CUL-2675 (a)); a NEW-RULE call (Engines v3 PR-30a, CUL-1511) asks in
 *                the tier-word map's words, "call your vet now" / "call your vet today"; after
 *                its first day a call now is dated, "on Oct 3, the read said: call your vet now"
 *                (PR-30c, CUL-1739), when the caller hands the clock
 *   burden       today "worth a call to your vet today" · soon "worth booking a vet visit soon"
 *   weight       firm "worth booking a vet visit" · soft "worth raising with your vet"
 */
export function signalHomeAsk(finding: SignalFinding, nowMs?: number): string | null {
  switch (finding.type) {
    case 'symptom_chronicity':
      return finding.tier === 'firm' ? 'worth booking a vet visit' : 'worth a word with your vet';
    case 'symptom_worsening':
      return finding.tier === 'firm'
        ? 'worth booking a vet visit soon'
        : finding.tier === 'soft'
          ? 'worth keeping an eye on, and a word with your vet if it carries on'
          : 'worth a word with your vet';
    case 'intake_decline':
      // CUL-2680 (D3: the predicate wins over the card type): a pet (not a dog) with no meal
      // eaten well in 24 h, or an all-refused card (CUL-2593), says the floor on any trigger.
      if (intakeMeetsCatFloor(finding, nowMs)) return FLOOR_ASK.inline;
      // I5 (PR-30s): its sentence ends on I4's tail, so its ask is that tail's words.
      if (finding.trigger === 'refused_then_vomited') return 'worth mentioning to your vet';
      // The sustained-refusal floor's sentence ends on a call today. CUL-2667 (D3, D4): for every
      // species but a dog it meets the cat floor and says the floor's words; a dog's stays the
      // deferential call today.
      if (finding.trigger === 'sustained_refusal') return finding.species === 'dog' ? DEFERENTIAL_ASK.inline : FLOOR_ASK.inline;
      if (finding.trigger === 'consecutive_low' || finding.trigger === 'refused_normal_food') return 'worth keeping an eye on, and a word with your vet if it carries on';
      // CUL-2405: a trigger this build does not know asks at its most cautious.
      return UNKNOWN_INTAKE_COPY.ask;
    case 'incident_red_flag':
      return incidentRedFlagAsk(finding, nowMs);
    case 'symptom_burden':
      return finding.tier === 'today' ? DEFERENTIAL_ASK.inline : 'worth booking a vet visit soon';
    case 'weight_loss':
      return weightAsk(finding);
    default:
      return null;
  }
}

function countLine(finding: SignalFinding, nowMs: number | undefined): string | null {
  switch (finding.type) {
    case 'symptom_burden':
      // The 'today' headline names the run; when the count arm also holds, the sentence says
      // "{n} times this week" and the row carries it. Every other form's headline holds its number.
      return finding.tier === 'today' && finding.persistenceArm && finding.countArm ? `${finding.count} times this week` : null;
    case 'symptom_chronicity':
      // The episodes inside the weeks the headline names, never "since <month>" (CUL-1217,
      // BRK-3): the engine counts its 56-day lookback, and a first onset inside it is not the
      // first one the record holds, so "since August" undercounted a safety row and shrank as
      // the window slid. The row composed from the screen's counts says the same words.
      return `${plural(finding.episodeCount, 'episode', 'episodes')} in those weeks`;
    case 'symptom_worsening':
      // The other half of the time-ordered pair, on the axis the headline counted (S5: both
      // counts, never a direction word). The headline holds this week's number.
      if (finding.tier === 'firm' && finding.trigger === 'more_days') {
        return `${plural(finding.priorDays, 'day', 'days')} the week before`;
      }
      if (finding.tier === 'firm') {
        // The headline counted "the last 7 days", so the prior is "the week before" — never
        // "last week", which an owner reads as the same seven days (pm-feature-review).
        const prior = finding.priorCount === 0 ? 'none the week before' : `${finding.priorCount} the week before`;
        return `${plural(finding.currentCount, 'episode', 'episodes')}, ${prior}`;
      }
      if (finding.tier === 'soft') return `${plural(finding.priorDays, 'day', 'days')} last week`;
      return finding.priorCount === 0 ? 'None last week' : `${finding.priorCount} last week`;
    case 'reflection': {
      // The density gate (SR-4): a falling week logged more thinly withholds the prior count,
      // exactly as the sentence does — never a reassuring fall minted from a quieter log.
      // A flat week says what its sentence says ("about the same as last week") rather than
      // printing a prior count the screen's sentence never states.
      if (finding.direction === 'flat') return `${finding.currentCount} this week, about the same as last week`;
      const withheld = finding.density?.comparable === false;
      return withheld ? `${finding.currentCount} this week` : `${finding.currentCount} this week, ${finding.priorCount} last week`;
    }
    case 'postprandial_timing':
      return `${finding.rapidCount} of ${finding.eligibleCount} timed episodes within ${finding.rapidWindowMinutes} min of eating`;
    case 'empty_stomach_timing': {
      // CUL-1195 (provisional): the sentence's refused-bowl clause, beside the count it qualifies.
      // Present-only, like the sentence: at zero the row says nothing about refusals.
      const raw = finding.longAfterRefusalCount;
      const k = raw != null && Number.isFinite(raw) ? Math.max(0, Math.min(Math.round(raw), finding.longCount)) : 0;
      const refused = k >= 1 ? `; ${k} followed a refused meal` : '';
      return `${finding.longCount} of ${finding.eligibleCount} timed episodes, at least ${finding.longGapHours} hours after eating${refused}`;
    }
    case 'timeofday_clustering':
      return `${finding.clusterCount} of ${finding.eligibleCount} timed episodes`;
    case 'timing_story':
      // No count: the story's sentence names the shape and leaves its band counts to a
      // receipt (S10) that the Signal screen does not draw, so any number here would be
      // one the owner cannot find behind the door. The headline carries the claim.
      return null;
    case 'food_symptom_correlation':
      // `matchedPairs` is how many days the engine COMPARED (case/control pairs), never how
      // many times the symptom followed the food — "seen after chicken on 20 days" would
      // claim 20 chicken-then-vomit days where there were 14 (adversarial pass). So the row
      // says what the number is, beside the sentence's own hedge ("has tended to follow"):
      // a tendency, compared. "Matched days" is the engine's word, not the owner's. The
      // early tier's hedge lives in its title, the line every surface naming the finding keeps.
      return finding.tier === 'established'
        ? `A tendency, compared across ${finding.matchedPairs} days of logs`
        : `Within about ${Math.round(finding.correlationWindowHours)} hours of ${finding.protein}`;
    case 'trial_response': {
      // The sentence's B-775 guard, kept: the baseline is a fixed 49 days and the trial era
      // grows, so on a young trial a falling pair over-states the fall — always in the
      // reassuring direction. The same 1.5× presentation threshold, the same words. And the
      // noun: the lane counts vomiting only, so the row says so.
      const { day, baselineDays, trial, baseline } = trialNumbersOf(finding);
      if (trial === null || day === null || baselineDays === null || baseline === null) {
        // A number was lost (CUL-3599): the trial's own count is still said, and a fall is not half said.
        return damagedTrialWent(finding) === 'fall' ? null : trialSoFarClause(finding);
      }
      const longer = baselineDays >= day * 1.5 ? ', a longer stretch' : '';
      return `${plural(trial, 'episode', 'episodes')} of vomiting in the trial, ${baseline} in the ${baselineDays} days before${longer}`;
    }
    case 'intake_decline':
      // The sentence's own time anchor ("just turned down …"), with the food it names — said
      // without "down", a word the row's verdict screen reads as a direction.
      if (finding.trigger === 'refused_normal_food') return finding.refusedFoodLabel ? `${finding.refusedFoodLabel}, just now` : 'Just now';
      // I5 (PR-30s): the count the headline names, never a rate.
      if (finding.trigger === 'refused_then_vomited') {
        // Through the copy module's guard, so a malformed cache reads as absent (never "NaN days").
        const r = refusedThenVomitedOf(finding);
        // The sentence's own form: the times only when they differ from the days.
        if (!r) return null;
        return r.episodeCount === r.dayCount ? `On ${plural(r.dayCount, 'day', 'days')}` : `${plural(r.episodeCount, 'time', 'times')}, on ${plural(r.dayCount, 'day', 'days')}`;
      }
      if (finding.trigger === 'sustained_refusal') {
        // The floor's count, through the copy module's guard (a malformed cache reads as absent).
        const sr = sustainedRefusalOf(finding);
        return sr ? `${plural(sr.meals, 'meal', 'meals')} on ${plural(sr.days, 'day', 'days')}` : null;
      }
      // CUL-2405: an unknown trigger has no count this build can back.
      if (finding.trigger !== 'consecutive_low') return null;
      return finding.daysBelowBaseline <= 1 ? 'Today' : `The last ${numWord(finding.daysBelowBaseline)} days`;
    case 'weight_loss':
      return weightDetail(finding);
    case 'weight_recheck':
      return weightRecheckDetail(finding);
    case 'incident_red_flag':
      // The headline and the eyebrow carry it: the phrase, the family and the date. PR-30a: a
      // call from a different read than the flagged photo carries that read's day here, so the
      // ask is never pinned on the older photo (the adversarial pass, #3).
      // Second round: a later call today under an older call now is said here too, so a fresh call
      // always changes the row. Instants compared parsed (C-40, inside the helpers).
      {
        const parts: string[] = [];
        // PR-30c: a dated call now already says its read's day in the ask, so the row does not
        // say it twice.
        if (finding.tierIso !== undefined && callFromOtherRead(finding) && !incidentCallNowDated(finding, nowMs)) {
          // PR-30c: the local day, as the later call today beside it prints (one zone per row).
          const d = localCallDay(finding.tierIso);
          parts.push(d ? `The call is from a read on ${d.short}` : 'The call is from a later read');
        }
        const later = laterCallTodayIsoOf(finding);
        if (later !== null) {
          // PR-30c: the local day, as the dated call-now ask prints (one zone per row).
          const d = localCallDay(later);
          parts.push(d ? `A later read on ${d.short} says call today` : 'A later read says call today');
        }
        return parts.length > 0 ? parts.join(' · ') : null;
      }
    default:
      return null;
  }
}

function eyebrow(finding: SignalFinding): string | null {
  if (isWeightFinding(finding)) return 'Weight';
  // An eating card under a photo's name has no photo to date (CUL-3675).
  if (finding.type !== 'incident_red_flag' || isEatingMisnamed(finding)) return null;
  // The photo record's own day, the owner's local day like the sentence ("on September 22"),
  // the strip and the phone script (CUL-2232), so no surface disagrees with another by one.
  // PR-30a: a call-only card is dated by the read whose words its ask is, and its eyebrow never
  // says a photo found something.
  if (isCallOnlyFinding(finding)) {
    const d = stripDayLocal(finding.tierIso ?? finding.mostRecentFlaggedIso);
    return d ? `Read · ${d.short}` : 'Read';
  }
  const day = stripDayLocal(finding.mostRecentFlaggedIso);
  if (!day) return finding.flaggedIncidentCount === 1 ? 'Photo read' : 'Photo reads';
  return finding.flaggedIncidentCount === 1 ? `Photo read · ${day.short}` : `Photo reads · latest ${day.short}`;
}

/**
 * The row's words for one finding. Null for a finding that is not a row (the stand-down
 * marker keeps its own line), so a caller can never draw a blank door.
 */
export function signalHomeLine(
  finding: SignalFinding,
  trial: SignalTrialWindow | null = null,
  /** The clock a call now is read against (PR-30c). Home's row passes it; absent keeps "now". */
  nowMs?: number,
): SignalHomeLine | null {
  if (finding.type === 'stood_down' || !hasSignalTitleRule(finding)) return null;
  const headline = signalTitle(finding, trial);
  return {
    eyebrow: eyebrow(finding),
    headline,
    count: countLine(finding, nowMs),
    // EN-9 (PR-23): a concern the owner said the vet knows about asks nothing until a tested
    // change brings it back (`raised_again` keeps the lane's ask word for word).
    ask: finding.priorityClass === 'safety' && !careStateQuietsAsk(finding) ? concernAskOverBooking(finding, signalHomeAsk(finding, nowMs)) : null,
  };
}

/**
 * CUL-2652 frame 3 B (ruled with A on the worsening brief, 2026-11-07): a concern that still asks
 * for a booking while a visit is booked asks for a call before it instead. Only a CONCERN, only an
 * ask that says "booking", only an upcoming visit: an escalation's ask is never re-worded (AC 3,
 * the call card gains a line instead), and a softer ask is left as it is rather than made louder.
 */
export function concernAskOverBooking(finding: SignalFinding, ask: string | null): string | null {
  if (ask === null || (finding.type !== 'symptom_chronicity' && finding.type !== 'symptom_worsening')) return ask;
  const v = bookedVisitOf(finding);
  if (v === null || v.passed || !/\bbooking\b/.test(ask)) return ask;
  return bookedVisitCallBeforeAsk(v);
}

/** The row types whose words the screen restates from the record (CUL-1569): the counted
 *  frequency claims, and the trial card, whose screen prints the strip's own sentence. */
export function rowReadsScreen(finding: SignalFinding): boolean {
  return isCountedFinding(finding) || finding.type === 'trial_response';
}

/**
 * The row once the screen's own read has answered (CUL-1569, GC-4 PR 2): the headline is the
 * screen's title and the count line is composed from the counts the screen's sentence was
 * (`model.composed`), so the door and the screen it opens are one count by construction —
 * the escalate-only gate, the masking and the withhold rules included, because they are the
 * screen's. The trial card's line is the strip's sentence wherever the screen's *Why* prints
 * it. Everything else (the eyebrow, the ask) is the finding's, unchanged: a recount never
 * changes what the owner is asked to do.
 */
export function signalHomeLineFromScreen(
  finding: SignalFinding,
  base: SignalHomeLine,
  model: Pick<SignalScreenModel, 'title' | 'composed' | 'trialLineShown'>,
): SignalHomeLine {
  if (model.composed) {
    const { finding, counts, priorStated } = model.composed;
    return { ...base, headline: model.title, count: countedHomeCount(finding, counts, priorStated) };
  }
  // The trial card only: on another vomiting insight the strip's sentence is the screen's
  // *Why*, a second population beside the row's own claim (the adversarial pass on #1053).
  if (finding.type === 'trial_response' && model.trialLineShown) {
    // Verbatim, its full stop dropped (a row line carries none): cut or re-worded it would be
    // a second sentence about the same counts (C-28).
    return { ...base, headline: model.title, count: model.trialLineShown.replace(/\.$/, '') };
  }
  return { ...base, headline: model.title };
}

/** "Worth a call to your vet" — the ask standing on its own line. */
export function askStandalone(ask: string): string {
  return ask.length === 0 ? ask : ask[0].toUpperCase() + ask.slice(1);
}

/**
 * The row's spoken label — one sentence per line, the eyebrow's middle dot said as a
 * comma (VoiceOver reads "·" as nothing), and the ask always in it.
 */
/**
 * The timing row's denominator and window (CUL-1499): "9 timed of 12 episodes · last 60 days".
 * The row's picture is the two-count compare, which prints the in-window and later counts, so
 * this line carries what the compare cannot: how many episodes there were in all (the untimed
 * ones are the gap between the two numbers) and the window the engine counted. Null for every
 * other type. The form is the timing story's sample line, with the window named as a span.
 */
export function timingRowDenominatorLine(finding: SignalFinding): string | null {
  if (finding.type !== 'postprandial_timing' && finding.type !== 'timeofday_clustering') return null;
  return `${finding.eligibleCount} timed of ${plural(finding.totalEpisodes, 'episode', 'episodes')} · last ${finding.windowDays} days`;
}

export function signalHomeLabel(line: SignalHomeLine): string {
  const parts: string[] = [];
  if (line.eyebrow) parts.push(line.eyebrow.replace(' · ', ', '));
  parts.push(line.headline);
  if (line.count) parts.push(line.count);
  if (line.ask) parts.push(askStandalone(line.ask));
  return `${parts.join('. ')}.`;
}

/**
 * A trial card's trial-so-far count, the first clause of the screen's `riseKeptSentence`
 * ("5 episodes of vomiting in the trial's 20 days"), verbatim. Null for any other finding.
 * Also what a trial card that lost a number says on Home (CUL-3599), and what a RISING one keeps when its screen read does not answer (the third
 * adversarial pass on #1053): the masking rule keeps a rise even over an unreadable record,
 * so the accusing count is never the one a failed read drops (C-37). Never the engine's pair,
 * whose earlier window may be a masked zero.
 */
export function trialSoFarClause(finding: SignalFinding): string | null {
  if (finding.type !== 'trial_response') return null;
  return riseKeptSentence(finding, symptomWord('vomit')).split('. ')[0];
}
