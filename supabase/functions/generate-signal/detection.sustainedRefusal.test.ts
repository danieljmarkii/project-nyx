// The sustained-refusal floor (the stopgap for a record with no good meals, so no baseline to fall
// from). adversarial-reviewer pass 2 on VR2-13 (P2b, P7, P10b): a cat with 60 rated meals over 30
// days, every one picked at or refused, raised no intake flag, because ②'s two triggers both
// compare against the pet's own normal and this cat has none. The floor fires on the record
// itself. Two rules since CUL-2394 (PM ruling (a), 2026-11-29): a dog's is 72 hours, three meals,
// two days; every other species counts only what came after its last meal eaten well, 24 hours past
// that meal, one refusal or two poor meals. Each boundary below is derived from the shipped config,
// never retyped (C-34).

import { strict as assert } from 'node:assert'
import {
  DEFAULT_CONFIG,
  detectIntakeDecline,
  detectSignals,
  intakeFloorCrossingMs,
  type DetectionInput,
  type FeedingArrangement,
  type IntakeRating,
  type MealEvent,
  type Species,
} from './detection.ts'
import { sustainedRefusalSentence, templateCarried, templateIntakeDecline, validatePhrasing } from './phrasing.ts'

const { cat: CAT, dog: DOG } = DEFAULT_CONFIG.intakeDecline.sustainedRefusal
const MS_PER_HOUR = 3_600_000
const NOW = '2026-07-30T20:00:00.000Z'
const NOW_MS = Date.parse(NOW)
const WET = 'f-wet'
const KIBBLE = 'f-kibble'

let seq = 0
/** A meal `hoursAgo` before NOW. */
function meal(hoursAgo: number, rating: IntakeRating | null, foodItemId = WET): MealEvent {
  seq += 1
  return {
    id: `m${seq}`,
    occurredAt: new Date(NOW_MS - hoursAgo * MS_PER_HOUR).toISOString(),
    foodItemId,
    primaryProtein: 'chicken',
    intakeRating: rating,
    foodType: 'meal',
    foodLabel: foodItemId === WET ? 'Wet food' : 'Kibble',
  }
}

function input(species: Species, mealEvents: MealEvent[], extra: Partial<DetectionInput> = {}): DetectionInput {
  return {
    pet: { name: 'Nyx', species, dietTrialActive: false },
    symptomEvents: [],
    mealEvents,
    now: NOW,
    timezone: 'UTC',
    ...extra,
  }
}

/** The P2b cat: two rated meals a day for 30 days, alternating picked and refused. */
function p2bCat(): MealEvent[] {
  const meals: MealEvent[] = []
  for (let d = 0; d < 30; d++) {
    meals.push(meal(d * 24 + 2, d % 2 === 0 ? 'picked' : 'refused'), meal(d * 24 + 12, 'refused'))
  }
  return meals
}

Deno.test('the P2b cat: 60 meals over 30 days, none eaten well, raises the floor', () => {
  const meals = p2bCat()
  assert.equal(meals.length, 60)
  const out = detectIntakeDecline(input('cat', meals))
  assert.equal(out.length, 1, 'one intake card, the floor')
  const f = out[0]
  assert.equal(f.trigger, 'sustained_refusal')
  assert.equal(f.priorityClass, 'safety')
  assert.equal(f.lastFullMealIso, null, 'no full meal anywhere in the record')
  const r = f.sustainedRefusal
  assert.ok(r)
  // Inside 72 h: hours 2, 12, 26, 36, 50, 60 (74 is out).
  assert.equal(r.meals, 6)
  assert.equal(r.days, 3)
  assert.equal(r.refused + r.picked, r.meals)
  assert.equal(r.windowHours, CAT.windowHours, 'a month past any good meal, the span is the rule\'s cap')
  assert.equal(r.opensAtGoodMeal, false)
})

Deno.test('the floor reaches the ranked Signal, and leads the safety band', () => {
  const ranked = detectSignals(input('cat', p2bCat()))
  const intake = ranked.filter(({ finding }) => finding.type === 'intake_decline')
  assert.equal(intake.length, 1)
  assert.equal((intake[0].finding as { trigger: string }).trigger, 'sustained_refusal')
})

Deno.test('a thin record below ②\'s coverage floor still fires: three refusals on two days', () => {
  const meals = [meal(2, 'refused'), meal(20, 'picked'), meal(30, 'refused')]
  assert.ok(meals.length < DEFAULT_CONFIG.intakeDecline.minRatedMealsForBaseline, 'the fixture is under the coverage floor')
  const out = detectIntakeDecline(input('cat', meals))
  assert.equal(out.length, 1)
  assert.equal(out[0].trigger, 'sustained_refusal')
  assert.equal(out[0].sustainedRefusal?.meals, 3)
})

const floorOf = (species: Species, meals: MealEvent[], extra: Partial<DetectionInput> = {}) =>
  detectIntakeDecline(input(species, meals, extra)).find((f) => f.trigger === 'sustained_refusal')

Deno.test('a dog one meal under its meal floor is silent (and that silence is not an all-clear)', () => {
  const meals = [meal(2, 'refused'), meal(30, 'refused')]
  assert.equal(meals.length, DOG.minMeals - 1)
  assert.deepEqual(detectIntakeDecline(input('dog', meals)), [])
})

Deno.test('a dog\'s one bad night on a single local day does not fire the floor', () => {
  // Three refusals inside one UTC day (NOW is 20:00 UTC): hours 1, 5 and 9 ago.
  const meals = [meal(1, 'refused'), meal(5, 'refused'), meal(9, 'refused')]
  assert.equal(new Set(meals.map((m) => m.occurredAt.slice(0, 10))).size, 1)
  assert.equal(DOG.minDays, 2)
  assert.equal(floorOf('dog', meals), undefined)
  // The same three across local midnight in New York fall on two of the OWNER's days and fire.
  assert.ok(floorOf('dog', [meal(1, 'refused'), meal(5, 'refused'), meal(23, 'refused')], { timezone: 'America/New_York' }))
})

// ── CUL-2394, ruling (a): the cat's clock runs from her last meal eaten well ─────────────

Deno.test('CUL-2394: one, two and three rated meals a day: silent 23 hours past the good meal, the floor at 25', () => {
  // `since` = hours after the good meal at which she refused (once), or picked at (twice or more).
  const cases: { name: string; poor: [number, IntakeRating][] }[] = [
    { name: 'one a day', poor: [[22, 'refused']] },
    { name: 'two a day', poor: [[10, 'picked'], [22, 'picked']] },
    { name: 'three a day', poor: [[5, 'picked'], [10, 'some'], [22, 'some']] },
  ]
  for (const { name, poor } of cases) {
    for (const [hours, fires] of [[23, false], [CAT.minHoursSinceGoodMeal, true], [25, true]] as const) {
      const meals = [meal(hours, 'all'), ...poor.map(([after, rating]) => meal(hours - after, rating))]
      for (const species of ['cat', 'other'] as const) {
        const f = floorOf(species, meals)
        assert.equal(f !== undefined, fires, `${species}, ${name}, ${hours} h`)
        if (!f) continue
        assert.equal(f.sustainedRefusal?.meals, poor.length)
        assert.equal(f.sustainedRefusal?.windowHours, hours, 'the hours since her last good meal, so an old build\'s sentence is true')
        assert.equal(f.sustainedRefusal?.opensAtGoodMeal, true)
      }
      assert.equal(floorOf('dog', meals), undefined, `a dog does not change: ${name}, ${hours} h`)
    }
  }
})

Deno.test('CUL-2394: one meal fires for refused only; picked at or ate some needs two, one of them picked at', () => {
  assert.equal(CAT.minRefusedMeals, 1)
  assert.equal(CAT.minPoorMeals, 2)
  const good = meal(30, 'most')
  assert.ok(floorOf('cat', [good, meal(6, 'refused')]))
  assert.equal(floorOf('cat', [good, meal(6, 'picked')]), undefined)
  assert.equal(floorOf('cat', [good, meal(6, 'some')]), undefined)
  assert.ok(floorOf('cat', [good, meal(16, 'some'), meal(6, 'picked')]))
  assert.equal(floorOf('cat', [good, meal(16, 'some'), meal(6, 'some')]), undefined, 'half-eaten meals alone never call')
})

Deno.test('CUL-2394: meals before the last good meal are not counted, and an "ate it all" is never followed by the card', () => {
  // Pass 2 of 2026-11-22: refusals, then "ate it all", then no more ratings. A day later the good
  // meal is outside 24 hours while the refusals are still inside 72; the card must not come back.
  for (const hoursSince of [1, 25, 40]) {
    const meals = [meal(hoursSince, 'all'), meal(hoursSince + 12, 'refused'), meal(hoursSince + 24, 'refused')]
    assert.equal(floorOf('cat', meals), undefined, `${hoursSince} h after the good meal`)
  }
})

Deno.test('CUL-2394: a cat new to the app: the clock starts at her first rating', () => {
  assert.equal(floorOf('cat', [meal(10, 'picked'), meal(1, 'refused')]), undefined, 'ten hours of logging')
  assert.equal(floorOf('cat', [meal(23.9, 'refused'), meal(1, 'refused')]), undefined)
  const f = floorOf('cat', [meal(24.5, 'refused'), meal(1, 'refused')])
  assert.equal(f?.sustainedRefusal?.windowHours, 25, 'rounded up, so the span holds the first rating it counts')
  assert.equal(f?.sustainedRefusal?.opensAtGoodMeal, false)
  assert.equal(floorOf('cat', [meal(25.5, 'all'), meal(1, 'refused')])?.sustainedRefusal?.windowHours, 25, 'rounded down, so the span leaves the good meal out')
})

Deno.test('CUL-2394: the 24 hours run to now, so a lapsed owner\'s card holds for 72 hours past the last rating', () => {
  // Pass 2's quiet break: the last rating is 23 hours after the good meal, then nothing is logged.
  const good = Date.parse('2026-07-27T08:00:00.000Z')
  const at = (h: number, rating: IntakeRating): MealEvent => ({ ...meal(0, rating), occurredAt: new Date(good + h * MS_PER_HOUR).toISOString() })
  for (const ratings of [['refused', 'refused'], ['picked', 'picked']] as const) {
    const meals = [at(0, 'all'), at(12, ratings[0]), at(23, ratings[1])]
    const run = (h: number) =>
      detectIntakeDecline({ ...input('cat', meals), now: new Date(good + h * MS_PER_HOUR).toISOString() }).find((f) => f.trigger === 'sustained_refusal')
    for (const [h, fires] of [[23.5, false], [24, true], [60, true], [84.5, true], [94.9, true], [95.1, false]] as const) {
      assert.equal(run(h) !== undefined, fires, `${ratings.join('+')} at ${h} h`)
    }
  }
  // The picked pair past 84 hours is the anchored window's: it names its own end and span.
  const held = detectIntakeDecline({ ...input('cat', [at(0, 'all'), at(12, 'picked'), at(23, 'picked')]), now: new Date(good + 90 * MS_PER_HOUR).toISOString() })[0]
  assert.equal(held.sustainedRefusal?.anchoredToLastRating, true)
  assert.match(templateIntakeDecline(held, 'Nyx'), /in the 23 hours to July 28: 2 meals on 2 days \(2 picked at\)/)
})

Deno.test('CUL-2394 property: every record the shipped stopgap raised for a cat still raises, but one with under 24 hours of ratings', () => {
  // The stopgap is the dog's rule, run on the same record; the only delay the ruling allows is a new cat's.
  let a = 7
  const r = () => {
    a = (a * 1103515245 + 12345) % 2147483648
    return a / 2147483648
  }
  const RATINGS: IntakeRating[] = ['refused', 'refused', 'picked', 'picked', 'some', 'most', 'all']
  let stopgap = 0
  let newCat = 0
  let earlier = 0
  for (let i = 0; i < 4000; i++) {
    const span = 6 + r() * 150
    const goodRate = r() < 0.6 ? 5 : RATINGS.length
    const meals = Array.from({ length: 1 + Math.floor(r() * 12) }, () => meal(Math.floor(r() * span * 4) / 4, RATINGS[Math.floor(r() * goodRate)]))
    const was = floorOf('dog', meals) !== undefined
    const is = floorOf('cat', meals) !== undefined
    if (is && !was) earlier++
    if (!was) continue
    stopgap++
    if (is) continue
    const first = Math.max(...meals.map((m) => (NOW_MS - Date.parse(m.occurredAt)) / MS_PER_HOUR))
    assert.ok(first < CAT.minHoursSinceGoodMeal, `record ${i} lost its card ${first} h after its first rating`)
    newCat++
  }
  assert.ok(stopgap > 500 && newCat > 10 && earlier > 500, `non-vacuous: ${stopgap}, ${newCat}, ${earlier}`)
})

Deno.test('CUL-2394 pass 1: five refusals never read as one as the owner stops rating', () => {
  const meals = [71, 83, 95, 107, 119].map((h) => meal(h, 'refused'))
  const f = floorOf('cat', meals)
  assert.deepEqual(
    { meals: f?.sustainedRefusal?.meals, days: f?.sustainedRefusal?.days, anchored: f?.sustainedRefusal?.anchoredToLastRating },
    { meals: 5, days: 3, anchored: true },
  )
})

Deno.test('CUL-2394 pass 1: the owner\'s midnight, when the window at the last rating opens, is a crossing too', () => {
  // Picked 80 hours ago, "some" 10 hours ago, nothing eaten well: silent until today is yesterday.
  const meals = [meal(80, 'picked'), meal(10, 'some')]
  for (const [timezone, midnight] of [['UTC', '2026-07-31T00:00:00.000Z'], ['America/New_York', '2026-07-31T04:00:00.000Z']] as const) {
    assert.equal(floorOf('cat', meals, { timezone }), undefined)
    assert.equal(intakeFloorCrossingMs(input('cat', meals, { timezone })), Date.parse(midnight), timezone)
  }
})

Deno.test('CUL-2394 pass 1: a carried floor card says refusing when every counted meal was refused', () => {
  const refused = floorOf('cat', [meal(30, 'all'), meal(6, 'refused')])!
  assert.match(templateCarried(refused, 'Nyx', NOW), /showed refusing every meal you rated — call your vet today\./)
  const mixed = floorOf('cat', p2bCat())!
  assert.match(templateCarried(mixed, 'Nyx', NOW), /showed meals refused and none you rated eaten well — call your vet today\./)
})

Deno.test('CUL-2394 pass 2: part of a dinner, then every meal refused: refusal leads the card, and time alone never changes it', () => {
  // All of yesterday's breakfast, some of (or picked at) dinner, both meals today refused.
  for (const dinner of ['some', 'picked'] as const) {
    const meals = [meal(36, 'all'), meal(26, dinner), meal(12, 'refused'), meal(2, 'refused')]
    const f = floorOf('cat', meals)!
    assert.equal(f.sustainedRefusal?.refusedRun, 2)
    assert.match(templateIntakeDecline(f, 'Mo'), /^Mo refused the last 2 meals you watched and rated, and hasn't eaten well at any in the last 36 hours: 3 meals on 2 days \(2 refused, 1 [a-z ]+\) — call your vet today\.$/)
    assert.match(templateCarried(f, 'Mo', NOW), /showed meals refused and none you rated eaten well — call your vet today/)
    for (const later of [0, 6, 30, 50, 65]) {
      const at = detectIntakeDecline({ ...input('cat', meals), now: new Date(NOW_MS + later * MS_PER_HOUR).toISOString() }).find((x) => x.trigger === 'sustained_refusal')
      const r = at?.sustainedRefusal
      assert.match(at ? templateIntakeDecline(at, 'Mo') : '', /^Mo refused (the last 2 meals|every meal)/, `${later} h later the card still leads with refusal`)
      assert.ok(r)
    }
  }
  assert.equal(floorOf('cat', [meal(36, 'all'), meal(12, 'refused'), meal(2, 'picked')])?.sustainedRefusal?.refusedRun, 0)
  // Refusals with a pick among them: the run at the end is one of several, so the counts lead instead.
  const broken = floorOf('cat', [meal(50, 'all'), meal(40, 'refused'), meal(30, 'refused'), meal(20, 'picked'), meal(4, 'refused')])!
  assert.match(templateIntakeDecline(broken, 'Mo'), /^Mo hasn't eaten well at any meal .*\(3 refused, 1 picked at\)/)
})

Deno.test('CUL-2394 pass 2: an owner who has rated a free-fed bowl for weeks is not new, so the clock is not her first watched meal', () => {
  const bowl: FeedingArrangement = {
    id: 'a-old', primaryProtein: 'chicken', activeFrom: '2026-07-01', activeUntil: null, foodItemId: KIBBLE,
    createdAt: '2026-07-01T00:00:00.000Z', endedAt: null,
  }
  const wet = [meal(17, 'refused'), meal(8, 'refused'), meal(1, 'refused')]
  const bowls = Array.from({ length: 20 }, (_, d) => meal(d * 24 + 20, 'all', KIBBLE))
  assert.equal(floorOf('cat', wet, { feedingArrangements: [bowl] }), undefined, 'with no bowl ratings she is new')
  const f = floorOf('cat', [...bowls, ...wet], { feedingArrangements: [bowl] })
  assert.equal(f?.sustainedRefusal?.meals, 3, 'the bowl starts the clock and is never counted')
  assert.equal(f?.sustainedRefusal?.windowHours, CAT.windowHours)
})

Deno.test('CUL-2394: the crossing instant is when the silent floor will hold with nothing more logged', () => {
  const silent = [meal(23, 'all'), meal(11, 'refused')]
  const crossing = intakeFloorCrossingMs(input('cat', silent))
  assert.equal(crossing, NOW_MS + MS_PER_HOUR)
  const at = (ms: number) => detectIntakeDecline({ ...input('cat', silent), now: new Date(ms).toISOString() })
  assert.equal(at(crossing! - 1).some((f) => f.trigger === 'sustained_refusal'), false)
  assert.equal(at(crossing!)[0]?.trigger, 'sustained_refusal')
  // None when it holds already, will not hold, has nothing rated, or the pet is a dog.
  assert.equal(intakeFloorCrossingMs(input('cat', [meal(25, 'all'), meal(11, 'refused')])), null)
  assert.equal(intakeFloorCrossingMs(input('cat', [meal(23, 'all'), meal(11, 'picked')])), null)
  assert.equal(intakeFloorCrossingMs(input('cat', [meal(3, 'all')])), null)
  assert.equal(intakeFloorCrossingMs(input('cat', [])), null)
  // Nor one in the past: she met the floor days ago and her refusals have aged out. A past instant
  // would expire the row as it was written, and every open would rebuild it.
  assert.equal(intakeFloorCrossingMs(input('cat', [meal(100, 'refused'), meal(90, 'refused')])), null)
  assert.equal(intakeFloorCrossingMs(input('dog', silent)), null)
  // A new cat crosses 24 hours after her first rating.
  assert.equal(intakeFloorCrossingMs(input('cat', [meal(10, 'refused')])), NOW_MS + 14 * MS_PER_HOUR)
})

Deno.test('CUL-2404 (a): only "ate most" or better stands the floor down; "ate some" is counted', () => {
  for (const better of ['most', 'all'] as const) {
    const meals = [meal(2, 'refused'), meal(20, 'picked'), meal(30, 'refused'), meal(40, better)]
    assert.equal(detectIntakeDecline(input('cat', meals))[0]?.sustainedRefusal?.meals, 3, 'a cat is a day past it, and fires')
    assert.deepEqual(
      detectIntakeDecline(input('dog', meals)).filter((f) => f.trigger === 'sustained_refusal'),
      [],
      `a meal rated ${better} was eaten well`,
    )
  }
  // The B2 cat: picked and refused with an "ate some" in the window still fires, and says so.
  const withSome = detectIntakeDecline(input('cat', [meal(2, 'refused'), meal(20, 'picked'), meal(30, 'refused'), meal(40, 'some')]))
  assert.equal(withSome[0]?.trigger, 'sustained_refusal')
  assert.deepEqual(
    { meals: withSome[0].sustainedRefusal?.meals, some: withSome[0].sustainedRefusal?.some },
    { meals: 4, some: 1 },
  )
  assert.match(templateIntakeDecline(withSome[0], 'Nyx'), /\(2 refused, 1 picked at, 1 ate some\)/)
})

Deno.test('half-eaten meals alone never raise the call-today card: at least one refused or picked at', () => {
  const meals = [meal(2, 'some'), meal(20, 'some'), meal(30, 'some'), meal(44, 'some')]
  assert.deepEqual(detectIntakeDecline(input('cat', meals)).filter((f) => f.trigger === 'sustained_refusal'), [])
  const oneRefusal = [...meals, meal(50, 'refused')]
  assert.equal(detectIntakeDecline(input('cat', oneRefusal))[0]?.trigger, 'sustained_refusal')
})

Deno.test('CUL-2404 (a): lapsed logging keeps the floor for up to 72 hours past the last rating', () => {
  // Refusals, then nothing rated: the last rating is 50 hours before now.
  const lapsed = [meal(50, 'refused'), meal(62, 'refused'), meal(74, 'picked'), meal(86, 'refused')]
  const f = detectIntakeDecline(input('cat', lapsed))[0]
  assert.equal(f?.trigger, 'sustained_refusal')
  // A cat's refusals still inside the 72 hours to now would qualify alone, but would read as fewer: the
  // window at the last rating holds the whole run, so it is the one stated (CUL-2394, pass 1).
  assert.equal(f.sustainedRefusal?.anchoredToLastRating, true)
  assert.equal(f.sustainedRefusal?.meals, 4)
  const dog = detectIntakeDecline(input('dog', lapsed))[0]
  assert.equal(dog.sustainedRefusal?.meals, 4, 'the window ends at the last rating and reaches 72 hours back from it')
  assert.equal(dog.sustainedRefusal?.anchoredToLastRating, true)
  assert.equal(dog.sustainedRefusal?.endIso, lapsed[0].occurredAt)
  assert.match(templateIntakeDecline(dog, 'Nyx'), /in the 72 hours to July 28:/)
  // Past the bound the window ends at now, and an empty window is silence.
  const old = [meal(CAT.windowHours + 1, 'refused'), meal(CAT.windowHours + 12, 'refused'), meal(CAT.windowHours + 30, 'refused')]
  assert.equal(CAT.windowHours, DOG.windowHours)
  for (const species of ['cat', 'dog'] as const) assert.equal(floorOf(species, old), undefined)
})

Deno.test('a good meal older than the window does not stand it down', () => {
  const meals = [meal(DOG.windowHours + 1, 'all'), meal(2, 'refused'), meal(20, 'picked'), meal(30, 'refused')]
  const out = detectIntakeDecline(input('dog', meals))
  assert.equal(out[0]?.trigger, 'sustained_refusal')
  assert.equal(out[0].sustainedRefusal?.meals, 3, 'the old meal is outside the count')
  assert.ok(floorOf('cat', meals))
  assert.equal(out[0].lastFullMealIso, meals[0].occurredAt, 'and is the last full meal the report names')
})

Deno.test('an unrated meal is unknown: it neither counts nor stands the floor down', () => {
  const meals = [meal(2, 'refused'), meal(10, null), meal(20, 'picked'), meal(30, 'refused')]
  const out = detectIntakeDecline(input('cat', meals))
  assert.equal(out[0]?.sustainedRefusal?.meals, 3)
})

Deno.test('a free-fed bowl is not a watched meal: its "all" stands nothing down, its refusal counts for nothing', () => {
  const bowl: FeedingArrangement = {
    id: 'a1',
    primaryProtein: 'chicken',
    activeFrom: '2026-07-01',
    activeUntil: null,
    foodItemId: KIBBLE,
    createdAt: '2026-07-01T00:00:00.000Z',
    endedAt: null,
  }
  const withAll = [meal(2, 'refused'), meal(20, 'picked'), meal(30, 'refused'), meal(25, 'all', KIBBLE)]
  // Without the bowl on file the kibble "all" is a watched meal and stands the floor down: the
  // fixture reaches the exclusion.
  assert.equal(floorOf('dog', withAll), undefined)
  assert.ok(floorOf('dog', withAll, { feedingArrangements: [bowl] }))
  // A cat inside 24 hours of it: the same bowl, rated 10 hours ago.
  const catAll = [meal(2, 'refused'), meal(30, 'refused'), meal(10, 'all', KIBBLE)]
  assert.equal(floorOf('cat', catAll), undefined)
  assert.ok(floorOf('cat', catAll, { feedingArrangements: [bowl] }))

  const bowlRefusalsOnly = [meal(2, 'refused'), meal(30, 'refused'), meal(20, 'refused', KIBBLE)]
  assert.deepEqual(detectIntakeDecline(input('dog', bowlRefusalsOnly, { feedingArrangements: [bowl] })), [])
  assert.deepEqual(detectIntakeDecline(input('cat', [meal(30, 'refused', KIBBLE), meal(2, 'refused', KIBBLE)], { feedingArrangements: [bowl] })), [])
})

Deno.test('a meal logged after the read\'s now is not in its window', () => {
  const meals = [meal(2, 'refused'), meal(20, 'picked'), meal(30, 'refused'), meal(-5, 'all')]
  assert.equal(detectIntakeDecline(input('cat', meals))[0]?.trigger, 'sustained_refusal')
})

Deno.test('dogs fire on their own rule', () => {
  const out = detectIntakeDecline(input('dog', [meal(2, 'refused'), meal(26, 'refused'), meal(50, 'refused')]))
  assert.equal(out[0]?.trigger, 'sustained_refusal')
  assert.equal(out[0].species, 'dog')
})

Deno.test('adversarial pass 1, B1: two weeks eaten well, then 72 hours refused, gets the floor\'s call, not "less than usual today"', () => {
  const meals: MealEvent[] = []
  for (let d = 3; d <= 16; d++) meals.push(meal(d * 24 + 4, 'all'), meal(d * 24 + 14, 'all'))
  meals.push(meal(2, 'refused'), meal(12, 'refused'), meal(26, 'refused'), meal(36, 'refused'), meal(50, 'refused'), meal(60, 'refused'))
  for (const species of ['cat', 'dog'] as const) {
    const out = detectIntakeDecline(input(species, meals))
    const triggers = out.map((f) => f.trigger)
    assert.equal(triggers[0], 'sustained_refusal', `${species}: the floor leads`)
    assert.ok(!triggers.includes('consecutive_low'), `${species}: one "is she eating" card, the louder one`)
    // CUL-2668: a cat's is the floor's words, a dog's the deferential call today.
    assert.match(templateIntakeDecline(out[0], 'Nyx'), species === 'dog' ? /\. That's worth a call to your vet today\.$/ : / — call your vet today\.$/)
  }
})

Deno.test('a good baseline and one bad day keeps the relative card until she is a day past a good meal', () => {
  const meals: MealEvent[] = [meal(23, 'all')]
  for (let d = 2; d < 14; d++) meals.push(meal(d * 24 + 4, 'all'), meal(d * 24 + 14, 'all'))
  meals.push(meal(2, 'refused'), meal(6, 'refused'), meal(10, 'refused'))
  const triggers = detectIntakeDecline(input('cat', meals)).map((f) => f.trigger)
  assert.ok(triggers.includes('consecutive_low'))
  assert.ok(!triggers.includes('sustained_refusal'))
})

Deno.test('the floor sits beside a refusal of a normally-eaten food, and leads it', () => {
  // A dog: kibble eaten well 5 to 10 days ago; wet food refused twice two days ago; kibble refused
  // today. Yesterday holds no rated meal, so the dog's two-day consecutive-low cannot run, and the
  // record has no good meal in 72 hours.
  const meals: MealEvent[] = []
  for (let d = 5; d <= 10; d++) meals.push(meal(d * 24, 'all', KIBBLE))
  meals.push(meal(45, 'refused'), meal(50, 'refused'), meal(2, 'refused', KIBBLE))
  const out = detectIntakeDecline(input('dog', meals))
  assert.deepEqual(out.map((f) => f.trigger), ['sustained_refusal', 'refused_normal_food'])
  assert.equal(out[1].refusedFoodLabel, 'Kibble')
})

Deno.test('the sentence: counts over the named window, a call today, never "less than usual" or "picky"', () => {
  const f = detectIntakeDecline(input('cat', p2bCat()))[0]
  const text = templateIntakeDecline(f, 'Nyx')
  assert.equal(text, sustainedRefusalSentence(f.sustainedRefusal!, 'Nyx', 'cat'))
  assert.equal(text, "Nyx hasn't eaten well at any meal you watched and rated in the last 72 hours: 6 meals on 3 days (4 refused, 2 picked at) — call your vet today.")
  // A dog's keeps the deferential call today; a species the caller does not hand is the floor.
  assert.equal(sustainedRefusalSentence(f.sustainedRefusal!, 'Nyx', 'dog'), "Nyx hasn't eaten well at any meal you watched and rated in the last 72 hours: 6 meals on 3 days (4 refused, 2 picked at). That's worth a call to your vet today.")
  assert.equal(sustainedRefusalSentence(f.sustainedRefusal!, 'Nyx'), text)
  assert.doesNotMatch(text, /less than usual|picky|fussy|!/i)
  const base = { meals: 3, refused: 3, picked: 0, some: 0, days: 2, windowHours: 72, firstIso: NOW, endIso: NOW, endLocalDay: '2026-07-30', anchoredToLastRating: false }
  assert.match(sustainedRefusalSentence(base, 'Nyx', 'dog'), /^Nyx refused every meal you watched and rated in the last 72 hours: 3 meals on 2 days\. That's/)
  assert.match(sustainedRefusalSentence({ ...base, anchoredToLastRating: true }, 'Nyx'), /in the 72 hours to July 30:/)
  // CUL-2394: one refusal can be the whole card, so the counts read in the singular.
  const one = { ...base, meals: 1, refused: 1, days: 1, windowHours: 24 }
  assert.equal(sustainedRefusalSentence(one, 'Nyx', 'cat'), 'Nyx refused every meal you watched and rated in the last 24 hours: 1 meal on 1 day — call your vet today.')
  assert.match(sustainedRefusalSentence({ ...one, windowHours: 1, anchoredToLastRating: true }, 'Nyx'), /in the 1 hour to July 30:/)
})

Deno.test('the floor never reaches the model: the shell routes it to its template, and the validator refuses any sentence', () => {
  const src = Deno.readTextFileSync(new URL('./index.ts', import.meta.url))
  const fn = src.slice(src.indexOf('async function phraseFinding('))
  // The template-only `if`, closed by every intake card since CUL-3112 (pinned in detection.en5.test.ts).
  assert.match(fn, /\|\|\s*(?:\/\/[^\n]*\n\s*)*finding\.type === 'intake_decline'\s*\)\s*\{\s*return fallback/)
  const f = detectIntakeDecline(input('cat', p2bCat()))[0]
  assert.equal(validatePhrasing(templateIntakeDecline(f, 'Nyx'), f), false)
})

Deno.test('adversarial pass 2: an old build\'s take-up day cannot let a bowl\'s "ate it all" silence the floor', () => {
  // New York; now is 07-30 20:00 local. Six watched refusals over 07-28 to 07-30. A kibble bowl down
  // since 07-01, taken up on 07-30 by a build that wrote no `ended_at`, rated "all" at 09:00 local
  // on the take-up day: was it the bowl or a watched meal? The record cannot say.
  const now = '2026-07-31T00:00:00.000Z'
  const at = (iso: string, rating: IntakeRating, foodItemId = WET): MealEvent => ({
    id: `p2-${iso}`, occurredAt: iso, foodItemId, primaryProtein: 'chicken', intakeRating: rating, foodType: 'meal',
    foodLabel: foodItemId === WET ? 'Wet food' : 'Kibble',
  })
  const meals = [
    at('2026-07-28T12:00:00.000Z', 'refused'), at('2026-07-28T22:00:00.000Z', 'refused'),
    at('2026-07-29T12:00:00.000Z', 'refused'), at('2026-07-29T22:00:00.000Z', 'refused'),
    at('2026-07-30T12:00:00.000Z', 'refused'), at('2026-07-30T22:00:00.000Z', 'refused'),
    at('2026-07-30T13:00:00.000Z', 'all', KIBBLE),
  ]
  const bowl = (endedAt: string | null): FeedingArrangement => ({
    id: 'a-p2', primaryProtein: 'chicken', activeFrom: '2026-07-01', activeUntil: '2026-07-30', foodItemId: KIBBLE,
    createdAt: '2026-07-01T12:00:00.000Z', endedAt,
  })
  const run = (endedAt: string | null) =>
    detectIntakeDecline({ ...input('cat', meals, { timezone: 'America/New_York', feedingArrangements: [bowl(endedAt)] }), now })
  // With the toggle-off instant on file (after the rating), the bowl is excluded and the floor fires.
  assert.equal(run('2026-07-30T23:30:00.000Z')[0]?.trigger, 'sustained_refusal')
  // Without it, the narrow reading counts the rating as watched; it must still not stand the floor down.
  const pre076 = run(null)
  assert.equal(pre076[0]?.trigger, 'sustained_refusal')
  assert.equal(pre076[0].sustainedRefusal?.meals, 6, 'the uncertain rating is not counted as a refusal either')
  assert.equal(pre076[0].lastFullMealIso, null, 'nor named as the last full meal')
})

Deno.test('adversarial pass 3: the anchored window is a fallback, so an old good meal it reaches never silences the floor', () => {
  const at = (iso: string, rating: IntakeRating): MealEvent => ({
    id: `p3-${iso}`, occurredAt: iso, foodItemId: WET, primaryProtein: 'chicken', intakeRating: rating, foodType: 'meal', foodLabel: 'Wet food',
  })
  const run = (meals: MealEvent[], now: string) => detectIntakeDecline({ ...input('cat', meals), now })
  // Record A: a good meal, then five refusals, then nothing rated.
  const a = [
    at('2026-07-27T08:00:00.000Z', 'all'),
    at('2026-07-27T18:00:00.000Z', 'refused'), at('2026-07-28T08:00:00.000Z', 'refused'), at('2026-07-28T18:00:00.000Z', 'refused'),
    at('2026-07-29T08:00:00.000Z', 'refused'), at('2026-07-29T20:00:00.000Z', 'refused'),
  ]
  for (const now of ['2026-07-30T10:00:00.000Z', '2026-07-31T10:00:00.000Z']) {
    const f = run(a, now)[0]
    assert.equal(f?.trigger, 'sustained_refusal', `record A at ${now}`)
    assert.equal(f.sustainedRefusal?.meals, 5, 'the whole run, whichever window holds it')
    assert.equal(run(a.map((m) => ({ ...m })), now)[0].sustainedRefusal?.anchoredToLastRating, now === '2026-07-31T10:00:00.000Z', 'the now-window unless it holds fewer')
  }
  // Record B1: the last refusal at 23:59 yesterday, a good meal 77 hours before breakfast.
  const b1 = [
    at('2026-07-27T00:30:00.000Z', 'all'),
    at('2026-07-27T12:00:00.000Z', 'refused'), at('2026-07-28T12:00:00.000Z', 'refused'),
    at('2026-07-29T12:00:00.000Z', 'picked'), at('2026-07-29T23:59:00.000Z', 'refused'),
  ]
  assert.equal(run(b1, '2026-07-30T06:00:00.000Z')[0]?.trigger, 'sustained_refusal')
})

Deno.test('CUL-2406 instance 2: a mix with a free-fed part rated "ate it all" cannot clear the floor', () => {
  const bowl: FeedingArrangement = {
    id: 'a-mix', primaryProtein: 'chicken', activeFrom: '2026-07-01', activeUntil: null, foodItemId: KIBBLE,
    createdAt: '2026-07-01T00:00:00.000Z', endedAt: null,
  }
  const mix = (hoursAgo: number, components: { foodItemId: string | null; foodLabel: string }[], status: 'mix' | 'incomplete' = 'mix'): MealEvent => ({
    ...meal(hoursAgo, 'all'),
    foodItemId: null,
    bowl: { status, compositionKey: components.map((c) => c.foodItemId ?? '?').join('+'), components },
  })
  const refusals = [meal(2, 'refused'), meal(20, 'refused'), meal(30, 'refused'), meal(44, 'refused')]
  // 23 hours back, inside a cat's 24, so only the bowl rules below decide.
  const withKibble = [...refusals, mix(23, [{ foodItemId: KIBBLE, foodLabel: 'Kibble' }, { foodItemId: WET, foodLabel: 'Wet food' }])]
  assert.equal(detectIntakeDecline(input('cat', withKibble, { feedingArrangements: [bowl] }))[0]?.trigger, 'sustained_refusal')
  // An incomplete bowl's unknown part could be the kibble: it cannot clear the floor either.
  const incomplete = [...refusals, mix(23, [{ foodItemId: WET, foodLabel: 'Wet food' }], 'incomplete')]
  assert.equal(detectIntakeDecline(input('cat', incomplete, { feedingArrangements: [bowl] }))[0]?.trigger, 'sustained_refusal')
  // A mix of watched foods only, eaten well, still clears it.
  const watchedMix = [...refusals, mix(23, [{ foodItemId: WET, foodLabel: 'Wet food' }, { foodItemId: 'f-other', foodLabel: 'Other' }])]
  assert.deepEqual(
    detectIntakeDecline(input('cat', watchedMix, { feedingArrangements: [bowl] })).filter((f) => f.trigger === 'sustained_refusal'),
    [],
  )
})
