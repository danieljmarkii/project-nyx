// The self merge verdict (CUL-2874, Workflow v2 PR-08): may a green PR merge itself, a
// deploy included, or does it wait for the PM's typed word?
//
// THE RULING (PM, 2026-11-21, typed in session): "Let's go wide self merge w the
// opportunity to rollback." Every green change merges itself unless it touches a path on
// this deny list. The typed `merge` on every deploy (CUL-1654) was a wait, not a review:
// nobody reads the code by hand here. What is held is defined by fixed paths, categories
// and labels, never by the authoring session's own judgment of its risk; unsure counts as
// held; the approval is pinned to the head the check ran on. No size cap.
//
// WHAT IS HELD since A12 (PM, 2026-12-06, "go a, in place"; amended A19 and A20, CUL-2994).
// The kept list says which DECISIONS are the PM's; it no longer says which MERGES are. In the
// Correct the visit pilot the deny list held 28 of 28 PRs and the PM's typed merge protected
// nothing the plan and the reviewers had not decided. So:
//   KEPT, a hold whatever the reviews say (one is enough):
//   1. the gate's own files: hooks, settings, every workflow, the deploy scripts and the
//      deploy manifest, scripts/steward/ and scripts/kept/, jest and babel config, mocks,
//      and the files that say who may merge;
//   2. a migration or any SQL, unless the PM typed `apply <NNN>` for exactly that number
//      and the PR is that one migration (plus its session record): `apply` is the word;
//   5. CLAUDE.md, .claude/rules/ and .claude/agents/, every skill, the docs a reviewer or
//      rule names as the standard (CUL-3002), every guard but the budget and filing ones and a
//      new one (rule 12),
//      research briefs, a doc named for a clinical or privacy surface, code or data under
//      docs/, and supabase/ outside functions and migrations: what future clinical work is
//      held to, or what the list cannot place;
//   9. a deploy while the 1.2.0 checkpoint is on, or one the check cannot read.
//   LIFTED (A12): rule 3 (kept stakes by path), rule 4 for functions, rule 6 (product files
//   outside OPEN_PRODUCT), rule 7 (clinical words and imports on a changed line), rule 8
//   (labels, or labels not passed). A hit on one no longer holds by itself: it means the
//   landing opens only on rules 10 and 11, which a landing with no such hit never needs
//   (Team call on CUL-2994: what opens today stays open without a review line).
//   10. Held unless every review the plan names ended PASS, read only from fixed lines in
//       the PR body as GitHub holds it (CUL-3004; written by `/wrap --dispatched`):
//         Review: <agent> · PASS|FAIL|BROKEN · at <sha> · pass <n> of <m>
//       A review's decisive line is its highest pass, the loudest at a tie. Held: no plan or
//       no body read; a plan naming no review (A19); a named review with no line; a line
//       for any review ending FAIL or BROKEN; a line starting `Review:` that does not parse;
//       a sha that is not a commit on this branch; a file the PR changes that moved after
//       the sha and is not a test. A residual that can drop, soften or delay a warning is
//       never PASS (CLAUDE.md's two pass rule), so it is written FAIL.
//       THE SECOND LOOK (CUL-3385, 2026-12-24): one narrow exception to that FAIL, to the two
//       pass rule (2026-10-10) and to the "Keep" on the typed merge (2026-12-16). One fresh
//       reviewer reads only the fix and the cases that broke it, on a line of its own, so it
//       is never taken for a third full review:
//         Second look: <agent> · PASS|FAIL · fix <from>..<to> · main <sha> · quieter: none|<n> · louder: none|<n> · same: none|<n>
//       A PASS stands in for that agent's failed last line only when it is the last such line
//       in the body (THE ROUNDS, below); the agent's passes are used up (the last of them, the second or later);
//       <from> is the commit the failed pass read; between them the branch itself changed a
//       file that is no test and no session record (main's own edits, merged in, are no fix);
//       <to> is the very commit that merges; and nothing it leaves is quieter than main. It
//       answers for one agent: a second failed review, or another agent's PASS the fix moved
//       past, still holds, and that agent may read again.
//       NOTHING QUIETER (CUL-3706; PM, 2026-12-31, "Yes on all 4"). The look used to give one
//       count of harm left, main's own included, and any of it held: 13 of Record's 95 asks.
//       It now places each thing left against main: quieter, louder or the same, and what it
//       cannot place is quieter. Quieter is worse than main anywhere on the harm list (a
//       warning hidden, weaker or later; data lost; a wrong fact; a leak), so what is new and
//       harmful holds as it did. Louder and the same open. In exchange the commit is exact: a
//       test pushed after the look holds too. And "the same as main" is true of one main: a
//       fix that lands there after the look can leave this branch the quieter one, so with
//       anything louder or the same left, a product file main changed since <sha> holds
//       (adversarial pass 1). The older form does not parse, so it holds.
//       THE ROUNDS (CUL-3707; PM, 2026-12-31, "Yes on all 4"). A look that failed used to be
//       the PM's at once. Now the session fixes what it found and a fresh reviewer reads that,
//       up to twice more, so three looks at most (MAX_LOOKS), oldest first in the body. They
//       are one chain: the first starts at the commit the failed pass read, each later one
//       where the one before it ended, so a failed look taken out of the body breaks it. Every
//       link's fix changed a file that is no test, nor prose when the PR has product code; and
//       nothing a fix took out since a commit this reviewer failed, at a pass or a look, is back
//       at the end, one line of a file counting however its lines break, and main edited no such
//       file in between (reviewEvidence.ts, read loud: finer readings were got round in review;
//       since CUL-3716 in tokens as well as lines, codeTokens.ts, and the louder of the two stands). A comment is no fix, and
//       over a merge no file main edited too is one. Once product code lands on main after a
//       look that left anything louder or the same, that look's list is stale and the chain
//       holds, whatever the last one counts: no count says it is the same things. Only a look that failed earns another, all are at one agent's fix,
//       and the last alone decides. One that passed and went stale (main moved, a push) does not.
//       A last look that FAILS or leaves anything quieter, a broken chain, and a line that
//       does not parse hold every landing whose body was read, whatever the `Review:` lines
//       say or the paths are, and so does one that passed and no longer answers its FAIL. It
//       opens nothing on the KEPT list. The 34 fixes it was ruled on: dispatch-retro-2026-12 § 11.3.
//   11. Held when the diff touches a product file, or any file a lifted rule placed, that
//       the plan does not name. A file under the
//       body's `## Along the way`, or a test beside a named file in its folder, counts as
//       named only when rule 10 found nothing (every named review PASS at the head, or
//       tests only after it, or its FAIL answered by a second look).
//   12. A NEW GUARD (CUL-3709; PM, 2026-12-31, "Yes on all 4"). Every guard held whatever it
//       changed: 21 of Record's 118 merges touched one. Now one in guards/ is lifted, and answers
//       to rules 10 and 11 like product code, when both are true:
//       - it is new, or its comments alone changed (guardChange.ts). So a deleted guard, a case
//         removed, skipped, edited or added, a list longer or shorter, and a changed number always
//         hold, as do the guards over the gate, privacy, the database and money, and the helpers
//         guards share;
//       - a reader says so, on a line of its own for each guard, at the very commit that merges:
//           Guard: <file> · adversarial-reviewer · PASS|FAIL · at <sha> · main <sha> · passes now: none|<n> · planted: <n>, caught: <n>: <each thing planted>
//         `passes now` counts what main's guards caught at that main and no longer do. Held: no
//         line; any line for that guard that fails, or any other words that say it did; a line
//         that does not parse; fewer caught than planted; a main that has changed that guard, or a
//         helper, since.

// THE 1.2.0 CHECKPOINT (the amendment's fix 1). The check after a self merged deploy
// (CUL-2885) catches a function that stops answering, not one that answers wrongly, and
// until L2 to L4 on CUL-2859 are ruled there is no crash data and no kill switch. So once
// the first public build ships, a change that DEPLOYS is held until the PM reconfirms;
// a change that deploys nothing carries on. The release flips PUBLIC_BUILD_SHIPPED; the
// PM's reconfirmation sets DEPLOY_SELF_MERGE_RECONFIRMED. This file is a gate file, so
// both edits are themselves the PM's merge.
//
// Pure: no I/O. selfMerge-cli.ts reads the landing and calls it; merge-check.sh prints it.
//
// STATED BLIND SPOTS (C-38):
//   - `applied` is the session's statement that the PM typed `apply <NNN>` and that
//     `list_migrations` shows it applied; the check cannot read the database.
//   - The plan is prose. The gate reads it loud: every review it mentions, in plain words
//     too, is required; a sentence speaking of a review it cannot place holds, but for a
//     later comment's that the reviewers did not change, the plan naming them passed too
//     (CUL-3708; that they did not is the session's word); and a sentence with a negation or a read word names no file.
//   - A `Review:` line, like the plan, is the authoring session's own text: the gate checks
//     its form, that its sha is a commit on this branch, and that nothing but tests moved
//     after it, never that a reviewer wrote it. Which reviews a row needs is what its plan
//     names; a plan naming the wrong reviewer passes (PR-38's fork question is the stop).
//     A test changed after the review can loosen a pin; A20 counts it as reviewed.
//   - A `Second look:` line is the session's text too: that a fresh reviewer wrote it, what
//     it was handed (what earlier looks left included), that each thing left was placed right
//     against main, that a fix between two looks is more than a token one, and that what failed is not back in other words (the reader is given
//     every case; no text shows it: a word changed on the failed line itself, or its words in other punctuation (braces put
//     round it, a string cut in two with a plus); a check a fix added that other words took the place
//     of, or that went as the lines beside it grew by more than half its words (any word at all, for a check of one word), or
//     under half of one check, or one of two like checks as the other's own word changed; an order turned back where one of
//     the two lines stands more than once; a check moved below a line that does, or that its own fix
//     also changed; and a comment in a language codeTokens.ts has
//     no rule for, or after a stray quote or a string that runs over lines outside TypeScript, can count as code there,
//     where only the line reading may still tell), and that no look was
//     deleted with the next one's start rewritten are unread, and so is a `main` sha later than the one
//     the reviewer was given. A fix that landed on main outside the product folders is not seen
//     (a guard, a doc, a script, modules/, plugins/, patches/, a root file). On
//     open paths a body that was not read (no --pr, or GitHub would not give it) is not held
//     (selfMerge-cli.ts), a failed look in it included.
//   - The plan is the file the session passes (--plan), its copy of the plan comment on the
//     issue; the check cannot read Linear. A bare file name in a plan names the one changed
//     file carrying it, wherever it sits.
//   - A `Guard:` line is the session's text too: that a fresh reader wrote it, and that what it
//     says it planted was planted, are unread. What the script half misses is in guardChange.ts.
//   - Labels, clinical words and imports now only decide whether rules 10 and 11 apply;
//     NAME_STEMS still names a clinical or privacy doc for rule 5.
//   - PUBLIC_BUILD_SHIPPED is flipped by a person at release. A release that forgets the
//     flip leaves deploys self merging; CUL-2859's release checklist carries the line.

import { CLINICAL_WORDS, keptOf, NAME_STEMS } from '../kept/kept.ts';
import { gateReviews, isTest, outsidePlan, type Review, REVIEW_NAMES, unplacedReviews } from './planRead.ts';

// ---- the 1.2.0 checkpoint -----------------------------------------------------------
/** True from the day the first public (App Store) build ships. Flipped by the release. */
export const PUBLIC_BUILD_SHIPPED = false;
/** The PM's reconfirmation after that day: the date and the issue it was typed on. */
export const DEPLOY_SELF_MERGE_RECONFIRMED: { on: string; issue: string } | null = null;

export type Release = { shipped: boolean; reconfirmed: { on: string; issue: string } | null };
export const RELEASE: Release = { shipped: PUBLIC_BUILD_SHIPPED, reconfirmed: DEPLOY_SELF_MERGE_RECONFIRMED };

// ---- inputs and the answer ----------------------------------------------------------
export type SelfMergeInput = {
  files: string[]; // every file the landing changes against its base
  deploys: string[]; // the functions landing deploys (deploys.ts)
  openFunctions?: Record<string, string>; // OPEN_FUNCTIONS unless a test says otherwise
  deployUnread?: string; // why the check could not tell what deploys, or main's deploy record is off
  changedLines?: { file: string; line: string }[]; // the landing's added and removed lines
  labels: string[] | null; // the named issues' labels; null when the session passed none
  applied?: string | null; // the migration number the PM typed `apply` for
  release?: Release; // the checkpoint; RELEASE unless a test says otherwise
  plan?: string | null; // the row's plan comment (--plan); null or absent when not passed
  body?: string | null; // the PR body as GitHub holds it (--pr); null or absent when not read
  // Per sha a `Review:` line names: the files this PR changes that moved after that commit,
  // or why the commit could not be placed on this branch. selfMerge-cli.ts reads it from git.
  // The commit a `Second look:` ends at is placed the same way.
  afterReview?: Record<string, string[] | string>;
  head?: string; // the commit that merges, in full; a look answers a FAIL only at this one
  // Per main a look compared with: the product files main has changed since, or why it could
  // not be placed.
  mainSince?: Record<string, string[] | string>;
  // Per look (lookKey): the files its fix changed, or why the fix could not be placed.
  fixes?: Record<string, string[] | string>;
  // Per commit the looks' reviewer failed: the files where what a later fix took out is back at
  // the last look's end, or may be, or why that could not be read. Read for two looks or more.
  back?: Record<string, string[] | string>;
  // Per guard the landing changes: why it holds whatever a reader says, or null when it is new or
  // its comments alone changed (guardChange.ts). A guard with no entry was not read, so it holds.
  guards?: Record<string, string | null>;
  // Per main a `Guard:` line compared with: the files under guards/ main has changed since, or why
  // it could not be placed.
  guardsSince?: Record<string, string[] | string>;
};

// `reasons` hold. `lifted` are the A12-lifted hits that sent the landing to rules 10 and 11.
export type SelfMerge = { verdict: 'open' | 'held'; reasons: string[]; lifted: string[]; deploys: boolean };

// ---- 1. the gate's own files ----------------------------------------------------------
const GATE = /^patches\/|^\.maestro\/|^e2e\/|^scripts\/(dispatch|sweep|groom|ci)\/|^\.claude\/commands\/|^\.claude\/hooks\/|^(jest|babel|metro)[\w.-]*\.js$|(^|\/)__mocks__\/|^\.claude\/settings[^/]*\.json$|^\.github\/workflows\/|^\.githooks\/|^scripts\/deploy-edge\.sh$|^scripts\/edge-deploy\/|^scripts\/steward\/|^scripts\/kept\/|^\.claude\/skills\/steward\/|^\.claude\/commands\/(dispatch|wrap)\.md$|^jest\.config\.js$|^package(-lock)?\.json$|^tsconfig\.json$|^guards\/(mergeCheck|fixtureRoot|fixtureDiscipline)\b|^supabase\/functions\/deploy-manifest\.json$/;

// ---- 4. supabase/functions, function by function ------------------------------------
// Every function deployed today, and why it is held. A function or folder not listed is
// held as unknown, so a new function never opens by being new.
export const FUNCTIONS: Record<string, string> = {
  'analyze-stool': 'clinical (a per-incident AI read)',
  'analyze-vomit': 'clinical (a per-incident AI read)',
  'generate-signal': 'clinical (the detection engine)',
  'generate-report': 'clinical (the vet report)',
  ask: 'clinical (Ask, an LLM over the pet record)',
  'extract-medication-from-photo': 'clinical (medication extraction)',
  'extract-food-from-photo': 'privacy (an uploaded photo into the per-account food library)',
  'delete-account': 'privacy (account deletion)',
  'reap-report-drafts': 'privacy (deletion of report drafts)',
  'report-visit-link': 'privacy (a share link)',
  'sweep-orphaned-storage': 'privacy (Storage deletion)',
  _shared: 'clinical or privacy (the shared modules every function imports)',
  'deploy-manifest.json': 'the deploy path (the manifest of holds)',
};

// The functions whose deploy may merge itself when every file it touches is open. Empty:
// every function deployed today is clinical or privacy (FUNCTIONS above), so a merge that
// deploys anything holds until the PM opens a function here, which is a gate-file merge.
export const OPEN_FUNCTIONS: Record<string, string> = {};

// ---- 5. the rules and instruments future clinical and privacy work is held to ---------
// CLAUDE.md holds the safety invariants and who may merge; the rules files, the reviewers
// and the skills decide what a clinical or privacy change must pass. Every skill holds, so
// a new one never opens by being new. The docs are the ones a reviewer or a rule file names
// as the standard (CUL-3002, a sweep of what .claude/agents/ and .claude/rules/ cite):
// the personas define the reviewers' lenses, engineering-lessons carries each rule's story,
// the design principles hold Principle 3 (safety insights always lead), the chart standard
// covers the vet report's charts, the filter spec decides what a lens may hide, and the
// dated clinical ruling sheets and voice inventories (and the ruling pages' HTML sources)
// are the clinical rulings themselves. pm-feature-review judges a feature against its
// `docs/nyx-*-requirements.md`, so every one holds (adversarial pass 1; the filter spec
// among them). A22 (PM, 2026-12-06, CUL-3005) widens it to every doc CLAUDE.md's Read
// These table sends a session to before coding: every requirements spec, prefixed or not,
// every nyx spec, the brand direction and the strategy and research docs. REQUIREMENTS is
// read after the name stems, so a clinical spec keeps its sharper reason.
// Left open on purpose: open-questions, the secrets register and the runbooks (working
// state, not a standard a clinical change is judged against).
const GUARDIANS = /^CLAUDE\.md$|^\.claude\/(rules|agents)\/|^\.claude\/skills\/|^docs\/(personas|engineering-lessons|nyx-chart-standard)\.md$|^docs\/nyx-design-principles[^/]*\.md$|^docs\/clinical-[^/]*\.(md|html)$/;
const REQUIREMENTS = /^docs\/[^/]*-requirements[^/]*\.md$|^docs\/nyx-[^/]*spec[^/]*\.md$|^docs\/(culprit-icon-brand-direction|nyx-competitive-landscape-refresh-2026-06|nyx-research-v1_0)\.md$/;
// Guards are held, unsure counting as protected, but for the budget and filing guards,
// which read instruction text, not product code, and one rule 12 lifts.
const GUARD_HELD = 'a guard test';
const OPEN_GUARDS = new Set(['guards/claudeMdBudget.test.ts', 'guards/filingRule.test.ts', 'guards/styleLiteralBudget.test.ts']);

// ---- 6. product code: none opens ---------------------------------------------------------
// kept.ts calls an unplaced screen taste, which is the PM's call on a plan, not a reason
// a merge is safe: a Home screen can hold a withhold rule with no clinical word in it
// (adversarial pass 1). And kept.ts's UI mechanics list is no safe set either: the submit
// guard sits on the symptom and intake write path, the network check on sync and deletion,
// the snackbar store on every failed save (pass 2). So for the merge no product file opens
// until the PM names it here, each with the reason it is safe; a gate-file merge, like
// OPEN_FUNCTIONS. Unsure counts as held.
//
// THE RULING (PM, 2026-11-28, typed in the CUL-2911 session: list A, seven files), cut
// to one by the two adversarial passes the same day, erring loud pending the PM's re-ruling.
// From the 30-day replay: product files that blocked a merge with no revert or hotfix, no
// health text in any change or in the file, outside every Edge Function's import closure.
// A file's test opens with it. Still held on the open side: a changed line with a clinical
// word (rule 7), a changed import line (the import hold below), every other file in the PR.
// Held after the pass, each with the quiet change it found:
//   sheetMotion.ts: its crossfade is the failed-save snackbar's fade-in under Reduce Motion;
//   LayoutColumn.tsx: it hosts the log sheet, the failed report-keep notice and the
//     medication card, and wraps every root leaf route;
//   ColdStartSilhouette.tsx: it draws at zIndex 100 over Home and the snackbar;
//   app/onboarding/_layout.tsx: one redirect line skips the vet disclaimer or the paywall;
//   IdentityRow.tsx: it renders the pet's name on the Pet tab;
//   runRevealMotion.ts (pass 2): it owns the scroll Home and History hand it, so one line
//     can open Home below its warning card, and no held test pins Home's scroll.
// Held on purpose although they passed the brief's test: Snackbar (every failed save),
// Home's layout caps (Principle 3), the History filters and rows (they can hide a record),
// the tab layout (auth, AI consent, the sync banner) and any file with a clinical word.
export const PRODUCT = /^(app|components|constants|hooks|lib|store|supabase|widgets)\//;
export const OPEN_PRODUCT: Record<string, string> = {
  'lib/fabFootprint.ts': 'scroll insets for the log button; they reach paddingBottom only',
};
// An opened file that changes an import line holds: a new dependency can bring in behaviour
// (a store subscription, a hidden snackbar) that the ruling never saw and rule 7 cannot read.
// The words are read anywhere on the line (`;import x from …` after other code, a `require`
// split over lines). A name added inside a multi-line import has no keyword on its line, so
// a line that is only names, or only a string, or `} from '…'`, holds too, and so does any
// way round a static import (eval, globalThis, Function). Holding a plain line errs loud.
const IMPORT_LINE = /\bimport\b|\brequire\b|\bexport\b[^=]*\bfrom\b|\bfrom\s*['"`]|\beval\b|\bglobalThis\b|\bFunction\s*\(|^\s*(type\s+)?[\w$]+(\s+as\s+[\w$]+)?(\s*,\s*(type\s+)?[\w$]+(\s+as\s+[\w$]+)?)*\s*,?\s*(\/\/.*|\/\*.*)?$|^\s*\(?\s*['"`][^'"`]*['"`]\s*\)?\s*;?\s*$/;
// Every word of a path, the whole basename included (`index.intakeDecline.test.tsx` reads
// index · intake · decline · test).
const allWords = (f: string) =>
  f
    .replace(/\.(tsx?|jsx?|mjs|json|md|sh|py|sql|ya?ml|html|txt)$/, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
const stemHit = (f: string) => NAME_STEMS.find((n) => n.kept === 'stakes' && allWords(f).some((w) => n.stems.some((st) => w.startsWith(st))));

// ---- 7. labels ------------------------------------------------------------------------
const HELD_LABELS: Record<string, string> = {
  'gate:clinical': 'Gate: clinical',
  'gate:privacy': 'Gate: privacy',
  'area:privacy/rls': 'Area: Privacy/RLS',
  'area:correctness': 'Area: Correctness',
  liveharm: 'Live harm',
};
const labelKey = (l: string) => l.toLowerCase().replace(/[\s_-]+/g, '');

// Root files that are prose, not code: the fixtures' and the repo's own.
const ROOT_PROSE = /^[^/]+\.(md|txt)$/;
const MIGRATION = /^supabase\/migrations\/|\.sql$/;
const migrationNumber = (f: string) => (f.match(/^supabase\/migrations\/0*(\d+)_/) ?? [])[1] ?? null;

/** Why one file holds the merge, and whether A12 keeps it (rules 1, 2, 5) or lifted it
 *  (rules 3, 4, 6: it opens on rules 10 and 11); null when it is open. */
export function heldFile(f: string): { why: string; kept: boolean } | null {
  const kept = (why: string) => ({ why, kept: true });
  if (GATE.test(f)) return kept('the gate\'s own files');
  if (MIGRATION.test(f)) return kept('a migration (merges on the PM\'s `apply <NNN>`)');
  const fn = f.match(/^supabase\/functions\/([^/]+)/);
  if (fn) return { why: FUNCTIONS[fn[1]] ?? `an Edge Function the list does not name (${fn[1]})`, kept: false };
  if (f.startsWith('supabase/')) return kept('server configuration the list does not place (supabase/)');
  if (GUARDIANS.test(f)) return kept('a rule, reviewer or skill that clinical or privacy work is held to');
  if (f.startsWith('guards/')) return OPEN_GUARDS.has(f) ? null : kept(GUARD_HELD);
  if (f.startsWith('docs/research/')) return kept('a clinical research brief');
  // Docs that are not prose can be test fixtures (a vet report snapshot a test imports).
  if (/^docs\/.+\.(tsx?|jsx?|mjs|json|py|sh|sql)$/.test(f)) return kept('code or data under docs/ (a test can import it)');
  if (/^docs\/.+\.md$/.test(f) && !f.startsWith('docs/sessions/')) {
    const hit = stemHit(f.slice('docs/'.length));
    if (hit) return kept(`a spec or doc over a ${hit.why} (by name)`);
    if (REQUIREMENTS.test(f)) return kept('a rule, reviewer or skill that clinical or privacy work is held to');
  }
  if (ROOT_PROSE.test(f)) return null;
  const stakes = keptOf({ files: [f] }).reasons.filter((r) => r.startsWith('stakes: ')).map((r) => r.slice('stakes: '.length));
  if (stakes.length) return { why: stakes.join('; '), kept: false };
  if (PRODUCT.test(f) && !(f.replace(/\.test(\.\w+)$/, '$1') in OPEN_PRODUCT)) {
    const hit = stemHit(f);
    return { why: hit ? `${hit.why} (by its whole name)` : 'product code OPEN_PRODUCT does not name (a screen or a mechanic)', kept: false };
  }
  if (PRODUCT.test(f) || /^(scripts|docs|guards)\//.test(f)) return null;
  // Anything else nothing places (`assets/`, a JSON the app bundles; adversarial pass 2) is
  // uncertain, and uncertain needs its reviews.
  return { why: 'a path the list does not place (it may ship in the app)', kept: false };
}

/** Why one file holds the merge, kept or lifted, or null when it is open (the replay's view). */
export const fileHold = (f: string): string | null => heldFile(f)?.why ?? null;

// ---- 10. the fixed verdict line (CUL-3004) ---------------------------------------------------
export type ReviewLine = { review: Review; verdict: 'PASS' | 'FAIL' | 'BROKEN'; sha: string; pass: number; of: number };
const AGENTS = REVIEW_NAMES.map(([r]) => r).join('|');
const REVIEW_LINE = new RegExp(`^Review: (${AGENTS}) · (PASS|FAIL|BROKEN) · at ([0-9a-f]{7,40}) · pass ([1-9]\\d*) of ([1-9]\\d*)$`);
const LOUD = { PASS: 0, FAIL: 1, BROKEN: 2 };

/** Every `Review:` line in a body; `bad` is each line that opens with the word and does not
 *  parse (a list marker, bold, a quote, a code span or a pass past its count included). */
export function reviewLines(body: string): { lines: ReviewLine[]; bad: string[] } {
  const lines: ReviewLine[] = [];
  const bad: string[] = [];
  for (const raw of body.split('\n')) {
    const l = raw.replace(/\r$/, '').trimEnd();
    // Anywhere on the line: `1. Review:`, `_Review:_`, `Pass 2 Review:` (adversarial pass 2).
    // A verdict on a line that opens with the word counts too: `**Review**: FAIL`,
    // `Review (rls-privacy-reviewer): FAIL` (CUL-3385).
    if (!/review\s*:/i.test(l) && !(/^\W*review\b/i.test(l) && /\b(PASS|FAIL|BROKEN)\b/.test(l))) continue;
    const m = REVIEW_LINE.exec(l);
    if (!m || Number(m[4]) > Number(m[5])) bad.push(l.trim());
    else lines.push({ review: m[1] as Review, verdict: m[2] as ReviewLine['verdict'], sha: m[3], pass: Number(m[4]), of: Number(m[5]) });
  }
  return { lines, bad };
}

/** Each review's decisive line: its highest pass, the loudest verdict at a tie. */
export function decisive(lines: ReviewLine[]): Map<Review, ReviewLine> {
  const out = new Map<Review, ReviewLine>();
  for (const l of lines) {
    const prev = out.get(l.review);
    if (!prev || l.pass > prev.pass || (l.pass === prev.pass && LOUD[l.verdict] > LOUD[prev.verdict])) out.set(l.review, l);
  }
  return out;
}

// ---- 10b. the second look at a fix (CUL-3385) --------------------------------------------------
// What a look leaves, each thing placed against main. `quieter` holds the ones it could not place.
export type LookLine = { review: Review; verdict: 'PASS' | 'FAIL'; from: string; to: string; main: string; quieter: number; louder: number; same: number };
const LOOK_LINE = new RegExp(`^Second look: (${AGENTS}) · (PASS|FAIL) · fix ([0-9a-f]{7,40})\\.\\.([0-9a-f]{7,40}) · main ([0-9a-f]{7,40}) · quieter: (none|[1-9]\\d*) · louder: (none|[1-9]\\d*) · same: (none|[1-9]\\d*)$`);
const count = (n: string) => (n === 'none' ? 0 : Number(n));
export const lookKey = (l: { from: string; to: string }) => `${l.from}..${l.to}`;

// Any other line that names a second look is `bad`, prose included. Two reviews listed the
// forms a failed look can hide in beside one that passed (a bold line or a list item over its
// verdict, a table, a tag round one word) and each list missed some, so no form is listed:
// §7 says a look is told on its one line and nowhere else in the body. A file's name is no look.
const LOOK_WORDS = /(?<![a-z])(?:second|2nd)[\s-]+look(?![a-z])/i;
const unmarked = (l: string) => l.replace(/[\u200b-\u200d\u2060\ufeff\u00ad]/g, '').replace(/[\w./-]+\.(?:md|ts|html)\b/g, ' ').replace(/<[^>]*>|&nbsp;/g, ' ').replace(/[*_~`>]+/g, ' ');

/** Every line of a body that names a second look: the exact ones, and the rest as `bad`. */
export function lookLines(body: string): { lines: LookLine[]; bad: string[] } {
  const lines: LookLine[] = [];
  const bad: string[] = [];
  const all = body.split('\n').map((raw) => raw.replace(/\r$/, '').trimEnd());
  for (const [i, l] of all.entries()) {
    // Markdown joins two lines of a paragraph, so the words can sit one on each.
    const next = all[i + 1] ?? '';
    if (!LOOK_WORDS.test(unmarked(l)) && !LOOK_WORDS.test(unmarked(next)) && LOOK_WORDS.test(unmarked(`${l} ${next}`))) bad.push(`${l.trim()} ${next.trim()}`);
    if (!LOOK_WORDS.test(unmarked(l))) continue;
    const m = LOOK_LINE.exec(l);
    if (!m) bad.push(l.trim());
    else lines.push({ review: m[1] as Review, verdict: m[2] as LookLine['verdict'], from: m[3], to: m[4], main: m[5], quieter: count(m[6]), louder: count(m[7]), same: count(m[8]) });
  }
  return { lines, bad };
}

/** How many looks a change gets: the first, and two more rounds of fix and read (CUL-3707). */
export const MAX_LOOKS = 3;
const noFix = (f: string) => isTest(f) || f.startsWith('docs/sessions/');
const PROSE = /\.(md|txt)$/;
const lookFailed = (l: LookLine) => l.verdict !== 'PASS' || l.quieter > 0;
// Either may be the shorter spelling of one commit.
const sameSha = (a: string, b: string) => a.startsWith(b) || b.startsWith(a);

/** Why the last of these looks does not stand in for this failed last line, or null when it
 *  does. `looks` is a chain lookHolds found whole, so it is one agent's and ends in a PASS. */
function lookGap(looks: LookLine[], failed: ReviewLine, lines: ReviewLine[], input: SelfMergeInput): string | null {
  const look = looks[looks.length - 1];
  const own = lines.filter((x) => x.review === failed.review);
  if (own.filter((x) => x.pass === failed.pass).length > 1) return `${failed.review} has two lines for pass ${failed.pass}`;
  if (failed.pass < 2 || failed.pass !== failed.of) return `${failed.review} has a full pass left (pass ${failed.pass} of ${failed.of}), so that comes first`;
  if (!sameSha(looks[0].from, failed.sha)) return `its fix starts at ${looks[0].from}, and the failed pass read ${failed.sha}`;
  const read = input.afterReview?.[failed.sha];
  if (!Array.isArray(read)) return `the failed pass's commit ${failed.sha} ${read ?? 'was not read'}`;
  for (const [i, l] of looks.entries()) {
    const its = i ? `the fix look ${i + 1} read` : 'its fix';
    const fix = input.fixes?.[lookKey(l)];
    if (fix === undefined) return `${its} was not read`;
    if (typeof fix === 'string') return `${its} ${fix}`;
    if (fix.every(noFix)) return `${its} changes no ${i ? 'code' : 'file'} of this PR but tests and session records`;
    if (i && input.files.some((f) => PRODUCT.test(f)) && fix.every((f) => noFix(f) || PROSE.test(f))) return `${its} changes no code, only prose and tests`;
  }
  // A fix backed out later leaves the code that reader failed. One look alone reads as it always did.
  const readers = [...own.filter((x) => x.verdict !== 'PASS').map((x) => x.sha), ...looks.slice(0, -1).map((l) => l.to)];
  for (const sha of looks.length > 1 ? new Set(readers) : []) {
    const back = input.back?.[sha];
    if (!Array.isArray(back)) return `what is back from ${sha}, which failed, ${back ?? 'was not read'}`;
    const again = back.filter((f) => !noFix(f));
    if (again.length) return `${again.slice(0, 4).join(', ')} at ${look.to} has back what a fix took out since ${sha}, which failed, or main edited it in between`;
  }
  const after = input.afterReview?.[look.to];
  if (after === undefined) return `its last commit ${look.to} was not read`;
  if (typeof after === 'string') return `its last commit ${look.to} ${after}`;
  // The exact commit (CUL-3706): a test or a merge of main after the look is unread too.
  if (!input.head) return 'the commit that merges was not read';
  if (!input.head.startsWith(look.to)) return `it read ${look.to}, and ${input.head.slice(0, 9)} is what merges`;
  for (const [i, l] of looks.slice(0, -1).entries()) {
    const then = input.mainSince?.[l.main];
    if (l.louder + l.same && (!Array.isArray(then) || then.length)) return `look ${i + 1} left ${l.louder + l.same} louder or the same, and main ${Array.isArray(then) ? `has changed ${then.slice(0, 4).join(', ')}` : 'was not read'} since look ${i + 1}`;
  }
  const since = input.mainSince?.[look.main];
  if (since === undefined) return `the main it compared with, ${look.main}, was not read`;
  if (typeof since === 'string') return `the main it compared with, ${look.main}, ${since}`;
  // With nothing left there is nothing main could have fixed.
  return since.length && look.louder + look.same ? `it placed what is left against main at ${look.main}, and main has changed ${since.slice(0, 4).join(', ')}${since.length > 4 ? `, and ${since.length - 4} more` : ''} since` : null;
}

// ---- 12. a new guard, or one whose comments changed (CUL-3709) -----------------------------------
export type GuardLine = { file: string; verdict: 'PASS' | 'FAIL'; at: string; main: string; passes: number; planted: number; caught: number };
const GUARD_LINE = /^Guard: (guards\/[\w.-]+) · adversarial-reviewer · (PASS|FAIL) · at ([0-9a-f]{7,40}) · main ([0-9a-f]{7,40}) · passes now: (none|[1-9]\d*) · planted: ([1-9]\d*), caught: (\d+): (\S.*)$/;

// What was planted is a count, since no list of words tells "I did not plant anything" from a plant.
/** Every `Guard:` line of a body; `bad` is each that opens with the word, whatever marks it, or
 *  says what passes now, and does not parse. */
export function guardLines(body: string): { lines: GuardLine[]; bad: string[] } {
  const lines: GuardLine[] = [];
  const bad: string[] = [];
  for (const raw of body.split('\n')) {
    const l = raw.replace(/\r$/, '').trimEnd();
    const plain = unmarked(l);
    if (!/^\W*(?:\d+\W+)?guards?\s*[:·—–-]/i.test(plain) && !(/\bguards?\b/i.test(l) && /passes now/i.test(plain))) continue;
    const m = GUARD_LINE.exec(l);
    if (!m || /<(?:what|each)\b/.test(m[8]) || !/[a-z]{3}/i.test(m[8])) bad.push(l.trim());
    else lines.push({ file: m[1], verdict: m[2] as GuardLine['verdict'], at: m[3], main: m[4], passes: count(m[5]), planted: Number(m[6]), caught: Number(m[7]) });
  }
  return { lines, bad };
}

/** Why this guard holds, or null when it is new, or only its comments changed, and a reader passed it. */
function guardGap(f: string, input: SelfMergeInput): string | null {
  const change = input.guards?.[f];
  if (change === undefined) return 'what changed in it was not read';
  if (change !== null) return change;
  if (input.body === null || input.body === undefined) return 'the PR body was not read (--pr), so no `Guard:` line is';
  const { lines, bad } = guardLines(input.body);
  if (bad.length) return `a \`Guard:\` line the gate cannot read: "${bad[0].slice(0, 120)}"`;
  // A line for a guard nobody changed is a name misspelled, and may be the one that failed.
  const stray = lines.find((l) => !input.files.includes(l.file));
  if (stray) return `a \`Guard:\` line names ${stray.file}, which this does not change`;
  const own = lines.filter((l) => l.file === f);
  const name = f.slice('guards/'.length).split('.')[0];
  const told = input.body.split('\n').find((l) => (l.includes(name) || /\bguard read\b/i.test(l)) && /\bfail|\bbroken\b|\bnot pass\b/i.test(l) && !GUARD_LINE.test(l.trimEnd()));
  if (told) return `the body says it failed: "${told.trim().slice(0, 120)}"`;
  if (!own.length) return 'it is new, or its comments alone changed, and the body has no `Guard:` line for it';
  // Every line counts, so one that failed is never answered by another beside it.
  for (const l of own) {
    if (l.verdict !== 'PASS') return `its \`Guard:\` line ended ${l.verdict}`;
    if (l.passes) return `its \`Guard:\` line says ${l.passes} it caught on main pass now`;
    if (l.caught !== l.planted) return `its \`Guard:\` line caught ${l.caught} of the ${l.planted} planted`;
    if (!input.head) return 'the commit that merges was not read';
    if (!input.head.startsWith(l.at)) return `its \`Guard:\` line read ${l.at}, and ${input.head.slice(0, 9)} is what merges`;
    const since = input.guardsSince?.[l.main];
    if (!Array.isArray(since)) return `the main its \`Guard:\` line compared with, ${l.main}, ${since ?? 'was not read'}`;
    const moved = since.filter((x) => x === f || !isTest(x));
    if (moved.length) return `its \`Guard:\` line compared with main at ${l.main}, and main has changed ${moved.slice(0, 4).join(', ')} since`;
  }
  return null;
}

/** The body's `## Along the way` section, or '' when it has none. */
export function alongTheWay(body: string): string {
  const out: string[] = [];
  let on = false;
  for (const l of body.split('\n')) {
    if (/^#{1,6}\s/.test(l)) on = /^#{1,6}\s*Along the way\b/i.test(l);
    else if (on) out.push(l);
  }
  return out.join('\n');
}

/** What the looks hold on, for every landing: a last look that failed holds even where the
 *  paths alone would open. mergeAsk.ts reads `look 1 of 3` as a round the session still has, so
 *  it is said only where another look could answer: a whole chain, short of the last. */
function lookHolds(body: string): string[] {
  const { lines, bad } = lookLines(body);
  const out = bad.map((b) => `rule 10: a \`Second look:\` line the gate cannot read: "${b.slice(0, 120)}"`);
  if (lines.length > MAX_LOOKS) out.push(`rule 10: ${lines.length} second looks, and a change gets ${MAX_LOOKS}`);
  for (const [i, l] of lines.slice(1).entries()) {
    const prev = lines[i];
    if (l.review !== prev.review) out.push(`rule 10: second looks at the fixes of two reviews, ${prev.review} and ${l.review}`);
    if (!lookFailed(prev)) out.push(`rule 10: second look ${i + 2} follows one that passed, and only a failed one gets another`);
    if (!sameSha(l.from, prev.to)) out.push(`rule 10: second look ${i + 2} starts at ${l.from}, and the one before it ended at ${prev.to}`);
  }
  const l = lines[lines.length - 1];
  if (!l) return out;
  // A failed look counts only as part of a chain, and a chain answers a failed review: beside
  // a PASS, or no line at all, nothing would check where it starts or what it read.
  const last = decisive(reviewLines(body).lines).get(l.review);
  const whole = !out.length && last && last.verdict !== 'PASS' && sameSha(lines[0].from, last.sha) && reviewLines(body).lines.filter((x) => x.review === l.review && x.pass === last.pass).length === 1;
  const nth = whole ? ` (look ${lines.length} of ${MAX_LOOKS})` : '';
  if (l.verdict !== 'PASS') out.push(`rule 10: the second look at ${l.review}'s fix ended ${l.verdict}${nth}`);
  if (l.quieter) out.push(`rule 10: the second look at ${l.review}'s fix left ${l.quieter} quieter than main, or not placed${nth}`);
  if (lines.length > 1 && (!last || last.verdict === 'PASS')) out.push(`rule 10: a second look failed, and no failed review of ${l.review} stands for the next to answer`);
  return out;
}

/** Rules 10 and 11, for a landing a lifted rule sent here. */
function reviewHolds(input: SelfMergeInput, files: string[]): string[] {
  const plan = input.plan ?? null;
  const body = input.body ?? null;
  const out: string[] = [];
  if (plan === null) out.push('rule 10: no plan was passed (--plan), so the reviews and files the row names are unread');
  if (body === null) out.push('rule 10: the PR body was not read (--pr), so no `Review:` line is');
  const named = plan === null ? [] : gateReviews(plan);
  if (plan !== null && !named.length) out.push('rule 10: the plan names no review (A19: the plan names its reviews, or the PM merges)');
  for (const u of plan === null ? [] : unplacedReviews(plan)) out.push(`rule 10: the plan names a review the gate cannot place: "${u.slice(0, 120)}"`);
  const { lines, bad } = body === null ? { lines: [], bad: [] } : reviewLines(body);
  for (const b of bad) out.push(`rule 10: a \`Review:\` line the gate cannot read: "${b.slice(0, 120)}"`);
  const last = decisive(lines);
  // The second look answers a failed review only when nothing about it holds.
  const wrong = body === null ? [] : lookHolds(body);
  out.push(...wrong);
  const looks = body === null || wrong.length ? [] : lookLines(body).lines;
  // A review's lines agree on how many passes there were, and adversarial review stops at
  // two (CLAUDE.md): a third pass's PASS over a second's FAIL is past the cap (pass 1).
  for (const r of last.keys()) {
    const counts = new Set(lines.filter((x) => x.review === r).map((x) => x.of));
    if (counts.size > 1) out.push(`rule 10: review ${r}'s lines disagree on its number of passes (${[...counts].join(', ')})`);
    if (r === 'adversarial-reviewer' && Math.max(...counts) > 2) out.push('rule 10: adversarial-reviewer ran past the two pass cap');
  }
  for (const r of new Set<Review>([...named, ...last.keys()])) {
    const l = last.get(r);
    if (!l) {
      out.push(`rule 10: review ${r} is named in the plan and the body has no \`Review:\` line for it`);
      continue;
    }
    if (l.verdict !== 'PASS') {
      const gap = looks[0]?.review === r ? lookGap(looks, l, lines, input) : '';
      // null alone clears it: '' is no look at this review.
      if (gap !== null) out.push(`rule 10: review ${r} ended ${l.verdict} (pass ${l.pass} of ${l.of})${gap ? `; the second look does not answer it: ${gap}` : ''}`);
      continue;
    }
    const after = input.afterReview?.[l.sha];
    if (after === undefined) out.push(`rule 10: review ${r}'s commit ${l.sha} was not read`);
    else if (typeof after === 'string') out.push(`rule 10: review ${r}'s commit ${l.sha} ${after}`);
    else {
      const moved = after.filter((f) => !isTest(f));
      if (moved.length) out.push(`rule 10: review ${r} read ${l.sha}, and ${moved.slice(0, 4).join(', ')}${moved.length > 4 ? `, and ${moved.length - 4} more` : ''} changed after it`);
    }
  }
  // Rule 11. Along the way and co-located tests count only when every named review is PASS
  // at the head (A20); otherwise the PR is held anyway, and the plan alone names files.
  if (plan !== null) {
    const atHead = out.length === 0;
    // Every file a lifted rule placed, product or not (`index.ts`, `app.json`; pass 1).
    const product = files.filter((f) => PRODUCT.test(f) || heldFile(f)?.kept === false || heldFile(f)?.why === GUARD_HELD);
    let outside = outsidePlan(product, plan, atHead ? 'gate' : 'none', true);
    if (atHead && body !== null && outside.length) outside = outsidePlan(outside, alongTheWay(body), 'none', true);
    if (outside.length) out.push(`rule 11: outside the plan's files: ${outside.slice(0, 6).join(', ')}${outside.length > 6 ? `, and ${outside.length - 6} more` : ''}`);
  }
  return out;
}

export function selfMerge(input: SelfMergeInput): SelfMerge {
  const release = input.release ?? RELEASE;
  const files = input.files.map((f) => f.trim()).filter(Boolean);
  const reasons: string[] = [];
  const deploys = input.deploys.length > 0 || Boolean(input.deployUnread);

  if (!files.length) reasons.push('nothing to land was read (uncertain counts as held)');

  // `apply` is the merge word only for a PR that is that migration and nothing else.
  const migrations = files.filter((f) => MIGRATION.test(f));
  const rest = files.filter((f) => !MIGRATION.test(f) && !f.startsWith('docs/sessions/'));
  const numbers = new Set(migrations.map(migrationNumber));
  const applied = input.applied ? String(Number(input.applied)) : null;
  const applyCovers = applied !== null && migrations.length === 1 && rest.length === 0 && numbers.has(applied);
  if (input.applied && !applyCovers) {
    reasons.push(
      migrations.length === 0
        ? `--applied ${input.applied} names a migration this landing does not carry`
        : rest.length
          ? `\`apply ${input.applied}\` covers a migration PR alone, and this one also changes ${rest.slice(0, 3).join(', ')}${rest.length > 3 ? ', …' : ''}`
          : migrations.length > 1
            ? `\`apply ${input.applied}\` covers one migration, and this landing carries ${migrations.length}`
            : `\`apply ${input.applied}\` does not name this landing's migration (${[...numbers].join(', ')})`,
    );
  }

  const lifted: string[] = [];
  for (const f of files) {
    if (applyCovers && MIGRATION.test(f)) continue;
    const h = heldFile(f);
    if (h?.why === GUARD_HELD) {
      const gap = guardGap(f, input);
      if (gap === null) lifted.push(`${f}: a guard that is new, or changed in its comments alone, and its reader found nothing main caught passing now`);
      else reasons.push(`${f}: ${GUARD_HELD}: ${gap}`);
      continue;
    }
    if (h) (h.kept ? reasons : lifted).push(`${f}: ${h.why}`);
  }

  // Any changed line, quoted or not: JSX text and a template literal's middle line carry
  // no quote. Mostly it reaches the UI mechanics files, since other product code holds.
  const clinicalLines = (input.changedLines ?? []).filter((l) => PRODUCT.test(l.file) && CLINICAL_WORDS.test(l.line));
  const byFile = new Set(clinicalLines.map((l) => l.file));
  for (const f of byFile) lifted.push(`${f}: a changed line holds a clinical word (owner or vet facing health text)`);
  const importFiles = new Set((input.changedLines ?? []).filter((l) => l.file in OPEN_PRODUCT && IMPORT_LINE.test(l.line)).map((l) => l.file));
  for (const f of importFiles) lifted.push(`${f}: an opened file changes an import (a new dependency is not what the PM opened)`);

  if (input.labels === null) lifted.push('the named issues\' labels were not passed (--labels), so a clinical or Live harm label is unread');
  else {
    for (const l of input.labels) {
      const name = HELD_LABELS[labelKey(l)];
      if (name) lifted.push(`a named issue is labelled ${name}`);
    }
  }

  const open = input.openFunctions ?? OPEN_FUNCTIONS;
  for (const fn of input.deploys) {
    if (!(fn in open)) lifted.push(`deploys ${fn}: ${FUNCTIONS[fn] ?? 'a function the list does not name'}; a deploy merges itself only for a function OPEN_FUNCTIONS names`);
  }
  if (input.deployUnread) reasons.push(`what this merge deploys is unread or owed: ${input.deployUnread}`);
  if (deploys && release.shipped && !release.reconfirmed) {
    reasons.push('the 1.2.0 checkpoint: the first public build shipped, so a change that deploys waits for the PM to reconfirm self merge');
  }

  // A12: a lifted hit holds no longer by itself; it sends the landing to its reviews and plan.
  // First, since a long list is cut at its end.
  if (lifted.length) reasons.unshift(...reviewHolds(input, files));
  else if (input.body) {
    const wrong = lookHolds(input.body);
    const looks = lookLines(input.body).lines;
    const [look] = looks;
    // A look that passed still has to answer its FAIL here: a push after it is unread (pass 2).
    if (look && !wrong.length) {
      const { lines, bad } = reviewLines(input.body);
      // A FAIL it cannot read would leave an earlier PASS deciding.
      for (const b of bad) wrong.push(`rule 10: a \`Review:\` line the gate cannot read: "${b.slice(0, 120)}"`);
      const last = decisive(lines).get(look.review);
      const gap = !last ? `no \`Review:\` line of ${look.review} for it to answer` : last.verdict === 'PASS' ? null : lookGap(looks, last, lines, input);
      if (gap !== null) wrong.push(`rule 10: the second look at ${look.review}'s fix does not answer it: ${gap}`);
    }
    reasons.unshift(...wrong);
  }
  const unique = [...new Set(reasons)];
  return { verdict: unique.length ? 'held' : 'open', reasons: unique, lifted: [...new Set(lifted)], deploys };
}
