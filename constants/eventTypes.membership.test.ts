// lib/analytics (SYMPTOM_EVENT_TYPES) transitively reaches lib/supabase, whose
// fail-fast env check would kill the suite at import — stubbed, as every consumer
// of that chain stubs it (the daySummary.test shape).
jest.mock('../lib/supabase', () => ({ supabase: { from: jest.fn() } }));

import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';
import {
  EVENT_TYPES, EventTypeKey, SYMPTOM_TYPES, EVENT_FAMILIES, expandedPickerGroups,
} from './eventTypes';
import { CATEGORY_TINT } from '../components/log/EventTypePicker';
import { LOOK_WORDS, LOOK_HEAD_WORDS, LOOK_OPENING_CHIP_KEY, lookWordKind } from './lookWords';
import { SYMPTOM_EVENT_TYPES } from '../lib/analytics';
import { eventTintCategory, describeDayEvent } from '../lib/dayEvents';
import { HISTORY_TYPE_KEYS, emptyDayFacts, type HistoryFilter } from '../lib/historyDays';
import { stripMarkOf, type StripWindow } from '../lib/stripMarks';
import type { TimelineRow } from '../lib/db';
import { theme } from './theme';
import { blankComments } from '../guards/blankComments';

// ── The HR-6 membership walk for W1 (cough + sneeze) — CUL-675 ───────────────
//
// "Membership is ~ten lists, and the failure mode is not a crash — it is SILENT
// PARTIAL MEMBERSHIP" (taxonomy spec §13a, checklist item 3). Left undecided, a
// cough would tint on Home while being invisible to the widget, unfilterable in
// History, uncountable by Ask, and un-nouned on the Day Summary. Nothing errors;
// the record is just quietly thinner on each surface it missed.
//
// So this file IS the walk table: one row per list, an EXPLICIT decision per leaf
// — a blank is an unfinished decision, not a default — plus the set-equality
// assertion that the CURRENT code matches the decided state AT THIS POINT IN THE
// W1 CHAIN. Lists that join in a later PR are asserted still-absent here, so that
// PR must flip the row deliberately, as a visible diff (the pin-update
// discipline). The chain: PR-2 (this) → PR-3a (client mirrors, App Store cadence
// — HR-2's release-order asymmetry) → PR-3b (engine per-lane build + report,
// §9/§10.5) → PR-4 (the §11 swap).
//
// Server-side lists are read as SOURCE TEXT (the guards/* precedent): those
// modules are Deno-only, and importing them would drag the Edge runtime into
// jest. A text pin on the declaration block is exact enough for membership.

type WalkState = {
  /** Is the leaf in the list RIGHT NOW (after this PR)? */
  now: boolean;
  /** The decided end-state + which PR lands it — the explicit yes/no of the table. */
  decision: string;
};

/** The leaves this table walks. `cough` / `sneeze` are W1's; `check_in` is Noticed's
 *  parent type (CUL-868) — not a wave, and not a symptom, which is exactly why it is
 *  here: a look is `events` row like any other under Shape A, and every one of these
 *  lists is a place it could silently become a symptom, a denominator or an engine
 *  input. Its decision is NO in all nineteen, and the point of the column is that the
 *  NO is written down per list rather than inherited from "nobody added it". */
type WalkLeaf = 'cough' | 'sneeze' | 'check_in';

type WalkReading = Record<WalkLeaf, boolean>;

interface WalkRow {
  list: string;
  governs: string;
  read: () => WalkReading;
  cough: WalkState;
  sneeze: WalkState;
  check_in: WalkState;
}

const ROOT = join(__dirname, '..');

/** The declaration block of a list in a module this test must not import —
 *  from its marker to the given terminator. Throws loudly if the marker moved,
 *  so a rename can't silently turn every absence-assertion vacuous. */
function declBlock(relPath: string, marker: string, terminator: string): string {
  const src = readFileSync(join(ROOT, relPath), 'utf8');
  const start = src.indexOf(marker);
  if (start === -1) throw new Error(`${relPath}: marker not found: ${marker}`);
  const end = src.indexOf(terminator, start);
  if (end === -1) throw new Error(`${relPath}: terminator "${terminator}" not found after ${marker}`);
  return src.slice(start, end + terminator.length);
}

/** What a block of source DECLARES for each walked leaf. Comments out, code in (the
 *  completionCard-guard lesson, re-learned here on 3b-s1: the LANE_SYMPTOM_TYPES cell
 *  DOCSTRINGS say "cough: NEVER (§9)", prose about the membership that the Record-key
 *  regex reads as the membership). The shared single-pass blanker (C-18, CUL-884)
 *  replaces a `.replace()` chain that read a URL's `//` or a glob's `/*` inside a string
 *  as a comment opener and blanked a real member after it. A leaf lives in a list as a
 *  quoted member ('cough') OR as a Record key (cough:): the label maps use the key form,
 *  and missing it read three joined rows as absent. */
function declaredKeys(src: string): WalkReading {
  const code = blankComments(src);
  const has = (key: string) => new RegExp(`'${key}'|\\b${key}\\s*:`).test(code);
  return { cough: has('cough'), sneeze: has('sneeze'), check_in: has('check_in') };
}

function scan(relPath: string, marker: string, terminator: string): WalkReading {
  return declaredKeys(declBlock(relPath, marker, terminator));
}

const inSet = (set: ReadonlySet<string> | readonly string[]) => (): WalkReading => {
  const has = (k: string) => (Array.isArray(set) ? set.includes(k) : (set as ReadonlySet<string>).has(k));
  return { cough: has('cough'), sneeze: has('sneeze'), check_in: has('check_in') };
};

// The walk. Row order mirrors the spec's §13a table (#1–#10 + the signal mirrors).
const WALK: WalkRow[] = [
  {
    list: 'SYMPTOM_TYPES (constants/eventTypes.ts)',
    governs: 'row-surface tint + the soft commit haptic (§8a de-symptomization). Transitive consumers (C-11): '
      + 'History v2\'s All-symptoms filter, its rose day-header words and its symptom compare door '
      + '(lib/historyDays.ts, CUL-1161) ride this set, so a leaf that joins it joins those the same day; '
      + 'stool_normal stays out, so the Stool filter and its header word are neutral, as its rows are. '
      + 'So does History v2\'s week strip ROSE (lib/stripMarks.ts, CUL-1165): All symptoms roses any leaf '
      + 'of this set and a type filter roses its own leaf exactly when the leaf is in it (through '
      + 'isSymptomFilter), so stool_normal\'s filter draws a neutral line, as its rows do. All types does '
      + 'NOT ride it: that rose is the Patterns month\'s vomiting-episode mark, so a cough day is never rose '
      + 'there (the set equality is asserted below, over the shipped function). '
      + 'The commit beat rides it too (commitToneOf, lib/commitTone.ts, CUL-1632): every leaf of this '
      + 'set, plus `other`, takes the calm beat and the soft tap, so a leaf that joins the set is never '
      + 'celebrated (asserted over every EVENT_TYPES key in lib/commitTone.test.ts)',
    read: inSet(SYMPTOM_TYPES),
    cough: { now: true, decision: 'YES — joins in THIS PR (§6 pairing rule)' },
    sneeze: { now: true, decision: 'YES — joins in THIS PR (§6 pairing rule)' },
    check_in: {
      now: false,
      decision: 'NO — the root NO, and every other row on this table follows from it. A look is the '
        + 'owner\'s PERCEPTION of her animal, not a sign logged about it (T-5); membership here '
        + 'would tint a look rose on every row surface and fire the symptom commit haptic. '
        + '`check_in` has its own tint category (\'look\', lib/dayEvents.ts) precisely so it never '
        + 'needs to borrow this one.',
    },
  },
  {
    list: 'CORRELATION_SYMPTOM_TYPES (generate-signal/detection.ts)',
    governs: 'the engine FETCH union + the COVERAGE denominators (⑦ span-halves eligibility). NOT the comparison gates — those read LANE_SYMPTOM_TYPES.symptomDelta (R3 re-ruling, 2026-08-28)',
    read: () => scan('supabase/functions/generate-signal/detection.ts',
      'export const CORRELATION_SYMPTOM_TYPES', '] as const'),
    cough: {
      now: true,
      decision: 'YES — LANDED in 3b session 2. Membership here buys exactly two things: the DB '
        + 'fetch and the logged-day denominators (R3). It buys no lane — LANE_SYMPTOM_TYPES.chronicity '
        + 'is the only cell that moved, pinned by laneMembership.test.ts. §9 unchanged: ① NEVER '
        + '(no attribution window; the post-tussive adjacency is DISCLOSED instead, on the ⑦ card '
        + 'and the report flag); ⑤/⑥ structurally N/A (vomit-only constants); ③/④ and L4 no at W1.',
    },
    sneeze: { now: false, decision: 'NO at W1 — data-only (§9); joins by explicit config when density warrants' },
    check_in: {
      now: false,
      decision: 'NO — the engine boundary, and the load-bearing one. This list is the engine\'s FETCH '
        + 'union and its coverage denominators, so membership would put looks into '
        + '`input.symptomEvents` and from there into `loggingDaysInWindow` and '
        + '`countsTowardComparisonGate` (which read the gate cell of the same rows) — the CUL-787 '
        + 'defect shape exactly: taps flipping `densityComparable` and publishing a fall the guard '
        + 'was withholding. A look never enters the engine, at all, in v1.',
    },
  },
  {
    list: 'REPORT_SYMPTOM_TYPES (generate-report/report.ts)',
    governs: 'what the vet report’s frequency section renders',
    read: () => scan('supabase/functions/generate-report/report.ts',
      'export const REPORT_SYMPTOM_TYPES', '] as const'),
    cough: {
      now: true,
      decision: 'YES — LANDED in 3b session 2, the same PR as the lane change (§10.5 / HR-3). It had '
        + 'to: buildDetectionInput filters on CORRELATION_SYMPTOM_TYPES, so the report now runs ⑦ over '
        + 'cough, and without this row it would print a chronicity flag about a sign its own frequency '
        + 'table never counts. Rides the held CUL-19 redeploy for prod visibility.',
    },
    sneeze: {
      now: true,
      decision: 'YES — LANDED in 3b session 2 on §10.2\u2019s own ground (a symptom the owner logs and a vet '
        + 'wants counted, exactly like lethargy). NOT via detection: sneeze is not in the engine fetch, '
        + 'so this list feeds counting only.',
    },
    check_in: {
      now: false,
      decision: 'NO — a look is not a symptom the frequency table counts, and it never becomes one: N-6 '
        + '(CUL-875) gives looks their OWN page-1 line, graph and Appendix G, and lands this '
        + 'explicit exclusion beside the `detectSignals` one in the same PR (§10.5). The report '
        + 'names the word beside the tile\'s count; it never adds the word TO the count.',
    },
  },
  {
    list: 'SYMPTOM_EVENT_TYPES (lib/analytics.ts)',
    governs: 'Patterns grid · frequency calendar · diet-trial outcome deltas · widget symptom tile — the widest single miss',
    read: inSet(SYMPTOM_EVENT_TYPES),
    cough: {
      now: true,
      decision: 'YES — landed in PR-3a (per-type surfaces only; the pooled logged-day denominators '
        + 'are their own row below). NOTE the transitive consumer the discovery guard cannot see '
        + '(it imports, declares no literals): dietTrialOutcomeFacts → the trial COMPLETION sheet '
        + 'now renders a per-type cough line — pinned in dietTrialOutcomeFacts.test.ts + '
        + 'dietTrialCompletion.test.ts, inheriting that surface’s record-form/untracked-never-zero '
        + 'discipline unchanged.',
    },
    sneeze: { now: true, decision: 'YES — landed in PR-3a (same consumers, same pins)' },
    check_in: {
      now: false,
      decision: 'NO — the widest single list (Patterns grid, frequency calendar, trial outcome deltas, '
        + 'the widget\'s symptom tile). The look card on Patterns reads its OWN rows through '
        + 'lib/looks.ts (N-5), and the widget never carries a look at all (V2-1: no field in '
        + 'widgetSnapshotV2 may hold an owner\'s perception).',
    },
  },
  {
    list: 'ASK_SYMPTOM_TYPES (supabase/functions/ask/tools.ts)',
    governs: 'Ask’s G5 Timeline-parity — Ask must count the rows the owner can see',
    read: () => scan('supabase/functions/ask/tools.ts', 'export const ASK_SYMPTOM_TYPES', '] as const'),
    cough: {
      now: true,
      decision: 'YES — LANDED in 3b session 2, exactly where this decision said it would. It mirrors '
        + 'SYMPTOM_EVENT_TYPES by its own doc, and that list gained the pair in 3a — so leaving this '
        + 'stale would make an Ask count disagree with the History the owner is reading while asking, '
        + 'which is the G5 parity this list exists for. Deploy rides the held CUL-557 ask-redeploy '
        + 'chain, never its own.',
    },
    sneeze: { now: true, decision: 'YES — same landing as cough (same mirror, same order)' },
    check_in: {
      now: false,
      decision: 'NO — Ask stays blind to looks in v1 (§9; whether it may ever recall them under D2\'s '
        + 'transform-only read is Q-4, a T&S ruling for the Ask track). G5 Timeline-parity is not '
        + 'violated by the absence: Ask does not count looks and does not claim to.',
    },
  },
  {
    list: 'CORRELATION_SYMPTOM_TYPES client mirror (lib/patternsTiming.ts)',
    governs: 'the trial panel’s loggedDays denominator — deliberately redeclared; drifts silently if only the server moves',
    read: () => scan('lib/patternsTiming.ts', 'export const CORRELATION_SYMPTOM_TYPES', '] as const'),
    cough: {
      now: false,
      decision: 'NO — and the omission is the RULING, not a lag. R3 was re-ruled 2026-08-28 after the '
        + 'adversarial pass: this list mirrors the engine COMPARISON-GATE set '
        + '(countsTowardComparisonGate = LANE_SYMPTOM_TYPES.symptomDelta), not the fetch union. A cough '
        + 'day is real coverage and counts wherever coverage is the question, but this denominator gates '
        + 'whether a falling VOMITING comparison may be published, and a cough day cannot vouch for vomit '
        + 'observation — counting it flipped densityComparable false→true and published a 5× apparent '
        + 'reduction the guard was withholding. guards/loggedDayParity.test.ts pins it in both directions.',
    },
    sneeze: { now: false, decision: 'NO — not fetched at W1, and not in the gate cell either' },
    check_in: {
      now: false,
      decision: 'NO — the mirror of the engine\'s comparison-gate set, so the NO here is the same NO as '
        + 'the engine\'s and for the same reason. This is the row E-18 corrected: the mirror lives '
        + 'in this list, and guards/loggedDayParity.test.ts is what pins the two sides together — '
        + 'there is no `loggedDays` helper in that file to point at instead.',
    },
  },
  {
    list: 'SYMPTOM_NOUN + SYMPTOM_CHIP_ORDER (lib/daySummary.ts)',
    governs: 'the Day Summary’s lead sentence + count chips',
    read: () => {
      // Both halves must carry the leaf (AND) now that the row is joined — losing either
      // half alone would be exactly the silent partial membership this table exists for.
      const order = scan('lib/daySummary.ts', 'const SYMPTOM_CHIP_ORDER', '];');
      const noun = scan('lib/daySummary.ts', 'const SYMPTOM_NOUN', '};');
      return {
        cough: order.cough && noun.cough,
        sneeze: order.sneeze && noun.sneeze,
        check_in: order.check_in && noun.check_in,
      };
    },
    cough: { now: true, decision: 'YES — landed in PR-3a (real noun + chip slot after the GI pair, family order)' },
    sneeze: { now: true, decision: 'YES — landed in PR-3a' },
    check_in: {
      now: false,
      decision: 'NO to both halves — a look has no symptom noun and no chip slot, because it is not '
        + 'counted on the count line at all. That refusal is structural rather than a missing '
        + 'entry: buildCountChips switches on the tint category and the \'look\' arm declines (§5.1 '
        + '#1a).',
    },
  },
  {
    list: 'WIDGET_SYMPTOM_LABELS (lib/widgetSnapshot.ts)',
    governs: 'the home-screen widget’s symptom tile labels',
    read: () => scan('lib/widgetSnapshot.ts', 'const WIDGET_SYMPTOM_LABELS', '};'),
    cough: { now: true, decision: 'YES — landed in PR-3a (with SYMPTOM_EVENT_TYPES, which scopes the widget query)' },
    sneeze: { now: true, decision: 'YES — landed in PR-3a' },
    check_in: {
      now: false,
      decision: 'NO — and the widget is blind by construction as well: `todayEvents` is built from '
        + 'explicit per-class queries (meal / med / symptom), so a look is never fetched. This row '
        + 'is what pins that (spec §5.1 #4) — the query shape could change; the decision may not.',
    },
  },
  {
    list: 'SignalSymptomType + SYMPTOM_LABEL (lib/signal.ts / lib/signalCopy.ts)',
    governs: 'the Signal client mirrors — the cross-pet safety banner + what-to-tell-the-vet copy (§8b)',
    read: () => {
      const union = scan('lib/signal.ts', 'export type SignalSymptomType', ';');
      const label = scan('lib/signalCopy.ts', 'const SYMPTOM_LABEL', '};');
      return {
        cough: union.cough && label.cough,
        sneeze: union.sneeze && label.sneeze,
        check_in: union.check_in && label.check_in,
      };
    },
    cough: {
      now: true,
      decision: 'YES — landed in PR-3a, BEFORE the engine (HR-2). Plus the runtime fallback '
        + '(symptomWord) so an out-of-union payload type can never render "recurring undefined" '
        + '— pinned in lib/signalCopy.symptomWord.test.ts.',
    },
    sneeze: { now: true, decision: 'YES — landed in PR-3a (the mirrors carry every W1 leaf so a later config flip needs no client cut)' },
    check_in: {
      now: false,
      decision: 'NO to both halves — the Signal\'s payload union and its owner copy. The engine never '
        + 'emits a look, so a client type for one would be a shape nothing can produce; and a '
        + 'Signal sentence naming a look would be the engine speaking about a perception it did not '
        + 'read.',
    },
  },
  // ── Rows 12–15: lists the 2026-08-27 product-team review discovered OUTSIDE the §13a
  // ten (+ signal mirrors) — the reason the discovery guard (guards/symptomLists.test.ts)
  // now exists. Registered here so each has an explicit decision, not a default.
  {
    list: 'SYMPTOM_METRICS + HISTORY_SYMPTOM_TYPES (lib/ask.ts)',
    governs: 'Ask’s provenance tap-through (G5 audit) — un-listed, a cough count silently loses its "Open in History" audit link',
    read: () => {
      const metrics = scan('lib/ask.ts', 'const SYMPTOM_METRICS', ');');
      const history = scan('lib/ask.ts', 'const HISTORY_SYMPTOM_TYPES', ');');
      return {
        cough: metrics.cough && history.cough,
        sneeze: metrics.sneeze && history.sneeze,
        check_in: metrics.check_in && history.check_in,
      };
    },
    cough: { now: true, decision: 'YES — landed in PR-3a (review finding; Patterns detail + History filter both exist as of this PR)' },
    sneeze: { now: true, decision: 'YES — landed in PR-3a' },
    check_in: {
      now: false,
      decision: 'NO to both halves — Ask\'s tap-through provenance. It follows ASK_SYMPTOM_TYPES: with no '
        + 'look count to audit, there is no audit link to give.',
    },
  },
  {
    list: 'SYMPTOM_OCCURRENCE_LABELS (lib/metricDetail.ts)',
    governs: 'the frequency calendar’s sentence form ("Coughing on 5 days") — display-only, safe fallback to symptomLabel',
    read: () => scan('lib/metricDetail.ts', 'const SYMPTOM_OCCURRENCE_LABELS', '};'),
    cough: { now: true, decision: 'YES — landed in PR-3a (found by the discovery-guard sweep; fallback was safe but terse)' },
    sneeze: { now: true, decision: 'YES — landed in PR-3a' },
    check_in: {
      now: false,
      decision: 'NO — the frequency calendar\'s sentence form. The calendar is symptom-scoped; a look\'s '
        + 'own day marks are the record\'s (N-3) and its counts are Patterns\' (N-5), each with the '
        + 'answered-day denominator this surface has no notion of.',
    },
  },
  {
    list: 'TRIAL_RESPONSE_LOGGED_DAY_TYPES (lib/dietTrialFacts.ts)',
    governs: 'the trial_response logged-day DENOMINATOR (client parity of the engine’s loggedDaysIn) — a pooled density set, NOT a per-type surface',
    read: () => scan('lib/dietTrialFacts.ts', 'const TRIAL_RESPONSE_LOGGED_DAY_TYPES', '] as const'),
    cough: {
      now: false,
      decision: 'NO — the adversarial dissent this row recorded was UPHELD and R3 re-ruled 2026-08-28. '
        + 'The drift was not merely a lower rate: cough-only logged days pushed trialLoggingFraction '
        + 'over its gate and PUBLISHED a comparison the guard was withholding (reproduced: a silent '
        + 'trial lane became "8 in the trial\u2019s 60 days · 41 in the 49 before", a 5× apparent '
        + 'reduction) — i.e. it disabled the very C5/§7 instrument named as its own counterweight. '
        + 'This set now mirrors the engine COMPARISON-GATE cell. Cough still counts as a logged day '
        + 'wherever coverage is the question; it just cannot vouch for vomit observation.',
    },
    sneeze: {
      now: false,
      decision: 'NO — and this row previously said the opposite ("a sneeze log is logging too"), which '
        + 'would have BROKEN the parity it exists to protect. The set mirrors the engine FETCH, and '
        + 'sneeze is not fetched at W1 — so a sneeze day is not a logged day on the server, and adding '
        + 'it here would make the client read a looser denominator than detectTrialResponse. Corrected '
        + 'in 3b session 2. It flips only when sneeze joins the fetch.',
    },
    check_in: {
      now: false,
      decision: 'NO — a look is NEVER a logged day for a trial (spec §5.6, floor 5). This is the row '
        + 'where the reassuring failure lives: a trial owner who taps the card daily and logs '
        + 'nothing else would push `trialLoggingFraction` over its gate on coverage she never '
        + 'actually recorded, and publish a comparison the guard was withholding — the cough drift '
        + 'of 2026-08-28, re-created by the app\'s own prompt.',
    },
  },
  // ── Rows 16–18: the engine-side lists 3b session 1 created or flipped (#731).
  // Registered here because the discovery guard is FILE-keyed — a second list added
  // to an already-registered file is invisible to it (the adversarial pass caught
  // phrasing's SYMPTOM_LABEL flipping with no row), so the walk is the only place
  // these carry an explicit per-leaf decision.
  {
    list: 'SYMPTOM_TYPE_UNIVERSE (generate-signal/detection.ts)',
    governs: 'what the engine can NAME (types + label map), deliberately ahead of the fetch — never consumed by a lane',
    read: () => scan('supabase/functions/generate-signal/detection.ts',
      'export const SYMPTOM_TYPE_UNIVERSE', '] as const'),
    cough: { now: true, decision: 'YES — landed in 3b session 1 (#731): typed and nameable so fixtures and labels exist before any lane may speak' },
    sneeze: { now: true, decision: 'YES — same landing' },
    check_in: {
      now: false,
      decision: 'NO — not even nameable by the engine. The universe exists so a lane\'s label and fixtures '
        + 'can precede its fetch; a look has no lane in v1 and CUL-845 is where that question '
        + 'lives, so naming it here would build the vocabulary for a read that is not ruled.',
    },
  },
  {
    list: 'LANE_SYMPTOM_TYPES per-lane cells (generate-signal/detection.ts)',
    governs: 'which fetched types each lane consumes — ① / ③④ / ⑦ / L4 / the diagnostics floor (the §9 ruled cells)',
    read: () => scan('supabase/functions/generate-signal/detection.ts',
      'export const LANE_SYMPTOM_TYPES', '} as const'),
    cough: {
      now: true,
      decision: 'YES — JOINED THE CHRONICITY CELL, AND ONLY THAT CELL, in 3b session 2. Pinned two ways in '
        + 'laneMembership.test.ts: a per-cell deepEqual, and an assertion that the set of lanes containing '
        + 'cough is exactly ["chronicity"]. R1 (L4 no) and R2 (diagnostics-floor exclude) are structural '
        + 'NEVER-cells with paired positive-control fixtures. Floors: perType, minEpisodes 4 / firmSpanDays 28.',
    },
    sneeze: { now: false, decision: 'NO cell at W1 — data-only (§9), and not fetched either' },
    check_in: {
      now: false,
      decision: 'NO cell, in any lane — the structural half of T-5. Every consumer of a cell (① '
        + 'attribution, ③/④, ⑦ chronicity, L4, the diagnostics floor) is a claim the engine '
        + 'publishes, and the engine reads no looks. `countsTowardComparisonGate` derives its set '
        + 'from the symptomDelta cell, so this NO is also the NO for the density gate.',
    },
  },
  {
    list: 'server SYMPTOM_LABEL (generate-signal/phrasing.ts)',
    governs: 'the engine’s owner-facing symptom words — AND summary.ts’s month-summary naming gate keys on `in SYMPTOM_LABEL` (adversarial 2026-08-28)',
    read: () => scan('supabase/functions/generate-signal/phrasing.ts',
      'export const SYMPTOM_LABEL', '}'),
    cough: {
      now: true,
      decision: 'YES — landed in 3b session 1 (#731), compile-forced by the universe; matches the client mirror. '
        + 'SESSION-2 RULING on the naming gate this map drives (summary.ts’s month summary): cough is IN, on the '
        + 'same "activity is activity" ground as R3 — the clause is a descriptive count of the owner’s own logs, '
        + 'and excluding it would print a "most-logged" claim that omits the most-logged sign. Ruled explicitly '
        + 'at the gate, not inherited. HR-7 fixed alongside: the clause counts RAW ROWS, so it now says "logged '
        + 'coughing 14 times", never "14 episodes".',
    },
    sneeze: {
      now: true,
      decision: 'YES in the map — but UNREACHABLE in the summary: the gate only ever sees fetched rows, and sneeze '
        + 'is not fetched at W1. The label exists so a fixture can name it and so the day it IS fetched, the copy '
        + 'already exists.',
    },
    check_in: {
      now: false,
      decision: 'NO — the engine\'s owner-facing words, and the naming gate summary.ts keys on `in '
        + 'SYMPTOM_LABEL`. A look has no engine copy because the engine says nothing about it; the '
        + 'report\'s own words for a look are N-6\'s, on the report\'s own surface.',
    },
  },
  {
    list: 'symptomLabel switch (generate-report/render.ts)',
    governs: 'every symptom NAME the vet report prints — the §3.5 table, the chronicity safety flag, the trend chart aria',
    read: () => scan('supabase/functions/generate-report/render.ts', 'function symptomLabel', 'function speciesLabel'),
    cough: {
      now: true,
      decision: 'YES — landed in 3b session 2. Found by the guards/symptomLists.test.ts scan (#730), not by review. '
        + 'The `default` branch humanised it to "cough", which is safe but wrong in REGISTER: every other entry is '
        + 'the clinical noun a vet scans for, so cough renders as "Coughing".',
    },
    sneeze: { now: true, decision: 'YES — same landing, same reason ("Sneezing"); it reaches the report via REPORT_SYMPTOM_TYPES' },
    check_in: {
      now: false,
      decision: 'NO — this switch names SYMPTOMS on the report. The look\'s label (\'Noticed\') and its '
        + 'words come from the vocabulary (constants/lookWords.ts) through N-6\'s own render path, '
        + 'mapped key by key — a raw key is never echoed (migration 064\'s routed N4 finding).',
    },
  },
  // ── Rows 20–21: Noticed's two structural rows (CUL-868). Neither is a "list" in
  // the §13a sense — one is a WHOLE DIRECTORY and one is a different vocabulary
  // entirely — and that is why they are here: the discovery guard is file-keyed and
  // scans for SYMPTOM keys, so neither of these facts is visible to it.
  {
    list: 'the engine\u2019s whole source (supabase/functions/generate-signal/**)',
    governs: 'T-5 at its strongest: not "no lane" but "the string does not occur". Covers loggingDaysInWindow, countsTowardComparisonGate and every future consumer of a fetched row in one assertion',
    read: () => {
      const dir = join(ROOT, 'supabase/functions/generate-signal');
      const files = readdirSync(dir)
        .filter((f) => /\.ts$/.test(f) && !/\.test\.ts$/.test(f))
        .map((f) => declaredKeys(readFileSync(join(dir, f), 'utf8')));
      return {
        cough: files.some((r) => r.cough),
        sneeze: files.some((r) => r.sneeze),
        check_in: files.some((r) => r.check_in),
      };
    },
    cough: { now: true, decision: 'YES — present since 3b (the universe, the fetch, the chronicity cell, the label). Read as "the engine knows this word", never as a lane membership: the per-lane row above is the ruling.' },
    sneeze: { now: true, decision: 'YES — typed and nameable at W1 though not fetched (§9). Same reading as cough.' },
    check_in: {
      now: true,
      decision: 'YES, AS AN EXCLUSION ONLY (CUL-1420, Engines v3 PR-22; named by CUL-1417, PR-23) — exactly one occurrence, '
        + 'the constant DAILY_LOOK_EVENT_TYPE in index.ts, used only as `.neq(\'event_type\', …)` by the two logging pulls (EN-10\'s and EN-9\'s history), which keeps a look OUT '
        + 'of EN-10\'s "something logged on k of n" (a look never enters another surface\'s coverage '
        + 'line). Pinned below to that one occurrence. The ruling it replaced, kept for the record: '
        + 'NO — ZERO OCCURRENCES, which is a stronger claim than any single list can make and '
        + 'the one the third adversarial pass actually verified ("check_in is 0x in '
        + 'supabase/functions/"). It is the whole of T-5 in one assertion: the engine cannot read, '
        + 'count, gate or name a look because the value is not in its source. The day N-6 teaches '
        + 'generate-REPORT about looks this row is untouched — the scope is the engine directory '
        + 'alone, deliberately, so the report can gain Appendix G without loosening the engine.',
    },
  },
  {
    list: 'ALL_SIGNS + DRUG_CLASS_EFFECTS (lib/maskingSpans.ts, shared with generate-signal/careContext.ts; ALL_SIGNS also rides into lib/careClaimScreens.ts zeroBesideCareReason, Ask\'s zero screen, CUL-1429, as the signs a sign-less zero counts)',
    governs: 'EN-10\'s drug table (CUL-1420): which signs a medication course is drawn beside, and which signs it may MASK, so a zero is withheld. Placement only — every count is the chronicity lane\'s own episodes',
    read: () => scan('lib/maskingSpans.ts', 'const ALL_SIGNS', 'export const DRUG_NAME_CLASSES'),
    cough: { now: true, decision: 'YES — a systemic steroid masks every sign, and inhaled corticosteroids, antitussives and bronchodilators mask cough (§5.1\'s rows, verbatim). Absent, a zero cough count would print beside prednisone: the "it worked" reading §5.1 forbids.' },
    sneeze: { now: true, decision: 'YES — in ALL_SIGNS only (a systemic steroid masks it). No lane carries sneeze today, so no line is drawn beside it; the membership is there before a finding can be, the SYMPTOM_LABEL precedent.' },
    check_in: { now: false, decision: 'NO — a look is not a sign a drug moves, and it never reaches a context line (the logging pull excludes it; see the whole-source row).' },
  },
  {
    list: 'SKIN_TRIAL_SIGNS + GI_TRIAL_SIGNS (supabase/functions/generate-report/v2Predicates.ts, vet report v2)',
    governs: 'CUL-2289 (VR2-9): R-11 condition 2, the closed list of signs whose chronicity flag may leave the v2 band on a skin trial (itch, scratch, skin_reaction), and the lead ladder\'s step 2 (a trial\'s own signs). Placement only, never a count; vomiting, stool and intake are never on the skin list, so their chronicity always stays in the band',
    read: () => scan('supabase/functions/generate-report/v2Predicates.ts', 'export const SKIN_TRIAL_SIGNS', 'export type LeadSign'),
    cough: { now: false, decision: 'NO — a cough is not a skin sign and no trial is run for it; a cough chronicity flag always stays in the band.' },
    sneeze: { now: false, decision: 'NO — not a skin or GI sign, and no lane flags it.' },
    check_in: { now: false, decision: 'NO — a look never leads and is never a flag.' },
  },
  {
    list: 'SIGN_WORDS (lib/careClaimScreens.ts, Ask\'s zero screen)',
    governs: 'CUL-1429: which sign a zero in an Ask sentence counts ("no coughing … since the prednisone"), so the shared drug table (lib/maskingSpans.ts) decides whether a drug beside it may hide that sign. A sentence naming no sign is a zero of every sign (ALL_SIGNS). Refusal only, never a count',
    read: () => scan('lib/careClaimScreens.ts', 'const SIGN_WORDS', '\n]'),
    cough: { now: true, decision: 'YES — a zero cough count beside prednisone or an antitussive is the §5.1 "it worked" reading; the drug table masks cough.' },
    sneeze: { now: true, decision: 'YES — a systemic steroid masks it, so a zero sneeze count beside one is refused like any other sign.' },
    check_in: { now: false, decision: 'NO — a look is not a sign a drug hides, and Ask never counts looks as symptoms.' },
  },
  {
    list: 'coSignsFor (supabase/functions/generate-signal/careState.ts)',
    governs: 'EN-9\'s C1a co-signs (CUL-1417, ruled 2026-10-02): which other sign, on 2+ days after the owner\'s answer and new against the 28 days before it, brings a watched concern back. Presence only, never a count',
    read: () => scan('supabase/functions/generate-signal/careState.ts', 'export function coSignsFor', '\n}'),
    cough: { now: false, decision: 'NO — C1a: "itch, scratch, skin and cough concerns take no co-signs in v1 (cough already has the pair trigger)", and cough is never a co-sign for vomiting either: the pair trigger is its own rule (GAP-29), keyed on cough turning CHRONIC, not on two cough days.' },
    sneeze: { now: false, decision: 'NO — no lane reads sneeze, and C1a names none.' },
    check_in: { now: false, decision: 'NO — C1b ruled B (2026-10-02): a look never enters the engine and raises nothing; T-5 holds.' },
  },
  {
    list: 'LOOK_WORDS + LOOK_HEAD_WORDS (constants/lookWords.ts)',
    governs: 'the look vocabulary — the one list on this table that must contain NO symptom leaf, ever',
    read: () => scan('constants/lookWords.ts', 'const CAT_WORDS', 'export const LOOK_VOCAB_VERSION'),
    cough: { now: false, decision: 'NO — a look word is an owner observation, never a leaf key. Cough is a TILE (the + menu); *Off* is a WORD. Neither writes the other in v1 (R10).' },
    sneeze: { now: false, decision: 'NO — same ground.' },
    check_in: {
      now: false,
      decision: 'NO — and the row exists to say what §4.7 wanted said. The look vocabulary shares NO '
        + 'KEY with the symptom leaf set (pinned as full set-disjointness below, over every leaf, '
        + 'not just this table\u2019s three). §4.7 asked for the file to be REGISTERED in '
        + 'guards/symptomLists.test.ts instead; it is deliberately NOT, on two counts measured at '
        + 'file:line: registration is a SKIP in that guard\u2019s first test (`if (rel in REGISTERED) '
        + 'continue`), so it would exempt this file from the very scan that must catch a symptom '
        + 'leaf appearing in the vocabulary — the CUL-845 link is exactly that edit — and the '
        + 'guard\u2019s second test requires every registered file to DECLARE a symptom-key list, '
        + 'which this one must never do. The scan stays live over the file; the decision lives here. '
        + 'LOOK_HEAD_WORDS is named in this row because it is a SUBSET of LOOK_WORDS and a '
        + 'transitive consumer is invisible to any scan (C-11).',
    },
  },
  {
    list: 'LOOK_LEAF_TWINS (lib/lookTwins.ts)',
    governs:
      'CUL-845 gate 2 — the leaf→look-word twin map, the ONE place a look word and a symptom '
      + 'leaf are named in the same object, and it may only ever SUPPRESS A ZERO',
    read: () => scan('lib/lookTwins.ts', 'export const LOOK_LEAF_TWINS', '};'),
    cough: {
      now: false,
      decision: 'NO — the v1 vocabulary names no cough word (§4.2 / §4.3), so there is nothing to '
        + 'pair. Revisit only if a wave adds one, and then with Dr. Chen, exactly as a new '
        + 'vocabulary word is added.',
    },
    sneeze: { now: false, decision: 'NO — same ground.' },
    check_in: {
      now: false,
      decision: 'NO, AND THE DIRECTION IS THE POINT. `check_in` is the look’s own leaf and could '
        + 'never be its own twin, but the row exists to record why this map may exist at all after '
        + 'R10 struck the link. The exception is DIRECTIONAL: this map may remove a card that would '
        + 'print `Itch/Scratch · 0` over an owner who taps *Scratching more* daily, and nothing '
        + 'else — it returns a boolean and never a number, so no look count can reach a symptom '
        + 'tile, a denominator, the engine or Ask (T-5 intact; pinned in lib/lookTwins.test.ts). It '
        + 'is deliberately NOT registered in guards/symptomLists.test.ts for the reason the '
        + 'LOOK_WORDS row states at file:line: registration there is a SKIP, and this file names two '
        + 'leaf keys that the scan should keep reading. Two keys is below that guard’s '
        + 'three-distinct-key floor anyway, so the decision has nowhere to live but here. The '
        + 'membership itself is set-equality in lib/lookTwins.test.ts: leaves == {itch, lethargy}, '
        + 'words == {scratching_more, subdued, sleeping_more}, and `overgrooming` is excluded '
        + 'because a vet reads one licked spot and generalised itch apart.',
    },
  },
  {
    list: 'SAME_MINUTE_OBSERVATION_TYPES (lib/sameMinuteDuplicates.ts)',
    governs:
      'which types collapse BY TYPE in the same-minute duplicate rule History v2 discloses and the vet '
      + 'report drops (CUL-1161; the report adopts the module in HV-15). A REPORT mirror, not a client '
      + 'list: DEDUP_OBSERVATION_TYPES = REPORT_SYMPTOM_TYPES + stool_normal, held equal by the '
      + 'differential in lib/sameMinuteDuplicates.test.ts, so this row flips when that row does',
    read: () => scan('lib/sameMinuteDuplicates.ts', 'export const SAME_MINUTE_OBSERVATION_TYPES', ']);'),
    cough: {
      now: true,
      decision: 'YES — REPORT_SYMPTOM_TYPES holds cough (3b session 2), so a cough logged twice inside a '
        + 'minute is one incident in the report, and History must disclose that pair or its count and '
        + 'the report\'s disagree with nothing to say why (PMD-10).',
    },
    sneeze: { now: true, decision: 'YES — same ground: sneeze is in REPORT_SYMPTOM_TYPES.' },
    check_in: {
      now: false,
      decision: 'NO — a look is outside the population both surfaces read (the report filters it at its '
        + 'input boundary, History\'s population excludes it), so it can only ever reach the rule as '
        + '`keep|<id>`, never collapsed and never counted.',
    },
  },
  {
    list: 'signalWatching gap row (lib/signalWatching.ts)',
    governs: 'the sub-floor "watching" register — vomit-anchored BY DESIGN (v1 scoped to the dominant symptom)',
    read: () => scan('lib/signalWatching.ts', 'export const WATCHING_GAP_SYMPTOM_LABEL', ';'),
    cough: {
      now: false,
      decision: 'OPEN — W1-greenlight rider (review): either cough gets a watching row (per-surface '
        + 'membership decision, composes with CUL-80) or spec §9:150’s "sub-floor watching covers '
        + 'the first weeks" sentence is corrected and the day summary + Trend are the honest '
        + 'first-weeks floor. Not decidable in a build session.',
    },
    sneeze: { now: false, decision: 'NO — same rider; sneeze is data-only at W1 regardless' },
    check_in: {
      now: false,
      decision: 'NO — the sub-floor watching register is vomit-anchored and is a claim about what the '
        + 'ENGINE is watching. A look is not watched by anything; the card\'s own footer says what '
        + 'coverage it has, with its own denominator (T-16).',
    },
  },
  {
    list: 'care_acknowledgements.symptom_type CHECK (supabase/migrations/082_care_record.sql)',
    governs: 'which signs an owner\'s "my vet knows" answer may be stored for (EN-9, CUL-1415): the '
      + 'signs that can BE a concern, chronicity ∪ worsening (care-state spec §3.1). guards/careRecord.test.ts '
      + 'pins it to LANE_SYMPTOM_TYPES, so a lane that widens reds until a migration widens the CHECK',
    read: () => scan('supabase/migrations/082_care_record.sql',
      'symptom_type  TEXT        NOT NULL CHECK', '),'),
    cough: {
      now: true,
      decision: 'YES — cough is in the chronicity cell (§9 cough row), so a chronic cough is a concern and '
        + 'the owner may say the vet knows about it. One sign per row (GAP-29): a cough answer never '
        + 'covers vomiting.',
    },
    sneeze: { now: false, decision: 'NO — data-only at W1 (§9); no lane fires on it, so it is never a concern' },
    check_in: {
      now: false,
      decision: 'NO — a look is not a sign and no lane reads it, so it is never a concern and never '
        + 'carries a care state.',
    },
  },
  {
    list: 'CARE_SIGNS (lib/careState.ts)',
    governs: 'which concerns the app OFFERS an answer on (EN-9 client, CUL-1418): the signs 082\'s CHECK '
      + 'accepts, so a tap never writes a row the server refuses with a terminal 23514. Held equal to the '
      + 'CHECK row above by lib/careState.test.ts (a set equality over the migration text)',
    read: () => scan('lib/careState.ts', 'export const CARE_SIGNS', 'as const;'),
    cough: {
      now: true,
      decision: 'YES — the CHECK row above: a chronic cough is a concern, and the owner may say the vet '
        + 'knows about it, one sign per row.',
    },
    sneeze: {
      now: false,
      decision: 'NO — the CHECK refuses it, so a sneeze finding (none fires today) is offered no answer '
        + 'rather than a write that would be quarantined on its first push.',
    },
    check_in: { now: false, decision: 'NO — a look is never a concern (the CHECK row above).' },
  },
  {
    list: 'SIGNS (supabase/functions/summarize-record/facts.ts)',
    governs: 'which signs Record\'s written summary may count and name (CUL-3338): the page\'s own set, SYMPTOM_TYPES, so a sentence never counts a sign the page has no view for. Held equal to it below',
    read: () => scan('supabase/functions/summarize-record/facts.ts', 'export const SIGNS', '\n}'),
    cough: { now: true, decision: 'YES — Record has a view for it.' },
    sneeze: { now: true, decision: 'YES — it shares the cough view; the summary counts the two apart, as the page\'s caption does.' },
    check_in: { now: false, decision: 'NO — a look is never sent to a model (T-8), and its parent entry is left out of the query.' },
  },
  {
    list: 'SIGN_DOMAINS (supabase/functions/summarize-record/facts.ts)',
    governs: 'which signs\' facts a live safety warning takes away from the summary under it (Q-1 A). Takes away only, never a count. A sign with no row here means no summary at all',
    read: () => scan('supabase/functions/summarize-record/facts.ts', 'const SIGN_DOMAINS', '\n}'),
    cough: { now: true, decision: 'YES — a cough warning takes coughs. Sneezes under it are still said, short of a count that falls (`COMFORTS`, CUL-3604): no warning reads them, so nothing else would.' },
    sneeze: { now: true, decision: 'YES — a sneeze warning (none fires today) would take sneezes, and leave coughs said the same way.' },
    check_in: { now: false, decision: 'NO — no warning is about a look.' },
  },
];

describe('membership walk (HR-6) — every list decided, current state == decided state', () => {
  it.each(WALK.map((row) => [row.list, row] as const))('%s', (_name, row) => {
    const actual = row.read();
    expect({ cough: actual.cough, sneeze: actual.sneeze, check_in: actual.check_in }).toEqual({
      cough: row.cough.now,
      sneeze: row.sneeze.now,
      check_in: row.check_in.now,
    });
    // The decision strings above are the table's yes/no column — they exist so a
    // later PR flipping `now` has the intent in the diff, not in a lost comment.
    expect(row.cough.decision.length).toBeGreaterThan(0);
    expect(row.sneeze.decision.length).toBeGreaterThan(0);
    expect(row.check_in.decision.length).toBeGreaterThan(0);
  });

  it('the walk covers the ten §13a lists + the signal mirrors + the review-discovered lists + the 3b-s1 engine lists + Noticed’s two structural rows — a list added later must join the table', () => {
    // 11 original rows + SYMPTOM_METRICS/HISTORY (ask) + SYMPTOM_OCCURRENCE_LABELS +
    // TRIAL_RESPONSE_LOGGED_DAY_TYPES + the signalWatching gap row (2026-08-27 review)
    // + SYMPTOM_TYPE_UNIVERSE + LANE_SYMPTOM_TYPES + server SYMPTOM_LABEL (3b-s1, #731 —
    // the adversarial pass caught the label map flipping with no row; the discovery
    // guard is file-keyed and cannot see a second list in a registered file).
    // +2 (CUL-868): the engine's whole source, and the look vocabulary's disjointness.
    // +1 (CUL-874 / N-5): LOOK_LEAF_TWINS — the one object that names a look word and a
    // symptom leaf together. It sits BELOW the discovery guard's three-distinct-key floor
    // (two leaves), so the walk is the only place its membership decision can live.
    // +1 (CUL-1161 / HV-4): SAME_MINUTE_OBSERVATION_TYPES, the shared duplicate rule's set.
    // +1 (CUL-1420 / PR-22): EN-10's drug table (careContext.ts).
    // +1 (CUL-1415 / PR-21): the care_acknowledgements sign CHECK (migration 082).
    // +1 (CUL-1417 / PR-23): EN-9's C1a co-signs (careState.ts coSignsFor).
    // +1 (CUL-1418 / PR-35): the client's CARE_SIGNS, the answers it offers.
    // −1 (CUL-1175 / HV-14): v1 History's TYPE_FILTER_KEYS, deleted with its screen. History
    // v2's type sheet derives from EVENT_TYPES and enumerates no symptom leaf.
    // −1 (CUL-1071 / D2-8): TREND_SYMPTOM_TYPES, deleted with Home's Trend card.
    // +1 (CUL-1429): SIGN_WORDS, Ask's zero screen (lib/careClaimScreens.ts).
    // +1 (CUL-2289 / VR2-9): the v2 report's skin and GI trial signs (v2Predicates.ts).
    // +2 (CUL-3338): Record's written summary, its signs and what a warning takes away.
    expect(WALK).toHaveLength(29);
  });
});

describe('Record\u2019s written summary counts exactly the signs the page has a view for (CUL-3338)', () => {
  it('SIGNS equals SYMPTOM_TYPES', () => {
    const src = readFileSync(join(__dirname, '..', 'supabase/functions/summarize-record/facts.ts'), 'utf8');
    const block = src.slice(src.indexOf('export const SIGNS'), src.indexOf('\n}', src.indexOf('export const SIGNS')));
    expect([...block.matchAll(/^ {2}(\w+): \[/gm)].map((m) => m[1]).sort()).toEqual([...SYMPTOM_TYPES].sort());
  });
});

// The reader under every text row, driven directly (CUL-884). A member AFTER a string
// holding a comment opener must still read as present: the chained blanker this file
// used to carry made a URL's `//` a line comment and a glob's `/*` a block running to
// the next `*/`, so both cases below read as absent.
// History v2's week strip rides SYMPTOM_TYPES transitively (C-11, CUL-1165), so its
// decision lives here as a set equality over the SHIPPED function rather than a registry
// entry: registering lib/stripMarks.ts in guards/symptomLists.test.ts would exempt it from
// the scan that must catch it declaring a list of its own (C-32).
describe('the week strip\u2019s rose per filter (History v2 spec §3.4; CUL-1165)', () => {
  const day = '2026-09-19';
  const window: StripWindow = {
    fromDay: '2026-09-01',
    toDay: '2026-09-25',
    recordStart: '2026-09-01',
    petName: 'Nyx',
    courseName: null,
    claimsFrom: '2026-09-01',
  };
  const roseUnder = (filter: HistoryFilter, byType: Record<string, number>) =>
    stripMarkOf({ ...emptyDayFacts(day), total: 1, byType }, filter, window, '2026-09-25').state === 'rose';

  it('a type filter roses its own leaf exactly for the leaves of SYMPTOM_TYPES', () => {
    const rosed = HISTORY_TYPE_KEYS.filter((type) => roseUnder({ kind: 'type', type }, { [type]: 1 }));
    expect(new Set(rosed)).toEqual(new Set([...SYMPTOM_TYPES]));
  });

  it('stool_normal\u2019s decision: its filter draws a neutral line, never the rose', () => {
    expect(roseUnder({ kind: 'type', type: 'stool_normal' }, { stool_normal: 1 })).toBe(false);
  });

  it('All symptoms roses every leaf of the set, and nothing outside it', () => {
    for (const type of HISTORY_TYPE_KEYS) {
      expect(roseUnder({ kind: 'symptoms' }, { [type]: 1 })).toBe(SYMPTOM_TYPES.has(type));
    }
  });

  it('All types does not ride the set: only a day holding a vomit is rose, as on the month (CUL-1530)', () => {
    for (const type of HISTORY_TYPE_KEYS) expect(roseUnder({ kind: 'all' }, { [type]: 1 })).toBe(type === 'vomit');
  });
});

describe('the walk\u2019s source reader blanks comments, never strings (C-18)', () => {
  it('a member after a URL literal on the same line reads as present', () => {
    expect(declaredKeys(`const DOCS = 'https://example.com/help'; const L = ['cough'];`).cough).toBe(true);
  });

  it("a member after a '/*' inside a string reads as present", () => {
    const src = [
      `const ACCEPT = ['image/*', 'application/pdf'];`,
      `const LABELS = { sneeze: 'Sneezing' };`,
      `/* a later comment, whose close the old chain paired with the glob */`,
    ].join('\n');
    expect(declaredKeys(src).sneeze).toBe(true);
  });

  it('prose in a comment still reads as absent (the 3b-s1 docstring lesson)', () => {
    expect(declaredKeys(`/** cough: NEVER (§9) */ const L = ['vomit'];`).cough).toBe(false);
  });
});

describe('the look vocabulary shares no key with the symptom record (CUL-868)', () => {
  // The guarantee §4.7 asked for, made over EVERY leaf rather than the three this
  // table walks — and made where a decision belongs rather than by registering the
  // file in guards/symptomLists.test.ts, which would have exempted it from the scan
  // that must catch exactly this (see the LOOK_WORDS walk row for the measurement).
  //
  // Why it matters concretely: CUL-845 holds the open question of whether a look word
  // should ever write a symptom row. If it is ever ruled yes, the tempting first
  // implementation is to make the word key BE the leaf key — at which point every
  // consumer that reads `events` by type starts seeing look-shaped rows, and the
  // engine's allowlist stops being an allowlist. This test is what makes that
  // implementation a build failure with the ruling's name attached.
  const SYMPTOM_LEAF_KEYS = [
    'vomit', 'diarrhea', 'itch', 'scratch', 'skin_reaction', 'lethargy', 'cough', 'sneeze',
  ];

  it('no look word is a symptom leaf key, in either species', () => {
    const words = new Set([
      ...LOOK_WORDS.cat.map((w) => w.key),
      ...LOOK_WORDS.dog.map((w) => w.key),
      LOOK_OPENING_CHIP_KEY,
    ]);
    expect(SYMPTOM_LEAF_KEYS.filter((k) => words.has(k))).toEqual([]);
    // And the other direction, over the shipped predicate rather than the literal
    // list above, so a leaf added to SYMPTOM_TYPES is covered on the day it lands.
    expect([...SYMPTOM_TYPES].filter((k) => words.has(k))).toEqual([]);
  });

  it('every head word is a real word of its species — the subset a scan cannot see', () => {
    for (const species of ['cat', 'dog'] as const) {
      const keys = new Set(LOOK_WORDS[species].map((w) => w.key));
      expect(LOOK_HEAD_WORDS[species].filter((k) => !keys.has(k))).toEqual([]);
    }
  });

  it('check_in is its own tint category, and it is not the symptom one', () => {
    expect(eventTintCategory('check_in')).toBe('look');
    expect(SYMPTOM_TYPES.has('check_in' as never)).toBe(false);
  });

  // CUL-873 — WHICH WORDS EARN A RECEIPT. §3.3 / T-18: symptom-class only, never the
  // absence and never an activity word (*first day Mochi has seemed lively* is a wellness
  // receipt). `lookWordKind` is the shipped predicate; this is the membership decision it
  // implements, asserted as SET EQUALITY over the vocabulary rather than as a second list
  // of concern keys that could drift from it (C-11, avoided rather than registered — the
  // same reasoning as the LOOK_WORDS walk row above).
  it('every word classifies, and the concern set is exactly the words marked concern', () => {
    for (const species of ['cat', 'dog'] as const) {
      const declared = LOOK_WORDS[species].filter((w) => w.kind === 'concern').map((w) => w.key).sort();
      const viaPredicate = LOOK_WORDS[species]
        .map((w) => w.key)
        .filter((k) => lookWordKind(k, species) === 'concern')
        .sort();
      expect(viaPredicate).toEqual(declared);
      // Nothing falls through unclassified: an unnamed key would silently earn nothing,
      // which is the safe direction but not a decision anyone made.
      expect(LOOK_WORDS[species].filter((w) => lookWordKind(w.key, species) === null)).toEqual([]);
    }
  });

  it('the OPENING CHIP is a concern — the chief complaint earns a receipt', () => {
    // The one classification not already in the vocabulary table, and it is a decision:
    // *Not herself* is ADR, the reason a worried owner opens the app. It is neither the
    // absence nor an activity word, so a line about the first day it was marked is
    // exactly the sentence §3.3 wants. It lives outside LOOK_WORDS because its label
    // follows `pets.sex` (E-15), not because it is a lesser word.
    expect(lookWordKind(LOOK_OPENING_CHIP_KEY)).toBe('concern');
    expect(lookWordKind(LOOK_OPENING_CHIP_KEY, 'cat')).toBe('concern');
    expect(lookWordKind(LOOK_OPENING_CHIP_KEY, 'dog')).toBe('concern');
  });

  it('an activity word is NEVER a concern, in either species', () => {
    // The receipt rule stated as disjointness, so a `kind` flipped in the vocabulary reds
    // here with the reason attached rather than silently minting wellness receipts.
    for (const species of ['cat', 'dog'] as const) {
      const positives = LOOK_WORDS[species].filter((w) => w.kind === 'positive').map((w) => w.key);
      expect(positives.length).toBeGreaterThan(0);
      expect(positives.filter((k) => lookWordKind(k, species) === 'concern')).toEqual([]);
    }
  });
});

describe('§6 pairing rule — CATEGORY_TINT and SYMPTOM_TYPES move together', () => {
  it('rose tiles == SYMPTOM_TYPES ∪ {stool_normal}, exactly (stool_normal is the one documented divergence)', () => {
    const roseKeys = (Object.keys(CATEGORY_TINT) as EventTypeKey[])
      .filter((k) => CATEGORY_TINT[k].bg === theme.colorEventSymptomLight)
      .sort();
    const expected = [...SYMPTOM_TYPES, 'stool_normal'].sort();
    expect(roseKeys).toEqual(expected);
  });

  it('every EVENT_TYPES key has a tint (compile-enforced, restated for the walk)', () => {
    (Object.keys(EVENT_TYPES) as EventTypeKey[]).forEach((k) => {
      expect(CATEGORY_TINT[k]).toBeDefined();
    });
  });
});

describe('the §7 detail-contract rows — the per-leaf capture/detail contract, pinned', () => {
  it('cough: witnessed-by-construction, no photo, Breathing family, all species', () => {
    expect(EVENT_TYPES.cough).toMatchObject({
      label: 'Cough',
      family: 'respiratory',
      species: 'all',
      hasPhoto: false,          // no photo zone at capture; no empty Add-photo hero on detail
      confidenceModel: 'witnessed', // D10 — no Saw it / Found it; a window claim is unwritable
      hasFood: false,
      hasSeverity: false,
    });
  });

  it('sneeze: same contract as cough', () => {
    expect(EVENT_TYPES.sneeze).toMatchObject({
      label: 'Sneeze',
      family: 'respiratory',
      species: 'all',
      hasPhoto: false,
      confidenceModel: 'witnessed',
      hasFood: false,
      hasSeverity: false,
    });
  });

  it('both are symptoms (tint + calm-not-celebrate beat + soft commit haptic all derive from this)', () => {
    expect(SYMPTOM_TYPES.has('cough')).toBe(true);
    expect(SYMPTOM_TYPES.has('sneeze')).toBe(true);
  });
});

describe('the expanded grid derivation — the confirmed round-3 W1 frame is the design authority', () => {
  const W1_FRAME = [
    { label: 'Digestion', keys: ['vomit', 'stool_normal'] },
    { label: 'Breathing', keys: ['cough', 'sneeze'] },
    { label: 'Skin & coat', keys: ['itch'] },
    { label: 'Energy & behavior', keys: ['lethargy'] },
    { label: 'Measurements', keys: ['weight_check'] },
    { label: 'Food & care', keys: ['meal', 'medication'] },
    { label: 'More', keys: ['other'] },
  ];

  it('renders ten tiles in seven groups, exactly as drawn (cat)', () => {
    expect(expandedPickerGroups('cat', EVENT_TYPES)).toEqual(W1_FRAME);
  });

  it('the dog grid at W1 is the same frame — no W1 leaf is species-conditional', () => {
    expect(expandedPickerGroups('dog', EVENT_TYPES)).toEqual(W1_FRAME);
  });

  it('a species outside dog/cat renders the all-species set (§3) — identical at W1', () => {
    expect(expandedPickerGroups('other', EVENT_TYPES)).toEqual(W1_FRAME);
    expect(expandedPickerGroups(null, EVENT_TYPES)).toEqual(W1_FRAME);
  });

  it('diarrhea is never a tile — it is the split Stool tile’s Loose segment', () => {
    const allKeys = expandedPickerGroups('cat', EVENT_TYPES).flatMap((g) => g.keys);
    expect(allKeys).not.toContain('diarrhea');
  });

  it('family order comes from EVENT_FAMILIES — symptoms lead, Other closes the grid alone', () => {
    const labels = EVENT_FAMILIES.map((f) => f.label);
    expect(labels[0]).toBe('Digestion');
    expect(labels[1]).toBe('Breathing');
    expect(labels[labels.length - 1]).toBe('More');
  });

  // The species MECHANISM, tested against hypothetical entries — every real W1
  // leaf is 'all', so the real map cannot exercise the filter (and a production
  // signature is not widened for the test; the entries param is the derivation's
  // real input, defaulted at the call sites).
  const HYPOTHETICAL = {
    cough: { family: 'respiratory', species: 'all' },
    urine_outside_box: { family: 'measurements', species: 'cat' },
    scooting: { family: 'skinCoat', species: 'dog' },
  } as const;

  it('a dog never sees a cat-only leaf, and vice versa', () => {
    const dog = expandedPickerGroups('dog', HYPOTHETICAL).flatMap((g) => g.keys);
    const cat = expandedPickerGroups('cat', HYPOTHETICAL).flatMap((g) => g.keys);
    expect(dog).toEqual(['cough', 'scooting']);
    expect(cat).toEqual(['cough', 'urine_outside_box']);
  });

  it('an unknown species renders only the all-species set', () => {
    expect(expandedPickerGroups('other', HYPOTHETICAL).flatMap((g) => g.keys)).toEqual(['cough']);
  });

  it('a family with no visible leaves renders no header (no empty groups)', () => {
    const labels = expandedPickerGroups('other', HYPOTHETICAL).map((g) => g.label);
    expect(labels).toEqual(['Breathing']);
  });
});

describe('§8 degradation contract — what a build that does NOT know a leaf renders', () => {
  // On THIS build cough/sneeze are fully known (rose, labeled). The contract
  // below is about the OTHER side of ungated reads: a FUTURE wave’s leaf
  // reaching this build (or, symmetrically, a cough row reaching a pre-W1
  // build). HR-9 verified the label sinks are safe app-wide; these assertions
  // keep the two real targets pinned.
  it('a known new symptom categorizes as symptom (rose) on the recap/day spine', () => {
    expect(eventTintCategory('cough')).toBe('symptom');
    expect(eventTintCategory('sneeze')).toBe('symptom');
  });

  it('an unknown future symptom de-symptomizes to neutral — the documented §8a cost, not a crash', () => {
    // W2’s leaf, unknown to this build: renders neutral-not-rose and drops out
    // of the symptom lane. Accepted BY DESIGN (reads are never flag-gated) — it
    // is why the §11 swap gates on every device carrying the audited build, and
    // why PR-3a ships client mirrors before the engine learns cough.
    expect(eventTintCategory('labored_breathing')).toBe('other');
  });

  it('an unknown type’s day row degrades to the generic noun, never a crash', () => {
    const row = {
      id: 'x1',
      pet_id: 'p1',
      event_type: 'labored_breathing',
      occurred_at: '2026-08-27T10:00:00.000Z',
      occurred_at_confidence: 'witnessed',
      occurred_at_earliest: null,
      occurred_at_latest: null,
      severity: null,
      notes: null,
      source: 'manual',
      deleted_at: null,
    } as unknown as TimelineRow;
    const display = describeDayEvent(row);
    expect(display.title).toBe('Event');
    expect(display.category).toBe('other');
  });
});

// The whole-source row's check_in decision, pinned to its one occurrence (CUL-1420): the
// engine names the look only to exclude it from EN-10's logging pull. A second occurrence (a
// look counted, gated or named) reds here and needs its own walk decision.
describe('the engine names the daily look only to exclude it (CUL-1420)', () => {
  it('exactly one occurrence under generate-signal/, and it is the logging pull’s exclusion', () => {
    const dir = join(ROOT, 'supabase/functions/generate-signal');
    const hits = readdirSync(dir)
      .filter((f) => /\.ts$/.test(f) && !/\.test\.ts$/.test(f))
      .flatMap((f) =>
        blankComments(readFileSync(join(dir, f), 'utf8'))
          .split('\n')
          .filter((line) => line.includes('check_in'))
          .map((line) => `${f}: ${line.trim()}`),
      );
    // EN-9 (PR-23, CUL-1417): a second logging pull (the care history behind the lookback) made
    // the exclusion a named constant, so the value still occurs exactly once…
    expect(hits).toEqual(["index.ts: const DAILY_LOOK_EVENT_TYPE = 'check_in'"]);
  });

  it('…and every use of that name is the logging pulls\u2019 exclusion, never a read of a look', () => {
    const src = blankComments(readFileSync(join(ROOT, 'supabase/functions/generate-signal/index.ts'), 'utf8'));
    const uses = src.split('\n').filter((line) => line.includes('DAILY_LOOK_EVENT_TYPE')).map((line) => line.trim());
    expect(uses[0]).toBe("const DAILY_LOOK_EVENT_TYPE = 'check_in'");
    expect(uses.slice(1)).toEqual([".neq('event_type', DAILY_LOOK_EVENT_TYPE)", ".neq('event_type', DAILY_LOOK_EVENT_TYPE)"]);
  });
});
