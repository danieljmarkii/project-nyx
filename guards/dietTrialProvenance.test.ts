// A diet trial's WINDOW PROVENANCE is read by the vet report, and by nothing else.
//
// CUL-1041 (trial-window PR 4) · migration 068 · `docs/nyx-trial-extension-requirements.md` §5.1.
//
// WHY THIS FILE EXISTS. Migration 068 added three columns to `diet_trials` and, in the
// section it addressed to this PR, refused to settle their sensitivity by naming their
// types: "SENSITIVITY IS A QUESTION ABOUT MEANING, NOT TYPE … their whole purpose is to
// let a reader infer *the signs had not resolved at eight weeks*, which is a clinical
// inference about a specific animal." The repo already holds that test — the widget's
// App Group snapshot excludes `indication` on a MEANING basis, not a type one — and by
// it these columns rank HIGHER than the one already excluded: `indication` names what is
// SUSPECTED, while `target_duration_set_at` + `target_duration_days_initial` name what
// HAPPENED, a negative treatment-response finding. `target_duration_vet_directed`
// additionally carries a claim about a third party.
//
// The migration then asserted the containment as a fact about the tree — "nothing today
// can reach them (every server and client reader uses an explicit column list)" — and PR
// 4 shipped the first reader. A claim in a comment that the build does not check is a
// cheque the code does not cash (C-38, and 045's diagnosis before it), so this is the
// check. The line the repo holds is not "too sensitive to render": the vet report's whole
// purpose is disclosing this class of fact to this reader, and `indication` renders on
// that same page. The line is **for the report, and for nothing else.**
//
// THE EMPTY SET OUTSIDE THE REGISTRY IS THE ASSERTION (C-32). `ALLOWED` is an EXEMPTION,
// and every entry is earned with a written reason. A module that is not in it and names
// these columns reds this file and has to argue for itself, rather than walking a
// treatment-failure inference into the App Group, the `ask` LLM boundary or an export with
// nothing going red. Listing a file here to record that somebody thought about it is what
// this shape exists to stop.
//
// IT HAS ALREADY FIRED ONCE, WHICH IS WHY THIS PARAGRAPH IS WORDED AS IT IS. Written for
// PR 4, the registry named `generate-report` and nothing else, and the header said so —
// "the registry holds no consumer outside `generate-report`, and that zero is the rule".
// PR 2 (CUL-1039) then merged the write path and this file went red on
// `lib/dietTrialSetup.ts` and `lib/sync.ts`. Both are legitimate and both were verified
// before being admitted (the writer assigns `vet_directed` unconditionally from its own
// call's checkbox; the hydrate uses an explicit column list) — but the sentence about a
// permanent zero was a claim the code stopped cashing the moment the second handler
// landed, inside a guard whose whole subject is that class of claim. The rule was never
// "only the report"; it is "these modules, each for a stated reason, and no others".
//
// WHAT IT DOES NOT CLAIM, stated rather than implied, because an undocumented blind spot
// reads as coverage (C-38):
//
//   · It is a SOURCE SCAN over identifiers. It proves no module outside the registry
//     NAMES these columns; it cannot prove one does not receive their values through a
//     variable renamed on the way. Review's job, not a scan's.
//   · It says nothing about the RENDERED artifact's afterlife. `shareReportPdf` writes
//     the whole report to a file, and where that file lands is `lib/pdf.ts`'s business
//     and CUL-1045's — "report-only" is a claim about the surface, not the residue.
//   · It does not gate the report's own AUDIENCE. `ReportAudience` discriminates exactly
//     one thing today (look notes), and the window clause has no audience arm, so a
//     share link would disclose it. That is a live PM decision on the unshipped PR 6
//     (CUL-1046), not something a scan can settle.
//   · The columns REACH THE DEVICE as of PR 2 (CUL-1039), and that is a change from what
//     the CUL-1041 access-control pass recorded — it observed that `hydrateDietTrials` did
//     not select them, so they sat NULL on every device. `lib/sync.ts` now pulls them, by
//     an explicit column list, so an owner sees her own window change after a round trip.
//     What that costs is covered elsewhere, and is stated here rather than assumed: the
//     widget's App Group snapshot (`ACTIVE_DIET_TRIAL_QUERY`) still excludes all three —
//     re-verified when PR 2 merged, not inherited — and `diet_trials` is already in
//     `LOCAL_WIPE_TABLES`, so a sign-out takes them with the rest of the row.

import * as fs from 'fs';
import * as path from 'path';

import { blankComments } from './blankComments';

const ROOT = path.resolve(__dirname, '..');

/** The six spellings — snake as stored, camel as mapped. */
const PROVENANCE = [
  'target_duration_days_initial',
  'target_duration_set_at',
  'target_duration_vet_directed',
  'targetDurationDaysInitial',
  'targetDurationSetAt',
  'targetDurationVetDirected',
  // THE SEVENTH SPELLING, and the one the first six missed (CUL-1040, found by the
  // `rls-privacy-reviewer`). `changeTrialWindow`'s own parameter is `vetDirected`
  // (`lib/dietTrialSetup.ts:909`), so every caller that MINTS the attribution spells it
  // this way and none of them spell `targetDurationVetDirected`. Measured: PR 3's sheet
  // and its host both carried the claim about a third party — the most sensitive of the
  // three by this file's own header — with zero detector hits, and a `vetDirected`
  // handler planted in `lib/daySummary.ts` passed all six tests.
  //
  // It is the SHORT spelling because it is the one at the boundary. A column's
  // qualified name survives as far as the row mapper; past that, every module that
  // decides something with the value uses the field name, and this file is about
  // modules that decide.
  'vetDirected',
];

/**
 * THE REGISTRY IS AN EXEMPTION, AND EACH ENTRY IS EARNED (C-32).
 *
 * ⚠️ THE NOTE THAT STOOD HERE WAS FALSE, and it is worth keeping the correction beside it
 * rather than quietly deleting it, because of WHICH claim it got wrong. It said
 * `generate-report/render.ts` "names all three columns — in prose … so it never becomes an
 * entry". `render.ts` reads the value IN CODE — `const attribution = wc.vetDirected`
 * (`:3567`) — and that read is the single decision in this whole feature about whether the
 * report prints a claim about a third party. The file the registry singled out as a
 * mere mention was the most consequential reader in the set, and it escaped only because
 * the detector was blind to the spelling it uses. It is an entry now.
 *
 * The rule the note was reaching for still holds and is worth stating properly: comments
 * are blanked before the scan, so the registry means "modules that HANDLE these values",
 * never "files that mention them". What went wrong was the classification of one file, not
 * the rule.
 */
const ALLOWED: Record<string, string> = {
  'supabase/functions/generate-report/index.ts':
    'THE reader. Adds the three columns to the existing pet-scoped diet_trials select and maps them onto ReportDietTrialInput. The only place in the tree that asks the server for them.',
  'supabase/functions/generate-report/report.ts':
    'Transport only — three optional fields on ReportDietTrialInput, carrying the migration’s contract in their doc comment. Reads nothing and decides nothing.',
  'supabase/functions/generate-report/trial.ts':
    'The derivation. deriveWindowChange resolves the three columns into one TrialWindowChange, because placing the move on a trial day needs ctx.startDayIndex and the report’s zone.',
  'lib/localSchema.ts':
    'DECLARES the local mirror columns (migration 068’s "also owed"), so the PR 2 write path has somewhere to write. Declaration only — no read, no write.',
  'lib/dietTrialMirror.ts':
    'The local CREATE TABLE beside localSchema’s migration rows, same reason, plus the push mapper that carries an owner’s window change up to the server.',
  'lib/dietTrial.ts':
    'THE COVERAGE FREEZE (CUL-1038, PR 1b). Reads targetDurationDaysInitial for exactly ONE question — which window the printed coverage RATIO is measured over — through `trialCoverageWindowEndDayIndex`, so no owner action can move a claim about the record (TE-6, §5.4). It reads NEITHER of the other two: set_at is "did the window move", which this module never asks, and vet_directed is an attribution it must never see, because a claim about a third party has no business inside a denominator. The VERDICT deliberately does not read the column either — `leastReassuring` takes the harsher of the frozen reading and one over the live window, so freezing cannot become a way to exclude gaps. Nothing here renders; every string the owner or clinician sees is built a layer out.',
  'lib/dietTrialSetup.ts':
    'THE WRITER (CUL-1039, PR 2). changeTrialWindow stamps COALESCE(initial, target_duration_days) so the FIRST window survives every later move, writes set_at on every change because it is the predicate, and assigns vet_directed unconditionally from THAT call’s own checkbox — never leaving a prior true in place for a later owner-initiated move.',
  'lib/sync.ts':
    'hydrateDietTrials, which pulls the three columns down and mirrors them locally so an owner sees her own window change after a round trip. An explicit column list, never a select(*).',
  'scripts/report-preview/reads.ts':
    'THE REPORT’S OWN READ, restated so the real-record harness can refuse drift (CUL-2308). It holds generate-report’s diet_trials select string verbatim and builds nothing from it: the stand-in serves a dumped row only to a query whose select matches exactly, and the rows go to the unchanged generateReportForPet and nowhere else. The privacy-pinned export.sql is where the values are read; this file only names them.',
  'scripts/render-trial-report-sample.deno.ts':
    'A fixture generator for the vet-report-cold-read gate. Pure — no network, no Supabase, synthetic pets only; it renders the artifact the review reads.',
  'supabase/functions/generate-report/render.ts':
    'THE ATTRIBUTION DECISION. `const attribution = wc.vetDirected` (:3567) is the one place in the tree that decides whether the document prints a claim about a third party, and :3430 states the === true contract it rests on. Registered after the preamble\u2019s note misfiled it as a prose mention; it is the most consequential reader here, not the least.',
  'lib/dietTrialFacts.ts':
    'THE CLIENT READ (CUL-1040, PR 3). Adds set_at ALONE to TRIAL_FOR_CARD_SQL — never initial, never vet_directed, which the card has no use for — and maps it onto TrialCardTrial for the one line §4.3 owes. Contained by the three CLOSED widget interfaces plus this file\u2019s base scan, NOT by the publisher\u2019s discipline (the corrected argument); the cost of the placement is that DaySummaryPetInput.trial can hold the field, which the projection test below pins.',
  'lib/dietTrialCard.ts':
    'The pure resolver, which reads set_at for ONE purpose: withWindowMovedLine appends a `forward` line for the rest of the local day the window moved. It renders the CURRENT end date, which windowLineFor already shows on every branch the line can fire on — not the original window, not the delta, not the attribution. It DOES disclose one bit: that the window moved today. That is the protected inference in its weakest form (same-day, the owner\u2019s own action, her own device, a one-day TTL) and the entry concedes it rather than claiming zero.',
  'lib/trialWindowSheet.ts':
    'Builds that line (windowMovedTodayLine) and nothing else from these columns. Takes the value as a parameter rather than reading a row, so it has no path to one; it lives beside the sheet\u2019s own rules because the copy is the sheet\u2019s copy.',
  'components/profile/TrialWindowPanel.tsx':
    'WHERE THE ATTRIBUTION IS MINTED (CUL-1040 §4.2, D4a). The vet switch is the origin of target_duration_vet_directed: unchecked by default, never required, and reset by the panel UNMOUNTING between steps, so a stale true cannot attribute to a vet a window the vet never named. It holds the boolean and hands it to the host; it reads no row and renders no attribution back.',
  'components/profile/TrialManageSheet.tsx':
    'The one Modal (C-14), which passes the panel\u2019s onSave straight through to the host and never inspects its payload. Registered because it names the field in that signature, not because it decides anything with it \u2014 and a registry entry describes what the file HANDLES, so a pass-through says so plainly.',
  'hooks/useTrialLifecycle.ts':
    'The lifecycle host that carries the minted boolean to the one write path (changeWindow \u2192 changeTrialWindow), passing false as false rather than folding it into null — the column keeps three states. It renders the value nowhere; the only thing it renders from these columns is the refusal sentence, phrased from structured fields. Moved here from the Pet tab by CUL-1299 (TS-3) so the trial screen can share it; `components/trial/TrialLifecycleSheets.tsx` hands the sheet\u2019s onSave to it without naming the field, and so is not an entry.',
  'app/vet-visits/after.tsx':
    'THE SECOND MINT (CUL-2758, vet-visits spec §4.4 R6). *Extend the trial* on the after-visit plan row passes vetDirected: true to extendTrial, the owner recording at a vet visit what the vet decided, and the panel says *recorded as the vet’s call* before the press. Only true or nothing: it never writes false, so it cannot assert a vet did NOT direct a change. It reads no row and renders no attribution; the refusal sentence is phrased from structured fields (windowRefusedLine). The milestone’s own extendTrial call passes nothing and stays null.',
  'lib/visitDaySave.ts':
    'THE SECOND MINT, ON THE ONE PAGE (CUL-2929, vet-visits spec §4.5 CV-11.4). The Today face’s Save applies an *Extended* chip by passing vetDirected: true to extendTrial, the same claim app/vet-visits/after.tsx makes and for the same reason: the owner is recording at a vet visit what the vet decided, and the panel said *recorded as the vet’s call* before the press. Only true or nothing, so it cannot assert a vet did NOT direct a change. It reads no row and renders no attribution; a refusal is handed back as the structured TrialWindowRefused for the host to phrase through windowRefusedLine.',
  'supabase/functions/generate-signal/index.ts':
    'EN-9\'S ANSWER BOUND (CUL-1417, PR-23; care-state spec §3.2). readCareRecord reads target_duration_days_initial, ALONE of the three, and only for a trial an owner\'s "the vet started this trial for it" answer names, behind engines_v3_en9. It decides one thing: the answer stops counting at the end of the trial\'s INITIAL target, so an extension re-asks instead of silently extending a "with your vet". It is mapped onto the pure step\'s scope (careState.ts `initialTargetDays`) and never cached, rendered, phrased or handed to a model; the CareStateFact the Signal caches carries no trial field. Never set_at, never vet_directed.',
};

/** Every non-test source in the tree, derived from the REPOSITORY rather than from a list
 *  in this file — a floor that iterates its own constant is green when a directory is
 *  dropped from it (C-38, measured on `guards/visitReaders.test.ts`). */
function sources(): string[] {
  const out: string[] = [];
  const skip = new Set(['node_modules', '.git', '.expo', 'ios', 'android', 'coverage', 'dist']);
  const walk = (dir: string): void => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.name.startsWith('.') || skip.has(e.name)) continue;
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) walk(abs);
      else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) out.push(abs);
    }
  };
  walk(ROOT);
  return out.map((f) => path.relative(ROOT, f)).sort();
}

const code = (rel: string): string => blankComments(fs.readFileSync(path.join(ROOT, rel), 'utf8'));

describe('CUL-1041 — the window-provenance columns are the vet report’s, and nobody else’s', () => {
  it('names a non-vacuous set of sources, including the ones it is about', () => {
    // The floor, derived from the repository. Without it every assertion below is a
    // statement about an empty list, and eight green tests measure nothing (C-36).
    const files = sources();
    expect(files.length).toBeGreaterThan(300);
    for (const rel of Object.keys(ALLOWED)) {
      expect(files).toContain(rel);
    }
    // And the scan can actually see the identifiers it is keyed on — a detector that
    // matches nothing anywhere is indistinguishable from a rule nobody has broken.
    const hits = files.filter((rel) => PROVENANCE.some((c) => code(rel).includes(c)));
    expect(hits.length).toBeGreaterThan(0);
  });

  it('is handled by the registered modules and no others', () => {
    const unregistered = sources()
      .filter((rel) => !(rel in ALLOWED))
      .filter((rel) => PROVENANCE.some((c) => code(rel).includes(c)));

    expect(unregistered).toEqual([]);
  });

  it('every registry entry still handles them — an entry is not a parking space', () => {
    // The mirror of the rule above, and the half `guards/symptomLists.test.ts` learned by
    // getting it wrong (C-32): a registry that is never checked back against reality
    // accumulates entries for files that stopped being readers, and each dead entry is a
    // pre-authorised hole for whatever is written there next.
    for (const [rel, why] of Object.entries(ALLOWED)) {
      expect(PROVENANCE.some((c) => code(rel).includes(c))).toBe(true);
      expect(why.length).toBeGreaterThan(40);
    }
  });

  it('the client read does NOT carry them across the App Group boundary (CUL-1040)', () => {
    // THE CLAIM THE THREE CLIENT ENTRIES REST ON, as a test rather than a sentence —
    // which is this file's own subject (C-38).
    //
    // `lib/dietTrialFacts.ts` maps set_at inside `loadTrialPredicateFacts`, and that
    // function is ALSO `lib/widgetSnapshot.ts`'s entry point (`:543`) — the card's own
    // `loadDietTrialFacts` delegates to it (`:431`), so there is one mapping, not two.
    // What keeps the value off the widget is that the publisher takes only the COVERAGE
    // NUMBERS out of the result and discards `predicate.trial` wholesale. That is
    // containment by the consumer's discipline, so it is pinned here: the publisher may
    // read `predicate.facts.*` and nothing else.
    //
    // The widget's own trial row comes from `ACTIVE_DIET_TRIAL_QUERY`, asserted separately
    // below, and this is the second of the two doors.
    const pub = code('lib/widgetSnapshot.ts');
    const reads = [...pub.matchAll(/predicate\??\.([A-Za-z_]+)/g)].map((m) => m[1]);
    // Non-vacuity first: if the publisher stopped naming `predicate` at all, an empty
    // set would satisfy every assertion below for free (C-36).
    expect(reads.length).toBeGreaterThan(0);
    expect(new Set(reads)).toEqual(new Set(['facts']));

    // And the widget's own query still spells its columns without these three — re-verified
    // here rather than inherited from the PR 2 pass that last checked it.
    const widgetQuery = code('lib/dietTrialMirror.ts');
    const m = /ACTIVE_DIET_TRIAL_QUERY\s*=\s*`([^`]*)`/.exec(widgetQuery);
    expect(m).not.toBeNull();
    for (const col of PROVENANCE) {
      expect((m as RegExpExecArray)[1]).not.toContain(col);
    }
  });

  it('only the two in-app hosts of the card model NAME its lines — the Pet-tab card and the trial screen (CUL-1040, CUL-1300)', () => {
    // `withWindowMovedLine` appends to the SHARED `TrialCardModel.lines`, and a line
    // appended to a shared model travels wherever the model travels. Six modules import
    // `lib/dietTrialCard.ts`; only the card component reads the lines, and the rest take
    // named helpers or types. If a second reader appears — `lib/daySummary.ts` is the one
    // that would matter, because the notification spec's D3 forbids a body that asserts
    // record contents — this reds and that reader has to say what it does about the line.
    //
    // ⚠️ THE NAME IS DELIBERATELY NARROWER THAN THE ONE THIS TEST SHIPPED WITH. It said
    // "the rendered line reaches exactly ONE surface", which it does not prove: it proves
    // that one importer NAMES the lines. A module that serialises the whole model —
    // `JSON.stringify(trialCard)` — ships the line without ever naming it, and no such
    // sink exists in the tree today (checked: the only boundary-crossing stringifies are
    // the widget's closed-type snapshot, the widget capture POST's own record type, the
    // notification title+body, and the vet-visit questions), which makes this a
    // FUTURE-leak gap rather than a shipped one. Stated because an undocumented blind
    // spot reads as coverage (C-38), which is this file's own subject.
    //
    // MATCHES DESTRUCTURING AS WELL AS THE DOT. The first cut was `/\.lines\b/` alone, and
    // `const { lines } = m` walked straight past it — a byte-equivalent leak, in the very
    // file this comment names, measured green.
    const READS_LINES = /\.lines\b|\{[^}]*\blines\b[^}]*\}\s*=/;
    const importsCard = (src: string): boolean => /from\s+['"][^'"]*dietTrialCard['"]/.test(src);
    const readers = sources().filter((rel) => {
      const src = code(rel);
      return importsCard(src) && READS_LINES.test(src);
    });
    // TS-4 (CUL-1300): the trial's own screen is the card's successor surface (spec S2:
    // "one resolver, a new layout"). Its model reads the lines to place them, verbatim, in
    // the app, next to the same pet's trial; the window-moved line travelling there is the
    // point, not a leak. It crosses no process boundary and feeds no notification.
    expect(readers).toEqual(['components/profile/DietTrialCard.tsx', 'lib/trialScreenModel.ts']);
    // Non-vacuity: the importer set is real and larger than the reader set, so the
    // filter above is discriminating rather than matching nothing.
    const importers = sources().filter((rel) => importsCard(code(rel)));
    expect(importers.length).toBeGreaterThan(readers.length);
  });

  it('no REMOTE diet_trials read sweeps them up with select(*)', () => {
    // The other direction, and the one the migration's own claim rested on: a projection
    // that does not spell its columns does not have to name these to receive them. Keyed
    // on the supabase-js chain, so the LOCAL `SELECT * FROM diet_trials WHERE synced = 0`
    // in the mirror's push path is out of scope BY SHAPE — this detector is about remote
    // reads, and that statement is a local one.
    //
    // ⚠️ THE REASON THAT STOOD HERE WAS FALSE, and falsified by this file's own header
    // thirty lines up. It said the local `SELECT *` was safe because it "reads a SQLite
    // table whose provenance columns are never hydrated" — true when PR 4 wrote it, and
    // untrue since PR 2: `lib/sync.ts`'s hydrate pulls all three down by an explicit
    // column list, so that statement DOES sweep them up now. The behaviour is intended
    // and registered (`lib/dietTrialMirror.ts`'s push mapper is what carries an owner's
    // window change up to the server); it was only the stated justification that went
    // stale. Kept beside the correction rather than replaced, because a guard whose
    // subject is exactly this class of claim is the last place to quietly fix one.
    const offenders: string[] = [];
    for (const rel of sources()) {
      const src = code(rel);
      const re = /\.from\(\s*['"`]diet_trials['"`]\s*\)/g;
      for (let m = re.exec(src); m !== null; m = re.exec(src)) {
        const next = src.indexOf('.from(', m.index + 1);
        const chain = src.slice(m.index, next === -1 ? src.length : next);
        if (/\.select\(\s*['"`]\s*\*\s*['"`]/.test(chain)) offenders.push(rel);
      }
    }
    expect(offenders).toEqual([]);
  });
});
