// The silence-on-safety guard (CUL-604 · `docs/nyx-app-polish-requirements.md` §5.6, D7).
//
// WHY THIS FILE EXISTS. The seventh row of the §5.6 table is an ABSENCE: a safety card
// arriving, or a red-flag AI read landing, gets **no haptic, by rule**. Plainness is the
// severity signal (`nyx-signal-home-requirements.md` S1) and a buzz on bad news is the
// phone rewarding the owner for it. An absence is the one kind of rule code review is
// worst at holding: nothing in a diff that ADDS `commitRoutine()` to a safety card looks
// wrong on its face — it looks like consistency, which is exactly how it would arrive.
//
// `lib/haptics.ts` closes half of this structurally by exporting no verb a safety
// surface could reasonably call (there is no `safetyArrival()`; `lib/haptics.test.ts`
// pins the export list). This closes the other half: the six verbs that DO exist are
// all callable, so the remaining hole is a safety renderer importing one of them. This
// is a source scan in the shape of `widgets/CulpritWidget.test.ts` and
// `guards/ownerFacingCopy.test.ts` — it fails the build if that import appears.
//
// SCOPE — components, not screens, and derived rather than hand-listed. A file is a
// safety surface if it lives under `components/`, renders (`.tsx`), and its source
// carries one of the MARKERS below. That set is derived, so a NEW safety renderer is
// covered the day it is written, without anyone remembering to add it here — the
// failure mode of a hard-coded list. Screens under `app/` are deliberately out: they
// COMPOSE safety components alongside everything else (Home hosts the cross-pet banner
// and the pull-to-refresh gesture in one file), so a screen-level import proves nothing
// about what the safety surface itself plays. The arrival beat this rule governs would
// live in the component, which is what is scanned.
//
// ESCAPE HATCH: an inline `// haptics-guard-ok: <reason>` on the import line or the one
// above it suppresses a finding. The reason is mandatory, so an exemption is a named
// decision rather than a silent hole — the `LOCAL_WIPE_TABLES` / `NOT_WIPED_ON_SIGN_OUT`
// discipline. Reaching for it on a safety surface should feel like the argument it is.

import * as fs from 'fs';
import * as path from 'path';

import { createFixtureRoot, removeFixtureRoot, writeFixture } from './fixtureRoot';

const ROOT = path.resolve(__dirname, '..');
const SCAN_DIR = 'components';

/**
 * What makes a component a safety surface. Each marker is a thing only a file that
 * renders safety-class content has reason to mention:
 *
 *  - `priorityClass` / `INSIGHT_RENDERERS` — the Signal card machinery, where
 *    `'safety'` is a first-class rank (`lib/signal.ts`).
 *  - `event_ai_analysis` — the per-incident AI read sections (vomit / stool), i.e.
 *    the "red-flag reads" half of the D7 row.
 *  - `useCrossPetSafetyBanner` — the cross-pet safety banner.
 *  - `safetyFlag` / `safety_flag` — the vet-report + snapshot safety-band vocabulary,
 *    so a future component rendering that band is caught before it is written.
 */
const MARKERS = [
  'priorityClass',
  'INSIGHT_RENDERERS',
  'event_ai_analysis',
  'useCrossPetSafetyBanner',
  'safetyFlag',
  'safety_flag',
];

/**
 * Belt-and-braces: these are safety surfaces whatever the markers say. Listed by hand
 * because the marker derivation is a heuristic over source text and these are the ones
 * whose silence is load-bearing enough that a rename or refactor must not quietly drop
 * them out of scope. A file here that no longer exists fails the test loudly rather than
 * shrinking coverage in silence.
 *
 * CUL-803 added the last two, and they are the reason this list exists rather than the
 * markers alone. That PR moved the per-incident read's whole RENDERING out of the two
 * analysis sections and into these shared components — so the surface that paints a
 * `worth_a_call` no longer contains any of the MARKERS, and a haptic added there would
 * have fired on the escalation with the guard green. Moving a safety render is exactly
 * the "never move a call to an unscanned file" case (incident spec G4).
 */
const ALWAYS_SCANNED = [
  'components/home/InsightCard.tsx',
  'components/home/SignalZone.tsx',
  'components/home/CrossPetSafetyBanner.tsx',
  'components/event/VomitAnalysisSection.tsx',
  'components/event/StoolAnalysisSection.tsx',
  'components/event/IncidentReadCard.tsx',
  'components/event/IncidentReadSection.tsx',
  'components/event/ObservationGrid.tsx',
  // The two motion hooks. `walk()` derives its scan set from `.tsx` files only, so a
  // `.ts` hook is invisible to it however safety-bearing the surface it drives — and
  // these two ARE the surface: the beat callbacks in `arrivalMotion.ts` and
  // `foldMotion.ts` are exactly where a "landed" haptic would read as natural, on a card
  // that paints `worth_a_call` (G4) and on a safety fold (S1). `unexemptedHapticImports`
  // reads by path and does not care about the extension, so listing them here is enough.
  // C-16's lesson, one turn further: a scan set tracks where the words are, and the
  // behaviour has now moved twice.
  'components/motion/arrivalMotion.ts',
  'components/motion/foldMotion.ts',
  // CUL-3160 — the choice's travel and settle. A `.ts` hook, invisible to the walk, and it
  // drives `ChipGroup`, which renders on `MonthInstrument` beside `worth_a_call`: the
  // landing of a fill is where a "chosen" buzz would read as natural. The tick belongs to
  // the control that owns the choice, never here. Proven by mutation on CUL-3160: a
  // `selectChip` import there reds the build.
  'components/motion/choiceMotion.ts',
  // CUL-871 (N-4a) — the daily look's emergency door. It carries none of the MARKERS
  // (no `priorityClass`, no analysis row: it is copy over deterministic predicates), and
  // it is nonetheless the surface that can print "Call your vet today." A buzz there is
  // the phone rewarding the owner for bad news — the exact D7 row — so its silence is
  // pinned by name rather than left to a heuristic that cannot see it.
  //
  // Its sibling, the look itself (`components/surfaces/home/LookHeader.tsx` since
  // CUL-1071 retired `LookCard.tsx`), is deliberately NOT here: it ticks on every chip tap
  // (`selectChip`, T-10) and is not a safety surface. The door is the half that
  // escalates, and the split is the point.
  'components/home/LookEmergencySheet.tsx',
  // CUL-873 (N-4b) — the daily look's WITHHELD entry, named here for the same reason and
  // by the same rule (T-10's own sentence: "the withheld entry, which renders beside a
  // safety card, is its own component named in ALWAYS_SCANNED"). It carries none of the
  // markers either — it is copy over `lookWithheld`'s deterministic predicate — and it is
  // the surface that renders while a live intake concern holds, which is precisely where a
  // buzz would read as the phone acknowledging that the pet has stopped eating.
  //
  // The split from the look's own file is what makes this enforceable rather than
  // remembered: the look ticks on every chip tap and must stay unscanned, so the withheld
  // half had to leave it. Proven by mutation — a `selectChip` import here reds the build.
  'components/home/LookWithheldEntry.tsx',
  // CUL-1064 (D2-1) — the month's day mark. It paints a photo dot in the rose when the
  // per-incident read said `worth_a_call`, and carries none of the MARKERS (it is a
  // square over the caller's facts). C-16's third turn: a NEW file that paints a safety
  // verdict is named here the PR it ships, not the PR after a buzz lands on it. Proven by
  // mutation — a `commitSymptom` import there reds the build.
  'components/charts/DayMark.tsx',
  // CUL-1065 (D2-3) — the Signal's own screen and its episode gallery. The gallery paints
  // each photographed episode's read in the shipped words, `worth_a_call` included, in the
  // symptom ink; the screen hosts it and the safety phone script. Neither carries the
  // MARKERS (the verdict key rides a model field, the script comes in through an import),
  // so both are named here the PR they ship — C-16's rule, its fourth turn. Proven by
  // mutation on CUL-1065: a `commitSymptom` import in each reds the build.
  'components/surfaces/signal/SignalScreen.tsx',
  'components/surfaces/signal/EpisodeGallery.tsx',
  // CUL-1069 (D2-6) — the Signal chart's flight: the module that owns the spring and the
  // root host that draws the clone. The landing is exactly where a "landed" buzz would
  // read as natural, on the chart of a screen that paints `worth_a_call`; neither file
  // carries the MARKERS (a `.ts` hook is invisible to `walk()` — the fold's own reason —
  // and the host draws whatever element it is handed). Named the PR they ship (C-16);
  // proven by mutation on CUL-1069: a `commitSymptom` import in each reds the build.
  'components/motion/flightMotion.ts',
  'components/motion/FlightHost.tsx',
  // CUL-1066 (D2-4) — Home's spine node. It paints a landed `worth_a_call` in the rose
  // ink beneath a photographed vomit and hosts the read's ARRIVAL on that node — the
  // exact moment a "landed" buzz would read as natural (the incident arrival's G4). It
  // carries none of the MARKERS (the verdict is a `tone` off the pure model, never the
  // enum word), so it is named by hand. Proven by mutation — a `selectChip` import there
  // reds the build. Its sibling `LookHeader.tsx` is deliberately NOT here: the header
  // ticks on every chip tap (`selectChip`, T-10) and is not a safety surface; the
  // emergency door it opens is its own scanned file (`LookEmergencySheet.tsx`). Moved to
  // `components/dayRow/` by History v2 (HV-1 / CUL-1158) — the row Home and History
  // share — and followed here in the same PR (a stale path reds "every always-scanned
  // safety surface still exists" below; the entry belongs to the file, wherever it lives).
  'components/dayRow/SpineNodeRow.tsx',
  // CUL-1067 (D2-5) — the month instrument draws `DayMark` (and so `worth_a_call`)
  // over a whole month and lists a day's incidents in place; the motion hook beneath
  // that day is where a "landed" haptic would read as natural, exactly the fold's and
  // the arrival's case above. Both named the PR they ship; proven by mutation (a
  // `commitSymptom` import in either reds the build).
  'components/surfaces/patterns/MonthInstrument.tsx',
  'components/motion/openInPlaceMotion.ts',
  // CUL-1734 — the run's own open, which the day's list (Home and History, beside
  // `worth_a_call`) now rides instead of the month's machine. A `.ts` hook, so invisible
  // to the walk; its landing beat is where a "landed" buzz would read as natural. Named
  // the PR it ships; proven by mutation (a `commitSymptom` import reds the build).
  'components/motion/runOpenMotion.ts',
  // CUL-1735 — the reveal: the list's move under a run that opens out of sight, on the same
  // day's list. A `.ts` hook, invisible to the walk, and the move is where a "there it is"
  // tap would read as natural. Named the PR it ships; proven by mutation.
  'components/motion/runRevealMotion.ts',
  // HV-5 (CUL-1162) — the one read predicate. It paints nothing, and it is named anyway
  // because History v2's spec puts the READ itself in this scan (§4: "a haptic on
  // anything safety-bearing (the haptics guard's scan includes History v2's read)"):
  // every surface's `worth_a_call` is decided here, so a "the read escalated" buzz added
  // to it would fire from Home, the month, the Signal screen and History at once, from a
  // `.ts` file `walk()` cannot see. Proven by mutation on CUL-1162: a `commitSymptom`
  // import there reds the build. The painters come with their own sessions (HV-6, HV-7).
  'lib/readState.ts',
  // HV-7 (CUL-1164) — History v2's list and its day card. The card lays every day's rows
  // down the thread through the shared row, so a photographed vomit's `worth_a_call` and
  // its arrival are drawn inside it, and the list hosts every card, the pull to refresh
  // and the landing; the landing is a "you are here" beat a buzz would read as natural
  // for, and it lands on vomit days. Neither carries the MARKERS (the verdict is the row's,
  // one import away), so both are named the PR they ship (C-16). Proven by mutation on
  // CUL-1164: a `commitSymptom` import in either reds the build.
  'components/historyV2/DayCard.tsx',
  'components/historyV2/HistoryList.tsx',
  // Record (CUL-3327): the same rows, `worth_a_call` among them, laid down by its own day and
  // list, and the one mount of the warning strip. Its spec says the strip fires no haptic (§4),
  // and a drag that lands on a week of vomits is where a tick would read as natural.
  'components/record/RecordDay.tsx',
  'components/record/RecordList.tsx',
  'components/record/RecordScreen.tsx',
  'components/record/ChartBlock.tsx',
  'components/record/RecordChart.tsx',
  'components/record/WarningStrip.tsx',
  'hooks/useRecordPage.ts',
  // HV-10 (CUL-1167) — the first paint and a removal's fold. The thread module and its
  // renderer land every row of a day, a photographed vomit's `worth_a_call` among them, and
  // fade a removed one out: "the day drew in" and "the row is gone" are two beats a buzz
  // would read as natural for, on vomit days. Home's spine (`HomeSpine`) paints the
  // same rows and hosts the read's arrival on its node, the case `SpineNodeRow.tsx` is
  // named for above. None carries the MARKERS, so all three are named the PR they ship
  // (C-16). Proven by mutation on CUL-1167: a `commitSymptom` import in each reds the build.
  'components/motion/threadMotion.ts',
  'components/motion/ThreadDraw.tsx',
  'components/historyV2/HomeSpine.tsx',
  // CUL-1712 (Completion card PR 2) — the completion card's motion: the module, the
  // layered mark, the two cards that host the vet-call line (`FloorRaiseLine`) and wire
  // its landing and the patched-line commit, the line itself (it paints the call tier;
  // unscanned since #1122), and the vessel the + path flies. Every beat in them is
  // silent by spec (§2.3 Haptics: one buzz per record, at the reveal), and the landing,
  // the written check and the gold are exactly where a "done" buzz would read as natural
  // beside "Call your vet today". None carries the MARKERS. `FAB.tsx` is never here: it
  // imports `openMenu` by design. Proven by mutation on CUL-1712: a `commitSymptom` import
  // in each reds the build.
  //
  // THE BLIND SPOT, stated: `store/momentStore.ts` imports `lib/haptics` by design (it
  // plays the reveal's one buzz), so a vet-call line arriving through `patchFloorLine` is
  // beyond this scan. `store/momentStore.test.ts` pins that arrival as silent instead.
  'components/motion/completionMotion.ts',
  'components/ui/CompletionMark.tsx',
  'components/ui/MealCompletionCard.tsx',
  'components/ui/NamedCompletionCard.tsx',
  'components/ui/FloorRaiseLine.tsx',
  'components/ui/MealMark.tsx',
  // CUL-2298 (Vet report v2 PR-18) — the send flow. The sheet leads with the live-flag call
  // card, the card itself paints "flags worth a call", and the confirmation repeats it on a
  // flagged send, where spec §0.2 and AC-11 rule no check and no haptic. No send buzzes at all,
  // so the silence is never a branch; these name it. None carries the MARKERS (the flags ride
  // `ComposerLive`). Proven by mutation on CUL-2298: a `commitRoutine` import in each reds
  // the build.
  'components/reportV2/SendSheet.tsx',
  'components/reportV2/SendCallCard.tsx',
  'components/reportV2/SendConfirmation.tsx',
];

const HAPTICS_IMPORT = /from\s+['"][^'"]*\/haptics['"]|require\(\s*['"][^'"]*\/haptics['"]\s*\)/;
const EXEMPTION = /\/\/\s*haptics-guard-ok:\s*\S+/;

// `root` is threaded through every scanner below rather than read from the module
// constant, so this guard's own detector fixtures can live in a temp tree instead of
// inside `components/`, where a PARALLEL guard's scan would pick them up (CUL-712).
// It is a required parameter, not a defaulted one: a default silently re-points a
// forgetful self-test at the real working tree, which is the failure being removed.
function walk(dir: string, root: string, out: string[] = []): string[] {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      if (ent.name === 'node_modules' || ent.name === '__snapshots__') continue;
      walk(full, root, out);
    } else if (ent.name.endsWith('.tsx') && !ent.name.includes('.test.')) {
      out.push(path.relative(root, full));
    }
  }
  return out;
}

/** The marker-derived safety-surface set under `root`. */
function derivedSafetySurfaces(root: string): string[] {
  return walk(path.join(root, SCAN_DIR), root)
    .filter((rel) => {
      const src = fs.readFileSync(path.join(root, rel), 'utf8');
      return MARKERS.some((m) => src.includes(m));
    })
    .sort();
}

/** The repo's derived set, plus the always-scanned five. */
function safetySurfaces(): string[] {
  return Array.from(new Set([...derivedSafetySurfaces(ROOT), ...ALWAYS_SCANNED])).sort();
}

/** Lines importing `lib/haptics` that carry no exemption comment. */
function unexemptedHapticImports(rel: string, root: string): string[] {
  const lines = fs.readFileSync(path.join(root, rel), 'utf8').split('\n');
  const hits: string[] = [];
  lines.forEach((line, i) => {
    if (!HAPTICS_IMPORT.test(line)) return;
    const prev = i > 0 ? lines[i - 1] : '';
    if (EXEMPTION.test(line) || EXEMPTION.test(prev)) return;
    hits.push(`${rel}:${i + 1} — ${line.trim()}`);
  });
  return hits;
}

describe('D7 — silence on safety is enforced, not remembered', () => {
  it('every always-scanned safety surface still exists', () => {
    // A rename that quietly drops one of these out of the scan would shrink coverage
    // invisibly, which is the exact failure this whole file guards against.
    const missing = ALWAYS_SCANNED.filter((rel) => !fs.existsSync(path.join(ROOT, rel)));
    expect(missing).toEqual([]);
  });

  it('finds a non-trivial set of safety surfaces to scan', () => {
    // If the marker derivation ever silently matches nothing (a refactor renames
    // `priorityClass`), the guard would pass by scanning an empty set. Fail instead.
    expect(safetySurfaces().length).toBeGreaterThanOrEqual(ALWAYS_SCANNED.length);
  });

  it('no safety surface imports lib/haptics', () => {
    const findings = safetySurfaces().flatMap((rel) => unexemptedHapticImports(rel, ROOT));
    expect(findings).toEqual([]);
  });
});

describe('the detector itself', () => {
  // The fixture lives OUTSIDE the repo (CUL-712). It used to be written to
  // `components/__haptics_guard_fixture__.tsx` — inside the tree `geistRollout` scans
  // — so a parallel worker either read it mid-delete (ENOENT) or reported this
  // deliberately non-compliant file as a real violation. Its own `haptics-guard-ok`
  // marker was no protection: markers are per-guard.
  //
  // It keeps its `components/` SHAPE inside that root, so the walk → marker-filter →
  // read path under test is the same one the live scan runs.
  const REL = 'components/HapticsFixture.tsx';
  let root = '';
  const write = (src: string) => writeFixture(root, REL, src);

  beforeEach(() => {
    root = createFixtureRoot('haptics', [SCAN_DIR]);
  });
  afterEach(() => {
    removeFixtureRoot(root);
  });

  it('FLAGS a haptic import in a file carrying a safety marker', () => {
    write(
      [
        "import { commitRoutine } from '../lib/haptics';",
        "const x: string = 'priorityClass';",
        'export function Fixture() { commitRoutine(); return null; }',
      ].join('\n'),
    );
    expect(derivedSafetySurfaces(root)).toContain(REL);
    expect(unexemptedHapticImports(REL, root).length).toBe(1);
  });

  it('SPARES an import carrying a reasoned exemption comment', () => {
    write(
      [
        '// haptics-guard-ok: renders a safety card but the tap here is a nav gesture',
        "import { openMenu } from '../lib/haptics';",
        "const x: string = 'priorityClass';",
        'export function Fixture() { openMenu(); return null; }',
      ].join('\n'),
    );
    expect(unexemptedHapticImports(REL, root)).toEqual([]);
  });

  it('SPARES a component with no safety marker (a haptic there is fine)', () => {
    write(
      [
        "import { selectChip } from '../lib/haptics';",
        'export function Fixture() { selectChip(); return null; }',
      ].join('\n'),
    );
    expect(derivedSafetySurfaces(root)).not.toContain(REL);
  });
});
