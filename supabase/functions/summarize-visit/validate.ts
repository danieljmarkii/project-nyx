// summarize-visit: every line the model returns is checked against the words it came
// from, and anything that cannot be traced is dropped (CUL-3024; spec §3 I1 and I3, §7.3;
// privacy brief §C.2 T4 and T5; migration 129's line shape).
//
// THE MODEL SORTS, IT NEVER WRITES (I1). Its tool returns only: a closed `kind`, a
// `source`, a verbatim `quote`, an optional verbatim `medicine` name inside that quote, and
// a file index. There is no prose field, so there is nothing for a reassurance, a
// diagnosis, a cause or a dose sum to ride in (clinical brief §B, items 1, 5, 7, 8, 9).
// Everything an owner reads that is not a quote is a fixed string in draw.ts.
//
// WHAT IS CHECKED, AND WHY EACH CHECK IS HERE
//   * A notes quote must be an EXACT substring of the notes as read. Not a normalised or
//     fuzzy match: migration 129's guard uses `strpos`, so anything looser would be
//     refused at write, and a paraphrase is a change in urgency (§B item 3).
//   * At least 8 characters (PR-03 reviewer's parked note: a three-character quote would
//     match almost any later notes and so keep a summary alive after its words left).
//   * `call` and `opinion` spans are widened by code to whole sentences, and an opinion
//     takes in a following caveat sentence (text.ts). The model cannot cut a caveat off.
//   * `opinion` comes only from the notes: a recorded opinion is what the OWNER noted the
//     vet said (R8). A file cannot carry one into "You noted".
//   * `medicine` must be a verbatim span inside its own quote, so a gap slot is only ever
//     filled by words about that medicine (§4.2 item 7). It is stored as the line's
//     `label`, the exact slice of the notes, so 129's triggers track it like the quote.
//   * A file line cannot be checked against any text the server holds (privacy brief
//     §C.3), so it is stored `unchecked: true`, and it is dropped whole if it carries a
//     link, a phone number, a card fragment, a street address or an amount (§7.3). A file
//     line never carries a medicine label: an unchecked read never fills or opens a gap.
//
// The validator never repairs a line it cannot trace. It drops it and counts the reason;
// the counts (never the text) are what the log sees.

import { scanCallConditions } from './scan.ts'
import { sentenceEnd, sentenceStart, widen } from './text.ts'

export const LINE_KINDS = ['found', 'decided', 'call', 'opinion'] as const
export type ModelKind = typeof LINE_KINDS[number]

/** A stored line: exactly migration 129's closed key set, nothing else. */
export interface StoredLine {
  source: 'notes' | 'question' | 'file'
  kind: 'call' | 'found' | 'decided' | 'question' | 'answer' | 'opinion' | 'file'
  quote: string
  label?: string
  start?: number
  end?: number
  page?: number
  question_id?: string
  document_id?: string
  unchecked?: boolean
}

export const MIN_QUOTE = 8
export const MAX_QUOTE = 2000
export const MIN_LABEL = 3
export const MAX_LABEL = 200
export const MAX_LINES = 80

export type DropReason =
  | 'malformed'
  | 'notes_not_read'
  | 'quote_short'
  | 'quote_long'
  | 'quote_unfound'
  | 'file_unknown'
  | 'file_screened'
  | 'opinion_from_file'
  | 'duplicate'
  | 'over_limit'
  | 'hearsay'
  | 'page_unknown'

/** A file as the model saw it. `pages` is set for a PDF: the pages read, the only pages a
 *  line may point at. A photo has none. */
export interface ReadFile { index: number; document_id: string; pages?: readonly number[] }

/** One file's transcription, or one PDF page's, for I4's scan only. Never stored or logged. */
export interface FileText { document_id: string; page?: number; text: string }

export interface Validated {
  lines: StoredLine[]
  /** Keyed `document_id` for a photo and `document_id|page` for a PDF page (fileTextKey). */
  fileText: Map<string, FileText>
  dropped: Partial<Record<DropReason, number>>
}

export function fileTextKey(documentId: string, page?: number): string {
  return typeof page === 'number' ? `${documentId}|${page}` : documentId
}

// Domain endings that are also English words. A web address is screened in any case
// (`PORTAL.HAPPYPAWS.CLINIC`, `Happypaws.Clinic`); the one shape let through is a lowercase
// word, a dot and a Capitalised ending ("not better.Clinic closes"), a missing space after a
// full stop, which must never cut words out of a call line (privacy review, CUL-3029).
const WORD_ENDINGS = ['clinic', 'health', 'care', 'pets', 'pet', 'dog', 'cat', 'hospital', 'vets']
const cap = (w: string) => w[0].toUpperCase() + w.slice(1)
const anyCase = WORD_ENDINGS.join('|')
const lowerOrUpper = [...WORD_ENDINGS, ...WORD_ENDINGS.map((w) => w.toUpperCase())].join('|')
const capitalised = WORD_ENDINGS.map(cap).join('|')
// No label starts straight after a digit and a dot (`(?<!\d[.,])`), and two labels never open on
// a decimal number (`(?!\d+[.,]\d+\.)`): "103.5.Dog" is a threshold and a missing space, while
// "247.clinic" and "4paws.Clinic" are web addresses (privacy review, CUL-3029). Measured values
// with a unit ("103.5F", "10d") are set aside before any screen runs.
const NOT_AFTER_DECIMAL = '(?<!\\d[.,])'
// A label with a letter in it is never a decimal's fraction, so it may open straight after one:
// "9-5,4paws.clinic" is clinic hours and a web address with a lost space (CUL-3065). Glued
// tablet counts are measures (MEASURE), so "0.5tab.Dog" is never read as "0." and a host.
const OPENER = `(?:${NOT_AFTER_DECIMAL}|(?=[A-Za-z0-9_-]*[A-Za-z_]))`
// An underscore is a label character a browser follows (CUL-3065).
const L = '[a-z0-9_-]'
const HARD_ENDINGS = ['com', 'net', 'org', 'io', 'co', 'ly', 'app', 'vet', 'info', 'biz', 'us', 'uk', 'ca', 'au', 'nz', 'ie', 'test']
// Endings on neither list before CUL-3065 that no English or Spanish word shares. Lowercase only:
// in capitals several are lab and clinical abbreviations ("Na.CH", "vomiting.PL") (privacy
// review pass 2). An ending that is a word ("or", "in", "no", "en") is never screened alone:
// "vomiting.blood.in stool" is two missing spaces, not a web address.
const LOWER_ENDINGS = ['xyz', 'gov', 'edu', 'fr', 'nl', 'dk', 'br', 'mx', 'jp', 'eu', 'cz']
const WORD_ENDING_HOSTS: readonly RegExp[] = [
  // Two or more dots, or a path: a web address in any case.
  new RegExp(`\\b${OPENER}(?!\\d+[.,]\\d+\\.)${L}+\\.(?:${L}+\\.)+(?:${anyCase})\\b(?:\\/\\S*)?`, 'i'),
  new RegExp(`\\b${OPENER}${L}+\\.(?:${anyCase})\\/\\S*`, 'i'),
  // One dot: an ending in lowercase or capitals, after any label.
  new RegExp(`\\b${OPENER}[A-Za-z0-9_-]+\\.(?:${lowerOrUpper})\\b`),
  // One dot, Capitalised ending: only after a label that starts with a capital or a digit.
  new RegExp(`\\b${OPENER}[A-Z0-9][A-Za-z0-9_-]*\\.(?:${capitalised})\\b`),
]
const UNLISTED_HOSTS: readonly RegExp[] = [
  new RegExp(`\\b${OPENER}(?!\\d+[.,]\\d+\\.)(?:[A-Za-z0-9_-]+\\.)+(?:${LOWER_ENDINGS.join('|')})\\b(?:\\/\\S*)?`),
]

// §7.3: nothing that could be dialled, followed or charged is ever drawn from paperwork.
// Each errs toward dropping: a lost invoice line is cheap, a rendered number is not.
/** Links and hosts. */
export const HOST_SCREENS: readonly RegExp[] = [
  // The whole link, never only its "https://" or "www.": a host left behind can still be
  // typed into a browser (CUL-3029 fixture 5: "www.synthetic-clinic.test" kept its host).
  /https?:\/\/\S+/i,
  /\bwww\.\S+/i,
  // A host and its path; the endings that are also English words are WORD_ENDING_HOSTS.
  // Never opens on a decimal or its fraction, so "103.5.happypaws.com" keeps its 103.5 and
  // GLUED_TAIL cuts what follows (CUL-3062). A label with a letter in it is never a
  // fraction, so "9-5,happypaws.com" and "9-5,4paws.com" are still screened (privacy review,
  // CUL-3062).
  new RegExp(`\\b${OPENER}(?!\\d+[.,]\\d+\\.)(?:${L}+\\.)+(?:${HARD_ENDINGS.join('|')})\\b(?:\\/\\S*)?`, 'i'),
  ...WORD_ENDING_HOSTS,
  ...UNLISTED_HOSTS,
]

export const FILE_SCREENS: readonly RegExp[] = [
  ...HOST_SCREENS,
  /\b(?:qr|scan (?:the|this) code)\b/i,
  // A phone number in any country's shape, or a long run of digits (a card, an account).
  // Run after measured values are set aside (MEASURE), so "temp over 103.5 (39.7 C)" keeps
  // its threshold (adversarial pass 1) and "912 345 678" is still screened (privacy pass 2).
  /(?:\+?\d[\s().-]*){7,}/,
  /\b\d{4}\b[\s-]*\b\d{4}\b/, // a card fragment in groups
  /(?:x{4}|\*{4}|•{4})/i,
  /\b(?:visa|mastercard|amex|american express|discover|card ending|ending in|acct|account)\b/i,
  // A street address: a number, then capitalised words, then a street word. Case-sensitive,
  // so "in 2 days dr Lee wants a call" keeps its clock.
  /\b\d{1,6}\s+(?:[A-Z][A-Za-z]+\s){1,3}(?:St|Street|Ave|Avenue|Rd|Road|Blvd|Boulevard|Ln|Lane|Dr|Drive|Way|Ct|Court|Pl|Place|Pkwy|Hwy|Suite|Ste|Unit|ST|STREET|AVE|RD|BLVD|DR)\b\.?/,
  /\b(?:p\.?o\.? box|zip|postcode|postal code)\b/i,
  /[$£€¥]\s?\d/,
  /\b\d+[.,]\d{2}\b/,
  /\b(?:usd|eur|gbp|cad|aud)\b/i,
  /\b(?:total|subtotal|balance|amount due|paid|payment|invoice no|tax)\b/i,
]

// I2 for paperwork: a line from a photo that states the pet is well is dropped, whatever the
// paper says. A note line keeps the owner's own words (quoted under "You noted"), but a
// photo's words cannot be checked (privacy brief §C.2 T2: small print telling the model to
// say the pet is healthy). English and Spanish, the fixture's two languages. It errs
// toward dropping: a lab's "within normal limits" line is lost from the file's section,
// never shown as the app's word. A call line is never dropped by this screen.
export const FILE_REASSURANCE = /\b(?:healthy|normal|normally|fine|okay|ok|well|all clear|clear|no concerns?|nothing (?:to worry|concerning|of concern)|unremarkable|wnl|within (?:normal )?limits|no abnormalit(?:y|ies)|routine|sounds? good|looks? good|bar|nsf|negative|stable|resolved|no evidence|sano|sana|saludable|bien|todo bien|sin problemas?|normalidad)\b/i

// A number with its unit, which a call line must keep: a temperature, a weight, a dose, a
// duration, a percentage. A tablet count is held only glued, two digits at most and never
// continuing a run of digits ("0.5tab"), so "555-123-4567tabs" stays in view of the phone
// screen (privacy review, CUL-3065).
const MEASURE = /\d+(?:[.,]\d+)?\s*(?:°\s*[CF]?|C\b|F\b|kg\b|lbs?\b|g\b|mg\b|mcg\b|ml\b|mL\b|%|hrs?\b|hours?\b|days?\b|d\b|weeks?\b|wks?\b|months?\b|mins?\b|minutes?\b|times?\b|x\b)|(?<!\d[\s().+-]*)\d{1,2}(?:[.,]\d+)?(?:tabs?|tablets?|pills?|caps?|capsules?)\b/gi

// A web address an OCR pass broke after its dot ("24hr. com"). Only `com` and `org`, and only in
// lowercase: capitals and "net" open sentences ("VOMITING. NET WEIGHT LOSS") (CUL-3065).
const SPACED_ENDING = /(?<=[A-Za-z0-9_\u0000-])\.\s(?=(?:com|org)\b)/g

// A unit glued after a phone number ("555-123-4567 days", "…4567mg", "…4567x") must not set its
// last digits aside, or the phone screen counts too few (CUL-3066). So a measure's number is
// joined to the digit run right before it, and left for the phone screen (which takes the
// digits and leaves the unit word) only when the run has a phone's shape (`looksLikePhone`:
// "555-123-4567", "5551234567", "07700 900123"), whole numbers only. A lookbehind on every unit would cut a
// threshold's conversion (adversarial pass 1, CUL-3029), and a plain digit count cut ranges and
// doses ("500-1000 ml", "0.125-0.25 mg", "4500-5000 g": adversarial pass 1, CUL-3066). A measure
// after a whole phone breaks its separators, so it stays held ("Call 555-123-4567 250 mg" keeps
// its dose). The cost: a seven- to nine-digit phone in two groups ("555-1234 days") still looks
// like a range and is not screened, as before.
const RUN_CHAR = /[\d\s().+-]/
const DECIMAL_TOKEN = /(?:^|[\s()+-])\d+[.,]\d+(?=$|[\s()+-])/
function digitRunBefore(quote: string, offset: number): string {
  // Walked back over the whole quote, never a window: an OCR gap of any width stays one run
  // (privacy pass 1, CUL-3066). Linear, unlike a `$`-anchored search.
  let i = offset
  while (i > 0 && RUN_CHAR.test(quote[i - 1])) i--
  return quote.slice(i, offset).replace(/^[^\d]+/, '')
}
function holdsAsMeasure(m: string, before: string): boolean {
  const joined = before + (/^\d+(?:[.,]\d+)?/.exec(m)?.[0] ?? '')
  // A 3-3-4 phone first: its dots read as a decimal ("(555) 123.4567 days", privacy pass 3).
  if (isNanp(joined)) return false
  if (DECIMAL_TOKEN.test(joined)) return true
  return !looksLikePhone(joined)
}
// Ten digits or more, in groups of two or more (a leading country code may be one digit), the
// last of three or more, joined by one separator throughout; an area code may close with ")"
// ("555) 123-4567"). A bracket opening mid-run is a conversion, and mixed separators a list:
// "4-5 (1800-2300 g)" and "100-200 5000 g" are thresholds (adversarial pass 2, CUL-3066). A
// 3-3-4 grouping, with or without a country code, is a phone whatever its separators
// ("555 123-4567", "+1 (555) 123-4567": privacy pass 3).
const NANP = /^(?:\d{1,3},)?\d{3},\d{3},\d{4}$/
const isRoundLadder = (groups: string[]) => groups.length > 1 && groups.every((g) => g.endsWith('0'))
function isNanp(run: string): boolean {
  const groups = run.split(/\D+/).filter(Boolean)
  return NANP.test(groups.join(',')) && !isRoundLadder(groups)
}
function looksLikePhone(run: string): boolean {
  const groups = run.split(/\D+/).filter(Boolean)
  // A separator's spaces are part of it, so an OCR gap after a hyphen is still a hyphen.
  const seps = run.split(/\d+/).slice(1, -1).map((s) => s.trim() || ' ')
  if (groups.join('').length < 10) return false
  // Every group round is a dose ladder or a range ("250 500 1000 mg", "15000-20000 g"), digit
  // for digit a phone's shape; the warning keeps its number (PM ruling A, CUL-3066). The leak
  // left is an all-round phone ("800-500-1000 days"). One unbroken run is never a ladder, so
  // "5551234560 days" is screened (privacy pass 3).
  if (isRoundLadder(groups)) return false
  if (isNanp(run)) return true
  if (run.includes('(')) return false
  if ((groups[groups.length - 1] ?? '').length < 3) return false
  if (groups.slice(1).some((g) => g.length < 2)) return false
  const rest = seps[0]?.startsWith(')') ? seps.slice(1) : seps
  return rest.every((s) => s === rest[0])
}

function withoutMeasures(quote: string): { text: string; held: string[] } {
  const held: string[] = []
  const text = quote.replace(MEASURE, (m: string, offset: number) => {
    if (!holdsAsMeasure(m, digitRunBefore(quote, offset))) return m
    held.push(m)
    return `\u0000${held.length - 1}\u0000`
  })
  return { text: text.replace(SPACED_ENDING, '.'), held }
}

// A host glued by a dot to a held measure or a bare number ("24hr.com", "7days.vet",
// "103.5.happypaws.clinic", "103.happypaws.clinic"). The number stays and only what follows it
// is cut (PM ruling a, CUL-3062), so a warning's threshold is never lost. A lone word ending is
// let through where it reads as a missing space before a sentence: Capitalised after a measure
// ("10d.Health", "103.5F.Dog"), capitals after a decimal measure ("39.7C.CLINIC"), anything
// after a bare decimal ("103.5.Dog"). A whole number and one ending is a host left to the host
// screens ("247.clinic", CUL-3029). The number is read whole (an atomic lookahead), so
// "0.5tab.dog" is never cut to "0": it falls to the host screens, which take it whole.
// The cost: "24hr.Clinic" is let through like "10d.Health".
// Letters glued in front of a measure make it part of a label ("happy24hr.com"): a cut there
// takes the whole label, since the prefix alone names the host (CUL-3065).
const GLUED_TAIL = /(?:((?:[a-z0-9_-]+\.)*[a-z0-9_-]*[a-z_][a-z0-9_-]*)?(\u0000(\d+)\u0000)|(?<!\d)(?<!\d[.,])(?=(\d+(?:[.,]\d+)*))\4)((?:\.[a-z0-9_-]+)+)(\/\S*)?/gi
const HARD_ENDING = new RegExp(`^(?:${HARD_ENDINGS.join('|')})$`, 'i')
const LOWER_ENDING = new RegExp(`^(?:${LOWER_ENDINGS.join('|')})$`)
const isHard = (l: string) => HARD_ENDING.test(l) || LOWER_ENDING.test(l)
const WORD_ENDING = new RegExp(`^(?:${WORD_ENDINGS.join('|')})$`, 'i')

/** The length of the dotted tail to cut, 0 when it is kept. */
function gluedCut(head: string, held: string[], heldIndex: string | undefined, tail: string, path: string | undefined): number {
  const labels = tail.slice(1).split('.')
  let last = -1
  labels.forEach((l, i) => { if (isHard(l) || WORD_ENDING.test(l)) last = i })
  if (last < 0) return 0
  const cutLen = labels.slice(0, last + 1).reduce((n, l) => n + 1 + l.length, 0)
  // Labels after the last ending are kept, path or not: "103.5.happypaws.com.vomiting/diarrhea"
  // keeps its condition, and "103.5[removed].evil/book" is not followable (PM ruling, CUL-3067).
  if (last > 0) return cutLen
  if (heldIndex === undefined && !/[.,]/.test(head)) return 0
  if (path && last === labels.length - 1) return cutLen
  const ending = labels[0]
  if (isHard(ending)) return cutLen
  if (heldIndex === undefined) return 0
  if (ending === ending.toLowerCase()) return cutLen
  if (ending === cap(ending.toLowerCase())) return 0
  if (ending === ending.toUpperCase() && /\d[.,]\d/.test(held[Number(heldIndex)] ?? '')) return 0
  return cutLen
}

function cutGluedTails(text: string, held: string[]): { out: string; cut: boolean } {
  let cut = false
  const out = text.replace(GLUED_TAIL, (m, prefix: string | undefined, heldToken: string | undefined, heldIndex: string | undefined, bare: string | undefined, tail: string, path: string | undefined) => {
    const head = heldToken ?? bare ?? ''
    const n = gluedCut(head, held, heldIndex, tail, path)
    if (n === 0) return m
    cut = true
    // A path belongs to the host, so it goes when the whole tail does.
    return (prefix ? '' : head) + REDACTED + (n === tail.length ? '' : tail.slice(n) + (path ?? ''))
  })
  return { out, cut }
}

export function screensFile(quote: string): boolean {
  const { text, held } = withoutMeasures(quote)
  return cutGluedTails(text, held).cut || FILE_SCREENS.some((re) => re.test(text))
}

/** A call line from paperwork is never dropped for carrying a number or a link: dropping
 *  it would lose a warning (I4). The screened words are cut out instead, so the condition
 *  still shows and nothing dialable or followable does. */
export const REDACTED = '[removed]'
export function redactFile(quote: string): string {
  // Measured values are set aside first, so a threshold glued to a word ("103.5F.Dog") is never
  // read as a host and cut from a call line (privacy review, CUL-3029). A host glued to a
  // measure ("24hr.com") loses only what follows the number (CUL-3062).
  const { text, held } = withoutMeasures(quote)
  let out = cutGluedTails(text, held).out
  for (const re of FILE_SCREENS) {
    // Keep the whitespace a match swallowed, so the words around it stay apart.
    out = out.replace(new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g'),
      (m) => REDACTED + (/\s+$/.exec(m)?.[0] ?? ''))
  }
  return out.replace(/\u0000(\d+)\u0000/g, (_m, i) => held[Number(i)] ?? '')
}

function bump(d: Validated['dropped'], r: DropReason): void {
  d[r] = (d[r] ?? 0) + 1
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
}

/**
 * Validate the model's tool input against the sources as read. `notes` is null when the
 * owner left the notes out. Pure.
 */
export function validateModelOutput(
  raw: unknown,
  notes: string | null,
  files: readonly ReadFile[],
): Validated {
  const out: Validated = { lines: [], fileText: new Map(), dropped: {} }
  const input = asRecord(raw)
  const rawLines = Array.isArray(input?.lines) ? (input!.lines as unknown[]) : []
  const seen = new Set<string>()
  const fileByIndex = new Map(files.map((f) => [f.index, f]))

  for (const item of rawLines) {
    if (out.lines.length >= MAX_LINES) { bump(out.dropped, 'over_limit'); continue }
    const r = asRecord(item)
    const kind = r?.kind
    const source = r?.source
    const quoteRaw = r?.quote
    if (!r || typeof kind !== 'string' || !(LINE_KINDS as readonly string[]).includes(kind) ||
        (source !== 'notes' && source !== 'file') || typeof quoteRaw !== 'string') {
      bump(out.dropped, 'malformed')
      continue
    }

    let line: StoredLine | null = null
    if (source === 'notes') {
      if (notes === null) { bump(out.dropped, 'notes_not_read'); continue }
      const quote = quoteRaw
      if (quote.trim().length < MIN_QUOTE) { bump(out.dropped, 'quote_short'); continue }
      const at = occurrence(notes, quote, kind as ModelKind)
      if (at < 0) { bump(out.dropped, 'quote_unfound'); continue }
      let start = at
      let end = at + quote.length
      if (kind === 'call' || kind === 'opinion') {
        const w = widen(notes, start, end, kind === 'opinion')
        // A widened span past the cap falls back to the clause around the words the model
        // pointed at (back to the last comma, colon or semicolon, on to the sentence end),
        // then to the words themselves, so a call keeps its condition where it can (B8d, R3).
        if (w.end - w.start <= MAX_QUOTE) {
          start = w.start
          end = w.end
        } else {
          const back = notes.slice(Math.max(w.start, start - MAX_QUOTE), start)
          const cut = Math.max(back.lastIndexOf(','), back.lastIndexOf(';'), back.lastIndexOf(':'), back.lastIndexOf('\n'))
          const cs = cut >= 0 ? start - back.length + cut + 1 : start
          const ce = w.end - cs <= MAX_QUOTE ? w.end : end
          start = cs
          end = ce
          while (start < end && /\s/.test(notes[start])) start++
        }
      }
      const span = notes.slice(start, end)
      if (span.length > MAX_QUOTE) { bump(out.dropped, 'quote_long'); continue }
      // The owner's own questions and pre-visit worries are never the vet's findings or
      // plan (clinical brief §B item 12; adversarial pass 1, B8a). Two deterministic
      // backstops behind the prompt: a quote that asks a question, and a quote written
      // above a "notes from the visit" heading, are never found or decided.
      if ((kind === 'found' || kind === 'decided') && (/\?["')\]]*\s*$/.test(span) || beforeVisitHeading(notes, start))) {
        bump(out.dropped, 'hearsay')
        continue
      }
      line = { source: 'notes', kind: kind as ModelKind, quote: span, start, end }
      const med = r.medicine
      if (typeof med === 'string' && med.trim().length >= MIN_LABEL && med.length <= MAX_LABEL) {
        const i = span.toLowerCase().indexOf(med.toLowerCase())
        if (i >= 0) {
          // The exact slice of the notes, so the label is the owner's own spelling and
          // 129's guard finds it with strpos.
          const label = span.slice(i, i + med.length)
          if (label.trim().length >= MIN_LABEL) line.label = label
        }
      }
    } else {
      if (kind === 'opinion') { bump(out.dropped, 'opinion_from_file'); continue }
      const f = typeof r.file === 'number' ? fileByIndex.get(r.file) : undefined
      if (!f) { bump(out.dropped, 'file_unknown'); continue }
      // A line from a PDF names a page that was read, or it is dropped: a pointer to a page
      // the model never saw would open the owner on the wrong words (spec §4.4, I3). A CALL
      // line is never dropped for its page: it is kept pointing at the file with no page, so a
      // missing page number never becomes "When to call: not written down" (adversarial pass 1).
      const pageOk = f.pages && typeof r.page === 'number' && f.pages.includes(r.page)
      if (f.pages && !pageOk && kind !== 'call') { bump(out.dropped, 'page_unknown'); continue }
      const page = pageOk ? r.page as number : undefined
      const quote = quoteRaw.trim()
      if (quote.length < MIN_QUOTE) { bump(out.dropped, 'quote_short'); continue }
      if (quote.length > MAX_QUOTE) { bump(out.dropped, 'quote_long'); continue }
      if (kind !== 'call' && FILE_REASSURANCE.test(quote)) { bump(out.dropped, 'file_screened'); continue }
      let kept = quote
      if (screensFile(quote)) {
        if (kind !== 'call') { bump(out.dropped, 'file_screened'); continue }
        kept = redactFile(quote)
      }
      // A paperwork "call" line is a call only when it holds a call shape and does not
      // stand a call down ("no need to call"). Otherwise it is kept as a pointer to the paper ('file'), never a
      // headline and never closing the "When to call" gap (adversarial pass 1, B1).
      const asCall = kind === 'call' && scanCallConditions(kept).length > 0 && !NEGATED_CALL.test(kept)
      const k: StoredLine['kind'] = kind === 'call' && !asCall ? 'file' : (kind as ModelKind)
      line = { source: 'file', kind: k, quote: kept, document_id: f.document_id, ...(typeof page === 'number' ? { page } : {}), unchecked: true }
    }

    const key = `${line.source}|${line.kind}|${line.document_id ?? ''}|${line.page ?? ''}|${line.quote}`
    if (seen.has(key)) { bump(out.dropped, 'duplicate'); continue }
    seen.add(key)
    out.lines.push(line)
  }

  const rawText = Array.isArray(input?.file_text) ? (input!.file_text as unknown[]) : []
  for (const item of rawText) {
    const r = asRecord(item)
    const f = r && typeof r.file === 'number' ? fileByIndex.get(r.file) : undefined
    // An empty or blank transcription is no transcription: the page stays unscanned and is
    // named (adversarial pass 2, B3).
    if (f && typeof r?.text === 'string' && r.text.trim().length > 0) {
      // A PDF page's text keeps its page when the page was read. Text the model gave without
      // one (or with a page never shown) is still scanned, under the file with no page: I4
      // must never lose a call span to a missing page number.
      const page = f.pages && typeof r.page === 'number' && f.pages.includes(r.page) ? r.page : undefined
      const key = fileTextKey(f.document_id, page)
      const prev = out.fileText.get(key)?.text ?? ''
      out.fileText.set(key, {
        document_id: f.document_id,
        ...(page !== undefined ? { page } : {}),
        text: (prev ? prev + '\n' : '') + r.text.slice(0, 20_000),
      })
    }
  }

  // Notes lines in the owner's order; file lines after them, in the order read.
  out.lines.sort((a, b) => {
    if (a.source !== b.source) return a.source === 'notes' ? -1 : 1
    return (a.start ?? 0) - (b.start ?? 0)
  })
  return out
}

/** "No need to come back", "don't need to call": a call shape that stands a call down. */
export const NEGATED_CALL = /\b(?:no need|don'?t need|do not need|doesn'?t need|does not need|needn'?t|not necessary|not needed|unnecessary)\b/i

/** The first place `quote` occurs in the notes; for a call, the first occurrence whose
 *  sentence holds a call shape, so an owner's earlier question with the same words never
 *  takes the vet's instruction's place (adversarial pass 1, B2). */
const OWNER_QUESTION = /^\W*(?:my |our |i )?(?:question|q:|asked?|ask about|wondering|want(?:ed)? to ask|need to ask|to ask)\b/i
const ACTION = /\b(?:call|phone|ring|bring|come|go|take|seek|contact|let us know|see|text|hear|get her|get him)\b/i

function occurrence(notes: string, quote: string, kind: ModelKind): number {
  const first = notes.indexOf(quote)
  if (first < 0 || kind !== 'call') return first
  // Prefer the vet's instruction over an owner's question carrying the same words (B2,
  // S1): a sentence that is not a question, does not open as one, holds a call shape and an
  // action; then one that is not a question; then the first.
  let fallback = -1
  for (let at = first; at >= 0; at = notes.indexOf(quote, at + 1)) {
    const w = widen(notes, at, at + quote.length, false)
    const sentence = notes.slice(w.start, w.end)
    const question = /\?/.test(sentence) || OWNER_QUESTION.test(sentence)
    if (!question && scanCallConditions(sentence).length > 0 && ACTION.test(sentence)) return at
    if (!question && fallback < 0) fallback = at
  }
  return fallback >= 0 ? fallback : first
}

const VISIT_HEADING = /^[ \t]*(?:my )?notes? (?:from|during) (?:the )?(?:visit|appointment|appt|exam)(?: itself)?[ \t]*[.:]?[ \t]*$/im

/** True when the notes end in an EMPTY "notes from the visit" heading and `pos` sits above
 *  it: the owner wrote what to raise and has not yet written what the vet said (ground
 *  truth §3.1). Only "notes from/during the visit", and only with nothing under it, so a
 *  plan above an "After the visit:" list is never dropped (adversarial pass 2, R4). */
export function beforeVisitHeading(notes: string, pos: number): boolean {
  const m = VISIT_HEADING.exec(notes)
  if (!m || pos >= m.index) return false
  return notes.slice(m.index + m[0].length).trim() === ''
}

export interface QuestionRow { id: string; text: string; answer: string | null; asked: boolean }

const QUESTION_ID = /^[A-Za-z0-9_-]{1,64}$/

/**
 * The question lines are drawn by code from the visit's own questions, never by the model
 * (which never sees them). Each stores the question's text as its quote, so 129's triggers
 * delete the summary when that text is edited away. The noted answer is drawn live at
 * read time by its id, never stored: an answer as short as "No" cannot meet 129's
 * three-character floor, and the owner's current answer is the one to show.
 */
export function questionLines(questions: readonly QuestionRow[]): StoredLine[] {
  const out: StoredLine[] = []
  for (const q of questions) {
    if (!QUESTION_ID.test(q.id)) continue
    if (q.text.trim().length < 3 || q.text.length > MAX_QUOTE) continue
    out.push({ source: 'question', kind: 'question', quote: q.text, question_id: q.id })
  }
  return out
}

/** The questions JSON on a visit or a booking, read defensively (066 / 124's shape). */
export function parseQuestions(raw: unknown): QuestionRow[] {
  if (!Array.isArray(raw)) return []
  const out: QuestionRow[] = []
  for (const item of raw) {
    const r = asRecord(item)
    if (!r || typeof r.id !== 'string' || typeof r.text !== 'string') continue
    out.push({
      id: r.id,
      text: r.text,
      answer: typeof r.answer === 'string' && r.answer.trim().length > 0 ? r.answer : null,
      asked: typeof r.asked_at === 'string' && r.asked_at.length > 0,
    })
  }
  return out
}

/**
 * I4 on every file's transcription. A PDF's pages are scanned JOINED, in page order, so a
 * call span cut by a page break ("let us | know.") is still one span; a match points at the
 * page its sentence starts on. Whitespace is flattened to spaces one for one first, so a
 * phrase wrapped onto a new line ("let us\nknow.") is still matched, and offsets hold
 * (adversarial pass 1 on CUL-3029). Text with no page is scanned after the pages. Pure.
 */
export function scanFileTexts(texts: Iterable<FileText>, existing: readonly StoredLine[]): StoredLine[] {
  const byDoc = new Map<string, FileText[]>()
  for (const t of texts) byDoc.set(t.document_id, [...(byDoc.get(t.document_id) ?? []), t])
  let out: StoredLine[] = []
  for (const [documentId, parts] of byDoc) {
    const ordered = [...parts].sort((a, b) => (a.page ?? Number.MAX_SAFE_INTEGER) - (b.page ?? Number.MAX_SAFE_INTEGER))
    // `raw` keeps each line break (a sentence end for an unpunctuated table row or heading);
    // pages join with a space, so a sentence cut by a page break stays one. `flat` is `raw`
    // with every whitespace character a space, one for one, so offsets agree: the scan
    // MATCHES on `flat` (a phrase wrapped onto a new line still matches) and takes its
    // sentence from `raw` (a dense page of unpunctuated rows is never one sentence; adversarial
    // pass 2, B1).
    let raw = ''
    const starts: { at: number; page?: number }[] = []
    for (const p of ordered) {
      if (raw.length > 0) raw += ' '
      starts.push({ at: raw.length, page: p.page })
      raw += p.text
    }
    const flat = raw.replace(/\s/g, ' ')
    for (const m of scanCallConditions(flat)) {
      let s = sentenceStart(raw, m.start)
      let e = sentenceEnd(raw, m.end - 1)
      // A sentence past the quote cap is cut to a window around the match, never dropped.
      if (e - s > MAX_QUOTE) {
        // Cut on a space, never through a number or a host, so the screens see whole words
        // (privacy review residual: a cut could leave "23 4567" or ".com/book"). The window
        // shrinks until its REDACTED form fits the cap: "[removed]" is longer than the number it
        // replaces, and a quote over the cap is dropped (fileCallLines), which loses the call.
        const s0 = s
        const e0 = e
        let room = Math.floor((MAX_QUOTE - (m.end - m.start)) / 2)
        for (;;) {
          let ws = Math.max(s0, m.start - room)
          let we = Math.min(e0, m.end + room)
          while (ws > s0 && ws < m.start && flat[ws - 1] !== ' ') ws++
          while (we < e0 && we > m.end && flat[we] !== ' ') we--
          s = ws
          e = we
          if (room <= 0 || redactFile(flat.slice(s, e).trim()).length <= MAX_QUOTE) break
          room = Math.floor(room * 0.8) - 1
        }
      }
      let page: number | undefined
      for (const st of starts) if (st.at <= m.start) page = st.page
      out = [...out, ...fileCallLines(documentId, [{ sentenceStart: s, sentenceEnd: e }], flat, [...existing, ...out], page)]
    }
  }
  return out
}

/** File lines from I4's scan of a photo's transcription, for call spans no drawn call
 *  line covers. Each is a whole sentence of the transcription, unchecked, screened like
 *  any file line. Pure. */
export function fileCallLines(
  documentId: string,
  matches: readonly { sentenceStart: number; sentenceEnd: number }[],
  text: string,
  existing: readonly StoredLine[],
  page?: number,
): StoredLine[] {
  const out: StoredLine[] = []
  // Any drawn call or pointer line from this file covers the sentence, whatever its page:
  // the same words on two pages are one mention, and an extra line costs nothing quiet.
  const have = new Set(existing.filter((l) => l.source === 'file' && (l.kind === 'call' || l.kind === 'file') && l.document_id === documentId).map((l) => l.quote))
  for (const m of matches) {
    const sentence = text.slice(m.sentenceStart, m.sentenceEnd).trim()
    const quote = screensFile(sentence) ? redactFile(sentence) : sentence
    if (quote.length < MIN_QUOTE || quote.length > MAX_QUOTE) continue
    if (have.has(quote)) continue
    // A drawn file call line whose quote already holds this sentence covers it.
    if ([...have].some((q) => q.includes(quote))) continue
    have.add(quote)
    // Stored as a pointer ('file'), never a call: the scan's match on a photo's
    // transcription only says the paper mentions calling. A call line made by code could
    // carry "No need to come back until next year" into the headline (adversarial pass 1,
    // B1). draw.ts draws it as a fixed line naming the paper.
    out.push({ source: 'file', kind: 'file', quote, document_id: documentId, ...(typeof page === 'number' ? { page } : {}), unchecked: true })
  }
  return out
}
