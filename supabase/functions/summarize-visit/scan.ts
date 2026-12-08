// summarize-visit: I4, the second reader of a safety line (CUL-3024; spec §3 I4, privacy
// brief §C.4 T7).
//
// THE MODEL IS NEVER THE ONLY READER OF A CALL INSTRUCTION. Every check on the model's
// output validates what is PRESENT; none can see an ABSENCE. A model that drops "if she's
// still coughing after the 10 days, call" (omission is the commonest safety failure in
// LLM discharge summaries, clinical brief §B item 4), or a file that tells it to, would
// leave a summary with no call line and nothing to say one is missing. So this scan runs
// with no model, on the CURRENT notes (and the noted answers) every time a summary is
// drawn, and on each photo's transcription when one is written. Every span it matches must
// sit inside a drawn call line, or a fixed line names the sentence and points at it.
//
// The list is a FLOOR (spec I4). It errs loud: "come back" in "don't need to come back in"
// matches and draws a fixed line pointing at that sentence. That costs one extra line; a
// miss costs a warning. A miss found later is a `Live harm` fix that extends this list.
//
// Blind spot, stated: a call instruction phrased with none of these words ("give us a
// shout", "if she's off her food for two days, bring the bloods back") is not matched.
// The fixtures extend the list as such phrasings are found.

import { sentenceEnd, sentenceStart } from './text.ts'

/** Each pattern matches one call condition shape. Case-insensitive except `ER`. */
export const CALL_PATTERNS: readonly RegExp[] = [
  /\bcall(?:s|ed|ing)?\b/gi,
  /\bphone\b/gi,
  /\bring\b/gi,
  /\bcontact\b/gi,
  /\btext (?:us|me|the clinic)\b/gi,
  /\blet (?:us|me|them|the clinic|the vet|dr\.? ?\w+) know\b/gi,
  /\bcome (?:back|in)\b/gi,
  /\bbring (?:her|him|them|it|\w+) (?:back )?in\b/gi,
  /\b(?:re-?check|re-?examine|re-?exam) if\b/gi,
  /\bseek (?:care|help|(?:veterinary|vet) (?:care|attention))\b/gi,
  /\bif\b[^.!?\n]{0,120}?\bstill\b/gi,
  /\bif (?:she|he|it|they|things|the \w+)?(?:'s|’s| is| are|'re)? ?not (?:getting |any )?better\b/gi,
  /\bif\b[^.!?\n]{0,60}?\bworse\b/gi,
  /\bif\b[^.!?\n]{0,40}?\bworsens?\b/gi,
  /\bif\b[^.!?\n]{0,120}?\b(?:stops?|stopped|won'?t start|isn'?t|not) eating\b/gi,
  // Appetite, urination, breathing and "be seen" (adversarial pass 1, B6: the 48-hour feline
  // appetite window and an obstructed male cat matched nothing).
  /\b(?:hasn'?t|has not|doesn'?t|does not|won'?t|will not|isn'?t|is not|not|didn'?t|can'?t|cannot|can not|stops?|stopped) (?:eat(?:en|ing|s)?|ate|drink(?:ing|s)?|pee(?:d|ing)?|urinat(?:e|ed|ing)|keep (?:food|water|anything) down)\b/gi,
  /\bbring (?:her|him|them|it) back\b/gi,
  /\b(?:want|need)s? to (?:know|hear)\b|\bhear from you\b/gi,
  /\bget (?:her|him|them|it) (?:over|in|here|back)\b/gi,
  /\brefus(?:es|ed|ing) (?:food|to eat|her food|his food|meals?)\b/gi,
  /\boff (?:her|his|their|its)? ?food\b/gi,
  /\btake (?:her|him|them|it) in\b/gi,
  /\b(?:needs?|need) to be seen\b|\bbe seen\b/gi,
  /\bsee (?:her|him|them|it)\b/gi,
  /\bstrain(?:s|ed|ing)?\b/gi,
  /\b(?:trouble|difficulty|hard time|struggling) breathing\b|\bbreathing (?:hard|fast|heavily)\b/gi,
  /\bsooner if\b/gi,
  /\bgo (?:straight )?(?:to|in to) (?:the |an |a )?(?:vet|clinic|hospital|after-?hours|emergency|er)\b/gi,
  /\b(?:after-?hours|24-?hour) (?:clinic|vet|hospital)\b/gi,
  /\bER\b/g,
  /\be\.r\.(?=\s|$)/gi,
  /\bemergency\b/gi,
  /\b(?:urgent|urgently)\b/gi,
  /\bright away\b/gi,
]

export interface ScanMatch {
  /** The matched words, verbatim. */
  words: string
  start: number
  end: number
  /** The sentence holding the match: the span a fixed line points at. */
  sentenceStart: number
  sentenceEnd: number
}

/** Every call condition span in `text`, in order, overlapping matches kept. Pure. */
export function scanCallConditions(text: string | null | undefined): ScanMatch[] {
  if (typeof text !== 'string' || text.length === 0) return []
  const out: ScanMatch[] = []
  for (const pattern of CALL_PATTERNS) {
    const re = new RegExp(pattern.source, pattern.flags)
    let m: RegExpExecArray | null
    while ((m = re.exec(text)) !== null) {
      if (m[0].length === 0) { re.lastIndex++; continue }
      const start = m.index
      const end = start + m[0].length
      out.push({
        words: m[0],
        start,
        end,
        sentenceStart: sentenceStart(text, start),
        sentenceEnd: sentenceEnd(text, end - 1),
      })
    }
  }
  return out.sort((a, b) => a.start - b.start || a.end - b.end)
}

export interface CoveringSpan { start: number; end: number }

/**
 * The matches no drawn call line covers, one per sentence. A match is covered when some
 * call line's span holds it whole. Pure.
 */
export function uncoveredSentences(matches: readonly ScanMatch[], calls: readonly CoveringSpan[]): ScanMatch[] {
  const bySentence = new Map<number, ScanMatch>()
  for (const m of matches) {
    const covered = calls.some((c) => c.start <= m.start && m.end <= c.end)
    if (covered) continue
    if (!bySentence.has(m.sentenceStart)) bySentence.set(m.sentenceStart, m)
  }
  return [...bySentence.values()].sort((a, b) => a.sentenceStart - b.sentenceStart)
}
