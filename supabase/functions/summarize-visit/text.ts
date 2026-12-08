// summarize-visit: sentence bounds over the owner's notes (CUL-3024; spec §4.2 items 1 and 6).
//
// WHY THIS IS CODE, NOT THE MODEL'S JOB. A call instruction and a recorded opinion are
// drawn as whole sentences, and an opinion takes in a following caveat sentence. If the
// model chose where a span ends, it could cut "wasn't very concerned about this loss" off
// from "but if she keeps losing, bring her in" (clinical brief §B item 1, the adversarial
// pass on spec v1.0: "a cut off caveat"). So the model points at words and this file
// widens the span to the sentence the owner wrote. Widening can only add the owner's own
// words; it never removes any.
//
// A sentence ends at `.`, `!` or `?` (and any closing quote or bracket after it), or at a
// line break. A period is NOT an end when it sits between two digits (2.5 mg), after a
// common title or Latin abbreviation (Dr. M, e.g.), or after a single capital letter
// (an initial). Blind spot, stated: an abbreviation not on the list ends a sentence early.
// That only shortens what the span would have widened to; the span itself is the model's
// verified quote and is never cut (see `widen`).

const ABBREVIATIONS = new Set([
  'dr', 'drs', 'mr', 'mrs', 'ms', 'vs', 'eg', 'ie', 'etc', 'approx', 'appt', 'wk', 'wks',
  'mo', 'mos', 'hr', 'hrs', 'min', 'mins', 'no', 'st', 'tsp', 'tbsp', 'oz', 'lb', 'lbs',
  'mg', 'ml', 'kg', 'tab', 'tabs', 'cap', 'caps', 'sid', 'bid', 'tid', 'qid', 'prn', 'q',
])

const CLOSERS = new Set(['"', "'", ')', ']', '”', '’'])

function isTerminalPeriod(text: string, i: number): boolean {
  const prev = text[i - 1] ?? ''
  const next = text[i + 1] ?? ''
  if (/\d/.test(prev) && /\d/.test(next)) return false
  // The word before the period, letters only.
  let j = i - 1
  while (j >= 0 && /[A-Za-z.]/.test(text[j])) j--
  const word = text.slice(j + 1, i).replace(/\./g, '').toLowerCase()
  if (word.length === 1 && /[A-Z]/.test(text[i - 1] ?? '')) return false
  if (ABBREVIATIONS.has(word)) return false
  return true
}

/** True when the character at `i` closes a sentence. */
function endsAt(text: string, i: number): boolean {
  const c = text[i]
  if (c === '\n' || c === '!' || c === '?') return true
  if (c === '.') return isTerminalPeriod(text, i)
  return false
}

/** The start of the sentence holding `pos`: just after the previous end, whitespace skipped. */
export function sentenceStart(text: string, pos: number): number {
  let i = Math.min(Math.max(pos, 0), text.length) - 1
  while (i >= 0 && !endsAt(text, i)) i--
  // Step over closing quotes that belong to the previous sentence.
  let s = i + 1
  while (s < text.length && CLOSERS.has(text[s]) && i >= 0 && text[i] !== '\n') s++
  while (s < text.length && /\s/.test(text[s])) s++
  return Math.min(s, pos)
}

/** The end (exclusive) of the sentence holding `pos`: its terminator and any closer after it. */
export function sentenceEnd(text: string, pos: number): number {
  let i = Math.max(pos, 0)
  while (i < text.length && !endsAt(text, i)) i++
  if (i >= text.length) return text.length
  if (text[i] === '\n') return i
  i++
  while (i < text.length && CLOSERS.has(text[i])) i++
  return i
}

/** The next sentence after `end`, or null when the text has none. */
export function nextSentence(text: string, end: number): { start: number; end: number } | null {
  let s = end
  while (s < text.length && /\s/.test(text[s])) s++
  if (s >= text.length) return null
  return { start: s, end: sentenceEnd(text, s) }
}

const CAVEAT_OPENERS = /^(but|unless|if|yet|until)\b/i

/**
 * Widen [start, end) to whole sentences. With `caveats`, also take in every following
 * sentence that opens with but, unless, if, yet or until (spec §4.2 item 6). Never returns
 * a span smaller than the one given.
 */
export function widen(text: string, start: number, end: number, caveats: boolean): { start: number; end: number } {
  const s = Math.min(sentenceStart(text, start), start)
  let e = Math.max(sentenceEnd(text, Math.max(end - 1, start)), end)
  if (caveats) {
    for (let guard = 0; guard < 20; guard++) {
      const next = nextSentence(text, e)
      if (!next || !CAVEAT_OPENERS.test(text.slice(next.start, next.end))) break
      e = next.end
    }
  }
  // Trim trailing whitespace the widening may have reached.
  while (e > s && /\s/.test(text[e - 1]) && e > end) e--
  return { start: s, end: e }
}
