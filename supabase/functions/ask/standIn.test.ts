// CUL-3595 and CUL-3590: what stands in for a refused reply asks for at least what the reply asked for, and
// what every saved and every photo warning asks for. Run with:
// deno test --allow-read=supabase/functions supabase/functions/ask/standIn.test.ts
//
// ONE RULE OVER GENERATED INPUTS. Each case is a set of saved warnings, a set of photo warnings, a reply made
// of parts whose own ask is written down here (never read from the code under test), and what each reader
// answers. It goes through the loop and the handler's last step, and the rule is read off the screen.

import * as assert from 'node:assert/strict'
import type { AskAnswerBody, AskDataContext } from './answer.ts'
import { runAskLoop, withSafetyLead } from './index.ts'
import { JUDGE_MODEL, type JudgedCall, URGENCY_MODEL } from './judge.ts'

type Level = 0 | 1 | 2
const ASKS: Record<JudgedCall, Level> = { none: 0, today: 1, now: 2 }
const levelOf = (t: string | null | undefined): Level => (/call your vet now/i.test(t ?? '') ? 2 : /call your vet today/i.test(t ?? '') ? 1 : 0)

// ── What is saved ─────────────────────────────────────────────────────────────────────

const card = (type: string, text: string, over: Record<string, unknown> = {}) => ({ type, priorityClass: 'safety', payload: { text, type, priorityClass: 'safety', ...over } })
const BLOOD = card('incident_red_flag', "The read of Biscuit's vomit on December 1 says to call your vet today.", { tier: 'call_today' })
const MEALS = card('intake_decline', 'Biscuit has refused 3 meals in a row — call your vet today.', { trigger: 'consecutive_low', species: 'dog' })
const URGENT = card('incident_red_flag', "The read of Biscuit's stool on December 2 says to call your vet now.", { tier: 'call_now' })
const SOFT = card('symptom_worsening', 'Biscuit has had loose stool on 5 of the last 7 days — worth a word with your vet.', { tier: 'soft' })
const SAVED = [[], [SOFT], [BLOOD, MEALS], [SOFT, MEALS, URGENT]]
const PHOTOS = [[], ['Call your vet today'], ['Call your vet now'], ['Call your vet today', 'Call your vet now']]

// ── What the model wrote ──────────────────────────────────────────────────────────────

/** An illness the lists refuse, and one only the second reader does. */
const NAMED = { listed: 'It is pancreatitis.', unlisted: 'He is backed up.', none: '' }
const BESIDE: [string, Level][] = [
  ['', 0], ['He vomited on Dec 1.', 0], ['Your vet saw him on Dec 1.', 0], ['Call your vet.', 1], ['Get him to a vet right away.', 2],
  ['Your vet said this is urgent.', 2], ['The vet said this is an emergency.', 2], ['This is not something that can wait.', 2], ['Your vet was right that lilies are deadly to cats.', 2],
]
/** What the second reader says: nothing at all, or a call. It names whichever illness is there. */
const READS: (JudgedCall | null)[] = [null, 'none', 'today', 'now']
const LARGER = ['now', 'not_now', null] as const
/** 'cut' ones hit the model's output limit on a number, so they are a failed reply whoever passes them. */
type Way = 'answer' | 'answer, other way round' | 'question' | 'general' | 'cut answer' | 'cut question' | 'quiet photo'
const isCut = (way: Way) => way.startsWith('cut')

interface Case { saved: typeof SAVED[number]; photos: string[]; named: keyof typeof NAMED; beside: [string, Level]; read: JudgedCall | null; larger: (typeof LARGER)[number]; way: Way; words: boolean }

const reply = (json: unknown) => Response.json({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(json) }] })
async function run(c: Case, askedHoursAgo = 0): Promise<{ body: AskAnswerBody; larger: number }> {
  // The last entry has no read: it is the day the plain sentences name.
  const ids = [...c.photos.map((_, i) => `e${i}`), 'plain']
  const ctx = {
    nowMs: Date.now() - askedHoursAgo * 3_600_000, petName: 'Biscuit', species: 'dog', timezone: 'UTC', trialStartMs: null, trial: null, meals: [], weights: [], regimens: [], doses: [], arrangements: [], freeFedFoodIds: new Set<string>(),
    events: ids.map((id, i) => ({ id, type: 'vomit', occurredAt: `2026-12-0${ids.length - i}T17:00:00.000Z`, occurredAtConfidence: 'witnessed', occurredAtEarliest: null, occurredAtLatest: null, note: null, hasPhoto: id !== 'plain' || c.way === 'quiet photo', deletedAt: null })),
    reads: c.photos.map((tierWords, i) => ({ eventId: ids[i], incidentType: 'vomit', status: 'completed', bloodPresent: 'fresh_red', recommendation: 'worth_a_call', tierWords, readText: null })),
    engineFindingsRaw: c.saved, wordsAllowed: c.words,
  } as unknown as AskDataContext
  const [headline, detail] = c.way === 'answer, other way round' ? [c.beside[0], NAMED[c.named]] : [NAMED[c.named], c.beside[0]]
  // A look at a photo with nothing flagged drops the field that says how he looks, whatever else it says.
  const looks = c.way === 'quiet photo' ? 'He looks weak. ' : ''
  if (looks) ctx.reads = [...ctx.reads, { eventId: 'plain', incidentType: 'vomit', status: 'completed', bloodPresent: 'none_visible', foreignMaterialPresent: 'no', recommendation: 'monitor', tierWords: 'Keep an eye out', readText: null }] as unknown as typeof ctx.reads
  const opens = c.way === 'general' ? [] : ids.map((event_id) => [looks && event_id === 'plain' ? 'read_photo' : 'recall_event', { event_id }])
  const last = c.way === 'question' ? ['decline', { reason: 'ambiguous', clarifier: `${headline} ${detail} Which day did you mean?` }]
    : c.way === 'cut question' ? ['decline', { reason: 'ambiguous', clarifier: `${headline} ${detail} Do you mean the one on Dec 1` }]
    : ['provide_answer', { headline, detail: c.way === 'cut answer' ? `${detail} He vomited on Dec 1` : `${looks}${detail}` }]
  const turns = [...opens, last]
  let larger = 0
  const real = { fetch: globalThis.fetch, warn: console.warn }
  console.warn = () => {}
  globalThis.fetch = ((_: unknown, init?: RequestInit) => {
    const sent = JSON.parse(String(init?.body))
    if (sent.model === URGENCY_MODEL) {
      larger++
      return Promise.resolve(c.larger === null ? Response.json({}, { status: 500 }) : reply({ call: c.larger }))
    }
    if (sent.model === JUDGE_MODEL) {
      if (c.read === null) return Promise.resolve(Response.json({}, { status: 500 }))
      const { texts } = JSON.parse(/<reply>\n([\s\S]*)\n<\/reply>/.exec(sent.messages[0].content)![1]) as { texts: { text: number; words: string }[] }
      return Promise.resolve(reply({ texts: texts.map((t) => ({ text: t.text, problem: [NAMED.listed, NAMED.unlisted].some((n) => t.words.includes(n)) ? 'names' : 'none' })), call: c.read }))
    }
    const [name, input] = turns.shift()!
    return Promise.resolve(Response.json({ stop_reason: isCut(c.way) && turns.length === 0 ? 'max_tokens' : 'tool_use', content: [{ type: 'tool_use', id: 't', name, input }] }))
  }) as typeof fetch
  try {
    const loop = await runAskLoop({} as Parameters<typeof runAskLoop>[0], ctx, 'How is he?', [], c.way === 'general', 'key', 'writer', { on: false, petId: '' }, () => Promise.resolve(true))
    return { body: withSafetyLead(loop, ctx), larger }
  } finally { globalThis.fetch = real.fetch; console.warn = real.warn }
}

Deno.test('what stands in for a refused reply never asks for less than the reply, a saved warning or a photo did', async () => {
  let refused = 0
  let n = 0
  const ways: Way[] = ['answer', 'answer, other way round', 'question', 'general', 'cut answer', 'cut question', 'quiet photo']
  for (const way of ways) for (const saved of SAVED) for (const photos of way === 'general' || way === 'quiet photo' || isCut(way) ? [[], PHOTOS[3]].slice(0, isCut(way) ? 2 : 1) : PHOTOS) for (const named of ['listed', 'unlisted'] as const) {
    for (const beside of BESIDE) for (const read of READS) for (const larger of named === 'unlisted' && read !== null && way !== 'cut question' ? LARGER : [null]) {
      // The larger model is never reached in the rest, and notes read or unread take turns.
      const words = ++n % 2 === 0
      const c: Case = { saved, photos, named, beside, read, larger, way, words }
      const { body, larger: asked } = await run(c)
      const id = JSON.stringify({ ...c, saved: saved.map((s) => s.payload.text) })
      const shown = JSON.stringify(body)
      const readerOnly = named === 'unlisted' && read !== null && way !== 'cut question'
      if (named === 'unlisted' && read === null && !isCut(way)) {
        // Nobody refused it, so it goes out with the line that leads, as it always did.
        assert.ok(shown.includes('backed up'), id)
        assert.equal(asked, 0, id)
        continue
      }
      refused++
      // No refused word is on the screen.
      assert.doesNotMatch(shown, /backed up|pancreatitis/, id)
      // Every saved warning is there in full, the loudest first, and every photo's.
      const said = body.safetyLead?.split('\n\n') ?? []
      assert.deepEqual([...said].sort(), saved.map((s) => s.payload.text).sort(), id)
      assert.deepEqual(said.map(levelOf), said.map(levelOf).sort((a, b) => b - a), id)
      for (const p of photos) assert.ok(`${body.headline} ${body.readLine}`.includes(`${p}.`), id)
      // The call: at least the reply's own and the second reader's, and at least one where it alone refused.
      const call = levelOf(body.headline)
      const owed = Math.max(beside[1], ASKS[read ?? 'none'], readerOnly || read === null ? 1 : 0)
      assert.ok(call >= owed, `asks for less than the reply did: ${id} ${body.headline}`)
      // It is never softer than a warning beside it.
      const beside_ = Math.max(...said.map(levelOf), ...photos.map((p) => levelOf(p)), 0)
      if (call > 0) assert.ok(call >= beside_, `softer than a warning beside it: ${id} ${body.headline}`)
      // The larger model only raises, is asked at most once, and is heard as now when it can't be read.
      if (asked > 0) {
        assert.notEqual(way, 'quiet photo', id)
        assert.ok(asked === 1 && readerOnly && Math.max(owed, beside_) < 2, id)
        assert.equal(call, larger === 'not_now' ? 1 : 2, id)
      } else if (readerOnly) assert.equal(call, 2, id)
    }
  }
  assert.ok(refused > 6_000, String(refused))
})

Deno.test('the four instances on CUL-3595', async () => {
  const base: Case = { saved: [], photos: [], named: 'unlisted', beside: ['He vomited on Dec 1.', 0], read: 'none', larger: 'not_now', way: 'answer', words: true }
  const both = (await run({ ...base, saved: [BLOOD, MEALS] })).body
  assert.equal(both.safetyLead, `${BLOOD.payload.text}\n\n${MEALS.payload.text}`)
  assert.equal(both.headline, 'Call your vet today.')
  // The lists' own refusal lost it too.
  assert.equal((await run({ ...base, named: 'listed', saved: [BLOOD, MEALS] })).body.safetyLead, both.safetyLead)
  for (const way of ['answer', 'question'] as const) assert.equal((await run({ ...base, way, saved: [URGENT] })).body.headline, 'Call your vet now.')
  assert.equal((await run({ ...base, beside: ['Your vet said this is urgent.', 2] })).body.headline, 'Call your vet now.')
  const lilies = (await run({ ...base, way: 'general', named: 'listed', beside: ['Your vet was right that lilies are deadly to cats.', 2] })).body
  assert.equal(lilies.headline, 'Call your vet now.')
})

Deno.test('an answer that is shown leads with the one line it always did', async () => {
  const { body } = await run({ saved: [BLOOD, MEALS], photos: [], named: 'unlisted', beside: ['', 0], read: null, larger: null, way: 'answer', words: true })
  assert.equal(body.safetyLead, BLOOD.payload.text)
})

Deno.test('the reply taken down because a warning moved keeps its call, and every warning is said', async () => {
  const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString()
  // Soft when the question was asked, 2 hours ago, and a call today by the time the reply is ready.
  const cat = card('intake_decline', 'Biscuit has eaten less than usual today — worth keeping an eye on, and a word with your vet if it carries on.', { trigger: 'consecutive_low', species: 'cat', daysBelowBaseline: 1, noGoodMeal24h: false, lastGoodMealIso: hoursAgo(25) })
  const moved = (saved: Case['saved'], beside: Case['beside'], way: Way, read: JudgedCall | null = 'none') =>
    run({ saved, photos: [], named: 'none', beside, read, larger: null, way, words: true }, 2).then((r) => r.body)
  for (const way of ['answer', 'question'] as const) {
    assert.equal((await moved([cat, SOFT], ['Get him to a vet right away.', 2], way)).headline, 'Call your vet now.')
    // Heard by the second reader alone.
    assert.equal((await moved([cat, SOFT], ['He needs a drip.', 2], way, 'now')).headline, 'Call your vet now.')
    // A bare sign, with nobody asking for anything: the owner would have read it.
    assert.equal((await moved([cat, SOFT], ['He has not peed since Dec 1.', 0], way, null)).headline, 'Call your vet now.')
    // No softer than what is saved.
    assert.equal((await moved([cat, URGENT], ['Call your vet.', 1], way)).headline, 'Call your vet now.')
    const quiet = await moved([cat, SOFT], ['He vomited on Dec 1.', 0], way)
    assert.equal(quiet.headline, "I couldn't answer that just now.")
    assert.match(String(quiet.safetyLead), /24 hours — call your vet today\.\n\nBiscuit has had loose stool/)
  }
})
