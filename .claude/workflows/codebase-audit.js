export const meta = {
  name: 'codebase-audit',
  description: 'Isolated engineering lenses read the codebase from one measured evidence pack; a refuter tries to disprove every finding; a synthesis groups the survivors into classes for the page',
  whenToUse: 'Run by the /audit command (.claude/commands/audit.md) after scripts/audit/collect.sh and cli.ts pack have built the evidence pack',
  phases: [
    { title: 'Read', detail: 'isolated lens reads, one agent per slice of five to eight files' },
    { title: 'Refute', detail: 'full: one refuter per lens; light: one refuter across every finding' },
    { title: 'Synthesize', detail: 'merge shared root causes into classes, calibrate payoff and effort' },
    { title: 'Completeness', detail: 'full only: a critic hunts for what the run missed; targeted follow-ups, refuted in turn' },
    { title: 'Final', detail: 'full only: fold the follow-ups into the synthesis' },
  ],
}

// The codebase audit (CUL-3187). The command file carries the steps; scripts/audit/ carries
// the rules that are code (the reading order, what a finding must hold, the page's order);
// this script carries the orchestration and the lens library. The method is the one
// /design-critique proved (isolated reads, a refuter, a synthesis, a completeness critic),
// changed where the research on agent run audits says a whole-repo read fails differently
// (docs/research/2026-12-codebase-audit-methods.md §3):
//
//   invented counts      -> every number comes from the pack or from a command the agent quotes
//   sampling             -> a lens is split into slices of at most six files and 8,000 lines;
//                           a reader returns the files it opened, and an unopened one is
//                           logged; a file too long to hold is mapped and read in ranges
//   a refuter that agrees -> it is handed the claim and the place, never the reader's
//                           evidence or reasoning, and CONFIRMED needs a command and its output
//   noise next run       -> every reader gets the ledger and does not raise what it holds
//   an exhaustive list   -> every reader also returns what it tried to break and could not
//
// args: { issue, date, scratch, pack, repo?, depth: 'light'|'full', ledger?, production?,
//         settled?: string[], lenses: [{ key, slices?: string[][], focus?, agentType?, name?, code?, mandate? }] }
//   pack        the folder cli.ts pack wrote: PACK.md, pack.json and each tool's raw output
//   production  the folder of read only production notes the LEAD wrote (advisors, query
//               statistics, function timings); a lens reads those files and never calls
//               a Supabase tool itself
//   slices      pack.json's `slices[key]`, passed through unchanged

const A = args || {}
if (!A.issue || !A.scratch || !A.pack || !A.date || !A.lenses || !A.lenses.length) {
  throw new Error('codebase-audit: args needs issue, date, scratch, pack and a non-empty lenses list; see .claude/commands/audit.md')
}
const SP = A.scratch
const REPO = A.repo || '/home/user/project-nyx'
const DEPTH = A.depth === 'full' ? 'full' : 'light'
const LEDGER = A.ledger || `${REPO}/scripts/audit/ledger.json`
const list = (xs) => (xs && xs.length ? xs.map((x) => `- ${x}`).join('\n') : '- (none named)')

// Each mandate is a senior specialist's standing question. The lead's FOCUS adds what to
// try to break this run. A lens outside the library passes its own name, code and mandate.
const LIBRARY = {
  hot: { code: 'HOT', name: 'Staff engineer, structure',
    mandate: `You read the files that are both large and still being changed (the pack's hotspot table) and the pairs that keep changing together. Your question: what makes the next change here slow or dangerous, and what is the smallest cut that would stop it? Look for: one file doing several jobs that change for different reasons (name the seam, by function and line range); logic that exists twice and has drifted, or will; a pair coupled across folders with no import between them (a hidden contract); a module every feature has to edit. A long file that is a flat table, or one job done once, is not a finding: say so in "held".` },
  rel: { code: 'REL', name: 'Reliability engineer, offline and sync',
    mandate: `You hunt the paths where the app says saved and the record is not, or where a failure goes unseen. Mishandled non-fatal errors are where the worst failures live. Read every catch in your slice and ask of each: what did the owner see, what was retried, what was written down? Look for: an error swallowed or only logged on a write path; a row marked synced before the server acknowledged it; a queue one bad row can wedge; a retry with no cap, or none where one is needed; an await missing on a write; a failure that leaves local and server state apart with nothing to reconcile them; a kill mid-flush. The hard constraints (last write wins, soft deletes, local write first) are settled; a place that breaks one is a finding.` },
  perf: { code: 'PRF', name: 'React Native performance engineer',
    mandate: `You look for the causes of a slow launch, a late first screen and dropped frames that are visible in code. You cannot measure a phone from here, so every finding you make is basis "read" and says which device check would confirm it. Look for: work on the launch path that could wait (the root layout, store hydration, font and asset loading, a sync or query started before first paint); a screen that waits on every read before drawing anything; a long list drawn with map inside a ScrollView, or a FlatList whose rows re-create their props each render; a store subscription that re-renders a whole screen for one field; SQLite reads repeated per row or per render; images decoded at full size; an effect that sets state in a loop. The pack's hook dependency warnings are leads, not findings.` },
  data: { code: 'DAT', name: 'Postgres and Edge Function engineer',
    mandate: `You read the Edge Functions, the schema they query and the production notes (advisors, query statistics, function timings) if the run has them. Your questions: which query or function is slow or costly, and what does a vet or an owner wait for because of it? Look for: a query pulling whole rows or whole tables into a function to filter in code; the same read issued per item in a loop; a missing index behind a slow statement the statistics name; an RLS policy calling an auth function per row; a model call whose prompt repeats a large unchanged prefix with no caching, or that sends more than the answer needs; a function doing in series what could run together; a bundle import that drags a large dependency into a cold start. A finding from the production notes is basis "measured" and quotes the line. Never propose squashing the migration history.` },
  dead: { code: 'DED', name: 'Engineer, dead weight',
    mandate: `You triage the tool output: files nothing imports, exports nothing uses, copied blocks, unused dependencies. The tools over-report here in known ways (a lib/ module used only by a Deno function, a script entry point, an Expo Router file, a config file), so every candidate is checked with a search before you raise it, and the search is quoted. Look for: a whole feature left wired in after its flag or surface was retired; a helper that exists twice under two names; a dependency nothing imports; a debug or diagnostics path still in the shipped app. Group what you find: one finding per kind of dead weight, listing its places. Most of this is tidiness nobody feels; say so honestly with feltBy "nobody", and reserve a real scenario for what ships to phones (bundle size, a reachable debug screen).` },
  test: { code: 'TST', name: 'Test and CI engineer',
    mandate: `The suite is as large as the code. Your question: what do the tests cost, and what do they fail to protect? Look for: the slowest suites and why (the pack lists them when the suite was timed); tests that mock the thing under test, or assert a mock was called and nothing else; suites that feed only valid input to code whose job is to refuse bad input; several suites re-testing one pure function through different screens; a guard whose registry has grown into a list of exemptions; CI doing the same work in two jobs. Also the reverse: name the riskiest code in the reliability and report paths that has no test that would fail if it broke. A test count or a ratio is never a finding by itself.` },
  ax: { code: 'AXP', name: 'Engineer, cost to change',
    mandate: `Every change to this codebase is made by an agent in a session, so the cost of a change is what a session must read and run to make it safely. Your question: where does a session pay more than it should, and does that cost show up as slower fixes or regressions? Look for: files too large to read whole, that a session edits often (cross the pack's large files with its hotspots; a large file nobody changes costs nothing); instruction files and rule files a session loads that repeat each other or describe retired things; a check a session cannot run locally, or that takes minutes when it needs seconds; a convention enforced only by prose; errors from a guard or a script that do not say how to repair them. Findings here are felt by the PM, as session time and regressions. Do not propose trimming CLAUDE.md or a rule file by taste: name the duplicate or the stale line.` },
  sec: { code: 'SEC', name: 'Trust and Safety / Privacy',
    mandate: `Attack the paths to pet health data that exist in the tree today: share tokens and public links, service role queries, RLS policies, Storage buckets and signed URLs, deletion and export. Report the concrete attack you tried and whether the boundary held.` },
}

const LENSES = A.lenses.map((l) => {
  const L = { ...(LIBRARY[l.key] || {}), ...l }
  if (!L.name || !L.code || !L.mandate) {
    throw new Error(`codebase-audit: lens "${l.key}" needs a name, code and mandate unless it is one of: ${Object.keys(LIBRARY).join(', ')}`)
  }
  L.slices = L.slices && L.slices.length ? L.slices : [[]]
  return L
})

const BANDS = `PAYOFF (1 to 3), what fixing it returns: 3 = a person loses something or is blocked (an entry, a report, a wrong number on screen, most of a minute of waiting), or nearly every session pays for it; 2 = a regular task is noticeably slower or rougher, or many sessions pay; 1 = small or occasional.
EFFORT (1 to 3), what the smallest real fix costs: 1 = one PR of about 300 lines and three files, with tests that already cover the behaviour; 2 = one PR that first needs tests pinning today's behaviour, or two or three PRs; 3 = a track of several PRs, or anything needing a migration.
HARM: "data-loss" if it can lose or corrupt what an owner logged; "quiet-warning" if it can drop, soften or delay a health warning or a number a vet reads; "leak" if it can show one account's data to another or to the public; otherwise "none". Harm is about what the code can do today, not what it could do if someone changed it.
FELT BY: "owner", "vet", "pm" (the person directing the build: session time, CI time, regressions, bills), or "nobody" when you cannot honestly name who would notice. "nobody" is a respectable answer and most tidiness earns it.`

const COMMON = `
You are one lens in an ISOLATED audit of the whole Culprit (Nyx) codebase, Linear issue ${A.issue}, on ${A.date}. This is DISCOVERY: you change nothing. Do not edit any file in the repo, never post to Linear or GitHub, and never call a Supabase tool. You may write scratch files only under ${SP}/<your-lens-key>/.

THE EVIDENCE PACK: read ${A.pack}/PACK.md first. It holds the measured numbers, the hotspot and coupling tables, the tool summaries and the list of what was NOT measured. The raw tool output sits beside it in ${A.pack}/.
${A.production ? `PRODUCTION NOTES (read only metadata the lead collected; no table rows): ${A.production}/. Read what is there for your lens.` : 'PRODUCTION NOTES: none this run. Say so in any finding about speed or cost in production; it is then basis "read".'}

THE RULES OF EVIDENCE
1. Every finding names file:line in a file that exists. Open the file and check the line before you write it down.
2. You never state a count you did not get from the pack or from a command. Quote the command and its output in "evidence". An estimate is not a number.
3. "claim" is ONE sentence that is true or false of the code at "where", checkable by someone who has only that sentence and the place. A refuter will get the claim and the place and nothing else from you.
4. "scenario" is one sentence a person would say out loud: who meets this, doing what, and what they see or lose. If you cannot write it honestly, leave it empty and set feltBy to "nobody".
5. "fix" is the smallest change that removes the problem. Never recommend a rewrite or a new framework; a finding whose fix is a rewrite is thrown out. If the right fix is large, name its first safe step.
6. Read every file in your slice. Return the paths you opened in "files_read"; an unopened slice file is logged against you. A file the pack lists at over 2,500 lines is too long to hold at once, and remembering it is not reading it: first list its top level declarations with their line numbers (a search, quoted), then read it in ranges from top to bottom, writing notes to your scratch dir as you go, so a finding never rests on a range you no longer hold. Put the ranges you read beside its path in "files_read" ("lib/sync.ts 1-6434"), and say plainly when you stopped short.
7. The ledger at ${LEDGER} lists what earlier runs ruled fine, declined, or filed. Read it. Do not raise what it holds unless the code has changed since; then say what changed.
8. In "held", list what you tried to break and could not, at least two, each naming the place: an audit that only lists defects is half an audit, and the page prints these under "looked bad, is fine".

WHAT IS SETTLED
The hard constraints and conventions in CLAUDE.md and the path scoped files under ${REPO}/.claude/rules/ are rulings, not findings. Code that BREAKS one is a finding. You may challenge one only with evidence it could not have had when it was written: then say so plainly in the title ("Better than the rule: ...") and name the rule, its date and what it protected.
${list(A.settled)}

${BANDS}

Depth over count: ${DEPTH === 'full' ? '4 to 10' : '3 to 6'} findings per slice, each specific. Zero is an acceptable answer for a healthy slice; say what you checked in "held". Use ids prefixed with your lens code and slice number.`

const FINDING = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    title: { type: 'string' },
    where: { type: 'array', items: { type: 'string' } },
    symbol: { type: 'string' },
    claim: { type: 'string' },
    scenario: { type: 'string' },
    feltBy: { type: 'string', enum: ['owner', 'vet', 'pm', 'nobody'] },
    harm: { type: 'string', enum: ['none', 'data-loss', 'quiet-warning', 'leak'] },
    payoff: { type: 'integer', enum: [1, 2, 3] },
    effort: { type: 'integer', enum: [1, 2, 3] },
    basis: { type: 'string', enum: ['measured', 'read'] },
    evidence: { type: 'string' },
    fix: { type: 'string' },
    fixRisk: { type: 'string', enum: ['low', 'medium', 'high'] },
    needs_device: { type: 'string' },
  },
  required: ['id', 'title', 'where', 'claim', 'scenario', 'feltBy', 'harm', 'payoff', 'effort', 'basis', 'evidence', 'fix', 'fixRisk'],
}
const READ_SCHEMA = {
  type: 'object',
  properties: { findings: { type: 'array', items: FINDING }, held: { type: 'array', items: { type: 'string' } }, files_read: { type: 'array', items: { type: 'string' } } },
  required: ['findings', 'held', 'files_read'],
}
const REFUTE_SCHEMA = {
  type: 'object',
  properties: {
    results: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          verdict: { type: 'string', enum: ['CONFIRMED', 'PLAUSIBLE', 'REFUTED'] },
          artifact: { type: 'string' },
          why: { type: 'string' },
          harm: { type: 'string', enum: ['none', 'data-loss', 'quiet-warning', 'leak'] },
        },
        required: ['id', 'verdict', 'artifact', 'why', 'harm'],
      },
    },
  },
  required: ['results'],
}

const readPrompt = (L, slice, i) => `${COMMON}

YOUR LENS: ${L.name} (id prefix ${L.code}${i + 1}; your scratch dir is ${SP}/${L.key}/)
${L.mandate}
${L.focus ? `\nTHIS RUN, ALSO: ${L.focus}\n` : ''}
YOUR SLICE (slice ${i + 1} of ${L.slices.length}; read every one, then follow imports out of it only as far as a finding needs):
${slice.length ? list(slice.map((f) => `${REPO}/${f}`)) : '- No file list: start from the tool output the pack names for your lens, and open every file a finding names.'}`

// The refuter sees the claim and the place. It does not see the reader's evidence,
// scenario or fix: a fresh model handed the reasoning tends to agree with it.
const claimsOf = (findings) => JSON.stringify(findings.map((f) => ({ id: f.id, title: f.title, where: f.where, claim: f.claim, harm: f.harm })), null, 1)

const refutePrompt = (who, findings) => `You are a REFUTER in an audit of the Culprit (Nyx) codebase (${A.issue}). ${who} made the claims below. Your job is to DISPROVE each one, not to agree with it. Do not edit any repo file; scratch only under ${SP}/refute/. Never post to Linear or GitHub, never call a Supabase tool.

You are given each claim and where it points, and deliberately nothing else. For EACH claim, go to the code at ${REPO} and try to show it is false: the line does not say that, a caller already handles it, a guard or test already forbids it, the tool that flagged it is wrong about this stack (the pack at ${A.pack}/PACK.md lists the known traps).

Verdicts:
- CONFIRMED only when you reproduced it with a tool: a search that shows every caller, a type check, a test you ran, a script. "artifact" holds the exact command and the relevant lines of its output. Reading the code and agreeing is NOT confirmation.
- PLAUSIBLE when the code is consistent with the claim but you could not reproduce it from here (it needs a device, production data, or a race). Say in "artifact" what would settle it.
- REFUTED when the evidence contradicts it. "artifact" holds the command and output that show how.
Default to REFUTED when a claim names a line that does not say what it says. Also judge "harm" yourself from the code, using this definition, and return your own value:
${BANDS.split('\n')[2]}

THE CLAIMS (JSON):
${claimsOf(findings)}`

phase('Read')
log(`${DEPTH} audit: ${LENSES.length} lenses, ${LENSES.reduce((n, L) => n + L.slices.length, 0)} readers`)

const readOpts = (L, i) => ({ label: `read:${L.key}:${i + 1}`, phase: 'Read', schema: READ_SCHEMA, ...(L.agentType ? { agentType: L.agentType } : {}) })
const unread = []
const readLens = async (L) => {
  const reads = (await parallel(L.slices.map((slice, i) => () => agent(readPrompt(L, slice, i), readOpts(L, i)).then((r) => {
    if (!r) return null
    const opened = (r.files_read || []).join('\n')
    slice.filter((f) => !opened.includes(f)).forEach((f) => unread.push(`${L.key}: ${f}`))
    return r
  })))).filter(Boolean)
  if (!reads.length) return null
  return { key: L.key, lens: L.name, findings: reads.flatMap((r) => r.findings.map((f) => ({ ...f, lens: L.key }))), held: reads.flatMap((r) => r.held.map((h) => `${L.name}: ${h}`)) }
}
const attach = (read, verdicts) => {
  const v = {}
  ;((verdicts && verdicts.results) || []).forEach((x) => { v[x.id] = x })
  // A missing verdict is UNVERIFIED, never refuted and never confirmed.
  return { ...read, findings: read.findings.map((f) => (v[f.id] ? { ...f, verdict: v[f.id].verdict, artifact: v[f.id].artifact, refuter_why: v[f.id].why, harm: v[f.id].harm !== 'none' || f.harm === 'none' ? v[f.id].harm : f.harm, reader_harm: f.harm } : { ...f, verdict: 'UNVERIFIED' })) }
}

let done
if (DEPTH === 'full') {
  // One refuter per lens, pipelined: a lens is refuted the moment its slices land.
  done = (await pipeline(
    LENSES,
    (L) => readLens(L),
    (read, L) => {
      if (!read) return null
      if (!read.findings.length) return read
      return agent(refutePrompt(`The ${L.name} lens`, read.findings), { label: `refute:${L.key}`, phase: 'Refute', schema: REFUTE_SCHEMA }).then((v) => attach(read, v))
    },
  )).filter(Boolean)
} else {
  // Light: one refuter sees every claim, so it waits for all the reads (a real barrier).
  const reads = (await parallel(LENSES.map((L) => () => readLens(L)))).filter(Boolean)
  const all = reads.flatMap((r) => r.findings)
  const v = all.length ? await agent(refutePrompt('Several lenses', all), { label: 'refute:all', phase: 'Refute', schema: REFUTE_SCHEMA }) : null
  done = reads.map((r) => attach(r, v))
}

const dropped = LENSES.filter((L) => !done.find((d) => d.key === L.key)).map((L) => L.key)
if (dropped.length) log(`Lenses with no result: ${dropped.join(', ')}`)
if (unread.length) log(`Slice files a reader did not open (${unread.length}): ${unread.join('; ')}`)
const everything = done.flatMap((d) => d.findings)
const count = (v) => everything.filter((f) => f.verdict === v).length
log(`${everything.length} findings: ${count('CONFIRMED')} confirmed, ${count('PLAUSIBLE')} plausible, ${count('REFUTED')} refuted, ${count('UNVERIFIED')} unverified`)

// The synthesis groups and calibrates, and it is an editor: it returns one short record per
// finding (class, plain words, bands, what it merged), never the finding itself. The first
// run (CUL-3193) had it copy 177 findings through its own output, and every one came back
// abridged: no symbol, stub evidence, places cut. scripts/audit/findings.ts `rehydrate`
// joins each record to its sources by id, and carries any source the synthesis forgot.
const FINAL_FINDING = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    merged_from: { type: 'array', items: { type: 'string' } },
    cls: { type: 'string' },
    clsTitle: { type: 'string' },
    title: { type: 'string' },
    scenario: { type: 'string' },
    fix: { type: 'string' },
    payoff: { type: 'integer', enum: [1, 2, 3] },
    effort: { type: 'integer', enum: [1, 2, 3] },
  },
  required: ['id', 'merged_from', 'cls', 'clsTitle', 'title', 'scenario', 'fix', 'payoff', 'effort'],
}
const SYNTH_SCHEMA = {
  type: 'object',
  properties: {
    findings: { type: 'array', items: FINAL_FINDING },
    conflicts: { type: 'array', items: { type: 'object', properties: { topic: { type: 'string' }, sides: { type: 'array', items: { type: 'string' } }, pm_decision_needed: { type: 'string' } }, required: ['topic', 'sides', 'pm_decision_needed'] } },
    one_thing: { type: 'string' },
  },
  required: ['findings', 'conflicts', 'one_thing'],
}

const synthPrompt = (extra) => `You are the synthesis editor of an audit of the Culprit (Nyx) codebase (${A.issue}), writing for a product manager who is not an engineer and rules from plain sentences. Do not edit any repo file; never post anywhere.

Below is every finding from ${done.length} isolated lenses, each with a refuter's verdict and artifact. Return one short record for EVERY finding, refuted ones included: code downstream decides what the page shows, and a finding you drop is a finding nobody can audit. A record is the finding's "id" and your edits to it, nothing else: do NOT copy "where", "claim", "evidence", "artifact", "verdict", "basis", "harm" or "symbol" into it. Code joins each record back to its source by id, so those stay exactly as the reader and the refuter wrote them. Your job is four things:
1. MERGE findings that are the same defect seen by two lenses, or that share one root cause and one fix, into one record: keep one source's "id" and list every source id, its own included, in "merged_from" (an unmerged finding lists only itself). Do not merge two things that merely look alike: coincidental duplication is two findings.
2. CLASS every finding: "cls" is a short slug shared by every instance of one kind of problem (for example swallowed-sync-error, launch-path-work, unbounded-query, dead-flagged-feature), and "clsTitle" is that class in plain words a non-engineer reads cold, as the title of one issue ("Failed saves that tell nobody"). Several places with the same kind of problem share a cls even when each needs its own small fix.
3. CALIBRATE payoff and effort across lenses so a 3 means the same thing everywhere. Lenses overstate their own area. Use these definitions and move a band when the evidence does not support it:
${BANDS}
4. REWRITE "title", "scenario" and "fix" in plain English for the PM: no file paths or function names in the title or the scenario; the scenario is what a person meets. A finding that had no scenario keeps an empty one.
Then: list genuine conflicts between lenses (two lenses want incompatible things) with each side and the one decision the PM would have to make; never resolve one silently. And answer in "one_thing", in two sentences: if this team could fix only one thing this year, what should it be, and why.

Write in plain, direct English. No em dashes, and no hyphens used as dashes in prose.
${extra || ''}
THE FINDINGS (JSON):
${JSON.stringify(everything, null, 1)}`

phase('Synthesize')
const synth = await agent(synthPrompt(''), { label: 'synthesize', phase: 'Synthesize', schema: SYNTH_SCHEMA })
const held = done.flatMap((d) => d.held)
const agentsSoFar = LENSES.reduce((n, L) => n + L.slices.length, 0) + (DEPTH === 'full' ? done.filter((d) => d.findings.length).length : everything.length ? 1 : 0) + 1

if (DEPTH !== 'full' || !synth) {
  return { final: synth, depth: DEPTH, raw: everything, held, dropped_lenses: dropped, unread, agents: agentsSoFar }
}

phase('Completeness')
const CRITIC_SCHEMA = {
  type: 'object',
  properties: { gaps: { type: 'array', items: { type: 'object', properties: { what: { type: 'string' }, why_it_matters: { type: 'string' }, lens: { type: 'string', enum: LENSES.map((L) => L.key) }, files: { type: 'array', items: { type: 'string' } }, question: { type: 'string' } }, required: ['what', 'why_it_matters', 'lens', 'files', 'question'] } } },
  required: ['gaps'],
}
const sourceOf = new Map(everything.map((f) => [f.id, f]))
const critic = await agent(`You are the COMPLETENESS CRITIC of an audit of the Culprit (Nyx) codebase (${A.issue}). Do not edit any repo file; never post anywhere; scratch only under ${SP}/critic/.

Ask what this audit MISSED. Check the findings against: (a) the pack at ${A.pack}/PACK.md: every hotspot in its top ten, every cross folder coupled pair, each tool summary, and each line under "Not measured" (a gap the page must state, not a finding); (b) the slice files no reader opened: ${unread.length ? unread.join('; ') : 'none'}; (c) areas no lens was pointed at: read the repo's top level and ${REPO}/supabase/functions/ and name any folder with shipped code that no finding and no "held" line touches; (d) the two safety invariants in CLAUDE.md: is there shipped code where a failure could quiet a warning that no lens read? Return up to 4 gaps, each with the lens best placed to answer it (${LENSES.map((L) => L.key).join(', ')}), the five to eight files to read, and one precise question. Return none if the run covered what matters.

WHAT THE LENSES COULD NOT BREAK:
${list(held)}

THE FINDINGS (JSON):
${JSON.stringify(synth.findings.map((f) => ({ id: f.id, lens: (sourceOf.get(f.id) || {}).lens, cls: f.cls, title: f.title, where: (f.merged_from || [f.id]).flatMap((id) => (sourceOf.get(id) || { where: [] }).where), verdict: (sourceOf.get(f.id) || {}).verdict })), null, 1)}`, { label: 'completeness-critic', phase: 'Completeness', schema: CRITIC_SCHEMA })

const gaps = ((critic && critic.gaps) || []).slice(0, 4)
if (critic && critic.gaps && critic.gaps.length > 4) log(`Critic raised ${critic.gaps.length} gaps; following up the first 4`)
log(`Critic: ${gaps.length} gaps`)

const followups = (await parallel(gaps.map((g, i) => () => {
  const L = LENSES.find((x) => x.key === g.lens) || LENSES[0]
  return agent(`${COMMON}

YOUR LENS: ${L.name} (id prefix ${L.code}F${i + 1}; scratch dir ${SP}/${L.key}-followup-${i + 1}/)
${L.mandate}

This is a FOLLOW-UP. The completeness critic found a gap:
WHAT WAS MISSED: ${g.what}
WHY IT MATTERS: ${g.why_it_matters}
THE QUESTION: ${g.question}
READ THESE:
${list(g.files.map((f) => `${REPO}/${f}`))}
If the gap turns out to be covered, return zero findings and say so in "held".`, { label: `followup:${L.key}:${i + 1}`, phase: 'Completeness', schema: READ_SCHEMA, ...(L.agentType ? { agentType: L.agentType } : {}) })
    .then((r) => (r ? { key: L.key, lens: `${L.name} (follow-up)`, findings: r.findings.map((f) => ({ ...f, lens: L.key })), held: r.held.map((h) => `${L.name}: ${h}`) } : null))
}))).filter(Boolean)

const fuFindings = followups.flatMap((f) => f.findings)
let fu = []
if (fuFindings.length) {
  const v = await agent(refutePrompt('Follow-up reads', fuFindings), { label: 'refute:followups', phase: 'Completeness', schema: REFUTE_SCHEMA })
  fu = followups.flatMap((f) => attach(f, v).findings)
}

phase('Final')
let final = synth
if (fu.length) {
  final = (await agent(synthPrompt(`
THIS IS THE FINAL PASS. You already produced the synthesis below. Follow-up reads answered the completeness critic's gaps, and a refuter judged each. Return the complete synthesis again, one record per finding, with a record for each follow-up finding folded in under the same four rules. Keep every existing record's id, cls and bands unchanged unless a follow-up finding merges into it.

YOUR PREVIOUS SYNTHESIS (JSON):
${JSON.stringify(synth, null, 1)}

THE FOLLOW-UP FINDINGS, WITH VERDICTS (JSON):
${JSON.stringify(fu, null, 1)}
`), { label: 'final-synthesis', phase: 'Final', schema: SYNTH_SCHEMA })) || synth
}

return {
  final, first_synthesis: synth, depth: DEPTH, raw: everything, followups: fu, critic,
  held: [...held, ...followups.flatMap((f) => f.held)], dropped_lenses: dropped, unread,
  agents: agentsSoFar + 1 + gaps.length + (fuFindings.length ? 1 : 0) + (fu.length ? 1 : 0),
}
