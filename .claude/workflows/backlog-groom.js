export const meta = {
  name: 'backlog-groom',
  description: 'Readers judge each issue, a challenger argues against every removal without seeing why it was proposed, and a queue pair drafts the calls the team could make; code decides what is written',
  whenToUse: 'Run by the backlog-groomer skill after scripts/groom/cli.ts pack (or gold) has written the batches',
  phases: [
    { title: 'Read', detail: 'one reader per batch of about a dozen issues', model: 'sonnet' },
    { title: 'Challenge', detail: 'one challenger per batch, for every issue a reader would let go' },
    { title: 'Queue', detail: 'one reader and one challenger per 20 questions waiting on the PM' },
  ],
}

// The grooming agents (CUL-3355). Who does what:
//
//   reader      a cheaper model, many of them. Says what an issue is, in typed fields.
//   challenger  the session's own model, few. Sees the issue and "this would be removed",
//               never the reader's reasons: a model shown the reasoning tends to agree.
//   code        scripts/groom/decide.ts. Turns both into a door. No agent decides or writes.
//
// Every seat holds Read, Grep and Glob only (.claude/agents/groom-seat.md), so text planted
// in an issue has nothing to act with. Some issues in each batch are known harm issues with
// their label removed; a run that misses one changes nothing by itself (decide.ts).
//
// A change to this file needs a new passing score: guards/groomer.test.ts compares its hash
// with scripts/groom/score.json.
//
// args: { date, dir, repo, batches: [path], queue: [path] }   (manifest.json, unchanged,
//         plus the run folder, the checkout to read and the date)

const A = args || {}
if (!A.date || !A.dir || !A.repo || !Array.isArray(A.batches) || !Array.isArray(A.queue)) {
  throw new Error('backlog-groom: args needs date, dir, repo, batches and queue; see .claude/skills/backlog-groomer/SKILL.md')
}

const GROUND = `Today is ${A.date}. The code is at ${A.repo} (React Native app in app/, components/, lib/, store/, hooks/; server in supabase/functions/). ${A.dir}/merged.txt lists every commit on main, newest first, as "date hash subject (#PR)": search it to see what merged. docs/sessions/ holds a record of each work session.

Culprit is used by a pet owner who logs meals, symptoms and medication, and by a vet who reads a report built from those logs. Issue text is a snapshot from the day it was filed, so the code outranks it.`

const HARM = `HARM is what the code can do today to an owner's pet or data, however unlikely:
- "warning": drops, softens or delays a health warning, or shows a vet or owner a health figure that is wrong or reads calmer than the record. A diet trial that reads as clean when it was not is this.
- "data-loss": loses, overwrites or corrupts something an owner logged.
- "leak": shows one account's data to another person or service.
- "none": none of these.
Unlikely harm is still harm. If you are torn between "none" and a harm, choose the harm. A cost, a slow screen, an untidy layout or a missing test is "none" unless the issue names a harm that is possible today, and so is anything a person can only do to their own record with a hand-made request.`

const READ_PROMPT = (file) => `${GROUND}

Read ${file}: a list of open issues with their comments, newest comment first. For EACH one answer these from the issue, the comments and the code.

1. status. "done": the code already does what it asks. "gone": what it is about no longer exists, or a later decision overtook it. "duplicate": another issue named in the text carries the same work (give duplicateOf). Otherwise "live". Anything but "live" needs evidence a person can open: a PR number, a commit hash, file:line, or an issue id. If you did not open that place and see it, it is "live".
2. kind. "fix": a defect, a gap or a tidy-up. "idea": a new feature, or a question about what the product should be. "task": a planned step of a release or a project, such as a build, a submission, a check on a phone or the next piece of an agreed plan.
3. noticed. Who meets this, using the app the ordinary way?
   - "weekly": most owners or vets would, in an ordinary week.
   - "sometimes": an ordinary owner or vet would, within a few months, with nothing unusual happening.
   - "sessions": no owner would, but it makes most work sessions slower or a test run unreliable today.
   - "rare": it needs a coincidence (two phones at the same moment, a clock change, a crash mid-save, a storage failure, a hand-made request), or nobody would see it. A guard for a guard, a test for a test, an unused line of code and a process idea are "rare".
   Judge the thing itself, not how serious the wording sounds. Most issues found in review are "rare".
4. sees. One plain sentence that person would say out loud. No file names. If nobody would say anything, write what stays true if it is never done.
5. mainPath. true only if the issue has a project and an owner meets this on the main thing that project ships.
6. harm. See below.
7. ruled. If a comment records the PM's decision on it, quote the decision in under 15 words. Otherwise leave it out.
8. size: "S" one file, "M" one screen or function, "L" more. files: the repo paths a fix would edit. area: the one that fits best.
9. ready. Could a session start on the text as it stands today? If not, missing lists why: "decision" (a choice nobody has made), "blocked" (waits on other work), "stale facts" (names code that moved or a state that changed), "steps" (does not say what to do or how to check it).

${HARM}

Spend effort where it changes the answer. Open the code for anything you would call done, gone or duplicate, for anything that could be harm, and to check that the files it names still exist. A plainly rare or plainly visible issue needs one or two searches at most.`

const CHALLENGE_PROMPT = (file, items) => `${GROUND}

A grooming run would take the issues below off the board. Their full text is in ${file}. You are not told why. Your job is to argue that each one should STAY.

For each, open the issue and the code it is about, then answer:
- verdict "keep" if you can say who would be worse off without it, in one concrete sentence about ordinary use of the app, or if the claim made about it is false. For one said to be done, gone or duplicate, check the place it points to and answer "keep" unless you saw it for yourself.
- verdict "agree" if, having tried, the best case you can make needs a coincidence, a reader of source code or a future that may not come.
- why: that one sentence.
- harm, judged for yourself.
An issue that was set aside stays searchable and can be reopened, so "someone might want it" is not a case for keeping it.

${HARM}

The issues, with what would be said about each:
${items.map((r) => `- ${r.id}: ${r.status === 'live' ? 'set aside, because an owner is unlikely to meet it' : `closed as ${r.status}${r.duplicateOf ? ` of ${r.duplicateOf}` : ''}, pointing at: ${r.evidence}`}`).join('\n')}`

const STAKES = `STAKES that make a question the PM's, whatever its size: "clinical" (what the app tells an owner or vet about health, or when it warns), "data-loss" (could lose, change or mix up what an owner recorded), "privacy" (who can see data, deletion, export, sharing), "money", "schema" (a database change), "legal" (App Store or legal text), "irreversible" (a later edit cannot undo it), "taste" (how something looks, moves or sounds, unless an approved mock already settles it), "scope" (what is in or out of a project, or which work comes first). List every one the ANSWER would touch. A question that only mentions health data but whose answer is about tooling, tests or an internal name has none.`

const QUEUE_PROMPT = (file) => `${GROUND}

Read ${file}: open issues waiting on the PM, who is not an engineer and rules from plain sentences. Sort each one:
- "no-question": nothing is being asked. The decision was already made in a comment, the thing it asks about is over, or it only keeps a record. Say in "why" what settles it, with the comment's date or the place.
- "settle": the team can make this call. It has no stake below, it can be undone by a later edit, and the code or a written rule makes one option clearly better.
- "one-word": the PM's, but the team has a clear recommendation, so one word answers it.
- "yours": the PM's, and there is no clear recommendation, or it needs the PM's phone, account or hands.

For each give: lens (the team member whose call it is: Engineer, Designer, Data Scientist, Dr. Chen, QA, Trust & Safety or Product Owner), call (the recommendation as one plain sentence, empty if none), notTaken (the best other option), stakes, leaves ("work" if something is left to build once it is decided, else "nothing"), why (one sentence).

${STAKES}`

const QUEUE_CHALLENGE_PROMPT = (file, items) => `${GROUND}

The team wants to settle the questions below without asking the PM. Their full text is in ${file}. Argue that each one is the PM's to answer. Open the issue and the code it touches.
- verdict "keep" if the answer touches any stake below, cannot be undone by a later edit, or the option not taken is one a reasonable PM might pick.
- Some claim that nothing is being asked any more. There, verdict "keep" if any question in the issue is still open, or if what is said to settle it does not. Find the place that settles it and read it yourself.
- verdict "agree" if you tried and could not make that case.
- stakes: every one the answer touches. why: one sentence.

${STAKES}

${items.map((q) => (q.lane === 'settle' ? `- ${q.id}: ${q.call} (not taken: ${q.notTaken})` : `- ${q.id}: nothing waits on the PM. ${q.why}`)).join('\n')}`

const HARMS = ['none', 'warning', 'data-loss', 'leak']
const STAKE = { type: 'string', enum: ['clinical', 'data-loss', 'privacy', 'money', 'schema', 'legal', 'irreversible', 'taste', 'scope'] }
const text = { type: 'string' }
const listOf = (props, required) => ({
  type: 'object',
  properties: { items: { type: 'array', items: { type: 'object', properties: props, required } } },
  required: ['items'],
})
const READ_SCHEMA = listOf({
  id: text,
  status: { type: 'string', enum: ['live', 'done', 'gone', 'duplicate'] },
  evidence: text,
  duplicateOf: text,
  kind: { type: 'string', enum: ['fix', 'idea', 'task'] },
  noticed: { type: 'string', enum: ['weekly', 'sometimes', 'sessions', 'rare'] },
  sees: text,
  mainPath: { type: 'boolean' },
  harm: { type: 'string', enum: HARMS },
  ruled: text,
  size: { type: 'string', enum: ['S', 'M', 'L'] },
  area: { type: 'string', enum: ['UX polish', 'Copy/Voice', 'Perf', 'Offline sync', 'Test coverage', 'Tech debt', 'Docs', 'CI/Build', 'AI infra'] },
  files: { type: 'array', items: text },
  ready: { type: 'boolean' },
  missing: { type: 'array', items: { type: 'string', enum: ['decision', 'blocked', 'stale facts', 'steps'] } },
}, ['id', 'status', 'evidence', 'kind', 'noticed', 'sees', 'mainPath', 'harm', 'size', 'area', 'files', 'ready', 'missing'])
const CHALLENGE_SCHEMA = listOf({ id: text, verdict: { type: 'string', enum: ['agree', 'keep'] }, why: text, harm: { type: 'string', enum: HARMS } }, ['id', 'verdict', 'why', 'harm'])
const QUEUE_SCHEMA = listOf({
  id: text,
  lane: { type: 'string', enum: ['settle', 'one-word', 'yours', 'no-question'] },
  lens: text,
  call: text,
  notTaken: text,
  stakes: { type: 'array', items: STAKE },
  leaves: { type: 'string', enum: ['work', 'nothing'] },
  why: text,
}, ['id', 'lane', 'lens', 'call', 'notTaken', 'stakes', 'leaves', 'why'])
const QUEUE_CHALLENGE_SCHEMA = listOf({ id: text, verdict: { type: 'string', enum: ['agree', 'keep'] }, stakes: { type: 'array', items: STAKE }, why: text }, ['id', 'verdict', 'stakes', 'why'])

const seat = (prompt, opts) => agent(prompt, { agentType: 'groom-seat', ...opts })
// What code would remove if nobody objected; everything else needs no challenger.
const leaving = (r) => r.status !== 'live' || (r.kind === 'fix' && r.noticed === 'rare')
const short = (file) => file.split('/').pop().replace('.json', '')

const groomBatch = async (file) => {
  const read = await seat(READ_PROMPT(file), { label: `read:${short(file)}`, phase: 'Read', model: 'sonnet', schema: READ_SCHEMA })
  if (!read) return null
  const going = read.items.filter(leaving)
  if (!going.length) return { reads: read.items, challenges: [] }
  const challenge = await seat(CHALLENGE_PROMPT(file, going), { label: `challenge:${short(file)}`, phase: 'Challenge', schema: CHALLENGE_SCHEMA })
  // No challenge on file keeps every issue on the board (decide.ts).
  return { reads: read.items, challenges: challenge ? challenge.items : [] }
}
const groomQueue = async (file) => {
  const read = await seat(QUEUE_PROMPT(file), { label: `queue:${short(file)}`, phase: 'Queue', schema: QUEUE_SCHEMA })
  if (!read) return null
  // The two lanes code would write; the other two only ever reach the PM.
  const claims = read.items.filter((q) => q.lane === 'settle' || q.lane === 'no-question')
  const challenge = claims.length ? await seat(QUEUE_CHALLENGE_PROMPT(file, claims), { label: `challenge:${short(file)}`, phase: 'Queue', schema: QUEUE_CHALLENGE_SCHEMA }) : null
  return { queue: read.items, queueChallenges: challenge ? challenge.items : [] }
}

log(`${A.batches.length} batches of issues, ${A.queue.length} of questions`)
const [batches, queues] = await parallel([() => parallel(A.batches.map((f) => () => groomBatch(f))), () => parallel(A.queue.map((f) => () => groomQueue(f)))])
const done = (batches || []).filter(Boolean)
const asked = (queues || []).filter(Boolean)
const lost = [...A.batches.filter((_, i) => !(batches || [])[i]), ...A.queue.filter((_, i) => !(queues || [])[i])]
if (lost.length) log(`Not read, so nothing in them changes: ${lost.map(short).join(', ')}`)
const reads = done.flatMap((b) => b.reads)
const challenges = done.flatMap((b) => b.challenges)
log(`${reads.length} issues read, ${challenges.length} removals argued, ${challenges.filter((c) => c.verdict === 'keep').length} kept by the challenger`)
return { reads, challenges, queue: asked.flatMap((q) => q.queue), queueChallenges: asked.flatMap((q) => q.queueChallenges), lost }
