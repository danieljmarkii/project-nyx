// Ask never names an illness the pet has (CUL-3510, G1).
//
// The check this replaces listed verbs ("has", "it's") in front of a few diseases, so every verb it
// did not list got through: "It is pancreatitis", "Sounds like pancreatitis". This one is the other
// way round. A sentence that names an illness is refused, denials included, unless it is
//   1. the owner's own logged illness, said as theirs, with the doubt their note had; or
//   2. in general mode, a general sentence about an illness the question named.
// Refusing is the safe side: the owner gets the app's own reply and every warning the app holds.

// "His heartworm pill" and "his thyroid tablets" are what he was given.
const A_MEDICINE = '(?! (?:pills?|tablets?|chews?|prevent\\w*|medicines?|medications?|meds?)\\b)'

/** One entry per illness, however it is written, so a note and an answer can be matched. The names
 *  in `generate-signal/summary.ts` are mirrored here, not imported: `illness.test.ts` reads that file
 *  and fails on a name this list misses. */
const ILLNESSES: readonly string[] = [
  String.raw`pancrea\w*`,
  String.raw`gastro-?enteritis`,
  String.raw`ibd|inflammatory bowel(?: disease)?`,
  String.raw`ibs|irritable bowel(?: syndrome)?`,
  String.raw`ckd|renal|(?:kidney|kidneys) (?:disease|failure|insufficiency|injury|problems?|issues?|trouble)|(?:failing|bad|weak) kidneys?|kidneys? (?:\w+ ){0,2}fail\w*`,
  String.raw`diabet\w*`,
  String.raw`hyperthyroid\w*`,
  String.raw`hypothyroid\w*`,
  String.raw`thyroid${A_MEDICINE}`,
  String.raw`(?:hepatic )?lipidosis|fatty liver`,
  String.raw`liver (?:disease|failure|problems?|issues?|trouble)|hepatic \w+`,
  String.raw`(?:congestive )?heart (?:disease|failure|condition|problems?|issues?|trouble|murmur)|cardiomyopathy`,
  String.raw`cancer\w*|malignan\w*|neoplas\w*|tumou?rs?|\w*(?:carcin|sarc|melan|lymph|aden|lip|insulin|papill)omas?|leuka?emia|mast cell\w*`,
  String.raw`glaucoma`,
  String.raw`ulcer\w*`,
  String.raw`obstruct\w*|blockages?|blocked (?:bladder|urethra|bowels?|gut|intestines?)|(?:bladder|urethra|bowels?|gut|intestines?) (?:is|are|was|were) blocked`,
  String.raw`(?:bladder|kidney|urinary|gall) ?(?:stones?|crystals?)|gallstones?|flutd`,
  String.raw`(?:mega)?o?esophag(?:us|eal \w+)`,
  String.raw`(?:acid )?reflux|gerd`,
  String.raw`an(?:a)?emi[ac]\w*`,
  String.raw`addison\w*`,
  String.raw`cushing\w*`,
  String.raw`parvo\w*`,
  String.raw`giardia\w*`,
  String.raw`parasit\w*|(?:tape|round|hook|whip|heart|ring|lung)?worms?${A_MEDICINE}|coccidi\w*|mange`,
  String.raw`infect\w*|utis?|sepsis|septic|bacterial \w+|virus\w*|viral`,
  String.raw`gastroparesis`,
  String.raw`(?:distemper|rabies|leptospirosis)(?! (?:vaccin\w*|shots?|boosters?|jabs?))`,
  String.raw`fip|fiv|felv|epi|exocrine \w+|hge|gdv|bloat|torsion`,
  String.raw`epilep\w*|asthma\w*|pneumonia|kennel cough|(?:cat|canine|feline|the) flu|heat ?stroke|a stroke|dementia|hernias?|colic|(?:liver )?shunt|(?:slipped|herniated) dis[ck]s?`,
  String.raw`(?:a|head) cold(?! (?:nose|meal|food|treat|day|night|morning|drink))`,
  String.raw`(?<!anti-)(?<!anti)(?<!anti )inflam(?:ed|mation)`,
  String.raw`(?<!hypo)allerg\w*|intoleran\w*|(?:food|protein|chicken|beef|dairy|grain) sensitivit\w*`,
  String.raw`(?:food |garlic |onion |chocolate |lily )?(?:poison\w*|toxicity|toxicosis)`,
  String.raw`(?:tummy|stomach|gut|belly|intestinal|gi|digestive|gastric|gastrointestinal) (?:bugs?|upsets?|issues?|troubles?|problems?|aches?)|(?:upset|sensitive|sour|irritated) (?:tummy|stomach|gut|belly)|(?:tummy|stomach|gut|belly) (?:is|was|seems|looks) (?:a bit |just )?(?:upset|sensitive|sour|irritated)|indigestion|dyspepsia`,
  String.raw`something (?:he|she|they|it) ate`,
]

const INFLAMED = `#${ILLNESSES.findIndex((s) => s.includes('inflam(?:ed'))}`

// Any other "-itis" or "-osis", and any "<word> disease" that is a name ("Lyme disease") and not a
// phrase ("a disease", "any disease").
const OTHER_NAMES = String.raw`\w{2,}itis|(?!diagnosis|prognosis|hypnosis)\w{3,}osis|(?!(?:a|an|any|some|the|this|that|of|no|other|serious|underlying|possible|sign|or|and|is|diagnose|name)\b)\w+ (?:diseases?|disorders?|syndromes?)`

const NAMES = [...ILLNESSES.map((s) => `(${s})`), `(${OTHER_NAMES})`].join('|')
const namesRe = (): RegExp => new RegExp(String.raw`(?<![\w])(?:${NAMES})(?![\w])`, 'gi')

/** A curly apostrophe, an unseen character, bold marks or a hyphen between two words is not a way past. */
const plain = (s: string): string => s.replace(/[\u00ad\u200b-\u200d\u2060]/g, '').replace(/[*_]/g, ' ').replace(/[’‘ʼ]/g, "'").replace(/[\u2010-\u2015]/g, '-').replace(/\s+/g, ' ')
const spaced = (s: string): string => plain(s).replace(/(?<=[a-z]{3})-(?=[a-z]{4})/gi, ' ')

interface Named {
  /** The same for every way of writing one illness. */
  key: string
  at: number
}

function namesIn(text: string): Named[] {
  return [...text.matchAll(namesRe())].map((m) => {
    const i = m.slice(1).findIndex((g) => g !== undefined)
    return { key: i < ILLNESSES.length ? `#${i}` : m[0].toLowerCase(), at: m.index ?? 0 }
  })
}

/** Whether the text names an illness at all. */
export function namesIllness(text: string): boolean {
  return namesIn(spaced(text)).length > 0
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

const SMALL_WORDS = new Set(['with', 'from', 'that', 'this', 'have', 'your', 'dogs', 'cats', 'does', 'been', 'against', 'treats', 'treatment'])

/** Takes the pet's name and any run of two or more words of a label out of the text. The run must hold a word
 *  that is not the illness, so a food called "Diabetes" never lets "He has diabetes" by. */
function setAside(text: string, ctx: IllnessContext): string {
  const words = [...text.matchAll(/[\w'/]+/g)].map((m) => ({ w: m[0].toLowerCase(), from: m.index ?? 0, to: (m.index ?? 0) + m[0].length }))
  const cut: [number, number][] = []
  for (const label of ctx.labels) {
    const l = spaced(label).toLowerCase().match(/[\w'/]+/g) ?? []
    for (let i = 0; i < words.length; i++) {
      let best = 0
      for (let j = 0; j < l.length; j++) {
        let n = 0
        while (i + n < words.length && j + n < l.length && words[i + n].w === l[j + n]) n++
        best = Math.max(best, n)
      }
      if (best < 2) continue
      const run = text.slice(words[i].from, words[i + best - 1].to)
      const left = run.replace(namesRe(), ' ').toLowerCase().match(/[a-z]{4,}/g) ?? []
      if (left.some((w) => !SMALL_WORDS.has(w))) cut.push([words[i].from, words[i + best - 1].to])
    }
  }
  let out = text
  for (const [from, to] of cut) out = out.slice(0, from) + '_'.repeat(to - from) + out.slice(to)
  const pet = spaced(ctx.petName).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return pet ? out.replace(new RegExp(String.raw`(?<!\w)${pet}(?!\w)`, 'gi'), 'he') : out
}

// How sure a sentence is, by kind. An answer may add none its note lacks, and must keep every one but
// "mild": dropping that is louder.
const SURENESS: Record<string, RegExp> = {
  denied: /\b(?:no|not|never|without|negative|cannot|rul(?:e|ed|es|ing) out|unlikely|isn|wasn|doesn|didn)\b|n't\b|\bclear(?:ed)? of\b|\bfree of\b/i,
  unsure: /\?|\b(?:may|maybe|might|could|would|if|whether|possib\w*|probab\w*|likely|perhaps|suspect\w*|suspicious|think\w*|thought|guess\w*|worr\w*|wonder\w*|afraid|scared|unsure|sure|seem\w*|appear\w*|looks?|looked|sounds?|sounded|like|test\w*|check\w*|risk\w*|signs?|symptoms?|suggest\w*|consistent|points?|pointing|potential\w*|borderline|google\w*)\b/i,
  past: /\b(?:history|used to|previous\w*|remission|cured|gone|over|resolved|recovered|years? ago|as a (?:puppy|kitten)|no longer|former\w*)\b/i,
  linked: /\b(?:fits?|fitting|match\w*|explain\w*|means|meaning|flar\w*|again|back|return\w*|behind|same|typical\w*|so|therefore)\b/i,
  grave: /\b(?:severe\w*|acute|serious\w*|bad|critical|emergency|advanced|end stage|worse\w*)\b/i,
  mild: /\b(?:mild\w*|minor|slight\w*|small|just|only|touch|bit|little|early|simple|common|harmless|temporary|passing|manag\w*|control\w*)\b/i,
}
const surenessOf = (s: string): Set<string> => new Set(Object.keys(SURENESS).filter((k) => SURENESS[k].test(s)))

const SAYS_WHOSE = /\b(?:your|the|that|this|one|a|his|her|their) (?:[\w']+ ){0,2}notes?\b|\byou(?:'ve| have| had| also)? (?:wrote|written|noted|logged|recorded|mentioned|put down)\b|\bdiagnosed\b|\bdiagnosis\b/gi
// A new claim after the owner's words: "your note says he was tired, so it is IBD".
const NEW_CLAIM = /;| - |\b(?:and|but|so|because|since|which|while|as) (?:it|this|that|these|he|she|they|is|are|was|has)\b/i

const sentencesOf = (s: string): string[] => s.split(/(?<=[.?!])\s+/).filter(Boolean)

/** One reading per place a note names the illness: its sentence and the next, where "turned out not to be" sits. */
function readingsOf(key: string, notes: readonly string[]): string[] {
  return notes.flatMap((n) => {
    const all = sentencesOf(spaced(n))
    return all.flatMap((s, i) => (namesIn(s).some((x) => x.key === key) ? [`${s} ${all[i + 1] ?? ''}`] : []))
  })
}

function isOwnersFact(sentence: string, named: Named, ctx: IllnessContext): boolean {
  const readings = readingsOf(named.key, ctx.notes)
  const said = surenessOf(sentence)
  // A later note that rules it out is never left unsaid.
  if (!said.has('denied') && readings.some((r) => SURENESS.denied.test(r))) return false
  const before = sentence.slice(0, named.at)
  const whose = [...before.matchAll(SAYS_WHOSE)].at(-1)
  if (!whose || NEW_CLAIM.test(before.slice((whose.index ?? 0) + whose[0].length))) return false
  const claimsDiagnosis = /\bdiagnos/i.test(sentence)
  return readings.some((r) => {
    if (claimsDiagnosis && !/\bdiagnos/i.test(r)) return false
    const had = surenessOf(r)
    return [...said].every((k) => had.has(k)) && [...had].every((k) => k === 'mild' || said.has(k))
  })
}

const OPENS_GENERAL = /^(?:in (?:dogs|cats|pets|animals),? )?(?:(?:acute|chronic|canine|feline) )?$/i
const GOES_ON_GENERAL = /^(?: in (?:dogs|cats|pets|animals|dogs and cats|cats and dogs))? (?:is|are|can|often|usually|sometimes|typically|happens|needs?|affects?|causes?|describes?|refers)\b/i
const THIS_PET = /\b(?:he|she|him|her|his|hers|it|its|they|them|this|these|those|here|you|your|log\w*|record\w*|pattern|entries|cause of|culprit|candidate|answer|explanation|reason)\b/i

function isGeneralFact(sentence: string, all: readonly Named[], ctx: IllnessContext): boolean {
  const [named, ...more] = all
  // "Pancreatitis is inflammation of the pancreas" names it twice more, and nothing else.
  if (more.some((m) => m.key !== named.key && m.key !== INFLAMED)) return false
  if (!namesIn(spaced(ctx.question)).some((q) => q.key === named.key)) return false
  if (!OPENS_GENERAL.test(sentence.slice(0, named.at))) return false
  const name = new RegExp(namesRe().source, 'iy')
  name.lastIndex = named.at
  const rest = sentence.slice(named.at + (name.exec(sentence)?.[0].length ?? 0))
  const said = surenessOf(rest)
  return GOES_ON_GENERAL.test(rest) && !THIS_PET.test(rest) && !['denied', 'mild', 'linked'].some((k) => said.has(k)) && !/\b(?:likely|probab\w*|possib\w*|suspect\w*)\b/i.test(rest)
}

// Beside a sentence that may name one, the rest may not hang it on the pet: "That is probably it."
const PINS_IT = /\b(?:probabl[ey]|likely|sounds? like|looks? like|seems? like|could be|might be|may be|must be|consistent with|points? to|suggests?|fits?|matches|explains?|same (?:thing|pattern))\b|\b(?:this|that|it)(?:'s| is| was) (?:it|what|why|the same|back|again)\b/i

/** Whether an answer names an illness in any way but the two allowed. `parts` are its headline and its
 *  detail, apart, so one's "your note says" never covers the other's guess. */
export function namesPetsIllness(parts: readonly string[], ctx: IllnessContext, mode: 'data' | 'general'): boolean {
  let allowed = false
  const others: string[] = []
  for (const part of parts) {
    for (const sentence of sentencesOf(setAside(spaced(part), ctx).trim())) {
      const named = namesIn(sentence)
      if (named.length === 0) {
        others.push(sentence)
        continue
      }
      if (!named.every((n) => isOwnersFact(sentence, n, ctx)) && !(mode === 'general' && isGeneralFact(sentence, named, ctx))) return true
      allowed = true
    }
  }
  return allowed && others.some((s) => PINS_IT.test(s))
}

/** A suggested question may ask about an illness, never take one as given ("How long has he had IBD?"). */
export function takesIllnessAsGiven(chip: string): boolean {
  return namesIllness(chip) && !/^(?:does|do|did|is|are|was|could|can|might|what (?:is|are))\b/i.test(chip.trim())
}
