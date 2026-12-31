// Proves the self merge deny list (CUL-2874) by breaking the source it guards (C-18: a
// guard is proven by mutation, not by reading the test). Each mutant replaces ONE exact
// string, runs the verdict's suite and merge-check's self merge cases, expects them RED,
// and restores the file whatever happens. Both directions: a mutant that opens what must
// hold (a clinical path, a label, an unapplied migration, the 1.2.0 pause), and one that
// holds what must open (a deploying copy change on open paths).
//
//   node --experimental-strip-types scripts/steward/selfMerge-mutants.ts
//
// Exit 0 when every mutant is killed; 1 when one survives or an anchor no longer matches
// exactly once (fix the mutant, never skip it).

import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
type Mutant = { check: string; file: string; from: string; to: string };

const S = 'scripts/steward/selfMerge.ts';
const MC = 'scripts/steward/merge-check.sh';
const CLI = 'scripts/steward/selfMerge-cli.ts';
const EV = 'scripts/steward/reviewEvidence.ts';

const MUTANTS: Mutant[] = [
  // Opens what must hold.
  { check: 'a kept stakes path needs its reviews (the kept list read)', file: S, from: "if (stakes.length) return { why: stakes.join('; '), kept: false };", to: '' },
  { check: 'every Edge Function needs its reviews', file: S, from: 'if (fn) return { why: FUNCTIONS[fn[1]]', to: 'if (fn) return null; if (fn) return { why: FUNCTIONS[fn[1]]' },
  { check: 'a changed clinical line holds, quoted or not', file: S, from: 'PRODUCT.test(l.file) && CLINICAL_WORDS.test(l.line)', to: "PRODUCT.test(l.file) && /['\"`]/.test(l.line) && CLINICAL_WORDS.test(l.line)" },
  { check: 'product code no stem names needs its reviews (a screen is not taste here)', file: S, from: "return { why: hit ? `${hit.why} (by its whole name)` : 'product code OPEN_PRODUCT", to: "return hit ? { why: hit.why, kept: false } : null; ({ why: 'product code OPEN_PRODUCT" },
  { check: 'no product file opens (the UI mechanics list included)', file: S, from: "&& !(f.replace(/\\.test(\\.\\w+)$/, '$1') in OPEN_PRODUCT)) {", to: '&& false) {' },
  { check: 'patches, flows, commands and the planning scripts hold', file: S, from: 'const GATE = /^patches\\/|^\\.maestro\\/|^e2e\\/|^scripts\\/(dispatch|sweep|groom|ci)\\/|^\\.claude\\/commands\\/|', to: 'const GATE = /' },
  { check: 'code and data under docs/ hold', file: S, from: "if (/^docs\\/.+\\.(tsx?|jsx?|mjs|json|py|sh|sql)$/.test(f)) return", to: 'if (false) return' },
  { check: 'guards hold', file: S, from: "return OPEN_GUARDS.has(f) ? null : kept('a guard", to: "return null; kept('a guard" },
  { check: 'CLAUDE.md, the rules and the reviewers hold', file: S, from: "const GUARDIANS = /^CLAUDE\\.md$|^\\.claude\\/(rules|agents)\\/|", to: 'const GUARDIANS = /' },
  // CUL-3002: each standard the sweep added, one mutant per alternation.
  { check: 'every skill holds (learning included)', file: S, from: '|^\\.claude\\/skills\\/|', to: '|^\\.claude\\/skills\\/(clinical-guardrails|supabase-sync|nyx-voice|backlog-groomer)\\/|' },
  { check: 'the personas hold', file: S, from: '^docs\\/(personas|engineering-lessons|', to: '^docs\\/(engineering-lessons|' },
  { check: 'engineering-lessons holds by rule 5', file: S, from: '(personas|engineering-lessons|nyx-chart-standard)', to: '(personas|nyx-chart-standard)' },
  { check: 'the chart standard holds', file: S, from: '|engineering-lessons|nyx-chart-standard)', to: '|engineering-lessons)' },
  { check: 'the design principles hold, any version', file: S, from: '|^docs\\/nyx-design-principles[^/]*\\.md$|', to: '|' },
  { check: 'the dated clinical rulings hold', file: S, from: '|^docs\\/clinical-[^/]*\\.(md|html)$/;', to: '/;' },
  { check: 'a ruling page source holds', file: S, from: '\\.(md|html)$/;', to: '\\.md$/;' },
  { check: 'every nyx requirements spec holds', file: S, from: "if (REQUIREMENTS.test(f)) return", to: 'if (false) return' },
  // A22 (CUL-3005): the Read These table, one mutant per alternation and per named doc.
  { check: 'a requirements spec without the nyx prefix holds', file: S, from: 'const REQUIREMENTS = /^docs\\/[^/]*-requirements', to: 'const REQUIREMENTS = /^docs\\/nyx-[^/]*-requirements' },
  { check: 'every nyx spec holds', file: S, from: '|^docs\\/nyx-[^/]*spec[^/]*\\.md$|', to: '|' },
  { check: 'the brand direction holds', file: S, from: '(culprit-icon-brand-direction|', to: '(' },
  { check: 'the strategy doc holds', file: S, from: '|nyx-competitive-landscape-refresh-2026-06|', to: '|' },
  { check: 'the frozen research brief holds', file: S, from: '|nyx-research-v1_0)', to: ')' },
  { check: 'a clinical spec holds', file: S, from: 'if (hit) return kept(`a spec or doc over', to: 'if (false) return kept(`a spec or doc over' },
  { check: 'a label is read however spelled', file: S, from: ".replace(/[\\s_-]+/g, '')", to: ".replace(/\\s+/g, '')" },
  { check: 'a deploy needs its reviews unless its function is opened', file: S, from: 'if (!(fn in open)) lifted.push(', to: 'if (false) lifted.push(' },
  { check: 'a held label needs its reviews', file: S, from: 'if (name) lifted.push(', to: 'if (false) lifted.push(' },
  { check: 'labels left out need the reviews', file: S, from: 'if (input.labels === null) lifted.push(', to: 'if (false) lifted.push(' },
  { check: "the gate's own files hold", file: S, from: "if (GATE.test(f)) return kept('the gate", to: "if (false) return kept('the gate" },
  { check: 'a deploy the check cannot read holds', file: S, from: 'if (input.deployUnread) reasons.push(', to: 'if (false) reasons.push(' },
  { check: 'the 1.2.0 pause holds a deploy', file: S, from: 'if (deploys && release.shipped && !release.reconfirmed) {', to: 'if (false) {' },
  { check: 'the pause waits for the reconfirmation', file: S, from: 'release.shipped && !release.reconfirmed', to: 'release.shipped && release.reconfirmed' },
  { check: 'the shipped constant says not yet', file: S, from: 'export const PUBLIC_BUILD_SHIPPED = false;', to: 'export const PUBLIC_BUILD_SHIPPED = true;' },
  { check: 'an unapplied migration holds', file: S, from: 'const applyCovers = applied !== null && migrations.length === 1', to: 'const applyCovers = migrations.length === 1' },
  { check: '`apply` covers one migration', file: S, from: 'migrations.length === 1 && rest.length === 0', to: 'migrations.length > 0 && rest.length === 0' },
  { check: '`apply` covers a migration PR alone', file: S, from: 'rest.length === 0 && numbers.has(applied)', to: 'numbers.has(applied)' },
  { check: '`apply` covers its own number only', file: S, from: '&& rest.length === 0 && numbers.has(applied);', to: '&& rest.length === 0;' },
  { check: 'nothing read never opens', file: S, from: "if (!files.length) reasons.push(", to: 'if (false) reasons.push(' },
  { check: 'merge-check: a held verdict moves the verdict', file: MC, from: '      fi\n      production=1\n    elif', to: '      fi\n      true\n    elif' },
  { check: 'merge-check: no typed merge is asked for a PR that lands something else', file: MC, from: "if grep -q '^  held .*; no typed merge clears it$' <<<\"$sm_out\"; then", to: 'if false; then' },
  { check: 'merge-check: every other held verdict still asks for it', file: MC, from: "if grep -q '^  held .*; no typed merge clears it$' <<<\"$sm_out\"; then", to: 'if true; then' },
  { check: 'merge-check: no answer is read through a pipe that can close early', file: MC, from: `if [ "$sm_rc" -gt 1 ] || { [ "$sm_says" != "self-merge: open" ] && [ "$sm_says" != "self-merge: held" ]; }; then`, to: `if [ "$sm_rc" -gt 1 ] || ! printf '%s\\n' "$sm_out" | head -1 | grep -qE '^self-merge: (open|held)$'; then` },
  { check: 'merge-check: an exit code alone is no verdict', file: MC, from: `|| { [ "$sm_says" != "self-merge: open" ] && [ "$sm_says" != "self-merge: held" ]; }; then`, to: '; then' },
  { check: 'merge-check: a path git quotes stops it', file: MC, from: `if grep -q '^"' <<<"$1"; then`, to: 'if false; then' },
  { check: 'merge-check: a verdict it cannot read holds', file: MC, from: '      sm_rc=1\n    fi', to: '      sm_rc=0\n    fi' },
  { check: 'an empty label list is no label list (`none` is the word for none)', file: CLI, from: "labelsRaw === undefined || labelsRaw.trim() === '' ? null", to: 'labelsRaw === undefined ? null' },
  // The ruled list (CUL-2911): nothing joins it unruled.
  { check: 'OPEN_PRODUCT opens nothing the PM did not rule (Snackbar added)', file: S, from: "  'lib/fabFootprint.ts': 'scroll insets", to: "  'components/ui/Snackbar.tsx': 'unruled',\n  'lib/fabFootprint.ts': 'scroll insets" },
  { check: 'an opened file holds when it changes an import', file: S, from: 'for (const f of importFiles) lifted.push(', to: 'for (const f of [] as string[]) lifted.push(' },
  { check: 'the import hold reads `import` and `require` anywhere on the line', file: S, from: 'IMPORT_LINE = /\\bimport\\b|\\brequire\\b|', to: 'IMPORT_LINE = /^\\s*import\\b|^\\s*const \\w+ = require\\(|' },
  { check: 'the import hold reads `export … from` and `from \'…\'`', file: S, from: '|\\bexport\\b[^=]*\\bfrom\\b|\\bfrom\\s*[\'"`]|', to: '|' },
  { check: 'the import hold reads eval, globalThis and Function', file: S, from: '|\\beval\\b|\\bglobalThis\\b|\\bFunction\\s*\\(|', to: '|' },
  { check: 'the import hold reads a line of names inside a multi-line import', file: S, from: '|^\\s*(type\\s+)?[\\w$]+(\\s+as\\s+[\\w$]+)?(\\s*,\\s*(type\\s+)?[\\w$]+(\\s+as\\s+[\\w$]+)?)*\\s*,?\\s*(\\/\\/.*|\\/\\*.*)?$|', to: '|' },
  { check: 'the import hold reads a lone string line (a split path)', file: S, from: '|^\\s*\\(?\\s*[\'"`][^\'"`]*[\'"`]\\s*\\)?\\s*;?\\s*$/;', to: '/;' },
  { check: 'an opened file still holds on a clinical changed line', file: S, from: 'const clinicalLines = (input.changedLines ?? []).filter((l) => PRODUCT.test(l.file) && ', to: 'const clinicalLines = (input.changedLines ?? []).filter((l) => !(l.file in OPEN_PRODUCT) && PRODUCT.test(l.file) && ' },
  // A12 (CUL-2994): every kept hold holds whatever the reviews say.
  { check: 'a kept file is kept, not sent to its reviews', file: S, from: 'const kept = (why: string) => ({ why, kept: true });', to: 'const kept = (why: string) => ({ why, kept: false });' },
  { check: 'a kept reason holds the merge', file: S, from: '(h.kept ? reasons : lifted).push(', to: 'lifted.push(' },
  { check: 'the deploy manifest is the gate\'s own file', file: S, from: '|^supabase\\/functions\\/deploy-manifest\\.json$/;', to: '/;' },
  { check: 'a migration is kept', file: S, from: 'if (MIGRATION.test(f)) return kept(', to: 'if (MIGRATION.test(f)) return ((w: string) => ({ why: w, kept: false }))(' },
  { check: 'supabase/ outside functions is kept', file: S, from: "if (f.startsWith('supabase/')) return kept(", to: "if (f.startsWith('supabase/')) return ((w: string) => ({ why: w, kept: false }))(" },
  { check: 'the rules, reviewers and skills are kept', file: S, from: 'if (GUARDIANS.test(f)) return kept(', to: 'if (GUARDIANS.test(f)) return ((w: string) => ({ why: w, kept: false }))(' },
  { check: 'a guard is kept', file: S, from: 'OPEN_GUARDS.has(f) ? null : kept(', to: 'OPEN_GUARDS.has(f) ? null : ((w: string) => ({ why: w, kept: false }))(' },
  { check: 'a research brief is kept', file: S, from: "return kept('a clinical research brief')", to: "return ((w: string) => ({ why: w, kept: false }))('a clinical research brief')" },
  { check: 'a lifted hit sends the landing to rules 10 and 11', file: S, from: 'if (lifted.length) reasons.unshift(...reviewHolds(input, files));', to: '' },
  { check: 'and its reviews are said first, since a long list is cut at its end', file: S, from: 'reasons.unshift(...reviewHolds(input, files));', to: 'reasons.push(...reviewHolds(input, files));' },
  { check: 'merge-check: a head that is inside main already says nothing of the PR it names', file: MC, from: 'if [ "$merged" -eq 1 ] && [ -n "$pr_number" ]; then', to: 'if false; then' },
  { check: 'merge-check: and with none named it is main that was asked about', file: MC, from: 'if [ "$merged" -eq 1 ] && [ -n "$pr_number" ]; then', to: 'if [ "$merged" -eq 1 ]; then' },
  { check: "merge-check: that is the session's to put right, not the PM's", file: MC, from: '  production_next="$redo_next"\nfi\nif [ -n "$landed_tree" ]', to: '  :\nfi\nif [ -n "$landed_tree" ]' },
  { check: 'merge-check: a held list that is cut says so', file: MC, from: '      echo "  (+$((sm_total - max_list)) more; --all lists them)"\n', to: '' },
  { check: 'merge-check: and is not cut with --all', file: MC, from: 'if [ "$max_list" -gt 0 ] && [ "$sm_total" -gt "$max_list" ]; then\n      printf', to: 'if [ "$sm_total" -gt "$max_list" ]; then\n      printf' },
  { check: 'merge-check: a list no longer than that is not', file: MC, from: '&& [ "$sm_total" -gt "$max_list" ]; then\n      printf', to: '&& [ "$sm_total" -gt 0 ]; then\n      printf' },
  // Rule 10: the fixed verdict line.
  { check: 'no plan holds', file: S, from: "if (plan === null) out.push('rule 10", to: "if (false) out.push('rule 10" },
  { check: 'no body holds', file: S, from: "if (body === null) out.push('rule 10", to: "if (false) out.push('rule 10" },
  { check: 'a plan naming no review holds (A19)', file: S, from: 'if (plan !== null && !named.length) out.push(', to: 'if (false) out.push(' },
  { check: 'a line that does not parse holds', file: S, from: 'for (const b of bad) out.push(', to: 'for (const b of [] as string[]) out.push(' },
  { check: 'a named review with no line holds', file: S, from: 'out.push(`rule 10: review ${r} is named', to: 'void (`rule 10: review ${r} is named' },
  { check: 'FAIL and BROKEN hold', file: S, from: "if (l.verdict !== 'PASS') {", to: 'if (false) {' },
  { check: 'a FAIL from a review the plan did not name holds', file: S, from: 'new Set<Review>([...named, ...last.keys()])', to: 'new Set<Review>([...named])' },
  { check: 'the highest pass decides', file: S, from: 'l.pass > prev.pass ||', to: 'l.pass < prev.pass ||' },
  { check: 'the louder line wins a tie', file: S, from: 'LOUD[l.verdict] > LOUD[prev.verdict]', to: 'false' },
  { check: 'a pass past its count does not parse', file: S, from: ' || Number(m[4]) > Number(m[5])', to: '' },
  { check: 'the line is read from its first character', file: S, from: 'new RegExp(`^Review: ', to: 'new RegExp(`Review: ' },
  { check: 'the line ends at its pass count', file: S, from: 'of ([1-9]\\\\d*)$`);', to: 'of ([1-9]\\\\d*)`);' },
  { check: 'a commit not read holds', file: S, from: 'if (after === undefined) out.push(', to: 'if (false) out.push(' },
  { check: 'a commit off this branch holds', file: S, from: "else if (typeof after === 'string') out.push(", to: "else if (typeof after === 'string') void (" },
  { check: 'a non-test change after the review holds', file: S, from: 'if (moved.length) out.push(', to: 'if (false) out.push(' },
  // CUL-3385: the second look at a fix.
  { check: 'a passing look clears a failed last pass', file: S, from: 'const gap = looks[0]?.review === r ? lookGap(looks, l, lines, input) : \'\';', to: 'const gap = \'\' as string | null;' },
  { check: 'and nothing else does', file: S, from: 'const gap = looks[0]?.review === r ? lookGap(looks, l, lines, input) : \'\';', to: 'const gap = looks.length ? lookGap(looks, l, lines, input) : \'\';' },
  { check: 'a look line that does not parse holds', file: S, from: 'const out = bad.map(', to: 'const out = ([] as string[]).map(' },
  { check: 'a failed look holds a landing no rule sent to its reviews', file: S, from: 'else if (input.body) {', to: 'else if (false) {' },
  { check: 'a look that holds answers nothing', file: S, from: 'body === null || wrong.length ? []', to: 'body === null ? []' },
  { check: 'the failed pass\'s commit is on the branch', file: S, from: 'if (!Array.isArray(read)) return', to: 'if (false) return' },
  { check: 'a session record is no fix', file: S, from: " || f.startsWith('docs/sessions/');", to: ';' },
  { check: 'a push after a look holds there too', file: S, from: 'if (look && !wrong.length) {', to: 'if (false) {' },
  { check: 'and a look with nothing to answer', file: S, from: 'const gap = !last ? `no', to: 'const gap = !last ? null : false ? `no' },
  { check: 'but not one a full pass has overtaken', file: S, from: ": last.verdict === 'PASS' ? null : lookGap(", to: ': lookGap(' },
  { check: 'a hard space between the words is one', file: S, from: '|&nbsp;/g', to: '/g' },
  { check: 'one word bold', file: S, from: 'replace(/[*_~`>]+/g, \' \')', to: 'trim()' },
  { check: 'a look split over a quote is read', file: S, from: '[*_~`>]+', to: '[*_~`]+' },
  { check: 'a moved line is a fix', file: EV, from: '!merged || own(', to: 'own(' },
  { check: 'a rollback stops at every steward script', file: MC, from: '(merge-check\\.sh|[^/]+\\.ts)$', to: '(merge-check\\.sh|(rollback|deploys|selfMerge)(-cli)?\\.ts)$' },
  { check: "a file's name is no look", file: S, from: ".replace(/[\\w./-]+\\.(?:md|ts|html)\\b/g, ' ')", to: '' },
  { check: 'a FAIL no one can read holds where only a look is read', file: S, from: 'for (const b of bad) wrong.push(', to: 'for (const b of [] as string[]) wrong.push(' },
  { check: 'a test is no fix', file: S, from: 'isTest(f) || f.startsWith', to: 'f.startsWith' },
  { check: "main's edit merged in is no fix", file: EV, from: '!merged || own(from.c, f) !== own(to.c, f)', to: 'Boolean(f)' },
  { check: 'a verdict on a line that opens with Review is read', file: S, from: ' && !(/^\\W*review\\b/i.test(l) && /\\b(PASS|FAIL|BROKEN)\\b/.test(l))', to: '' },
  // CUL-3707: the rounds after a failed look.
  { check: 'a fourth look never counts', file: S, from: 'if (lines.length > MAX_LOOKS) out.push(', to: 'if (false) out.push(' },
  { check: 'three looks and no more', file: S, from: 'export const MAX_LOOKS = 3;', to: 'export const MAX_LOOKS = 4;' },
  { check: 'nor fewer', file: S, from: 'export const MAX_LOOKS = 3;', to: 'export const MAX_LOOKS = 2;' },
  { check: 'a chain is one agent\'s', file: S, from: 'if (l.review !== prev.review) out.push(', to: 'if (false) out.push(' },
  { check: 'a look that passed earns no other', file: S, from: 'if (!lookFailed(prev)) out.push(', to: 'if (false) out.push(' },
  { check: 'one that left something quieter failed', file: S, from: "l.verdict !== 'PASS' || l.quieter > 0;", to: "l.verdict !== 'PASS';" },
  { check: 'a look starts where the last one ended', file: S, from: 'if (!sameSha(l.from, prev.to)) out.push(', to: 'if (false) out.push(' },
  { check: 'the last look decides', file: S, from: 'const l = lines[lines.length - 1];', to: 'const l = lines[0];' },
  { check: 'and it is the one read against the head', file: S, from: 'const look = looks[looks.length - 1];', to: 'const look = looks[0];' },
  { check: 'a chain answers a failed review', file: S, from: "if (lines.length > 1 && (!last || last.verdict === 'PASS')) out.push(", to: 'if (false) out.push(' },
  { check: 'also where that review has no line', file: S, from: "(!last || last.verdict === 'PASS')) out", to: "last?.verdict === 'PASS') out" },
  { check: 'every fix in the chain is read', file: S, from: 'for (const [i, l] of looks.entries()) {', to: 'for (const [i, l] of looks.slice(0, 1).entries()) {' },
  { check: 'the first one too', file: S, from: 'for (const [i, l] of looks.entries()) {', to: 'for (const [i, l] of looks.slice(-1).entries()) {' },
  { check: 'a hold says which look it was', file: S, from: "const nth = whole ?", to: 'const nth = false ?' },
  { check: 'but only where a round is left', file: S, from: 'const whole = !out.length && last', to: 'const whole = last' },
  { check: 'and a failed review stands', file: S, from: "last && last.verdict !== 'PASS' && sameSha", to: 'last && sameSha' },
  { check: 'which the first look starts at', file: S, from: " && sameSha(lines[0].from, last.sha)", to: '' },
  { check: 'a fix backed out is none', file: S, from: 'if (again.length) return', to: 'if (false) return' },
  { check: 'the whole way is read', file: S, from: 'if (!Array.isArray(back)) return', to: 'if (!Array.isArray(back)) continue; if (false) return' },
  { check: 'the check hands it over', file: CLI, from: '  back,\n', to: '' },
  { check: 'a test put back is no fix backed out', file: S, from: 'back.filter((f) => !noFix(f))', to: 'back' },
  { check: 'a doc buys no other read', file: S, from: 'if (i && input.files.some(', to: 'if (false && input.files.some(' },
  { check: 'one line of it back is enough', file: EV, from: '[...was].some((l) => !then.has(l) && now.has(l)) || ', to: '' },
  { check: 'a line of main dropped again is back', file: EV, from: ' || [...then].some((l) => !was.has(l) && main.has(l) && !now.has(l))', to: '' },
  { check: 'only a line of main', file: EV, from: '!was.has(l) && main.has(l) && !now', to: '!was.has(l) && !now' },
  { check: 'a file main edited in between may be back', file: EV, from: ' || blob(fork(s), f) !== blob(fork(z), f)', to: '' },
  { check: 'another file is read', file: EV, from: '...mine.filter((x) => x !== f).flatMap(', to: '...[].flatMap(' },
  { check: 'for what is new in it', file: EV, from: '.filter((l) => !before.has(l))]', to: ']' },
  { check: 'a file a fix was the first to touch is read', file: EV, from: '[s, ...later, z].flatMap((c) =>', to: '[s].flatMap((c) =>' },
  { check: 'a guard dropped again is back', file: EV, from: 'if (code(s, f) === code(z, f) || ', to: 'if (' },
  { check: 'a comment is no fix', file: EV, from: 'i ? changed.filter(', to: 'false ? changed.filter(' },
  { check: 'of either kind', file: EV, from: ".replace(/^\\s*\\/\\*[\\s\\S]*?\\*\\//gm, '')", to: '' },
  { check: 'what the first pass failed is read', file: S, from: '...own.filter((x) => x.verdict !== \'PASS\').map((x) => x.sha), ', to: '...own.slice(-1).map((x) => x.sha), ' },
  { check: 'one look alone reads as it did', file: S, from: 'looks.length > 1 ? new Set(readers) : []', to: 'new Set(readers)' },
  { check: 'two lines for one pass leave no round', file: S, from: 'x.pass === last.pass).length === 1;', to: 'x.pass === last.pass).length > 0;' },
  { check: 'what an earlier look left goes stale', file: S, from: 'if (l.louder + l.same && (', to: 'if (false && (' },
  { check: 'nor when that main was not read', file: S, from: '(!Array.isArray(then) || then.length)) return `look', to: '(Array.isArray(then) && then.length)) return `look' },
  { check: 'the louder ones too', file: S, from: 'if (l.louder + l.same && (', to: 'if (l.same && (' },
  { check: 'nothing left is not stale', file: S, from: 'if (l.louder + l.same && (', to: 'if ((' },
  { check: 'a failed look holds', file: S, from: 'if (l.verdict !== \'PASS\') out.push(', to: 'if (false) out.push(' },
  { check: 'anything quieter left holds (CUL-3706)', file: S, from: 'if (l.quieter) out.push(', to: 'if (false) out.push(' },
  { check: 'the quieter count is read', file: S, from: 'quieter: count(m[6])', to: 'quieter: 0' },
  { check: 'the quieter count is not the louder one', file: S, from: 'quieter: count(m[6]), louder: count(m[7])', to: 'quieter: count(m[7]), louder: count(m[6])' },
  { check: 'what is louder opens', file: S, from: 'if (l.quieter) out.push(', to: 'if (l.quieter || l.louder) out.push(' },
  { check: 'what main does too opens', file: S, from: 'if (l.quieter) out.push(', to: 'if (l.quieter || l.same) out.push(' },
  { check: 'a look says what is left quieter', file: S, from: ' · quieter: (none|[1-9]\\\\d*) · louder', to: '(?: · quieter: (none|[1-9]\\\\d*))? · louder' },
  { check: 'a look says what is left louder', file: S, from: ' · louder: (none|[1-9]\\\\d*) · same', to: '(?: · louder: (none|[1-9]\\\\d*))? · same' },
  { check: 'a look says what is the same', file: S, from: ' · same: (none|[1-9]\\\\d*)$`', to: '(?: · same: (none|[1-9]\\\\d*))?$`' },
  { check: 'a look line is read from its first character', file: S, from: 'new RegExp(`^Second look: ', to: 'new RegExp(`Second look: ' },
  { check: 'a look line is read anywhere, bold or not', file: S, from: '/(?<![a-z])(?:second|2nd)', to: '/^(?:second|2nd)' },
  { check: 'prose that names one is no exception', file: S, from: 'const m = LOOK_LINE.exec(l);', to: 'if (!/:|PASS|FAIL/.test(l)) continue; const m = LOOK_LINE.exec(l);' },
  { check: 'two lines for the failed pass hold', file: S, from: '> 1) return `${failed.review} has two', to: '> 9) return `${failed.review} has two' },
  { check: 'a first pass is no last one', file: S, from: 'if (failed.pass < 2 || ', to: 'if (' },
  { check: 'a pass still owed comes first', file: S, from: ' || failed.pass !== failed.of) return', to: ') return' },
  { check: 'the fix starts where the failed pass stopped', file: S, from: 'if (!sameSha(looks[0].from, failed.sha)) return', to: 'if (false) return' },
  { check: 'in either spelling', file: S, from: 'a.startsWith(b) || ', to: '' },
  { check: 'in the other spelling', file: S, from: ' || b.startsWith(a)', to: '' },
  { check: 'a fix not read is none', file: S, from: 'if (fix === undefined) return `${its} was not read`;', to: 'if (fix === undefined) continue;' },
  { check: 'a fix not placed is none', file: S, from: 'if (typeof fix === \'string\') return `${its} ${fix}`;', to: 'if (typeof fix === \'string\') continue;' },
  { check: 'an empty fix is none', file: S, from: 'if (fix.every(', to: 'if (fix.length && fix.every(' },
  { check: 'a look\'s last commit not read holds', file: S, from: 'if (after === undefined) return `its last', to: 'if (after === undefined) return null; if (false) return `its last' },
  { check: 'a look\'s last commit off this branch holds', file: S, from: 'if (typeof after === \'string\') return `its last commit', to: 'if (typeof after === \'string\') return null; if (false) return `its last commit' },
  { check: 'only the exact commit a look read merges (CUL-3706)', file: S, from: 'if (!input.head.startsWith(look.to)) return', to: 'if (false) return' },
  { check: 'main moving after the look holds what is louder or the same (CUL-3706)', file: S, from: 'return since.length && look.louder + look.same ?', to: 'return false ?' },
  { check: 'what is the same counts there', file: S, from: 'look.louder + look.same ?', to: 'look.louder ?' },
  { check: 'what is louder counts there', file: S, from: 'look.louder + look.same ?', to: 'look.same ?' },
  { check: 'a look with nothing left does not wait on main', file: S, from: 'since.length && look.louder + look.same ?', to: 'since.length ?' },
  { check: 'a main not read holds', file: S, from: 'if (since === undefined) return `the main', to: 'if (since === undefined) return null; if (false) return `the main' },
  { check: 'a main not placed holds', file: S, from: "if (typeof since === 'string') return `the main", to: "if (typeof since === 'string') return null; if (false) return `the main" },
  { check: 'the main compared with is on main', file: EV, from: "else if (!ok(['merge-base', '--is-ancestor', c, base])) mainSince", to: 'else if (false) mainSince' },
  { check: 'a test or a doc on main moves nothing', file: EV, from: '.filter((f) => PRODUCT.test(f) && !isTest(f))', to: '.filter(Boolean)' },
  { check: 'the check hands over what main changed', file: CLI, from: '  mainSince,\n  head:', to: '  head:' },
  { check: 'a look says which main', file: S, from: ' · main ([0-9a-f]{7,40}) · quieter', to: '(?: · main ([0-9a-f]{7,40}))? · quieter' },
  { check: 'a look split over two lines is read', file: S, from: 'bad.push(`${l.trim()} ${next.trim()}`);', to: 'void next;' },
  { check: 'a look with a hidden space is read', file: S, from: "replace(/[\\u200b-\\u200d\\u2060\\ufeff\\u00ad]/g, '')", to: 'trim()' },
  { check: 'a head not read is no head', file: S, from: "if (!input.head) return 'the commit that merges was not read';", to: 'if (!input.head) return null;' },
  { check: 'the check hands over the commit it checked', file: CLI, from: '  head: at || undefined,\n', to: '' },
  { check: 'a look\'s last commit is placed', file: EV, from: '...looks.map((l) => l.to)', to: '' },
  { check: 'a fix that starts off the branch is none', file: EV, from: 'if (typeof from === \'string\') fixes', to: 'if (false) fixes' },
  { check: 'a fix runs forwards', file: EV, from: 'else if (!ok([\'merge-base\', \'--is-ancestor\', from.c, to.c]))', to: 'else if (false)' },
  { check: 'the fix is what changed between its ends', file: EV, from: '= moved(from.c, to.c)', to: '= moved(from.c, headSha)' },
  { check: 'the fix reaches the rule', file: CLI, from: '  fixes,\n', to: '' },
  // Rule 11: the files the plan named.
  { check: 'a product file outside the plan holds', file: S, from: 'if (outside.length) out.push(`rule 11', to: 'if (false) out.push(`rule 11' },
  { check: 'rule 11 reads product files only', file: S, from: 'const product = files.filter((f) => PRODUCT.test(f) || heldFile(f)?.kept === false);', to: 'const product = files;' },
  { check: 'Along the way and tests count only at the head (A20)', file: S, from: 'const atHead = out.length === 0;', to: 'const atHead = true;' },
  { check: 'no co-located test counts off the head', file: S, from: "atHead ? 'gate' : 'none'", to: "atHead ? 'gate' : 'gate'" },
  { check: 'Along the way is read under its own heading only', file: S, from: 'on = /^#{1,6}\\s*Along the way\\b/i.test(l)', to: 'on = true' },
  { check: 'a co-located test sits in its named file\'s folder', file: 'scripts/steward/planRead.ts', from: 'ROOTS.test(n) && dir(n) === dir(f)', to: 'ROOTS.test(n)' },
  // The CLI and merge-check: the evidence reaches the rule.
  { check: 'the body is pinned to the head checked', file: CLI, from: 'else if (own.head.sha !== at) {', to: 'else if (false) {' },
  { check: 'a PR GitHub holds at another commit is held, open paths too', file: CLI, from: "const verdict = elsewhere ? 'held' : r.verdict;", to: 'const verdict = r.verdict;' },
  { check: 'and the line says which commit', file: CLI, from: 'if (elsewhere) console.log(', to: 'if (false) console.log(' },
  { check: 'and how to put it right', file: CLI, from: ': push yours, or fetch the one on GitHub, then run this again`', to: '`' },
  { check: 'and that no typed merge clears it', file: CLI, from: '${elsewhere}; no typed merge clears it`', to: '${elsewhere}`' },
  { check: 'a PR that merges into another branch is held the same way', file: CLI, from: 'if (baseBranch && own.base?.ref) elsewhere = ', to: 'if (false) elsewhere = ' },
  { check: 'a verdict says when the PR was not read', file: CLI, from: 'if (bodyUnread && !elsewhere && !r.reasons.some((why) => /PR body was not read/.test(why))) console.log(', to: 'if (false) console.log(' },
  { check: 'a held one too, where the PM is asked for a word', file: CLI, from: 'if (bodyUnread && !elsewhere && !r.reasons.some((why) => /PR body was not read/.test(why))) console.log(', to: "if (verdict === 'open' && bodyUnread && !elsewhere && !r.reasons.some((why) => /PR body was not read/.test(why))) console.log(" },
  { check: 'once, beside the line it explains', file: CLI, from: 'if (bodyUnread && !elsewhere && !r.reasons.some((why) => /PR body was not read/.test(why))) console.log(', to: 'if (bodyUnread && !elsewhere) console.log(' },
  { check: "nor under the line that says it is another's", file: CLI, from: 'if (bodyUnread && !elsewhere && !r.reasons.some((why) => /PR body was not read/.test(why))) console.log(', to: 'if (bodyUnread && !r.reasons.some((why) => /PR body was not read/.test(why))) console.log(' },
  { check: 'and tells nobody to pin a head it did compare', file: CLI, from: '${unpinned ? ', to: '${true ? ' },
  { check: 'a review of the base holds', file: EV, from: "if (ok(['merge-base', '--is-ancestor', c, base]))", to: 'if (false)' },
  { check: 'a review of a commit off this branch holds', file: EV, from: "if (!ok(['merge-base', '--is-ancestor', c, headSha]))", to: 'if (false)' },
  { check: 'a sha this clone cannot place holds', file: EV, from: "if (!c) return 'is not", to: "if (false) return 'is not" },
  { check: 'a hunk taken out after the review is a change', file: EV, from: "...git(['diff', '--name-only', '--no-renames', fork, c])", to: '...""' },
  { check: 'every Reviews part of a plan is read', file: 'scripts/steward/planRead.ts', from: 'open = head.test(bold[1]);\n      if (open) {\n        found = true;', to: 'open = head.test(bold[1]) && !found;\n      if (open) {\n        found = true;' },
  { check: 'rule 11 reads lifted files outside the product folders', file: S, from: ' || heldFile(f)?.kept === false);', to: ');' },
  { check: 'a review\'s lines agree on its passes', file: S, from: 'if (counts.size > 1) out.push(', to: 'if (false) out.push(' },
  { check: 'adversarial review stops at two passes', file: S, from: "Math.max(...counts) > 2) out.push(", to: 'false) out.push(' },
  // Adversarial pass 2.
  { check: 'the gate reads reviews named in plain words', file: 'scripts/steward/planRead.ts', from: 'GATE_NAMES.filter(([r, re]) => re.test(plan) || namedReviews(plan).includes(r))', to: 'GATE_NAMES.filter(([r]) => namedReviews(plan).includes(r))' },
  { check: 'the gate reads its own review names', file: S, from: 'const named = plan === null ? [] : gateReviews(plan);', to: 'const named = plan === null ? [] : gateReviews(plan).filter((r) => r === "code-reviewer");' },
  { check: 'a file named to be left alone is not named', file: S, from: "atHead ? 'gate' : 'none', true);", to: "atHead ? 'gate' : 'none', false);" },
  { check: 'the left-alone words are read', file: 'scripts/steward/planRead.ts', from: '!(strict && NOT_WRITTEN_WORDS.test(around(x)))', to: '!(strict && false)' },
  // CUL-3367: a path whose own name holds one of those words (#1857's reads.ts).
  { check: 'a path\'s own name is no word about it', file: 'scripts/steward/planRead.ts', from: "s.replace(FILE_TOKEN, ' ')", to: 's' },
  { check: 'a line carrying `Review:` anywhere is read', file: S, from: 'if (!/review\\s*:/i.test(l) &&', to: 'if (!/^\\W*review\\s*:/i.test(l) &&' },
  { check: 'a path nothing places needs its reviews', file: S, from: "return { why: 'a path the list does not place (it may ship in the app)', kept: false };", to: 'return null;' },
  { check: 'a review the gate cannot place holds', file: S, from: 'for (const u of plan === null ? [] : unplacedReviews(plan)) out.push(', to: 'for (const u of [] as string[]) out.push(' },
  { check: 'a change after the review is read', file: EV, from: '.filter((f) => f && mine.has(f))', to: '.filter((f) => f && false)' },
  { check: 'merge-check: --pr reaches the verdict', file: MC, from: '[ -n "$pr_number" ] && sm_args+=(--pr', to: 'false && sm_args+=(--pr' },
  { check: 'merge-check: --plan reaches the verdict', file: MC, from: '[ -n "$plan_file" ] && sm_args+=(--plan', to: 'false && sm_args+=(--plan' },
  { check: 'a title that says when the plan was written asks for no review', file: 'scripts/steward/planRead.ts', from: "plan.replace(WRITTEN_AFTER, '$1plan')", to: 'plan' },
  { check: 'at the start of its line alone', file: 'scripts/steward/planRead.ts', from: '/^(\\s*(?:\\*\\*|#{1,6} ))(?:(?:revised', to: '/^(.*?)(?:(?:revised' },
  { check: 'and those words alone', file: 'scripts/steward/planRead.ts', from: 'round \\d|$))/gim;', to: 'round \\d|$)).*/gim;' },
  { check: 'a title that goes on to say whose review asks for it', file: 'scripts/steward/planRead.ts', from: '(?=\\s*(?:\\*\\*|[.()]|round \\d|$))/gim;', to: '\\b/gim;' },
  { check: 'right behind the word plan, never further along a plan on one line', file: 'scripts/steward/planRead.ts', from: 'plan[,(: ]+(?:revised', to: 'plan\\b.*?(?:revised' },
  { check: 'a test or rollback plan is no title', file: 'scripts/steward/planRead.ts', from: '(?:(?:revised|updated|amended|new|second|third) )?plan[', to: '(?:[\\w-]+ )?plan[' },
  { check: 'a title that opens on how the plan was written asks for none either', file: 'scripts/steward/planRead.ts', from: '(?:revised|updated|amended) plan,?|', to: '' },
  { check: "a file's name asks for no review", file: 'scripts/steward/planRead.ts', from: ".replace(A_FILE, (m) => (/^[\\w-]*reviewer\\.md$/i.test(m) ? m : ' '))", to: '' },
  { check: "but a reviewer's own file is somebody's name", file: 'scripts/steward/planRead.ts', from: ".replace(A_FILE, (m) => (/^[\\w-]*reviewer\\.md$/i.test(m) ? m : ' '))", to: ".replace(A_FILE, ' ')" },
  { check: 'a word before a file in brackets is no part of its name', file: 'scripts/steward/planRead.ts', from: "FILE_TOKEN.source.replace('[\\\\w@.[\\\\]()$+-]*', '[\\\\w@.$+-]*')", to: 'FILE_TOKEN.source' },
  { check: 'one known review does not hide another', file: 'scripts/steward/planRead.ts', from: "return rest === s ? REVIEW_WORD.test(unlinked(s)) : ANOTHER.test(unlinked(rest).replace(ITS_OWN, ' ').replace(SAID_TWICE, ' '));", to: 'return rest === s && REVIEW_WORD.test(unlinked(s));' },
  { check: 'nor is it one the gate cannot place', file: 'scripts/steward/planRead.ts', from: "return rest === s ? REVIEW_WORD.test(unlinked(s)) : ANOTHER.test(unlinked(rest).replace(ITS_OWN, ' ').replace(SAID_TWICE, ' '));", to: 'return REVIEW_WORD.test(unlinked(s));' },
  { check: 'another: an audit', file: 'scripts/steward/planRead.ts', from: '`${AUDIT}|\\bred', to: '`\\bred' },
  { check: 'an audit that wrote something is no review to come', file: 'scripts/steward/planRead.ts', from: '(?! (?:trail|log|table|finding)s?\\b)', to: '' },
  { check: 'nor is the one of the code that found it', file: 'scripts/steward/planRead.ts', from: '(?<![/.]|\\bcodebase )', to: '(?<![/.])' },
  { check: 'another: a red team', file: 'scripts/steward/planRead.ts', from: '${AUDIT}|\\bred[- ]team|', to: '${AUDIT}|' },
  { check: 'another: a review by somebody', file: 'scripts/steward/planRead.ts', from: '|\\breview(?:s|ed)? by\\b|', to: '|' },
  { check: 'another: a review named by its kind', file: 'scripts/steward/planRead.ts', from: 'by\\b|${KIND}|', to: 'by\\b|' },
  { check: 'another: the reviewer of a kind', file: 'scripts/steward/planRead.ts', from: '|data)[- ]review(?:er)?s?\\b', to: '|data)[- ]reviews?\\b' },
  { check: 'another: a second look', file: 'scripts/steward/planRead.ts', from: '|${KIND}|\\bsecond look\\b|', to: '|${KIND}|' },
  { check: 'also one that says neither by whom nor at what', file: 'scripts/steward/planRead.ts', from: '|${KIND}|\\bsecond look\\b|', to: '|${KIND}|\\bsecond look (?:at|by)\\b|' },
  { check: 'another: a read by a vet', file: 'scripts/steward/planRead.ts', from: "|\\bvet(?:['’]s)? read\\b", to: '' },
  { check: 'but not what a vet reads', file: 'scripts/steward/planRead.ts', from: "|\\bvet(?:['’]s)? read\\b", to: "|\\bvet(?:['’]s)? reads?\\b" },
  { check: 'one named by its kind and then its name is one review', file: 'scripts/steward/planRead.ts', from: ".replace(SAID_TWICE, ' ')", to: '' },
  { check: 'also where it says that it must be', file: 'scripts/steward/planRead.ts', from: '${KIND}(?: is (?:mandatory|required))? ', to: '${KIND} ' },
  { check: 'but not where somebody stands between', file: 'scripts/steward/planRead.ts', from: '${KIND}(?: is (?:mandatory|required))? ', to: '${KIND}[^@]*? ' },
  { check: 'nor where the bracket goes on', file: 'scripts/steward/planRead.ts', from: '@@[*\\x60]*\\)(?! by\\b)', to: '@@[*\\x60]*(?! by\\b)' },
  { check: 'nor where somebody follows it', file: 'scripts/steward/planRead.ts', from: '@@[*\\x60]*\\)(?! by\\b)', to: '@@[*\\x60]*\\)' },
  { check: 'what the known one does is its own', file: 'scripts/steward/planRead.ts', from: ".replace(ITS_OWN, ' ')", to: '' },
  { check: 'its own: by its name, behind the word', file: 'scripts/steward/planRead.ts', from: 'const ITS_OWN = /\\b(?:audit\\w*|red[- ]team\\w*|review(?:s|ed)?|second look) by:?', to: 'const ITS_OWN = /\\bnever by:?' },
  { check: 'its own: before it', file: 'scripts/steward/planRead.ts', from: '|@@[`*]* (?:audits?|red[- ]teams?)\\b|', to: '|' },
  { check: 'its own: as the bracket behind it says', file: 'scripts/steward/planRead.ts', from: '|@@[`*]* \\((?:an? )?(?:[\\w-]+ )?red[- ]team\\)/gi', to: '/gi' },
  { check: 'its own: with a few plain words between', file: 'scripts/steward/planRead.ts', from: '){0,4}[`*]*@@', to: '){0}[`*]*@@' },
  { check: 'and no other word: "by the vet and the code-reviewer" names another', file: 'scripts/steward/planRead.ts', from: '(?:the|an?|one|fresh|isolated|un-anchored|', to: '(?:[\\w-]+|' },
  { check: 'its own: behind a colon', file: 'scripts/steward/planRead.ts', from: '|second look) by:?', to: '|second look) by' },
  { check: "a link's address asks for no review", file: 'scripts/steward/planRead.ts', from: '\\]\\([^)\\s]*\\)|https?:', to: 'https?:' },
  { check: 'nor does a bare one', file: 'scripts/steward/planRead.ts', from: '\\)|https?:\\/\\/[^\\s)>]+/g', to: '\\)/g' },
  { check: "a link's text still does", file: 'scripts/steward/planRead.ts', from: '/\\]\\([^)\\s]*\\)|', to: '/\\[[^\\]]*\\]\\([^)]*\\)|' },
  // CUL-3284: the native files a plan names (planRead.test.ts).
  { check: 'a plan names a native or plugin file (#1819\'s podspec and Swift module)', file: 'scripts/steward/planRead.ts', from: '|patch|swift|podspec|m|h|kt|gradle|plist)\\b/g;', to: '|patch)\\b/g;' },
  { check: 'a .swift file the plan does not name is still outside it', file: 'scripts/steward/planRead.ts', from: 'if (named(f)) return false;', to: "if (named(f) || f.endsWith('.swift')) return false;" },
  { check: 'a modules/ path is from the root', file: 'scripts/steward/planRead.ts', from: '|docs|modules|plugins|', to: '|docs|plugins|' },
  { check: 'a plugins/ path is from the root', file: 'scripts/steward/planRead.ts', from: '|modules|plugins|', to: '|modules|' },
  // Holds what must open.
  { check: 'a PR that could not be read holds no ordinary merge', file: CLI, from: "const verdict = elsewhere ? 'held'", to: "const verdict = bodyUnread ? 'held'" },
  { check: 'a deploying copy change for an opened function qualifies', file: S, from: 'if (input.deployUnread) reasons.push(', to: 'if (deploys) reasons.push(' },
  { check: 'an opened function is read from the table', file: S, from: 'const open = input.openFunctions ?? OPEN_FUNCTIONS;', to: 'const open = OPEN_FUNCTIONS;' },
  { check: 'the opened lib/fabFootprint.ts opens', file: S, from: "  'lib/fabFootprint.ts': ", to: "  'x/lib/fabFootprint.ts': " },
  { check: 'an opened file\'s test opens with it', file: S, from: "f.replace(/\\.test(\\.\\w+)$/, '$1') in OPEN_PRODUCT", to: 'f in OPEN_PRODUCT' },
  { check: 'merge-check: `--applied` reaches the verdict', file: MC, from: '[ -n "$applied" ] && sm_args+=(--applied "$applied")\n', to: '' },
  // CUL-3018: the writer, not the reader. Each half of dodFormat.test.ts has its mutant.
  { check: 'the prescribed DoD writes no `Review:` slot', file: '.claude/commands/wrap.md', from: '     Adversarial: <the verdict', to: '     Adversarial review: <the verdict' },
  { check: "a numbered line that does not parse holds (#1668's `3. **Review:**`)", file: S, from: 'if (!m || Number(m[4]) > Number(m[5])) bad.push(l.trim());', to: 'if (!m || Number(m[4]) > Number(m[5])) { if (!/^\\d+\\./.test(l.trim())) bad.push(l.trim()); }' },
];

const run = (args: string[]) => spawnSync('npx', ['jest', '--silent', ...args], { cwd: ROOT, encoding: 'utf8' });

let survived = 0;
for (const m of MUTANTS) {
  const abs = path.join(ROOT, m.file);
  const original = fs.readFileSync(abs, 'utf8');
  if (original.split(m.from).length !== 2) {
    console.log(`✗ ANCHOR  ${m.check}: does not match exactly once in ${m.file}`);
    survived += 1;
    continue;
  }
  fs.writeFileSync(abs, original.replace(m.from, m.to));
  try {
    // The pure suite first (seconds); the end to end cases only when it stays green.
    const unit = run(['scripts/steward/selfMerge.test.ts', 'scripts/steward/selfMerge-record.test.ts', 'scripts/steward/dodFormat.test.ts', 'scripts/steward/planRead.test.ts']);
    const killed = unit.status !== 0 || run(['guards/mergeCheck.test.ts', '-t', 'self merge \\(CUL-2874\\)|production writes|duplicate migration|migration number another|a pipe that can close early|a changed path git quotes']).status !== 0;
    if (killed) console.log(`✓ killed   ${m.check}`);
    else {
      console.log(`✗ SURVIVED ${m.check}`);
      survived += 1;
    }
  } finally {
    fs.writeFileSync(abs, original);
  }
}
console.log(survived ? `${survived} of ${MUTANTS.length} survived` : `all ${MUTANTS.length} killed`);
process.exit(survived ? 1 : 0);
