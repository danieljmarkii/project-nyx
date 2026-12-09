// Visit summary PR-15 (CUL-3036): the S4 split's pure rule (CUL-3054). The pipeline and report
// halves are proven in engineCorpus/signalPipeline.test.ts (c-visit-origin) and report.test.ts.
import { assertEquals, assertStrictEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts'
import { confounderCourses, creditsCourse, doseCreditOf, mayConfound, summaryMadeIds } from './visitOriginCourses.ts'

const made = { id: 'c-made', visit_origin: 'summary_made' }
const added = { id: 'c-added', visit_origin: 'summary_added' }
const plain = { id: 'c-plain', visit_origin: null }
const all = [made, added, plain]

Deno.test('off, or a dose read that did not answer: the same array, by identity', () => {
  assertStrictEquals(confounderCourses(all, false, new Set()), all)
  assertStrictEquals(confounderCourses(all, true, null), all)
})

Deno.test('on: only a summary_made course with no dose credit leaves', () => {
  assertEquals(confounderCourses(all, true, new Set()).map((c) => c.id), ['c-added', 'c-plain'])
  assertEquals(confounderCourses(all, true, new Set(['c-made'])).map((c) => c.id), ['c-made', 'c-added', 'c-plain'])
  assertEquals([mayConfound('c-made', 'summary_made', false, new Set()), mayConfound('c-made', 'summary_made', true, new Set())], [true, false])
})

Deno.test('a dose credits its course unless missed or refused; a loose dose credits none', () => {
  assertEquals([creditsCourse('given'), creditsCourse('partial'), creditsCourse(null), creditsCourse('missed'), creditsCourse('refused')], [true, true, true, false, false])
  assertEquals([...doseCreditOf([{ medication_id: 'c-made', adherence: 'refused' }, { medication_id: 'c-made', adherence: 'missed' }])], [])
  assertEquals([...doseCreditOf([{ medication_id: null, adherence: 'given' }])], [])
  assertEquals([...doseCreditOf([{ medication_id: 'c-made', adherence: 'refused' }, { medication_id: 'c-made', adherence: 'given' }])], ['c-made'])
  assertEquals(summaryMadeIds(all), ['c-made'])
})
