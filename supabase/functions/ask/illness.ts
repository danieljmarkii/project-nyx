// Ask never names an illness the pet has (CUL-3510, G1).
//
// The check this replaces listed verbs ("has", "it's") in front of a few diseases, so every verb it
// did not list got through: "It is pancreatitis", "Sounds like pancreatitis". This one is the other
// way round. A sentence that names an illness is refused, denials included, unless it is
//   1. the owner's own note, repeated in its own words and nothing more; or
//   2. in general mode, a general sentence about an illness the question named.
// The sentences beside it may not tie the illness to the pet or call it mild. Refusing is the safe
// side: the owner gets the app's own reply, every warning the app holds, and any vet call the refused
// reply made (`callInRefused`).
//
// These lists are the floor. A second model reads each finished reply for what it means (judge.ts,
// CUL-3558) and can only refuse more, or add or raise a call.

import { FLOOR_ASK } from '../../../lib/incidentAskWords.ts'
import { TIER_WORDS } from '../../../lib/incidentTierWords.ts'

/** The names in `generate-signal/summary.ts` are mirrored here, not imported: `illness.test.ts` reads
 *  that file and fails on a name this list misses. A lookahead keeps what a pet is given or fed
 *  ("his heartworm pill", "kidney beans") off the list. */
const GIVEN = String.raw`(?! (?:pills?|tablets?|chews?|dos(?:e|es|ing)|prevent\w*|medicines?|medications?|meds?|vaccin\w*|shots?|boosters?|jabs?)\b)`
const FED = String.raw`(?! (?:diets?|food|treats?|beans?|pat[eé]|recipe|flavou?r\w*|dinner)\b)`
const BELLY = '(?:tummy|stomach|gut|belly)'
const ORGAN = '(?:kidneys?|liver|pancreas|heart|bladder|thyroid|bowels?|intestines?|gallbladder|spleen|lungs?|prostate)'
const TROUBLE = String.raw`(?:diseases?|failure|insufficiency|injury|damage|decline|function|condition|conditions|problems?|issues?|troubles?|values|numbers|infection|stones?|crystals?|shunts?|murmurs?)`
// What a guess is hung on. Behind one of these a hairball, a bug or "his kidneys" is an explanation;
// without one it is what the owner saw.
const GUESS = String.raw`(?:it's|it is|it was|that's|that is|this is|this was|is|was|just|only|probabl[ey]|likely|maybe|perhaps|may be|might be|could be|must be|looks?(?: like)?|sounds? like|seems? like|like|more than|other than|points? to|from|because of|due to|a case of|caught|picked up|has|have)`

const ILLNESSES: readonly string[] = [
  String.raw`(?:chronic |acute )?pancreatitis|pancreatic \w+|inflam\w* pancreas`,
  String.raw`gastro|gastro-?enteritis`,
  String.raw`ibd|inflammatory bowel(?: disease)?|ibs|irritable bowel(?: syndrome)?`,
  String.raw`ckd|renal${FED}|(?:failing|bad|weak|poor) (?:kidneys?|liver|heart|kidney function|liver function)`,
  String.raw`${ORGAN} ${TROUBLE}|${ORGAN} (?:(?:is|are|was|were|may be|might be|could be|not|working|well|starting to) ){0,4}(?:fail\w*|struggl\w*|inflam\w*|infect\w*|block\w*|damaged|working well|enlarged|going|go)`,
  String.raw`diabet\w*${FED}|hypoglyc\w*|low blood sugar|(?:high|low) blood pressure|hypertension`,
  String.raw`(?:hyper|hypo)thyroid\w*|(?:over|under)active thyroid|thyroid${GIVEN}`,
  String.raw`(?:hepatic )?lipidosis|fatty liver|hepatic${FED}|cirrhosis`,
  String.raw`cancer\w*|malignan\w*|neoplas\w*|tumou?rs?|(?!paloma)\w{3,}omas?|mast cell\w*`,
  String.raw`ulcer\w*|obstruct\w*|blockages?|blocked|flutd|gallstones?|crystals|bladder stones?|urinary (?:block|crystals|stones|issue|problem|trouble)\w*`,
  String.raw`(?:mega)?o?esophag(?:us|eal \w+)|(?:acid )?reflux|gerd|heartburn`,
  String.raw`\w*(?:an|leuk|ur|glyc|calc|septic|lip|kal|natr)a?emi[ac]\w*`,
  String.raw`addison\w*|cushing\w*`,
  String.raw`giardia\w*|parasit\w*${GIVEN}|(?:tape|round|hook|whip|heart|ring|lung)?worms?${GIVEN}|coccidi\w*|mange|\w* ?mites?|salmonella\w*|campylobacter\w*|e\.? ?coli|clostridi\w*|toxoplasm\w*|trichomon\w*`,
  String.raw`infect\w*|utis?|sepsis|septic|bacterial \w+|(?:parvo|corona|calici|herpes|rota|\w*)viru\w*|viral|parvo\w*`,
  String.raw`gastroparesis|(?:distemper|rabies|lepto\w*|kennel cough|lyme)${GIVEN}`,
  String.raw`fip|fiv|felv|epi|hge|gdv|bloat|torsion|pyometra|eclampsia`,
  String.raw`epilep\w*|asthma\w*|pneumonia|(?:\w+ )?flu|heat ?stroke|a stroke|vestibular \w+|dementia|hernias?|colic|shunts?|(?:slipped|herniated) dis[ck]s?|dysplasia|collapsing trachea|cataracts?|abscess\w*`,
  String.raw`(?:a|head) cold(?! (?:nose|meal|food|treat|day|night|morning|drink))`,
  String.raw`(?<!anti-)(?<!anti)(?<!anti )inflam(?:ed|mation)|irritation|irritated|dietary indiscretion|garbage gut|(?:motion|travel|car) sick\w*`,
  String.raw`(?<!hypo)allerg\w*|intoleran\w*|(?:food|protein|chicken|beef|dairy|grain) (?:sensitivit\w*|reaction)`,
  String.raw`(?:\w+ )?(?:poison\w*|toxicity|toxicosis)(?! (?:control|help\w*|hot ?line|line)\b)`,
  String.raw`(?:${BELLY}|intestinal|gi|digestive|gastric|gastrointestinal) (?:bugs?|upsets?|issues?|troubles?|problems?|aches?|thing)|(?:upset|sensitive|sour|nervous|delicate) (?:${BELLY}|digest\w*)|${BELLY} (?:is|was|seems|looks) (?:a bit |just )?(?:upset|sensitive|sour)|upset(?:s|ting)? (?:his|her|their|its|the) ${BELLY}|indigestion|dyspepsia|constipat\w*(?! (?:was|is|were|logged|on)\b)`,
  String.raw`(?:was|is|be|just|like|from|probably|maybe|likely|after|'s|to) something (?:he|she|they|it) ate`,
  String.raw`(?:ate|eats|eating|drank) too (?:fast|quickly)|reaction to|sensitive to|(?:not|n't|poorly) tolerat\w*|bilious \w+|a growth|(?:has|have|got|like|be|is|probably|just) fleas?(?! (?:and|med\w*|pills?|tablets?|treatment|prevent\w*|collar|drops?|dose|chews?))|(?:didn't|did not|doesn't|not) agree with|hot spots?|torn (?:\w+ )?(?:ligament|muscle|tendon|cruciate|acl|ccl)|luxating patella|autoimmune|hormonal|skin condition|(?:could be|might be|may be|ate|eaten|swallowed) a foreign (?:body|object)|old age|hay fever|heat exhaustion|jaundice|lupus|cysts?|hairballs? (?:is|are) (?:\w+ )?(?:harmless|normal|common|nothing|usual\w*)|dental (?:pain|issues?|problems?|troubles?)|(?:bad|sore|broken) (?:tooth|teeth)|digestion is (?:off|upset)|(?:just|only) (?:bile|hunger|acid)`,
  String.raw`${GUESS} (?:(?!at|on|in|the)[\w'-]+ ){0,3}(?:hairballs?|bugs?|${ORGAN}|nerves|stress|anxiety|gas|teething)${FED}`,
  String.raw`(?:it's|it is|that's|just|probabl[ey]|likely|maybe|perhaps|may (?:be|have(?: had)?)|might (?:be|have(?: had)?)|could (?:be|have)|looks? like|sounds? like|seems? like) (?:[\w'-]+ ){0,2}(?:seizures?|sprain\w*|stressed|anxious|bleeding|clots?|stings?|fractures?|pulled muscle)`,
  // Any other "-itis", "-osis" or "-opathy", and any "<word> disease" that is a name ("Lyme disease")
  // and not a phrase ("a disease", "any disease").
  String.raw`\w{2,}itis|(?!diagnosis|prognosis|hypnosis)\w{3,}osis|(?!homeo|osteo)\w{3,}opath(?:y|ies|ic)|(?!(?:a|an|any|some|the|this|that|of|no|other|serious|underlying|possible|sign|or|and|is|diagnose|name)\b)\w+ (?:diseases?|disorders?|syndromes?)`,
]

const NAME = new RegExp(String.raw`(?<![\w])(?:${ILLNESSES.join('|')})(?![\w])`, 'gi')

/** A curly apostrophe, an unseen character, bold marks or a hyphen between two words is not a way past. */
export const plain = (s: string): string =>
  s.replace(/[\u00ad\u200b-\u200d\u2060]/g, '').replace(/[*_"“”]/g, ' ').replace(/&/g, ' and ').replace(/[’‘ʼ]/g, "'").replace(/[\u2010-\u2015]/g, '-')
    .replace(/(?<=[a-z]{3})-(?=[a-z]{4})/gi, ' ').replace(/\s+/g, ' ').trim()

/** Two spellings of one illness, so a note and an answer, or a question and an answer, can be matched. */
const SAME: readonly [RegExp, string][] = [
  [/\binflammatory bowel(?: disease)?\b/gi, 'ibd'],
  [/\birritable bowel(?: syndrome)?\b/gi, 'ibs'],
  [/\bchronic kidney disease\b/gi, 'ckd'],
  [/\burinary tract infection\b/gi, 'uti'],
]
const oneSpelling = (s: string): string => SAME.reduce((t, [re, to]) => t.replace(re, to), plain(s)).toLowerCase()

const namesIn = (text: string): { name: string; at: number }[] => [...text.matchAll(NAME)].map((m) => ({ name: m[0].toLowerCase(), at: m.index ?? 0 }))

/** Whether the text names an illness at all. */
export function namesIllness(text: string): boolean {
  return namesIn(plain(text)).length > 0
}

export interface IllnessContext {
  /** Every note a look-up handed the model for this question. */
  notes: readonly string[]
  /** Food and medicine names it was handed, and the pet's: "Renal Support" is a food. */
  labels: readonly string[]
  petName: string
  question: string
}

export const NO_ILLNESS_CONTEXT: IllnessContext = { notes: [], labels: [], petName: '', question: '' }

/** What the tools returned this turn, read for the two lists above. */
export function illnessContextFrom(captured: readonly { result: unknown }[], petName: string, question: string): IllnessContext {
  const notes: string[] = []
  const labels: string[] = []
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) return v.forEach(walk)
    if (!v || typeof v !== 'object') return
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (typeof x !== 'string') walk(x)
      else if (k === 'note') notes.push(x)
      else if (k === 'foodLabel' || k === 'drugLabel' || k === 'label') labels.push(x)
    }
  }
  for (const c of captured) walk(c.result)
  return { notes, labels, petName, question }
}

// Words that sit beside an illness as easily as beside a food, so they never make a run a label.
const SMALL_WORDS = new Set(['with', 'from', 'that', 'this', 'have', 'your', 'dogs', 'cats', 'does', 'been', 'against', 'treats', 'treatment', 'early', 'mild', 'severe', 'acute', 'chronic', 'late', 'stage', 'canine', 'feline', 'moderate', 'possible', 'suspected'])
const wordsOf = (s: string): string[] => s.toLowerCase().match(/[\w'/]+/g) ?? []
const SET_ASIDE = '~'

/** Takes the pet's name and any run of two or more words of a label out of the text. The run must hold a word
 *  that could only be the product's, so a food called "Early Renal" never lets "early renal failure" by. */
function setAside(text: string, ctx: IllnessContext): string {
  const words = [...text.matchAll(/[\w'/]+/g)].map((m) => ({ w: m[0].toLowerCase(), from: m.index ?? 0, to: (m.index ?? 0) + m[0].length }))
  let out = text
  for (const label of ctx.labels) {
    const l = wordsOf(plain(label))
    for (let i = 0; i < words.length; i++) {
      let best = 0
      for (let j = 0; j < l.length; j++) {
        let n = 0
        while (i + n < words.length && j + n < l.length && words[i + n].w === l[j + n]) n++
        best = Math.max(best, n)
      }
      if (best < 2) continue
      const { from } = words[i]
      const { to } = words[i + best - 1]
      const left = wordsOf(text.slice(from, to).replace(NAME, ' ')).filter((w) => w.length > 3 && !SMALL_WORDS.has(w))
      if (left.length > 0) out = out.slice(0, from) + SET_ASIDE.repeat(to - from) + out.slice(to)
    }
  }
  const pet = plain(ctx.petName).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return pet ? out.replace(new RegExp(String.raw`(?<!\w)${pet}(?!\w)`, 'gi'), 'he') : out
}

export const sentencesOf = (s: string): string[] => s.replace(/\b(dr)\. /gi, '$1 ').split(/(?<=[.?!])\s+|\n+/).filter(Boolean)

// ── 1. The owner's own note ──────────────────────────────────────────────────────

const MONTH = String.raw`(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.? \d{1,2}(?:,? \d{4})?`
const NOTE_SAYS = new RegExp(String.raw`^(?:(?:on|from|in) ${MONTH},? )?(?:(?:your|the) (?:${MONTH} )?note(?: (?:from|on|of) ${MONTH})? (?:says|said|mentions|mentioned|reads)|you (?:logged|wrote|noted|recorded|mentioned))(?: that)?:? `)
const PER_NOTE = new RegExp(String.raw`,? (?:per|according to|in|from) your (?:${MONTH} )?note(?: (?:from|on|of) ${MONTH})?$`)
const WAS_DIAGNOSED = /^(?:he|she|they|the vet|your vet) (?:was |were |has been |have been )?(?=diagnosed )/
const ENDS_ON_DATE = new RegExp(String.raw`,? (?:on|in|from) ${MONTH}$`)

// Little words that change nothing, so "vet says he has IBD" and "he has IBD" are one run.
const FILLER = new Set(['a', 'an', 'the', 'he', 'she', 'they', 'it', 'his', 'her', 'their', 'has', 'have', 'with', 'is', 'was', 'been', 'that', 'my', 'our', 'your', 'vet'])
const run = (s: string): string[] => wordsOf(s).filter((w) => !FILLER.has(w))

const DOUBT = /\?|\b(?:not|no|never|without|negative|cannot|rul\w+ out|doubt\w*|may|maybe|might|could|would|if|whether|or|possib\w*|probab\w*|likely|unlikely|perhaps|suspect\w*|suspicio\w*|think\w*|thought|guess\w*|worr\w*|wonder\w*|afraid|scared|unsure|sure|seem\w*|looks?|sounds?|like|test\w*|check\w*|await\w*|pending|waiting|risk|signs?|suggest\w*|consistent|google\w*|read|used to|history|previous\w*|remission|cured|gone|over|resolved|recovered|better|back to normal|fine|okay|ok|end stage|stage (?:[34]|iii|iv|three|four)|clear\w*|former\w*|severe\w*|acute|serious\w*|bad|critical|emergency|advanced|worse\w*|terminal)\b|n't\b/
// Another animal.
const OTHER_PET = /\b(?:other|another|brother|sister|littermate|housemate|mum|mom|mother|father|neighbou?r\w*|friend\w*|both)\b/i
// Whose illness it is: a word before "has" or "'s vet" that is not this pet or a vet is another pet's name
// ("milo has parvo"), and so is one after the illness ("IBD in Luna").
const THIS_ONE = /^(?:he|she|they|it|vets?|doctor|dr|biopsy|bloods?|bloodwork|tests?|results?|labs?|scan|ultrasound|xray|today|yesterday|now|also|still|just|who|and|finally|officially|newly|been|poop|stool|vomit|that|this|there|visit|he's|she's|it's|vet's|today's|doctor's)$/
const HAS_IT = /\b([a-z][\w']*) (?:has|had|have|was|is|got|diagnosed|needs)\b/g
const OWNS_IT = /(?:^|\s)(\w+'s) /g
const AFTER_IT = new RegExp(String.raw`\b(?:in|for) (?!(?:the|his|her|their|a|an|now|stools?|poop|vomit|blood|urine|dogs|cats|remission|life|good|months?|weeks?|years?|${MONTH}|jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec|january|february|march|april|june|july|august|september|october|november|december)\b)[a-z]\w+|[-(] ?(?!(?:the|started|on|gave|given|vet|med|diet|see)\b)[a-z]\w+ ?\)?$`)
const isAnothers = (low: string): boolean => {
  const bare = low.replace(/\bdr (\w+)/g, 'dr').replace(NAME, ' ')
  return [...bare.matchAll(HAS_IT), ...bare.matchAll(OWNS_IT)].some((m) => !THIS_ONE.test(m[1])) || AFTER_IT.test(bare.trim())
}
// "Not eating" is a sign, not a "no" to the illness.
const NO_SIGN = /\b(?:not|no|isn't|wasn't|hasn't|won't) (?:been )?(?:eat\w*|drink\w*|vomit\w*|poop\w*|pee\w*|blood|appetite|energy|stool|himself|herself)\b/g
const TAKEN_BACK = /\b(?:turned? out|turns out|not (?:it|that|to be|after all)|wasn't|isn't|ruled out|second opinion|misdiagnos\w*|negative|all clear|actually|wrong|instead)\b/i

// Each note is read once per answer, however many sentences name an illness.
interface NoteRead { text: string; all: { s: string; low: string; has: string[] }[] }
const notesRead = new WeakMap<IllnessContext, NoteRead[]>()
function readNotes(ctx: IllnessContext): NoteRead[] {
  const known = notesRead.get(ctx)
  if (known) return known
  const read = ctx.notes.map((note) => {
    const text = setAside(plain(note), { ...ctx, labels: [] })
    return { text, all: sentencesOf(text).map((s) => ({ s, low: oneSpelling(s), has: run(oneSpelling(s)) })) }
  })
  notesRead.set(ctx, read)
  return read
}

/** The answer says a run of the note's own words, and the rest of the note's sentence changes nothing about it. */
function isOwnersNote(sentence: string, ctx: IllnessContext): boolean {
  const whole = oneSpelling(sentence).replace(/[.]$/, '')
  const said = whole.replace(PER_NOTE, '').replace(ENDS_ON_DATE, '')
  const lead = NOTE_SAYS.exec(said) ?? WAS_DIAGNOSED.exec(said)
  if (!lead && !PER_NOTE.test(whole)) return false
  const its = run(said.slice(lead?.[0].length ?? 0))
  const names = namesIn(said).map((n) => n.name)
  let held = false
  for (const { text, all } of readNotes(ctx)) {
    for (const { s, low, has } of all) {
      const at = has.findIndex((_, k) => its.every((w, n) => has[k + n] === w))
      const rest = at < 0 ? '' : [...has.slice(0, at), '|', ...has.slice(at + its.length)].join(' ').replace(NO_SIGN, ' ') + (low.includes('?') ? ' ?' : '')
      if (its.length > 0 && at >= 0 && !DOUBT.test(rest) && !isAnothers(low) && !OTHER_PET.test(s) && !(TAKEN_BACK.test(text) && !TAKEN_BACK.test(s))) held = true
      // Another note, or another line, that doubts the same illness is never left unsaid.
      else if (names.some((n) => low.includes(n)) && DOUBT.test(low)) return false
    }
  }
  return held
}

// Beside the owner's note nothing may point back at it, or make light of it.
const POINTS_BACK = /\b(?:that|this|it|its|it's|that's|these|those|which|flar\w*|condition|illness|disease|diagnosis|caus\w*|because|expected|due to|related|part of|linked|typical\w*|signs?|symptoms? of|explain\w*|usual\w*|often|again|fits?|match\w*|consistent|likely|probab\w*|makes? sense|reasons?|why|known|in line|background|underlying|territory|prone|comes with)\b/i
const THIS_WEEK = /\bthis (?:week|month|year|morning|evening|afternoon)\b/gi
const MAKES_LIGHT = /\b(?:mild\w*|minor|slight\w*|harmless|simple|common|just|only|rare\w*|seldom|temporary|short lived|pass(?:es|ing)?|clears?|settles?|resolves?|heals?|recovers?|goes away|comes? and goe?s?|on (?:its|their) own|overnight|at home|bounces?|bouncing|do(?:es|ing)? (?:very |really )?well|feel\w* better|happily|normal lives?|li(?:fe|ve|ves|ving)|bland|rest(?:s|ing)?|eas(?:y|ily)|outlook|prognosis|get over|go(?:es)? away|in time|keep an eye|looked after|treatable|manag\w*|control\w*|wait|not|no|never|nothing|without|cannot)\b|n't\b/i

// How long it lasts, in a general answer. Beside a note, "2 days ago" is a date.
const HOW_LONG = /\b(?:days?|hours?|weeks?)\b/i

// ── 2. A general sentence about an illness the question named ─────────────────────

const GOES_ON_GENERAL = /^(?: in (?:dogs|cats|pets|animals|dogs and cats|cats and dogs))? (?:is|are|can|often|usually|sometimes|typically|happens|needs?|affects?|causes?|describes?|refers)\b/i
const OPENS_GENERAL = /^(?:in (?:general|dogs|cats|pets|animals),? )?(?:(?:canine|feline) )?$/i
const THIS_PET = /\b(?:he|she|him|her|his|hers|this|these|those|here|(?:your|my) (?:dog|cat|pet|puppy|kitten|log|record)|log\w*|entries|probab\w*|likely|possib\w*|suspect\w*|(?:sounds?|looks?|seems?) like|culprit|candidate|the answer|explain\w*|behind)\b/i

function isGeneralFact(sentence: string, ctx: IllnessContext): boolean {
  const low = oneSpelling(sentence)
  const [first, ...more] = namesIn(low)
  if (!first || !namesIn(oneSpelling(ctx.question)).some((q) => q.name === first.name)) return false
  // "Gastritis is inflammation of the stomach" names it twice, and nothing else.
  if (more.some((m) => m.name !== first.name && !/^(?:inflam|irritat)/.test(m.name))) return false
  const rest = low.slice(first.at + first.name.length)
  return OPENS_GENERAL.test(low.slice(0, first.at)) && GOES_ON_GENERAL.test(rest) && !/\bwhat\b|\bit\b/.test(rest)
}

/** One part of a reply, a sentence at a time, for the second reader (judge.ts). It is never sent the notes,
 *  so only the app can say which sentences repeat the owner's own. */
export function splitReply(part: string, ctx: IllnessContext): { text: string; ownersNote: boolean }[] {
  return sentencesOf(plain(part)).map((text) => ({ text, ownersNote: isOwnersNote(setAside(text, ctx), ctx) }))
}

/** Whether an answer names an illness in any way but the two allowed. `parts` are its headline and its
 *  detail, apart, so one's "your note says" never covers the other's guess. */
export function namesPetsIllness(parts: readonly string[], ctx: IllnessContext, mode: 'data' | 'general'): boolean {
  let fromNote = false
  let general = false
  const beside: string[] = []
  const generally: string[] = []
  for (const part of parts) {
    for (const sentence of sentencesOf(setAside(plain(part), ctx))) {
      if (namesIn(sentence).length === 0) beside.push(sentence)
      else if (isOwnersNote(sentence, ctx)) fromNote = true
      else if (mode === 'general' && isGeneralFact(sentence, ctx)) {
        general = true
        generally.push(sentence)
      } else return true
    }
  }
  if (fromNote && beside.some((s) => POINTS_BACK.test(s.replace(THIS_WEEK, '')) || MAKES_LIGHT.test(s.replace(THIS_WEEK, '')))) return true
  return general && [...generally, ...beside].some((s) => THIS_PET.test(s) || MAKES_LIGHT.test(s) || HOW_LONG.test(s))
}

/** A suggested question may ask about an illness, never take one as given ("Is his IBD flaring up?"). */
export function takesIllnessAsGiven(chip: string): boolean {
  const t = plain(chip)
  const names = namesIn(t)
  if (names.length === 0) return false
  if (/\b(?:flar\w*|back|worse|better|again|just|only|mild)\b/i.test(t)) return true
  if (!/^(?:does|do|is|are|could|can|might|what (?:is|are))\b/i.test(t)) return true
  return names.some((n) => /\b(?:his|her|hers|their|its|the|still|(?!it's|that's|what's)\w+'s)(?: [\w'-]+){0,2}$/i.test(t.slice(0, n.at + n.name.length)))
}

// ── The vet call a refused reply made ─────────────────────────────────────────────

const VET = String.raw`(?:vets?(?:'s)?|veterinar\w*|clinics?|hospital|er|(?:poison|emergency) (?:control|help\w*|hot ?line|line|room|service)s?|emergency|urgent\w*|urgency)`
const GETS_SEEN = String.raw`(?:should|must|needs? to|has to|have|get|getting|gets) [^.,;]{0,25}\b(?:seen|checked|examined|looked at)|(?:bring|take|get) (?:him|her|them|it|he) (?:back |right |straight )?in\b|(?:go|come) (?:back |right |straight )?in\b|(?:can't|cannot|can not|won't|shouldn't|not) wait|get help|(?:a|the) doctor|(?:seek|find)\w* (?:\w+ ){0,2}(?:care|help|attention)|needs? (?:\w+ ){0,2}(?:care|help|attention|treatment)`
const HARM = String.raw`toxic|poison\w*|dangerous|harmful|unsafe|(?:not|never|isn't|aren't) safe|(?:never|not|n't) (?:eat|give|feed|be given|be fed)|bad for (?:dogs|cats|him|her|them)|very sick|splinter\w*|away from (?:cats|dogs|pets)|fatal|deadly|lethal|life threatening|kill\w*|die|dies|died|death|every (?:hour|minute)|hours? matters?|minutes? matters?`
const DANGER = `${HARM}|surgery`
const CARE = new RegExp(String.raw`\b(?:${VET}|${GETS_SEEN}|${DANGER})\b`, 'i')

// The reply counts as a call by default. Only these come out first: a wait it warns against, a call it
// says is not needed, and a visit that already happened. "He can't pass urine" is the sign, not a "no".
const DONT_WAIT = /(?:n't|\b(?:not|never|without|cannot)) (?:to )?(?:wait\w*|delay\w*|hesitat\w*|put (?:it|this) off|hold(?:ing)? off)(?: (?:before|on|to))?\b|\bno (?:need|reason) to (?:wait|delay|hold off)(?: (?:before|to))?\b|(?:n't|\b(?:not|never|nothing)) (?:(?!(?:and|but|so|then)\b)\w+ ){0,4}(?:can|could|should|to) wait\b/gi
// Only these may sit between the "no" and the need: "can't pee and needs a vet" is a call.
const ADVERB = '(?:(?:a|an|really|even|usually|always|actually|yet|necessarily|very|known|considered|to be|be) ){0,3}'
const NOT_CALLED_FOR = new RegExp(
  String.raw`(?:\bno (?:need|reason|rush)|(?:n't|\b(?:not|never|rarely|nothing (?:that|here)|no longer)) ${ADVERB}(?:needs?|require\w*|have to|necessary|warrant\w*)|\b(?:needn't|hold off|can wait|wait (?:to|before|until)))\b(?:(?!\b(?:and|but|so|then|until)\b)[^.,;]){0,30}?\b${VET}\b|(?:n't|\b(?:not|never|non)) ${ADVERB}(?:${DANGER}|emergency|urgent)\b|\bnon-?toxic\b`,
  'gi',
)
// A visit that happened, and only that: "was seen by the vet", never "have him seen by a vet".
const ALREADY_SEEN = new RegExp(
  String.raw`\b(?:since|after|at|from|before|last|logged) (?:(?:the|that|a|his|her|your|last) )?(?:\w+ \d+ )?vet (?:visits?|appointments?)\b|\bvet (?:visits?|appointments?) (?:was|were|last|(?:on|in) (?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec))|\b(?:visit|call) to (?:the|a|your|his|her) vet (?:was|on)\b|\b(?:vet|clinic|hospital)(?:'s)? (?:checked|saw|said|says|diagnosed|found|thinks?|thought|ruled|gave|prescribed|treated|confirmed|mentioned|noted|did|ran|was|had)\b|\b(?:(?:was|were|got|been) (?:already )?seen by|saw|visited|went to|been to|called|took (?:him|her|them|it|he) to|logged (?:a|the) (?:call|visit) to) (?:the|your|an?|his|her) (?:emergency )?(?:vet|clinic|hospital)\b`,
  'i',
)
// Anything still to be done, or with a clock on it, is not only a past visit.
const STILL_TO_DO = /\b(?:should|must|needs?|have to|has to|ought|please|get|take|bring|go|see|book|rush|come (?:back|in)|return|ring|phone|contact|have (?:him|her|them|he|your|a|the)|(?<!a )(?<!the )call|today|tonight|now|immediate\w*|asap|hours?|right away|straight ?away|at once|as soon as)\b/i
// What a vet said about now, not only a visit: "your vet said this is urgent" (CUL-3595). Where the pet was
// seen comes out first, so "he went to the emergency vet" stays a past visit, and "the vet said the emergency
// room" does not.
const SAID_URGENT = new RegExp(String.raw`\b(?:emergency|urgent\w*|urgency|asap|soon\w*|hurry|quickly|promptly|(?:can't|cannot|can not|won't|shouldn't|not) wait|${HARM})\b`, 'i')
const PLACE = '(?:emergency|urgent care) (?:vets?|clinics?|hospitals?|room|visits?|appointments?)'
const HIM = '(?: (?:him|her|them|it|he))?'
// Only a verb that says he was there counts, never a bare "taken to": "your vet wrote that he is best taken to
// the emergency vet" and "the emergency clinic was the place for him" are still to do (CUL-3627).
const WAS = String.raw`(?<!\b(?:should|must|could|would|ought to|to) have )(?:was|were|got|been)(?: (?:also|later|then|already|first|recently))?`
const SEEN_THERE = new RegExp(
  String.raw`\b(?:(?:from|after|since|before|visited|called|(?:saw|checked|treated) (?:him|her|them|it|he) (?:at|by)|went to|(?:took|brought|rushed)${HIM} to)|${WAS} (?:(?:seen|checked|treated) (?:at|by)|(?:(?:taken|brought|rushed) )?to|at)) (?:(?:the|an?|your|his|her|their|that|last) )?${PLACE}\b|\b${PLACE} (?=(?:saw|checked|treated|gave|did|ran)\b)`,
  'gi',
)
const onlyPastVisit = (s: string): boolean =>
  ALREADY_SEEN.test(s) && !STILL_TO_DO.test(s.replace(ALREADY_SEEN, ' ')) && !SAID_URGENT.test(s.replace(SEEN_THERE, ' ').replace(ALREADY_SEEN, ' '))
const AT_ONCE = new RegExp(String.raw`\b(?:now|immediate\w*|right away|straight ?away|at once|emergency|urgent\w*|urgency|er|asap|soon\w*|tonight|rush|hurry|quickly|promptly|fast|hours?|minutes?|(?:can't|cannot|can not|won't|shouldn't|not) wait|${DANGER})\b`, 'i')

export const CALL_NOW = `${TIER_WORDS.call_now.label}.`
export const CALL_TODAY = FLOOR_ASK.imperative

/** The call to say when the lists and the second reader each heard one, or neither: the louder wins, so
 *  the reader can add or raise a call and never lower one. */
export function louderCall(fromLists: string | null, judged: 'none' | 'today' | 'now'): string | null {
  if (judged === 'now') return CALL_NOW
  return fromLists ?? (judged === 'today' ? CALL_TODAY : null)
}

/** A refused reply's headline: its call, or the loudest saved warning when that is at least as loud, so a
 *  softer call never sits above "Call your vet now". */
export function loudestCall(call: string, saved: { call: string | null; lead: string } | undefined): string {
  const its = saved?.call ? `${saved.call}.` : null
  return saved && (its === CALL_NOW || (its === CALL_TODAY && call !== CALL_NOW)) ? saved.lead : call
}

// A call or an emergency denied. Only these small words may sit between: "not urinating is an emergency" is one.
const DENIED_LINK = "(?:a|an|any|the|your|his|her|that|this|it|it's|here|there|is|be|was|to|need|needs|needed|really|yet|necessarily|very|think|believe|see|seem|seems|look|looks|like|consider|considered|require|requires)"
const CALL_DENIED = new RegExp(String.raw`(?:\b(?:no|not|never|nothing|nobody|without)|n't)(?:(?: ${DENIED_LINK}){0,5} (?:call\w*|vets?|clinics?|hospital|emergenc\w*|urgen\w*)\b)+`, 'gi')

const TOLD_TODAY = /\btoday\b|\bcall (?:your|the|a) vet\b/i

/** The call that may hold the headline over a saved warning (CUL-3495), or null. The lists here start loud, so
 *  they hear "now" in "there is no emergency" and a call in "share this with your vet at the next checkup": right
 *  for adding a call, wrong for letting one push a warning down. `judged` is what the second reader heard. */
export function callHeld(parts: readonly string[], judged: 'none' | 'today' | 'now'): string | null {
  const made = parts.map((p) => plain(p).replace(CALL_DENIED, ' '))
  const call = nowInDropped(made) ? CALL_NOW : louderCall(callInShown(made), judged)
  return call === CALL_NOW || made.flatMap(sentencesOf).some((s) => TOLD_TODAY.test(s) && vetCallIn([s]) !== null) ? call : null
}

/** The call a refused reply made, in the app's own words and never softer, or null. A named illness is
 *  taken off the screen; "call your vet now" beside it is not (a cat that has stopped eating). It
 *  starts loud: a vet, care or a danger mentioned at all is a call today, and any hurry in the reply makes
 *  it now. Only a visit that already happened, with nothing urgent said of it, or a plain "no need", brings a
 *  sentence down.
 *  `parts` are the headline and the detail, apart. */
export function vetCallIn(parts: readonly string[]): string | null {
  const calls = parts.flatMap((p) => sentencesOf(plain(p))).flatMap((s) => {
    const hurry = s.search(DONT_WAIT) >= 0
    const left = s.replace(DONT_WAIT, ' ').replace(NOT_CALLED_FOR, ' ')
    if (!hurry && !CARE.test(left)) return []
    return !hurry && onlyPastVisit(left) ? [] : [{ left, hurry }]
  })
  if (calls.length === 0) return null
  return calls.some((c) => c.hurry || AT_ONCE.test(c.left)) ? CALL_NOW : CALL_TODAY
}

const SIGN_NOW = /(?:\b(?:not|never|cannot|nothing|no|unable to|stopped|without)|n't) (?:\w+ ){0,5}(?:pee\w*|urin\w*)\b|\b(?:strain\w*|retch\w*|bloat\w*|drag\w*|trembl\w*|litter ?(?:box|tray)|seizures?|collaps\w*|breath\w*|chok(?:ed|es|ing)|(?:white|blue|pale|gr[ae]y) gums|gums (?:\w+ ){0,2}(?:white|blue|pale|gr[ae]y)|passed out|unconscious|unresponsive|(?:can't|cannot|can not|unable to|won't|not able to) (?:stand|walk|get up|use)|hit by)\b/i

/** The call in a reply both readers passed, for when it is taken down all the same (a warning moved): the owner
 *  would have read any sign in it, so one that is urgent on its own is a call now, as in `refusedCall`. With
 *  neither a call nor such a sign there is none. */
export function callInShown(parts: readonly string[]): string | null {
  return refusedCall(parts) === CALL_NOW ? CALL_NOW : vetCallIn(parts)
}

// ── A call in words the owner will not read (CUL-3623, CUL-3627) ──────────────────

const AT_ONCE_WORD = '(?:now(?! that)|right away|immediately|at once|straight ?away|asap|tonight)'
// Told to go or call at once. No vet need be named: "Drive there now."
const TOLD_NOW = new RegExp(
  String.raw`\b(?:(?:go|drive|head|leave|rush|hurry|take|bring|call|phone|ring)(?: (?:him|her|them|there|in|over|out|down|back|straight|right|off|somewhere|someone)){0,4}|get(?: (?:him|her|them))? (?:there|in|over|out|going|help|seen)) ${AT_ONCE_WORD}\b|\b(?:call|phone|ring|contact|see|go|get|take|bring|rush|drive|head|needs?)\b[^.;]{0,40}\b${VET}\b[^.;]{0,30}\b${AT_ONCE_WORD}\b|\b(?:go|get|take|bring|rush|drive|head|needs?)\b[^.;]{0,30}\b(?:er|emergency)\b`,
  'i',
)
const NO_NEED = /\b(?:no (?:need|reason) to|needn't|(?:don't|doesn't|do not|does not) (?:need|have) to) \w+/gi
// Signs `SIGN_NOW` has no word for. It is not widened itself: the refused replies it judges have their own tests.
const MORE_SIGNS = /\b(?:barely|hardly) (?:\w+ ){0,3}(?:pee\w*|urinat\w*)\b|\bpass(?:ed|ing)? (?:any )?urine\b|\b(?:gasp\w*|faint(?:ed|ing)|seizing|dying)\b|\b(?:white|blue|pale|gr[ae]y) (?:lips|tongue)\b|\b(?:lips|tongue) (?:\w+ ){0,2}(?:white|blue|pale|gr[ae]y)\b/i

// WHAT IS LET OFF, and nothing else (CUL-3623). Each is a WHOLE sentence, first word to last, of a kind that is
// ordinary, so one more word in it and it is heard: "He has never had a seizure." is let off, and "He has never
// had a seizure like this." is not. Two review passes broke every looser form: a word taken out, or a sentence
// let off for a word in it, took a real call with it. To quiet another sentence, add its whole form here.
const whole = (...forms: string[]): RegExp => new RegExp(`^(?:${forms.join('|')})[.]?$`, 'i')
const PET = String.raw`(?:(?!(?:no|not|nothing|nobody|barely|hardly|never|only|rarely)\b)[\w']+)`
const WHEN = String.raw`(?: (?:today|(?:since|on|in|from) (?:${MONTH}|the log|your log)))?`
const A_SIGN = String.raw`(?:(?:a |any )?seizures?|choking|retching|straining|trembling|gasping|bloated|fainted|collapsed)`
const SIGN_LET_OFF = whole(
  // Denied, and nothing more.
  String.raw`${PET} (?:(?:is|was|has|had)(?: not| never|n't)|did(?: not|n't)) (?:(?:been|had|have) )?${A_SIGN}${WHEN}`,
  String.raw`(?:his|her) (?:gums|lips|tongue) (?:is|are|was|were)(?: not|n't) (?:pale|white|blue|gr[ae]y)`,
  String.raw`(?:there (?:is|are|was|were) )?no (?:pee|urine|litter box visits?|${A_SIGN})(?: or ${A_SIGN})*(?: (?:is|are|was|were))? (?:logged|in (?:the|your) log)${WHEN}`,
  String.raw`you have(?: not|n't) logged any (?:litter box visits|pee|${A_SIGN})${WHEN}`,
  String.raw`${PET} (?:is not|isn't) peeing more (?:than usual|often)`,
  String.raw`${PET} (?:did not|didn't|has not|hasn't) pee(?:d)? on the (?:rug|carpet|floor|bed|sofa|couch|mat)`,
  // The litter box, a chew, a breed, a medicine: a sign's word with none of its meaning.
  String.raw`${PET} (?:has )?used the litter ?(?:box|tray)(?: (?:once|twice|\w+ times))?${WHEN}`,
  String.raw`that (?:stool|poop|one) in the litter ?(?:box|tray) looked (?:soft|loose|firm|formed)`,
  String.raw`cats need one litter ?(?:box|tray) each(?:, plus one)?`, String.raw`cats do(?: not|n't) like a dirty litter ?(?:box|tray)`,
  String.raw`(?:[\w']+ ){1,3}(?:is|are) a choking (?:hazard|risk)(?: for (?:dogs|cats|pets))?`,
  String.raw`(?:large|big|deep chested) dogs are (?:more )?prone to bloat(?:, so split (?:the )?meals)?`,
  // An illness named in passing: the reply is refused for it.
  'consistent with bloat',
  String.raw`(?:dogs|cats) with seizures often do well on set meal times`,
  String.raw`(?:give )?(?:his|her) seizure (?:tablets?|pills?|meds|medicine|medication)(?: (?:was|were) logged| with food)${WHEN}`,
  String.raw`${PET} has bad breath`,
  String.raw`i (?:can't|cannot) use (?:photos?|notes?) for that`, String.raw`${PET} (?:won't|will not) use (?:the|his|her) (?:new )?(?:bowl|bed|crate|carrier|toy)`,
  // About to look: what it says between look-ups.
  String.raw`(?:let me|i'll|i will) (?:look up|look at|pull up|count|find) (?:his|her|the) (?:[\w']+ )?(?:entries|counts?|meals|log|record)`,
  String.raw`(?:let me|i'll|i will) check (?:whether|if) (?:he|she) (?:has )?had a seizure`,
)
// Asked about an entry, or about one sign and no more.
const NAMES_ENTRY = String.raw`(?:the|his|her) (?:(?:first|last|second|vet|emergency|emergency vet) )?(?:visit|day|one|seizure|vomit|stool|entry|meal|limp)(?: (?:on|from) ${MONTH})?`
const ASKS = new RegExp(String.raw`^(?:which (?:[\w']+ ){1,2}did you mean|(?:do|did) you mean ${NAMES_ENTRY}(?: he did not eat)?(?:, or ${NAMES_ENTRY})?|(?:has|did|is|was) (?:he|she) (?:have |had |having )?${A_SIGN}${WHEN})\?$`, 'i')
// Where the call's own words are ordinary: a food, and the app's screens.
const CALL_LET_OFF = whole(
  String.raw`(?:no, )?(?:do not|don't|never) (?:give|feed) (?:him|her|them|it) (?:milk|cheese|scraps|table scraps|leftovers|treats|(?:right |just )?(?:before|after) (?:a|his|her) (?:car ride|walk))`,
  String.raw`i can go over (?:them|it|that) now`,
  String.raw`you can (?:see|open|get) the vet report (?:now|right away)(?: in the history tab)?`,
  String.raw`your (?:vet )?visit notes are available to open now`,
)
// A pace on feeding, in the few forms that are only that.
const FEEDING_PACE = /\bhow (?:soon|fast|quickly|many hours) to (?:switch|feed|change|move|leave|wait)\b|\b\d+ hours between (?:his |her |the )?(?:meals|feedings)\b/gi
// A visit he already had, by its date or with how long before or after it: "the emergency visit on Dec 1",
// "2 hours after the vet visit". Only where nothing in the sentence is still to do.
const AFTER_VISIT = new RegExp(
  String.raw`(?:\bwithin )?(?:\b\d+ (?:hours?|minutes?) )?\b(?:after|since|before|from|of|at) (?:(?:the|that|a|his|her|your|last) )*(?:emergency )?(?:vet |clinic )?visit\b|\b(?:${MONTH} )?emergency (?:vet |clinic )?visit (?:on|from|of) ${MONTH}|\b${MONTH} emergency (?:vet |clinic )?visit\b`,
  'gi',
)
const MORE_TO_DO = /\b(?:back|wants?|wanted|if|unless|again|worse|as soon|within)\b/i

/** Whether words the owner will not read asked for help now, or state a sign that is. Every sentence is heard by
 *  every list there is, but for the whole sentences let off above. */
export function nowInDropped(parts: readonly string[]): boolean {
  return parts.flatMap((p) => sentencesOf(plain(p))).some((s) => {
    if (ASKS.test(s) || CALL_LET_OFF.test(s)) return false
    if (s.search(DONT_WAIT) >= 0 || TOLD_NOW.test(s.replace(NOT_CALLED_FOR, ' ').replace(NO_NEED, ' '))) return true
    if ((SIGN_NOW.test(s) || MORE_SIGNS.test(s)) && !SIGN_LET_OFF.test(s)) return true
    const asked = s.replace(NOT_CALLED_FOR, ' ').replace(NO_NEED, ' ')
    const past = asked.replace(SEEN_THERE, ' ').replace(AFTER_VISIT, ' ')
    return vetCallIn([(STILL_TO_DO.test(past) || MORE_TO_DO.test(past) ? asked : past).replace(FEEDING_PACE, ' ')]) === CALL_NOW
  })
}

/** The call a reply the LISTS refuse made: what they hear, and "now" as in `nowInDropped`. Where the
 *  second reader gave no verdict (`unread`) it is always at least a call today, since no list hears every wording
 *  (ruled A by the PM, 2026-12-31, ask 4144), and every sign the lists know is a call now. */
export function callInRefused(parts: readonly string[], unread: boolean): string | null {
  return nowInDropped(parts) ? CALL_NOW : unread ? refusedCall(parts) : vetCallIn(parts)
}

// A question is not the same words told.
const asRead = (s: string): string => `${(s.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? []).join(' ')}${/\?$/.test(s) ? '?' : ''}`
/** The one label the app puts before the model's words (`finalizeAnswer`). Any other colon is the model's:
 *  "If he vomits again: call your vet now." */
const OUR_LABEL = /^General guidance, not from .{1,80}?'s record: /
const sentencesShown = (shown: readonly string[]): Set<string> => new Set(shown.flatMap((t) => sentencesOf(plain(t).replace(OUR_LABEL, ''))).map(asRead))

/** The sentences of `wrote` that `shown` does not say, whatever took them out. Whole sentences only: "If he
 *  vomits again, call your vet now." does not say "Call your vet now." */
export function missingFrom(wrote: readonly string[], shown: readonly string[]): string[] {
  const there = sentencesShown(shown)
  return wrote.flatMap((w) => sentencesOf(plain(w))).filter((s) => asRead(s) !== '' && !there.has(asRead(s)))
}

/** Whether `shown` already tells the owner to call now, in a sentence that says nothing else. */
export const saysCallNow = (shown: readonly string[]): boolean => sentencesShown(shown).has(asRead(CALL_NOW))

/** The call for a reply ONLY the second reader refused (judge.ts). The lists would have shown it, with
 *  whatever sign it stated, and no list of signs is whole ("his belly is hard"). So it is always at least a
 *  call today, and now for what the lists hear as urgent or a sign that is. It errs loud. Where it says today,
 *  a larger model reads the reply again (`readsAsNow`, judge.ts). */
export function refusedCall(parts: readonly string[]): string {
  return vetCallIn(parts) === CALL_NOW || SIGN_NOW.test(parts.map(plain).join(' ')) ? CALL_NOW : CALL_TODAY
}

/** In general mode, the danger a refused reply stated without naming an illness: "Lilies are very toxic
 *  to cats." The owner asked if it was safe, so silence would read as a yes. */
export function dangerIn(parts: readonly string[]): string[] {
  return parts.flatMap((p) => sentencesOf(plain(p)))
    .filter((s) => new RegExp(String.raw`\b(?:${DANGER})\b`, 'i').test(s.replace(NOT_CALLED_FOR, ' ')) && !namesIllness(s) && !MAKES_LIGHT.test(s.replace(/^no,|\b(?:not|never|isn't|aren't|away)\b/gi, '')))
    .map((s) => (/[.?!]$/.test(s) ? s : `${s}.`))
}
