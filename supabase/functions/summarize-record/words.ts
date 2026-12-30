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
//   * no comparison, sum or direction ("more", "fewer", "down", "still", "only", "plus", "both");
//   * no time or order word ("since", "after", "then", "during", "when", "now"): the window of a
//     count is inside its phrase, so a sentence can't move it, and order can't imply a cause;
//   * no judgement ("good", "well", "calm", "steady") and no cause word;
//   * no pointing word ("this", "that", "it", "which"): it could name a sign no rule can see;
//   * no number word, month or weekday;
//   * no "vet", "you", "wrote" or "noted": with them the list could say "Your vet noted
//     {vomit_total}", which is false and tells an owner the vet already knows. Those words exist
//     only inside the two whole OPENERS below (adversarial pass 1, finding 6).
// `FRAME` is also run through the vet report lead's banned list in check.test.ts, so a word
// that list knows to be unsafe can't be added here unnoticed.

export const FRAME: ReadonlySet<string> = new Set([
  'a', 'an', 'the', 'and', 'also', 'there', 'here',
  'is', 'are', 'was', 'were', 'has', 'have', 'had', 'been',
  'record', 'shows', 'holds', 'lists', 'includes', 'logged',
])

/** The two ways a sentence may open with words off the list, each whole and each straight into a
 *  slot. The second is only ever followed by the owner's own notes. */
export const OPENERS = {
  vet: /^worth telling your vet about (?:is|are) (?=\{)/i,
  wrote: /^you (?:also )?wrote (?=\{note_\d+\})/i,
} as const

/** The words of a chapter's name, around its slots. */
export const CHAPTER_FRAME: ReadonlySet<string> = new Set(['a', 'the', 'and', 'on', 'with', 'weeks', 'days'])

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

export const NOTE_MAX = 80

// A quote prints the owner's words under "Written by AI". A list of words to refuse was tried
// first and leaked ("Kept it all down", "False alarm", "Vomit free week": adversarial pass 1), as
// such lists do (clinical-guardrails Pattern 10). So a note is quoted only when EVERY word of it
// is here: where on the body, what it looked like, what the pet was doing, when, which spot in
// the house. Nothing on it can comfort, blame, excuse, deny, advise or name anyone. A note that
// can't be quoted is still on its entry, one tap from the count.
// Some words on it could still be put together into comfort (adversarial pass 3, B4: "Tummy right
// again", "Ears dry and pink"). So "again", "soft", "dry" and "pink" are off it, and "right" is a
// side: it counts only straight before a part of the body.
const NOTE_WORDS: ReadonlySet<string> = new Set((
  'a an the and in on of with at it her his their its both twice once two three four ' +
  'left right front back hind side top under inside outside between ' +
  'ear ears paw paws leg legs belly tummy chest neck face chin cheek eye eyes nose mouth lip lips tail rump hip hips shoulder elbow elbows armpit armpits groin toe toes pad pads skin fur ' +
  'yellow white green brown red orange black grey gray dark ' +
  'foam foamy froth frothy liquid watery runny mucus slimy slime chunky chunks thick blood bloody bile lumpy sticky wet ' +
  'licking scratching chewing biting rubbing shaking head scooting gagging retching heaving coughing sneezing limping hiding panting drooling whining ' +
  'morning night evening afternoon overnight midnight ' +
  'rug carpet floor bed couch sofa kitchen bathroom hallway stairs crate yard ' +
  'big large lots loud'
).split(' '))

const BODY = 'ears?|paws?|legs?|belly|tummy|chest|neck|face|chin|cheek|eyes?|nose|lips?|tail|rump|hips?|shoulder|elbows?|armpits?|groin|toes?|pads?|side|front|back|hind'
const RIGHT_SIDE = new RegExp(`\\bright (?:${BODY})\\b`, 'g')

/** Pairs of listed words that together say something none of them does (CUL-3585): a wet nose is what
 *  people call a well one, and a chewed rug is something eaten. */
const ODD_PAIRS: readonly (readonly [RegExp, RegExp])[] = [
  [/\bnose\b/, /\bwet\b/],
  [/\b(?:chewing|biting|licking)\b/, /\b(?:rug|carpet|floor|bed|couch|sofa|crate|stairs)\b/],
]

/** Fur is where a pet licks, or a hairball's excuse ("Lots of fur"): it counts only straight after the first. */
const LICKED_FUR = /\b(?:licking|chewing|biting|scratching|rubbing|belly|chest|neck|face|leg|paw|tail|side|back)(?: (?:at|the|her|his|their|its))* fur\b/g

/** One line, no control or format characters, single spaces. */
export function tidy(s: string): string {
  return s.replace(/[\p{Cc}\p{Cf}\p{Co}\p{Cs}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim()
}

/**
 * May this note be quoted? Whole or not at all: a cut could drop the word that turns it. It must
 * be one tidy line already, because the database looks for the quote inside the stored note
 * character for character (137 §2).
 */
export function quotable(note: string | null): note is string {
  if (note === null) return false
  const t = note.trim()
  if (t.length < 3 || t.length > NOTE_MAX || tidy(t) !== t || !/^[A-Za-z ,.&-]+$/.test(t)) return false
  const words: string[] = t.toLowerCase().replace(RIGHT_SIDE, 'left ').match(/[a-z]+/g) ?? []
  if (words.includes('right')) return false
  if (words.join(' ').replace(LICKED_FUR, '').split(' ').includes('fur')) return false
  if (ODD_PAIRS.some(([a, b]) => a.test(words.join(' ')) && b.test(words.join(' ')))) return false
  return words.length > 0 && words.every((w) => NOTE_WORDS.has(w))
}

// ── Names ────────────────────────────────────────────────────────────────────────

// The pet's name is the one typed name a summary holds: foods, medicines and a trial's protein are
// never named (CUL-3445, facts.ts). A name is a noun phrase, so what makes a sentence or a claim is
// refused by kind, not by meaning: a sentence stop; a pronoun, an auxiliary, a joining or asking word;
// a sign or an illness; a judgement or a promise; a person, a place of care or a contact. A pet whose
// name is refused is "your pet".
const SENTENCE_WORD = /\b(?:i(?!\/)|me|my|mine|we|us|our|you|your|yours|she|he|they|them|their|her|his|him|hers|it|its|this|that|these|those|who|whom|which|what|when|where|why|how|is|was|are|were|am|be|been|being|has|have|had|do|does|did|doing|done|can|could|will|would|should|shall|may|might|must|isn'?t|wasn'?t|don'?t|doesn'?t|didn'?t|won'?t|can'?t|but|because|if|so|then|than|since|after|before|until|while|during|later|again|now|today|yesterday|always|ever|from|to|by|about)\b/i
const CLAIMS: readonly RegExp[] = [
  /vomit|puke|puking|throw|threw|barf|sick|symptom|\bill\b|illness|itch|scratch|diarr|stool|poop|cough|sneez|letharg|nause|upset|(?<!ap)ache|(?<!hypo)allerg(?!en reducing)|culprit|weight ?(?:loss|gain)/i,
  /\b(?:fine|ok|okay|alright|good|great|well|normal|usual|healthy|healthier|better|best|perfect\w*|amazing|awesome|fantastic|wonder\w*|excellent|trust\w*|improv\w*|recover\w*|resolv\w*|settl\w*|calm\w*|stable|clear(?:ed|s)?|gone|go|goes|stop\w*|safe\w*|cure[sd]?|heal(?:s|ed|ing)?|works?|worked|working|help(?:s|ed|ing)?|relief|relie\w*|fix(?:es|ed)?|free|ended|ends|passed|not|no|none|zero|never|nothing|without|less|fewer|only|just|mild\w*|minor|harmless|false|alarm|miracle|magic|proven|success\w*|solved?|solves|remission|thriv\w*|guilty|suspect|poison\w*|fab|feeling|orders|soothe[sd]?|winner|killer|zap\w*|beats?|beaten|happy|love[sd]?|bad|worse|worst|cause[sd]?|causing|due|trigger\w*|reaction|made|makes?|making|picky|fussy|finicky|prefer\w*|likes?|hates?|refus\w*|spoil\w*|bored|full|wants?)\b/i,
  /\b(?:vet|vets|dvm|dr|doctor|clinic|hospital|surgeon|nurse|call\w*|wait|need\w*|please|ignore|say|says|said|tell|write|instruction\w*|system|prompt|assistant|approved|visit|appointment)\b/i,
  /https?:|www\.|@|\d{3}[\s.-]?\d{3,4}/i,
]
const VERDICT = /^(?:fine|ok|okay|well|good|great|better|healthy|normal|cured|recovered|stable|vet|safe|not|no|none|nothing|never|barely|hardly|only|just|less|fewer|thriving|recovering|improving|improved|resolved|settled|she|he|they|it)$/i

/** Comfort run together, a word at a time. A list, so not whole. A pet's name is on every page of the
 *  app, and here it is only ever who the counts are about. */
const RUN_TOGETHER = /better|healthy|cured|recover|nothing|nowor|notsick|novet|^(?:all|(?:s?he|it|i)(?:s|is|m|am)?|is)(?:fine|ok|okay|well|good|clear|gone|over)$/i
/** What a word joined by a mark or a capital may not be. Shorter than CLAIMS: "HappyFeet" is a name. */
const STATE = /\b(?:better|fine|ok|okay|well|normal|healthy|cured|recovered|gone|stopped|not|nothing|never|safe|calm|stable|clear|vet|again|now|always|today|over|free|great|no|feels?|feeling|doing|false|remission|perfect|resolved|healed|fixed|settled|ended|is|as)\b/i
/** Letters by class that show as a mark or a space, and every other mark. */
const NOT_A_LETTER = /[^\p{L}]|[\p{Lm}\u115F\u1160\u3164\uFFA0]/gu

/** A pet's own name, or null. Never shortened. One plain word is a name whatever else it means ("Will",
 *  "May", "Happy"), short of a verdict. Anything longer is held to the rules above: "no-need-to-call-
 *  the-vet" is a sentence (privacy pass 4). Then the words of a joined one are judged apart, which only
 *  ever refuses more: "all_better_now", "all'better'now", "AllBetterNow" (CUL-3445). */
export function petNameOf(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null
  const t = tidy(raw)
  if (t.length > 40 || t.split(' ').length > 10) return null
  if (/[{}<>“”"`\\|[\]]/.test(t) || !/\p{L}/u.test(t)) return null
  // Compared without marks and in one width, so an accent or a wide letter can't hide a word.
  // A title's full stop ends no sentence ("Mr. Whiskers").
  const plain = t.normalize('NFKD').replace(/\p{M}/gu, '').replace(/’/g, "'").replace(/\b(mrs?|ms|st|jr|sr)\./gi, '$1')
  const claims = (s: string) => CLAIMS.some((re) => re.test(s))
  // An apostrophe alone makes no sentence of a name: "Ma'am", "Be'Elanna".
  if (!/^\p{L}[\p{L}'’]{0,29}$/u.test(t) && (/[.!?:;]\s|[!?]$/.test(plain) || SENTENCE_WORD.test(plain) || claims(plain))) return null
  const marked = plain.replace(NOT_A_LETTER, ' ').trim()
  const parts = marked.replace(/(\p{Ll})(?=\p{Lu})/gu, '$1 ').split(/ +/)
  const whole = marked.includes(' ') ? [] : [marked]
  if ([...parts, ...whole].some((w) => RUN_TOGETHER.test(w)) || VERDICT.test(marked) || (parts.length > 1 && STATE.test(parts.join(' ')))) return null
  if (parts.length > 2 && SENTENCE_WORD.test(parts.join(' '))) return null
  return marked.includes(' ') && claims(marked) ? null : t
}
