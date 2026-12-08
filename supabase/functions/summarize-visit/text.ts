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
  // Inside a dotted abbreviation ("p.m", "e.r", "a.m"): a letter right after the period.
  if (/[A-Za-z]/.test(next)) return false
  // The END of a dotted abbreviation ("5 p.m. today", "the e.r. right away") followed by a
  // lowercase word. Only this shape: a general "lowercase next" rule merged whole runs of
  // lowercase notes into one sentence (adversarial pass 2, R3).
  if (/(?:^|[^A-Za-z])[A-Za-z]\.[A-Za-z]$/.test(text.slice(Math.max(0, i - 4), i))) {
    const after = /^[\s"'”’)\]]*([^\s"'”’)\]])/.exec(text.slice(i + 1))
    if (after && /[a-z0-9]/.test(after[1])) return false
  }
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

/** The end (exclusive) of the sentence holding `pos`: its terminator and any closer after it.
 *  A line that ends in a colon runs on through the list under it ("Call if:" then "- not
 *  eating for 24 hrs"), so the list is the sentence (adversarial pass 1, B6). */
export function sentenceEnd(text: string, pos: number): number {
  let i = Math.max(pos, 0)
  while (i < text.length && !endsAt(text, i)) i++
  if (i >= text.length) return text.length
  if (text[i] === '\n') return runOnList(text, i)
  i++
  while (i < text.length && CLOSERS.has(text[i])) i++
  return i
}

const LIST_ITEM = /^[ \t]*(?:[-*•–]|\d{1,2}[.)])[ \t]+\S/

/** From a line break at `nl`: if the line before ends in ':' take every list line after it. */
function runOnList(text: string, nl: number): number {
  if (!/:[ \t]*$/.test(text.slice(text.lastIndexOf('\n', nl - 1) + 1, nl))) return nl
  let end = nl
  let at = nl
  while (at < text.length && text[at] === '\n') {
    const next = text.indexOf('\n', at + 1)
    const line = text.slice(at + 1, next === -1 ? text.length : next)
    // A blank line between a header and its list does not end the list (pass 2, S3).
    if (line.trim() === '' && next !== -1) { at = next; continue }
    if (!LIST_ITEM.test(line)) break
    end = next === -1 ? text.length : next
    at = end
  }
  return end
}

/** The next sentence after `end`, or null when the text has none. */
export function nextSentence(text: string, end: number): { start: number; end: number } | null {
  let s = end
  while (s < text.length && /\s/.test(text[s])) s++
  if (s >= text.length) return null
  return { start: s, end: sentenceEnd(text, s) }
}

// The spec's five (but, unless, if, yet, until), and the other ways a caveat opens
// (adversarial pass 1, B7: "However, it should be rechecked" was cut off its opinion).
// A wider list only keeps more of the owner's words beside an opinion.
const CAVEAT_OPENERS = /^[(\["'“‘\s]*(?:but|unless|if|yet|until|however|though|although|still|otherwise|except|and if|and but|so if|only if|as long as)\b/i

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
