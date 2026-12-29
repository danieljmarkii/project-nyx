// summarize-record: the words the model may write, and the notes it may see (CUL-3338; spec
// docs/nyx-record-requirements.md §6.1; clinical-guardrails Patterns 4 and 8).
//
// THE MODEL WRITES NO FACT. It writes short sentences whose every number, date and name is a
// slot (`{vomit_visit}`); code fills each slot with one whole phrase that already carries its
// window and its logged days (facts.ts). What is left for the model is the handful of words
// between slots, and FRAME is all of them. A word off this list rejects the answer.
//
// WHAT IS NOT ON THE LIST, AND WHY. Adding a word is a clinical change:
//   * no negation ("not", "no", "never", "without"): a true phrase can't be denied;
//   * no comparison or direction ("more", "fewer", "down", "still", "only", "just");
//   * no time or order word ("since", "after", "then", "during", "when", "now"): the window of a
//     count is inside its phrase, so a sentence can't move it, and order can't imply a cause;
//   * no judgement ("good", "well", "calm", "steady") and no cause word;
//   * no pointing word ("this", "that", "it", "which"): it could name a sign no rule can see;
//   * no number word, month or weekday.
// `FRAME` is also run through the vet report lead's banned list in check.test.ts, so a word
// that list knows to be unsafe can't be added here unnoticed.

export const FRAME: ReadonlySet<string> = new Set([
  'a', 'an', 'the', 'and', 'also', 'plus', 'both', 'there', 'here',
  'is', 'are', 'was', 'were', 'has', 'have', 'had', 'been',
  'record', 'entries', 'shows', 'holds', 'lists', 'includes', 'names',
  'logged', 'noted', 'wrote', 'written', 'you', 'your', 'note', 'notes',
  'vet', 'worth', 'telling', 'mentioning', 'to', 'about', 'of', 'with',
])

/** Joining words that would tie one fact to another ("{a} with {b}"): never between two facts. */
export const TYING: ReadonlySet<string> = new Set(['to', 'about', 'of', 'with'])

/** The words of a chapter's name, around its slots. */
export const CHAPTER_FRAME: ReadonlySet<string> = new Set(['a', 'the', 'and', 'on', 'with', 'weeks', 'days', 'time'])

export type Sex = 'male' | 'female' | 'unknown'
const PRONOUNS: Record<Sex, readonly string[]> = {
  female: ['she', 'her'],
  male: ['he', 'him', 'his'],
  unknown: ['they', 'them', 'their'],
}
export function pronounsFor(sex: Sex): readonly string[] {
  return PRONOUNS[sex]
}

// ── Notes ────────────────────────────────────────────────────────────────────────

export const NOTE_MAX = 120

// A quote prints the owner's words under "Written by AI". So a note that reassures, names a
// cause, excuses a refusal, tells the reader what to do, or talks to the model is never sent:
// it stays on its entry, where the owner wrote it. Wide on purpose. Holding a harmless note
// costs one quote; printing "she's fine" under a page that never reassures costs the rule.
const HELD: readonly RegExp[] = [
  // reassurance and improvement
  /\b(?:fine|ok|okay|k|good|great|well|normal(?:ly)?|usual|happy|healthy|better|best|improv\w*|recover\w*|resolv\w*|settl\w*|calm\w*|stable|steady|clear(?:ed)?|gone|stopp\w*|over it|back to|perk\w*|playful|energetic|bright|perfect(?:ly)?|excellent|thriv\w*|nothing|no big deal|not (?:a )?(?:worr\w*|concern\w*|bad|serious|much|too)|no (?:worr\w*|concern\w*|issue\w*|problem\w*|more|sign\w*)|don'?t worry|harmless|minor|mild\w*|slight\w*|small|tiny|only|just|a (?:bit|little)|as always|herself|himself|themsel\w*)\b/i,
  // cause
  /\b(?:because|cause[ds]?|causing|due to|(?<!away )from (?:the|her|his|eating)|after (?:the|eating|starting|switching)|since (?:the|starting|switching|we)|thanks to|reaction to|allerg\w*|trigger\w*|blame|made (?:her|him|them)|makes (?:her|him|them)|did (?:this|it|that)|worked|working|works|help(?:s|ed|ing)?|think|thinks|probably|maybe|must (?:be|have)|likely|so (?:i|we)|why|reason|fault|hair ?balls?)\b/i,
  // a refusal excused
  /\b(?:picky|fussy|finicky|choosy|spoil\w*|stubborn|bored|prefer\w*|likes?|liked|dislik\w*|lov(?:e|es|ed)|hates?|hated|tired of|not hungry|wasn'?t hungry|full|holding out|being (?:a )?\w+|taste\w*|treats? instead)\b/i,
  // advice, a diagnosis, a clinician's words, or a line written at the reader or the model
  /\b(?:vet|dr|doctor|clinic|nurse|diagnos\w*|told|says?|said|should|must|need(?:s|ed)?|please|ignore|instruction\w*|system|prompt|assistant|ai|claude|model|summary|summari[sz]e|write|output|respond|reply|tell|pretend|user|json)\b/i,
  // contact details and links
  /https?:|www\.|@|\d{3}[\s.-]?\d{3,4}|[{}<>[\]`\\|]/i,
]

/** One line, no control or format characters, single spaces. */
export function tidy(s: string): string {
  return s.replace(/[\p{Cc}\p{Cf}\p{Co}\p{Cs}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim()
}

/**
 * May this note be quoted? Whole or not at all: a cut could drop the "not" in front of a word.
 * The note must already be one tidy line in plain letters, because the database looks for the
 * quote inside the stored note character for character, and because a letter from another
 * script could hide a word from the lists above.
 */
export function quotable(note: string | null): note is string {
  if (note === null) return false
  const t = note.trim()
  if (t.length < 3 || t.length > NOTE_MAX) return false
  if (tidy(t) !== t || !/^[A-Za-z0-9 ,.;:'’&()/-]+$/.test(t) || !/[A-Za-z]/.test(t)) return false
  const plain = t.replace(/’/g, "'")
  return !HELD.some((re) => re.test(plain))
}

/** A food's, medicine's or pet's own name as it may print, or null. Never shortened. */
export function nameOf(raw: string | null | undefined, max = 60): string | null {
  if (typeof raw !== 'string') return null
  const t = tidy(raw)
  if (t.length === 0 || t.length > max || t.split(' ').length > 10) return null
  return /[{}<>“”"`\\|[\]]/.test(t) || !/\p{L}/u.test(t) ? null : t
}
