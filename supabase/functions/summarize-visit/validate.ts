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
//   * `concern` (CUL-3098) is the owner's own reason for the visit, from the notes only: a
//     file's words were never the owner's, so a file concern is dropped. Its span is widened
//     to whole sentences like a call's, so a cut fragment of a worry ("seem to be helping"
//     out of "Zyrtec doesn't seem to be helping") never reads as its opposite. It never
//     carries a medicine label, so a worry never opens or fills a gap. A concern is dropped
//     whole (concernScreened) when its sentence reports what someone said or thought, carries
//     a reassurance, a result or a settled worry, widens across a line break, or sits below a
//     "notes from the visit" heading: the vet's words, a reassurance above all, never read as
//     the owner's own reason (adversarial passes 1 and 2 on CUL-3098). Every screen errs
//     toward dropping, which returns the page to how it read before CUL-3098.
//   * The line cap counts every kind but `call`, so a call is never pushed out (pass 1, D; the
//     cap predates it). Concern lines are read last and capped at MAX_CONCERNS, so the owner's
//     reasons never take a found, decided or call line's place (pass 2).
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

export const LINE_KINDS = ['found', 'decided', 'call', 'opinion', 'concern'] as const
export type ModelKind = typeof LINE_KINDS[number]

/** A stored line: exactly migration 129's closed key set, nothing else. */
export interface StoredLine {
  source: 'notes' | 'question' | 'file'
  kind: 'call' | 'found' | 'decided' | 'question' | 'answer' | 'opinion' | 'file' | 'concern'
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
/** The owner's reasons drawn under "What you went in with" (CUL-3098). Nov 14 holds five. */
export const MAX_CONCERNS = 12

export type DropReason =
  | 'malformed'
  | 'notes_not_read'
  | 'quote_short'
  | 'quote_long'
  | 'quote_unfound'
  | 'file_unknown'
  | 'file_screened'
  | 'opinion_from_file'
  | 'concern_from_file'
  | 'concern_attributed'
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
const WORD_ENDINGS = ['clinic', 'health', 'care', 'pets', 'pet', 'dog', 'cat', 'hospital', 'vets', 'shop', 'online']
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
const LOWER_ENDINGS = ['xyz', 'gov', 'edu', 'fr', 'nl', 'dk', 'br', 'mx', 'jp', 'eu', 'cz', 'dev', 'qq']
const WORD_ENDING_HOSTS: readonly RegExp[] = [
  // Two or more dots, or a path: a web address in any case.
  new RegExp(`\\b${OPENER}(?!\\d+[.,]\\d+\\.)${L}+\\.(?:${L}+\\.)+(?:${anyCase})\\b(?:\\/\\S*)?`, 'i'),
  new RegExp(`\\b${OPENER}${L}+\\.(?:${anyCase})\\/\\S*`, 'i'),
  // One dot: an ending in lowercase or capitals, after any label.
  new RegExp(`\\b${OPENER}[A-Za-z0-9_-]+\\.(?:${lowerOrUpper})\\b`),
  // One dot, Capitalised ending: only after a label that starts with a capital or a digit.
  new RegExp(`\\b${OPENER}[A-Z0-9][A-Za-z0-9_-]*\\.(?:${capitalised})\\b`),
]
// "de" and "es" are Spanish words ("Llamar si vomita.de noche"), so a bare "word.de" is never
// screened: a screen never cuts words out of a call line (CUL-3029). One is screened when its
// label holds three letters and a digit, a hyphen or an underscore ("4paws.de", never "12h.de"),
// or a path follows (CUL-3065). A Capitalised ending is a sentence ("…come.Es una emergencia"),
// and a Spanish duration is a measure ("24horas.es una emergencia" keeps its 24: adversarial
// passes 1 and 2). The bare word form is the accepted residual.
const SPANISH_WORD_ENDINGS = '(?:de|es)'
// A Capitalised label of four or more characters and a country ending in capitals
// ("Happypaws.FR"). Two-letter labels and lowercase ones are lab and clinical shorthand
// ("Na.CH", "vomiting.PL") (CUL-3065).
const CAPS_COUNTRIES = ['FR', 'DE', 'ES', 'NL', 'CH', 'DK', 'SE', 'CZ', 'PL', 'BR', 'MX', 'JP', 'EU', 'PT', 'IE']
const BOOKING_PATHS = 'book\\w*|appointments?|appts?|citas?|reserv\\w*|agend\\w*|contact\\w*|home|index|about|en|online|shop|store|services?'
const UNLISTED_HOSTS: readonly RegExp[] = [
  new RegExp(`\\b${OPENER}(?!\\d+[.,]\\d+\\.)(?:[A-Za-z0-9_-]+\\.)+(?:${LOWER_ENDINGS.join('|')})\\b(?:\\/\\S*)?`),
  new RegExp(`\\b${OPENER}(?:[A-Za-z0-9_-]+\\.)*(?=(?:[0-9_-]*[A-Za-z]){3})[A-Za-z0-9_-]*[0-9_-][A-Za-z0-9_-]*\\.(?:de|es|DE|ES)\\b(?:\\/\\S*)?`),
  new RegExp(`\\b${OPENER}(?:${L}+\\.)+${SPANISH_WORD_ENDINGS}\\/\\S*`, 'i'),
  // CUL-3094: ".se", ".eu", ".pt" and ".ie" in any case with a path ("happypaws.SE/book"), after a label
  // of four characters or more, ahead of the Capitalised rule below so the path goes too, only when the path
  // opens on a site's own word ("/book", "/en", "/citas"): a missing space before a slash is a Spanish
  // symptom or a lab panel far more often ("No come.se/vomita", "owner.pt/vomiting", "clotting.PT/PTT":
  // review passes 1 and 2).
  new RegExp(`\\b${OPENER}(?:[A-Za-z0-9_-]+\\.)*[A-Za-z0-9_-]{4,}\\.(?:se|eu|pt|ie|SE|EU|PT|IE)\\/(?:${BOOKING_PATHS})(?![A-Za-z-])\\S*`, 'i'),
  new RegExp(`\\b[A-Z][a-z][A-Za-z0-9_-]{2,}\\.(?:${CAPS_COUNTRIES.join('|')})\\b`),
  // CUL-3078: an all-capitals or all-lowercase label of four letters or more before a country ending in
  // capitals ("HAPPYPAWS.FR", "happypaws.FR"); never CH, PL, DE, ES, SE, PT, EU or IE, which are lab
  // shorthand or Spanish after a missing space ("vomiting.PL", "NO COME.SE", "bleeding.PT": adversarial
  // pass 1).
  /\b(?:[A-Z]{4,}|[a-z]{4,})\.(?:FR|NL|DK|CZ|BR|MX|JP)\b/,
  // A label of letters in mixed case, five or more, before one in capitals ("happyPaws.EU"); never three
  // capitals in a row, which is a lab name ("NT-proBNP.PT": adversarial pass 1), nor "mmHg.PT" (four).
  /\b(?=[A-Za-z]*[a-z])(?=[A-Za-z]*[A-Z])(?![A-Za-z]*[A-Z]{3})[A-Za-z]{5,}\.(?:SE|EU|PT|IE)\b/,
  // ".me" and ".it" only with a path ("happypaws.me/book"): bare, they are words.
  new RegExp(`\\b${OPENER}(?:[a-z0-9_-]{4,}\\.)+(?:me|it)\\/\\S+`),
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

// A phone number's separators: OCR and typesetting give en and em dashes, underscores, bars and
// middle dots, and hyphen lookalikes (U+2010, U+2011, U+2212, U+FF0D) as well as spaces, dots and
// hyphens (CUL-3070).
const SEP = '[\\s().\\-–—‐‑−－_|·]'
// Phones and cards run before the host screens, so a host glued to a phone's last group
// ("555 123 4567.com") never takes digits the phone screen needs to count (CUL-3065).
const NUMBER_SCREENS: readonly RegExp[] = [
  // A phone number in any country's shape, or a long run of digits (a card, an account).
  // Run after measured values are set aside (MEASURE), so "temp over 103.5 (39.7 C)" keeps
  // its threshold (adversarial pass 1) and "912 345 678" is still screened (privacy pass 2).
  new RegExp(`(?:\\+?\\d${SEP}*){7,}`),
  // Slashes and commas join numbers in lists and ranges, so they make a phone only in the
  // 3-3-4 shape ("555/123/4567", "555,123,4567") (CUL-3070), and never when every group is
  // round ("250/300/1000"), as PM ruling A keeps (CUL-3066).
  /(?<!\d)(?:\+?\d{1,3}\s?[/,]\s?)?(?!\d\d0\s?[/,]\s?\d\d0\s?[/,]\s?\d{3}0(?!\d))\d{3}\s?[/,]\s?\d{3}\s?[/,]\s?\d{4}(?!\d)/,
  // 3-4-4 with no spaces; a weight series of fours is readings ("3450, 3380, 3315 g": adversarial pass 1).
  /(?<![\d.])\+?\d{3}[/,]\d{4}[/,]\d{4}(?![\d,])/,
  // A toll-free vanity number ("1-800-PET-MEDS", "800-PETMEDS"). Capitals only, so "give 800 tab
  // dose" is a dose; its two letter groups are joined by a hyphen or a dot, or glued, never a space,
  // so "GIVE 800 ONE TIME ONLY" keeps its dose; and never a dosing code ("GIVE 800 TID-THEN")
  // (adversarial passes 1 and 2).
  /(?<![\w])(?:\+?1[\s.\-–]?)?\(?8(?:00|88|77|66|55|44|33)\)?[\s.\-–]?(?!(?:BID|TID|QID|SID|EOD|QOD|PRN)\b)[A-Z0-9]{3}[.\-–]?[A-Z0-9]{4}(?![A-Za-z0-9])/,
  // The same in mixed case ("1-800-PetMeds"): a capital and a small letter both, so a dose in small
  // letters ("800 mcg once") is never read as one (CUL-3078).
  /(?<![\w])(?:\+?1[\s.\-–]?)?\(?8(?:00|88|77|66|55|44|33)\)?[\s.\-–]?(?=[A-Za-z0-9.\-–]{7,8}(?![A-Za-z0-9]))(?=[^\s]*[A-Z])(?=[^\s]*[a-z])[A-Za-z0-9]{3}[.\-–]?[A-Za-z0-9]{4}(?![A-Za-z0-9])/,
  // A "+" glued to seven digits or more in comma or slash groups is a country code ("+47,48,49,50,51":
  // CUL-3078); "+ 30/100/300 mg/dL" is a dipstick scale (adversarial pass 1).
  /\+(?=(?:\d[,/]?){7})\d{2,4}(?:[,/]\s?\d{2,4}){2,}/,
  // With a space after each comma only in twos, a country code and its pairs ("+47, 48, 49, 50, 51":
  // CUL-3094); "+30, 100, 300, 500" is a dipstick scale and "+50, 75, 100" a weight change (adversarial
  // pass 1), and an all-round run is a ladder. Only at the start or after a phone's label: "RR +32, 36, 40,
  // 44" is a readings change (privacy pass 2), and a unit after it makes it gains or rates ("+12, 15, 18, 22
  // g": adversarial pass 2).
  /(?<=(?:^|\b(?:call|ring|phone|ph|tel|telephone|fax|mob|mobile|cell|text|whats\s?app|llame?|at|on|al)\b\.?\s*[:#]?\s*))\+(?!(?:\d0,\s)+\d0(?!\d))\d{2},\s\d{2}(?:,\s\d{2}){2,}(?!\d)(?!\s*[A-Za-zµ%°/])/i,
  /\b\d{4}\b[\s-]*\b\d{4}\b/, // a card fragment in groups
  /(?:x{4}|\*{4}|•{4})/i,
]

// An amount is a two-place decimal near money: a symbol or a money word a few characters
// before it, or a currency after. A bare two-place decimal is a dose or a temperature
// ("0.25-0.50 mg", "103.50 (39.72 C)") and keeps its number (CUL-3069). Only the amount is cut,
// and a dose or a temperature between the money word and the number makes it no amount ("Call if
// total dose exceeds 2.50"; "due" is no money word: "Next dose due 0.25 tab": adversarial pass 1).
const CURRENCY_CODES = 'usd|eur|gbp|cad|aud|chf|sek|nok|dkk|mxn|dollars?|euros?'
// CUL-3094: "zł" and the won, shekel, peso and rouble signs are signs. "Rs" and "Rp" are weak codes
// (WEAK_CODE_PRICE): "Call if PCV 15.00 Rs" is a lab line.
const SIGN_CHARS = '$£€¥₹₩₪₱₽'
// "zł" ends on a letter no `\b` sees, so it is a sign, never a code, and never inside a word ("złamania":
// adversarial pass 1).
const SIGN = `(?:[${SIGN_CHARS}]|(?<![A-Za-zÀ-ž])zł(?![A-Za-zÀ-ž]))`
const MONEY_WORDS = `${CURRENCY_CODES}|total|subtotal|balance|paid|payment|price|cost|fees?|charges?|invoice|amount`
// Words that are money only right before an amount: "Bill 45.00", never "Call Bill if glucose".
const NEAR_MONEY_WORDS = 'bill|pay|deposit|owed?'
// A clinical word or a comparison between a money word and a number makes it a threshold ("Pay
// attention if she drinks over 1.50", "total dosage exceeds 2.50": adversarial pass 2).
const NOT_MONEY = '(?!\\b(?:dos(?:e|is|age)|temp|weight|peso|call|if|si|over|above|below|under|exceeds?|more|less|than|drops?|rises?|falls?)\\b|[<>≥≤])'
const PRICE = new RegExp(`(?:(?<=(?:${SIGN}|\\b(?:${MONEY_WORDS})\\b)(?:${NOT_MONEY}[^\\d\\n]){0,32})|(?<=\\b(?:${NEAR_MONEY_WORDS})\\b(?:${NOT_MONEY}[^\\d\\n]){0,8})|(?<=\\b(?:${MONEY_WORDS})\\b[:\\s]{0,4}\\d{1,3}\\s*\\(\\s*))\\d+[.,]\\d{2}\\b|\\b\\d+(?:[.,]\\d{2})?\\s?(?:${SIGN}|(?:${CURRENCY_CODES}|kr)\\b)|(?<=\\b(?:${MONEY_WORDS})\\b[:\\s]{1,4})\\d+,-(?![\\s\\-–,]*\\d)`, 'i')
// A currency code before a number, whole or not ("CHF 45", "kr 45,00"): CUL-3078.
// "CHF" is congestive heart failure before a whole number ("CHF 40+ breaths/min"), so it is a price
// only with two places (adversarial pass 1).
const CODE_PRICE = new RegExp(`\\b(?:(?:${CURRENCY_CODES.replace('chf|', '')}|kr)\\s?\\d+(?:[.,]\\d+)*|chf\\s?\\d+[.,]\\d{2}\\b)`, 'i')
// CUL-3094: a weak code ("CHF", the rand's "R", the rupee's "Rs", the rupiah's "Rp") before a whole number
// is a price only with a fee word right before it ("Fee CHF 120", "Consult fee: R 450") and nothing after
// the amount but the clause's end or a fee's own words ("due", "per visit", "+ VAT"). Anything else after it
// may be a breathing threshold ("Fee waived: CHF 40 breathing at home means emergency", "Cost reviewed: CHF
// 40 durmiendo"), so it is kept: a list of clinical words to block leaked in every review pass (adversarial
// passes 1 and 2). A comparison after it is ruling a on CUL-3093: a weak code is no sign. "Fr." is a
// catheter's French size ("Total: Fr. 12 catheter"), never cut.
// Only words that never open a clinical phrase: "total breaths", "amount", "balance issues", "charge nurse"
// and "paid attention" do, so "paid" counts only right before the code.
const WEAK_CODE_WORDS = 'subtotal|paid|payment|price|cost|fees?|charges|invoice'
// A grouped thousand is one amount ("CHF 1 200", "CHF 1'200", "Rp 45.000"), so no digits are left behind.
const WEAK_AMOUNT = `(?:\\d{1,3}(?:[ .,'’]\\d{3})+|\\d+)(?:[.,]\\d{1,2})?`
const WEAK_NOT_AFTER = `(?=[\\d.,'’]*\\s*(?:$|[.;)]|(?:due|each|per\\s+(?:visit|consult|session|exam)|\\/\\s*(?:visit|consult|session|exam)|\\+\\s*(?:vat|tax)|(?:incl|excl)\\w*\\.?\\s*(?:vat|tax)|at\\s+(?:pickup|checkout|the desk))\\b))`
const WEAK_CODE_PRICE = new RegExp(`(?<=\\b(?:${WEAK_CODE_WORDS})\\b[:\\s]{1,4})\\b(?:chf|rs|rp|r)\\b\\s?${WEAK_AMOUNT}${WEAK_NOT_AFTER}`, 'i')

export const FILE_SCREENS: readonly RegExp[] = [
  ...NUMBER_SCREENS,
  ...HOST_SCREENS,
  /\b(?:qr|scan (?:the|this) code)\b/i,
  /\b(?:visa|mastercard|amex|american express|discover|card ending|ending in|acct|account)\b/i,
  // A street address: a number, then capitalised words, then a street word. Case-sensitive,
  // so "in 2 days dr Lee wants a call" keeps its clock.
  /\b\d{1,6}\s+(?:[A-Z][A-Za-z]+\s){1,3}(?:St|Street|Ave|Avenue|Rd|Road|Blvd|Boulevard|Ln|Lane|Dr|Drive|Way|Ct|Court|Pl|Place|Pkwy|Hwy|Suite|Ste|Unit|ST|STREET|AVE|RD|BLVD|DR)\b\.?/,
  /\b(?:p\.?o\.? box|zip|postcode|postal code)\b/i,
  CODE_PRICE,
  WEAK_CODE_PRICE,
  PRICE,
  new RegExp(`${SIGN}\\s?\\d[\\d.,]*`), // the whole amount, never "[removed]50"
  /\b(?:usd|eur|gbp|cad|aud)\b/i,
  // An invoice number is an identifier: the label goes, so the number reads as no amount.
  /\binvoice\s*(?:no|#|number)\b\.?(?=\s*[:#]?\s*\d)/i,
  // A money word goes only when the amount right beside it was cut ("Total 45.00" reads as one cut).
  // Never alone: "total ingested is 20 mg/kg" and "loss of balance" keep their words (CUL-3087).
  new RegExp(`\\b(?:total|subtotal|balance|amount due|paid|payment|tax)\\b(?=[\\s:=#\\-–—${SIGN_CHARS}(]*\\u0001)`, 'i'),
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
const MEASURE = /\d+(?:[.,]\d+)?\s*(?:°\s*[CF]?|C\b|F\b|kg\b|lbs?\b|g\b|mg\b|mcg\b|ml\b|mL\b|kcal\b|%|hrs?\b|hours?\b|horas?\b|days?\b|d[ií]as?\b|semanas?\b|meses\b|minutos?\b|o\s?[CF]\b|º\s?[CF]?|d\b|weeks?\b|wks?\b|months?\b|mins?\b|minutes?\b|times?\b|x\b|h\b|oz\b|cups?\b|mmol\b|mEq\b|IU\b|units?\b|tsp\b|tbsp\b|d?L\b|tablets?\b|tabs?\b|pills?\b|capsules?\b)|(?<!\d[\s().+\-\u2013\u2014_|\u00b7/,]*)\d{1,2}(?:[.,]\d+)?(?:tabs?|tablets?|pills?|caps?|capsules?)\b/gi

// A web address written with a broken or lookalike dot is read with a plain one before the host
// screens run (CUL-3065). Lowercase `com` and `org` after a dot and a space ("24hr. com"); "net"
// and capitals only at a clause's end and after a lowercase label ("happypaws. net",
// "happypaws. COM"), since they open sentences ("VOMITING. NET WEIGHT LOSS", "not eating. net
// weight dropped"); a space before the dot ("happypaws .com"); and a lookalike dot ("。", "[.]").
const SPACED_ENDINGS: readonly RegExp[] = [
  /(?<=[A-Za-z0-9_\u0000-])\.\s(?=(?:com|org)\b)/g,
  /(?<=[A-Za-z0-9_\u0000-])\.\s(?=net\b(?!\s+[A-Za-z]))/g,
  /(?<=[a-z0-9_-])\.\s(?=(?:COM|NET|ORG)\b(?!\s+[A-Za-z]))/g,
  /(?<=[A-Za-z0-9_\u0000-])\s\.\s?(?=(?:com|org|net)\b)/g,
  /(?<=[A-Za-z0-9_-])\s?(?:[。．｡]|\[\.\]|\(\.\)|\[dot\]|\(dot\))\s?(?=[A-Za-z0-9])/gi,
  // CUL-3078: a middle dot or a bullet glued between a label and a hard ending ("happypaws·com"), never one
  // with spaces, which is a list; "dot com" in words. A spaced ".vet", ".io" or ".co" is the residual: at
  // a quote's end it cannot be told from "Call if she stops eating. vet" (adversarial pass 2).
  new RegExp(`(?<=[A-Za-z0-9_-])[·•](?=(?:${HARD_ENDINGS.join('|')})\\b)`, 'gi'),
  /(?<=[A-Za-z0-9_-])\s+(?:dot|DOT)\s+(?=(?:com|net|org|vet|io|co)\b)/g,
]

// Digits as a phone screen must see them: any script's digits read as ASCII ("５５５", "٥٥٥"),
// and an OCR "l", "I" or "O" glued to the digit after it reads as a digit ("555-l23-4567",
// "555 l23 4567"), never one a separator follows ("2l 555…", "4567 o 39.5": privacy and adversarial
// pass 2) (CUL-3070). The quote shown after a screen carries the ASCII digits.
const OCR_DIGIT = /(?<=\d[\s.\-–—‐‑−－_|·/]?)[lIOo](?=\d)/g
function readable(quote: string): string {
  let out = quote
  // deno-lint-ignore no-control-regex
  if (/[^\u0000-\u007f]/.test(out)) {
    // A fullwidth or small plus is a country code's "+" (privacy pass 2).
    out = out.replace(/[＋﹢⁺]/g, '+')
    out = out.replace(/\p{Nd}/gu, (c) => {
      if (c >= '0' && c <= '9') return c
      // Unicode lays each script's digits out as runs of ten from zero.
      let cp = c.codePointAt(0) ?? 0
      let n = 0
      while (n < 60 && /\p{Nd}/u.test(String.fromCodePoint(cp - 1))) { cp--; n++ }
      return String(n % 10)
    })
  }
  // The OCR reading is kept only where it makes a phone: "1.5l-2l" is litres (adversarial pass 1).
  return out.replace(OCR_RUN, (run: string) => {
    const mapped = run.replace(OCR_DIGIT, (c) => (c === 'O' || c === 'o' ? '0' : '1'))
    return mapped !== run && phoneWindow(mapped) ? mapped : run
  })
}
const OCR_RUN = /\d[\d\s().+\-–—‐‑−－_|·/lIOo]*\d/g

// A unit glued after a phone number ("555-123-4567 days", "…4567mg", "…4567x") must not set its
// last digits aside, or the phone screen counts too few (CUL-3066). So a measure's number is
// joined to the digit run right before it, and that run is read for a phone (`phoneWindow`): any
// stretch of its groups with a phone's shape. A phone that ends in the measure's own number is
// left to the phone screen, which takes the digits and leaves the unit word; a phone earlier in
// the run leaves what follows it held ("Call 555-123-4567 250 mg" keeps its dose). With no phone
// in it, a run shaped like a threshold, a range or a conversion is held whole with its unit, so
// the phone screen never cuts its first half ("9-10 (4000-4500 g)", "103.5 (39.7) 24 hours",
// "500 1000 1500 ml": CUL-3069). Any other run holds only the measure, as before.
const RUN_CHAR = /[\d\s().+\-–—‐‑−－_|·/,]/
function digitRunBefore(quote: string, offset: number): string {
  // Walked back over the whole quote, never a window: an OCR gap of any width stays one run
  // (privacy pass 1, CUL-3066). Linear, unlike a `$`-anchored search.
  let i = offset
  while (i > 0 && RUN_CHAR.test(quote[i - 1])) i--
  return quote.slice(i, offset).replace(/^[^\d]+/, '')
}
// A number of five digits at most (a measure is never a phone's run), a range of two, and a
// conversion in brackets: "0.25-0.50", "103-104 (39.4-40", "25-50 (1000", "103.5 (39.7) 24".
const NUM = '\\d{1,5}(?:[.,]\\d{1,3})?'
const RANGE_SEP = '\\s*[-–—‐‑−－]\\s*'
const RANGE = `${NUM}(?:${RANGE_SEP}${NUM})?`
// A bracket after a bare whole number is an area code ("+351 (21) 234-567"), so a conversion needs a
// range or a decimal before its bracket (privacy pass 1); a whole-number range before a bracket is
// three digits a side at most, so "6123-4567 (24 hours)" is a phone and its note (privacy pass 2).
const REAL_RANGE = `(?:\\d{1,5}[.,]\\d{1,3}(?:${RANGE_SEP}${NUM})?|\\d{1,3}${RANGE_SEP}\\d{1,3})`
// A whole number may open a conversion when its bracket holds a decimal of two places at most and
// closes the run ("2500 (5.51)", CUL-3077), with no digit after it and no money before it. A bracket of a whole number is an area code ("+351 (21)
// 234-567"), and one of three places, or with digits after it, is a dotted phone ("5551 (234.567)",
// "+39 (02.12) 4567": adversarial pass 1). A leading zero is a trunk prefix, never a measure.
const WHOLE_CONVERSION = `[1-9]\\d{0,4}\\s*\\(\\s*\\d{1,3}[.,]\\d{1,2}(?:${RANGE_SEP}\\d{1,3}[.,]\\d{1,2})?(?:\\s*\\))?`
// Only a conversion that closes its run: digits after the bracket make "91 (234.56) 78" a phone.
const WHOLE_CONVERSION_RUN = new RegExp(`^${WHOLE_CONVERSION}$`)
const MEASURE_RUN = new RegExp(`^(?:${RANGE}|${REAL_RANGE}\\s*\\(\\s*${RANGE}(?:\\s*\\)\\s*${RANGE})?|${WHOLE_CONVERSION})$`)
// Decimals joined by a bar, a middle dot or spaces ("103.5 104.0 105.0 F") ("103.5 | 104.0 | 105.0", "103.5\u00b7104.0").
const MEASURE_LIST = /^\d{1,5}[.,]\d{1,3}(?:(?:\s*[|\u00b7_]\s*|\s+)\d{1,5}[.,]\d{1,3})+$/
/** Where in `before` the held span starts; null leaves the measure to the phone screen. */
function measureHold(m: string, before: string, plus = false, bracketed = false, lead = ''): number | null {
  const joined = before + (/^\d+(?:[.,]\d+)?/.exec(m)?.[0] ?? '')
  // A schedule or a taper is held before any phone shape is read in it: "24 48 72 96 120 hours" is a
  // phone's length and grouping (CUL-3087). A "+" before seven digits or more is a phone, whatever joins
  // them ("+47.48.49.50.51 days", where "50.51" would otherwise read as a decimal: CUL-3078).
  // A 0-led clock reads as hours only right after "at" ("Feed at 06 10 14 18 22 h"); a label or nothing
  // before it leaves a French phone a phone ("Clinique 05 08 11 14 17 h": privacy pass 1, CUL-3092).
  if (STEP_LIST_HOLD && holdsStepList(joined, plus, HOURS_UNIT.test(m), CLOCK_LEAD.test(lead))) return 0
  if (plus && joined.replace(/\D/g, '').length >= 7) return null
  if (!plus && MASS_UNIT.test(m) && READING_LEAD.test(lead) && isReadings(joined)) return 0
  // Two groups of four joined by a space are a card's, never a range ("1234 5678 units": privacy pass 1).
  // Inside a bracket they are a conversion ("5-6 lb (2268 2722 g)": adversarial pass 2).
  if (!bracketed && /^\d{4}\s+\d{4}$/.test(joined) && !isRoundLadder(joined.split(/\s+/))) return null
  const win = phoneWindow(joined)
  if (win) {
    if (win.end > before.length) return null
    const lead = before.slice(win.end).search(/\d/)
    return lead < 0 ? before.length : win.end + lead
  }
  const groups = joined.split(/\D+/).filter(Boolean)
  // A round ladder is a measure under ruling A only at a phone's length: sixteen round digits are a
  // card's (privacy pass 1).
  if (MEASURE_RUN.test(joined) || MEASURE_LIST.test(joined) || (isRoundLadder(groups) && groups.join('').length <= 12)) return 0
  return before.length
}
// A schedule or a taper is three or more whole numbers of three digits at most, one separator
// throughout (spaces, commas or hyphens), that only rise or only fall, either by one step of twelve at
// most ("12 14 16 18 20 hours", "100 105 110 115 mg/dL") or as multiples of the smallest
// ("24 48 72 96 120 hours", "6 12 24 48 72 hours", "25 20 15 10 5 mg"): the PM's rescreen (CUL-3087)
// keeps a number beside a unit unless the code recognises a phone. "12 34 56 78 days" is no schedule
// (22 is past the step, 34 no multiple of 12) and stays screened, and a "+" before the run makes it a
// phone. A phone in a schedule's shape with no label before it ("47 48 49 50 51 days") is the accepted
// residual (PM ruling A on CUL-3077); a label ("Tlf", "Call") makes it a phone (labelledPhones).
export const STEP_LIST_HOLD = true
/** Whether a run before a unit is a schedule to hold; `plus` is a "+" right before the run. */
export const holdsStepList = (run: string, plus: boolean, hours = false, clock = false) => !plus && isStepList(run, hours, clock)
const CLOCK_LEAD = /\bat\s*:?\s*$/i
// Readings are held only after a word that names what was measured, with no label of an identifier
// between: "Card 4111 4222 4333 g", "IBAN 4321 4100 4000 ml" are cut (privacy pass 1, CUL-3092).
const READING_LEAD = /\b(?:weigh\w*|weights?|wt|pesos?|intake|ingesta|eats?|eating|ate|food|meals?|diet|water|drinks?|drinking|urine|output|volume|calories|kcal|energy|bw|comida|agua)\b(?:(?!\b(?:card|acct|account|iban|member|id|no|number|ref|policy|invoice|tel|phone|fax)\b)[^.;\n\d]){0,24}$/i
// The unit after a run's last number: hours let a schedule read as a clock (CUL-3092).
const HOURS_UNIT = /^\d+(?:[.,]\d+)?\s*(?:h|hrs?|hours?|horas?)\b/i
const MASS_UNIT = /^\d+(?:[.,]\d+)?\s*(?:g|kg|kcal|ml)\b/i
/** Two or three readings of one quantity before a mass or energy unit ("Weights 3450 3315 g", "Intake
 *  1250 1125 kcal"): whole numbers of four digits at most, spaces between, none 0-led, only rising or only
 *  falling, each within half to double the first, so a steep loss keeps its number ("4500 3315 g":
 *  adversarial pass 1, CUL-3092). Two fours were a card's (privacy pass 1): the word before must name a
 *  measure, and a card is four groups. */
function isReadings(run: string): boolean {
  // Nine digits at most: three fours are a card's length (privacy pass 2).
  if (!/^[1-9]\d{1,3}(?: +[1-9]\d{1,3}){1,2}$/.test(run) || run.replace(/\D/g, '').length > 9) return false
  const n = run.split(/ +/).map(Number)
  const d = n.slice(1).map((v, i) => v - n[i])
  return (d.every((x) => x > 0) || d.every((x) => x < 0)) && n.every((v) => v >= n[0] / 2 && v <= n[0] * 2)
}
/** A time to call: a schedule whose numbers are all multiples of the smallest and no more than a week of
 *  hours ("6, 12, 24, 48", "24 48 72 96"); "Call 125 250 375 500 hours" is a phone (privacy pass 2).
 *  With hours after it, ten digits or more need no round group ("12, 24, 36, 48, 72 hours": adversarial
 *  pass 2). */
function isMultiplesSchedule(run: string, hours: boolean): boolean {
  const n = run.split(/\D+/).filter(Boolean).map(Number)
  // A verb label before a 0-led run is a phone's ("Call 04 08 12 16 20 h": privacy pass 1, CUL-3092).
  if (Math.max(...n) > 168 || /(?:^|\D)0\d/.test(run) || !isStepList(run, hours)) return false
  const least = Math.min(...n)
  return least >= 2 && n.every((v) => v % least === 0)
}
// A taper with a decimal in it ("20 15 10 7.5 5 mg", "20 15 10 7,5 5 mg", "20 – 15 – 10 – 7.5 – 5": CUL-3092):
// one separator throughout, spaces or a dash, so a comma or a dot inside a group is its decimal; every step
// twelve or less. A 0-led group is a trunk prefix. Tried before the whole-number shape, which would read
// "7,5" as two groups.
// A decimal comma takes one place ("7,5"): "12 14,16 18 20" is a list with mixed separators.
const DECIMAL_LIST = /^\d{1,3}(?:\.\d{1,2}|,\d)?( +| *[-–] *)\d{1,3}(?:\.\d{1,2}|,\d)?(?:\1\d{1,3}(?:\.\d{1,2}|,\d)?)+$/
function isDecimalTaper(run: string): boolean {
  if (!/\d[.,]\d/.test(run) || !DECIMAL_LIST.test(run) || /(?:^| )0\d/.test(run)) return false
  const n = run.split(/ *[-–] *| +/).map((g) => Number(g.replace(',', '.')))
  const d = n.slice(1).map((v, i) => v - n[i])
  return (d.every((x) => x > 0) || d.every((x) => x < 0)) && d.every((x) => Math.abs(x) <= 12)
}
// A feeding clock steps by 3, 4, 6, 8 or 12 hours; "02 04 06 08 10 hours" is a French phone (privacy pass 1).
const CLOCK_STEPS = [3, 4, 6, 8, 12]
function isStepList(run: string, hours = false, clock = false): boolean {
  if (isDecimalTaper(run)) return true
  if (!/^\d{1,3}(?:(?:\s*,\s*|\s+|\s*[-–]\s*)\d{1,3}){2,}$/.test(run)) return false
  const seps = run.split(/\d+/).slice(1, -1).map((s) => s.replace(/\s+/g, ' '))
  if (!seps.every((s) => s === seps[0])) return false
  const n = run.split(/\D+/).map(Number)
  const diffs = n.slice(1).map((v, i) => v - n[i])
  if (!(diffs.every((d) => d > 0) || diffs.every((d) => d < 0))) return false
  const step = diffs[0]
  // A leading zero is a trunk prefix ("06 12 24 48 96" is a French phone): privacy pass 1. Before hours,
  // a clock of hours 00 to 23 in a feeding step is a schedule ("Feed at 06 10 14 18 22 h", CUL-3092).
  if (/(?:^|\D)0\d/.test(run) && !(hours && clock && n.every((v) => v <= 23) && diffs.every((d) => d === step) &&
    CLOCK_STEPS.includes(step))) return false
  if (Math.abs(step) <= 12 && diffs.every((d) => d === step)) return true
  // Multiples of the smallest hold at a phone's length only with a round group ("24 48 72 96 120"):
  // "111 222 333 444" and "101 202 303 404 505" are phones (privacy pass 1).
  const least = Math.min(...n)
  const groups = run.split(/\D+/)
  // Before hours, no more than a week of hours needs no round group ("6 12 18 24 36 48 72 hours",
  // CUL-3092); "111 222 333 444 hours" is past it.
  if (groups.join('').length >= 10 && !groups.some((g) => g.endsWith('0')) && !(hours && Math.max(...n) <= 168)) return false
  return least >= 2 && n.every((v) => v % least === 0)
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
  if ((groups[groups.length - 1] ?? '').length < 3) {
    // French numbers are five groups of two from a 0 ("01.23.45.67.89"); "12 14 16 18 20 hours"
    // is a list (CUL-3070).
    if (!(groups.length === 5 && groups[0].startsWith('0') && groups.every((g) => g.length === 2))) return false
  }
  if (groups.slice(1).some((g) => g.length < 2)) return false
  const rest = seps[0]?.startsWith(')') ? seps.slice(1) : seps
  return rest.every((s) => s === rest[0])
}
// A local number in two groups, three digits and then four ("555-1234"), is a phone unless both
// groups are round: "500-1000 ml" is a range (PM ruling A, CUL-3066). Four and four is a weight's
// conversion far more often than a phone ("5-6 lb (2268-2722 g)", adversarial pass 1), so it stays
// a measure while it rises; a range never falls, so "6123-4567 days" is a phone (privacy pass 2). A
// dot, a comma or a slash between them reads as a decimal or a list.
// Two more shapes the code recognises as a phone, from the rescreen (CUL-3087): one unbroken run of
// seven to fifteen digits not ending in 0 ("5551234 days"; a round one is a dose under ruling A), and a
// Spanish number of nine digits from a 6 to a 9 in its own grouping ("912 345 678", "91 234 56 78",
// "612 34 56 78"), one separator throughout.
const SPANISH_GROUPS = ['3,3,3', '2,3,2,2', '3,2,2,2']
function isLocalPhone(run: string): boolean {
  const groups = run.split(/\D+/).filter(Boolean)
  const seps = run.split(/\d+/).slice(1, -1)
  if (groups.length === 1) return /^\d{7,15}$/.test(groups[0]) && !groups[0].endsWith('0')
  // An area code may close with ")" ("91) 234 56 78").
  const after = seps[0]?.startsWith(')') ? seps.slice(1) : seps
  const values = groups.map(Number)
  const steps = values.slice(1).map((v, i) => v - values[i])
  // A curve that only rises or only falls is readings ("685 512 398 mg/dL"), never a Spanish phone
  // (adversarial pass 1); a monotone Spanish number is the accepted residual.
  const monotone = steps.every((d) => d > 0) || steps.every((d) => d < 0)
  if (!monotone && SPANISH_GROUPS.includes(groups.map((g) => g.length).join(',')) && /^[6-9]/.test(groups[0]) &&
    after.every((s) => s === after[0]) && /^\s*[-–—_|·.]?\s*$/.test(after[0] ?? '')) return true
  return groups.length === 2 && (/^\d{3}$/.test(groups[0]) || (/^\d{4,5}$/.test(groups[0]) && Number(groups[0]) > Number(groups[1]))) && /^\d{4}$/.test(groups[1]) &&
    /^\s*[-–—_|·]?\s*$/.test(seps[0] ?? '') && !isRoundLadder(groups)
}
/** The widest stretch of a run's groups with a phone's shape. It never opens inside a decimal's
 *  fraction, so "103.5 555-123-4567" finds the phone and not "5 555-123-4567". */
function phoneWindow(run: string): { start: number; end: number } | null {
  const groups = [...run.matchAll(/\d+/g)].map((m) => ({ s: m.index ?? 0, e: (m.index ?? 0) + m[0].length }))
  let best: { start: number; end: number } | null = null
  let bestDigits = 0
  for (let i = 0; i < groups.length; i++) {
    const s = groups[i].s
    if (s >= 2 && /[.,]/.test(run[s - 1]) && /\d/.test(run[s - 2])) continue
    let digits = 0
    for (let j = i; j < groups.length && j < i + 8; j++) {
      digits += groups[j].e - groups[j].s
      if (digits < 7 || digits <= bestDigits) continue
      const w = run.slice(s, groups[j].e)
      if (looksLikePhone(w) || isLocalPhone(w)) { best = { start: s, end: groups[j].e }; bestDigits = digits }
    }
  }
  return best
}

// A decimal right before a phone is a threshold ("Call if over 103.5 555-123-4567"): it is held,
// so the phone screen takes the phone and never the number (CUL-3070).
const DIGIT_RUN = /\d[\d\s().+\-–—‐‑−－_|·/,]*\d/g
// A date is held before the phone screen counts its digits ("12 09 2026", "2026-12-15",
// "12.15.2026"): one separator throughout, a year from 1900 to 2099, and no digits running on
// past it (CUL-3069).
const DATE = /(?<![\d.,/–—‐‑−－_|·+-]|\d[\s().–—‐‑−－_|·+-]+)(?:(\d{1,2})([./ \-–‐‑−－])(\d{1,2})\2((?:19|20)\d{2})|((?:19|20)\d{2})([./\-–‐‑−－])(\d{1,2})\6(\d{1,2}))(?![\s().,/–—‐‑−－_|·+-]*\d)/g
/** The longest start of a digit run, ending on a digit, that is a threshold, a range or a list. */
function measurePrefix(run: string): string {
  const ends = [...run.matchAll(/\d+/g)].map((m) => (m.index ?? 0) + m[0].length).reverse()
  for (const e of ends) {
    // Never through a decimal: "0.5-123.4567" is no range and its tail (privacy pass 2).
    if (/[.,]/.test(run[e] ?? '') && /\d/.test(run[e + 1] ?? '')) continue
    const p = run.slice(0, e)
    if (MEASURE_RUN.test(p) || MEASURE_LIST.test(p)) return p
  }
  return run
}
/** Whether an amount the price screen would take overlaps this run: money elsewhere in the quote
 *  never un-holds a threshold ("Paid $85.00. Call if temp 101.5-102.5": privacy pass 2). */
function priceTouches(all: string, off: number, len: number): boolean {
  const from = Math.max(0, off - 40)
  const slice = all.slice(from, off + len + 6)
  for (const m of slice.matchAll(new RegExp(PRICE.source, 'gi'))) {
    const s = from + (m.index ?? 0)
    if (s < off + len && s + m[0].length > off) return true
  }
  return false
}
// A money word or a currency symbol shortly before a run makes it an amount, never a measure to hold:
// "Subtotal 120 (99.99)" is a price (privacy pass 2, CUL-3077).
const MONEY_BEFORE = new RegExp(`(?:${SIGN}|\\b(?:${MONEY_WORDS}|${NEAR_MONEY_WORDS})\\b)[^\\n]{0,32}$`, 'i')
const moneyBefore = (all: string, off: number) => MONEY_BEFORE.test(all.slice(Math.max(0, off - 48), off))
const dayOrMonth = (a: number, b: number) => a >= 1 && b >= 1 && a <= 31 && b <= 31 && (a <= 12 || b <= 12)

// THE RESCREEN (PM, 2026-12-10, CUL-3087 and CUL-3078). The screen keeps a number that sits next to a
// clinical unit or word, and cuts only a phone, web or price format it positively recognises. Three
// passes run before any cut, in this order:
//   1. labelledPhones: digits right after a phone's label ("Call 1234-5678 days", "Tlf 47 48 49 50
//      51 hours", "Ring 99 98 97 96 days") are a phone, whatever unit follows: the label is the format.
//   2. MEASURE and measureHold: a number with its unit after it is held, with its range, conversion or
//      schedule.
//   3. anchoredNumbers: a number after a comparison or a vital ("temp over 104", "weight under
//      2500-2600 (5.51-5.73)", "< 39.5"), before "or higher" / "or more", or a schedule after its unit
//      ("days 7 14 21 28") is held.
// Every cut then reads CUT_MARK inline, so the owner is pointed back to the paper.

// A phone's label, then the digits. "Call if" and "call us in 2 days" never match: digits must follow
// the label, with only "us", "on", "at", "al" or a colon between.
const PHONE_LABEL = /\b(?:call|ring|phone|ph|tel(?:ephone)?|t[eé]l[eé]fono|tlf|tfno|fax|text|sms|mob(?:ile)?|cell|whats\s?app|llam[ae]r?|ll[aá]menos)\b\.?(?:\s+(?:us|me))?(?:\s+(?:on|at|al))?\s*[:#]?\s*(?=[+\d])/gi
// A first value of 14 or under is pH ("PH 7.215, 7.198", "PH 6, 7, 8, 7", blood gas "PH 7.21/45/18": adversarial
// passes 1 and 2); a phone's first group is over 14.
const isPhReadings = (run: string) => Number((/\d+(?:[.,]\d+)?/.exec(run)?.[0] ?? '99').replace(',', '.')) <= 14
const LABELLED_RUN = /^\+?\d[\d\s().+\-–—‐‑−－_|·/,]*\d/
function labelledPhones(quote: string): string {
  let out = ''
  let at = 0
  for (const m of quote.matchAll(PHONE_LABEL)) {
    const s = (m.index ?? 0) + m[0].length
    if (s < at) continue
    let run = LABELLED_RUN.exec(quote.slice(s))?.[0]
    if (!run) continue
    // A run that is a phone in its first clause ends there: "Call 1234-5678, 3 days" keeps its count.
    const first = /^[^,;]*?(?=[,;]\s|\.\s)/.exec(run)?.[0]
    if (first && first.replace(/\D/g, '').length >= 7) run = first.replace(/\D+$/, '')
    if (run.replace(/\D/g, '').length < 7) continue
    // "Ph" and "PH" label a phone (CUL-3094); "pH" never does, nor a list of pH readings ("PH: 6.5 7.0 7.5").
    if (/^ph\b/i.test(m[0]) && (m[0].startsWith('pH') || isPhReadings(run))) continue
    // A date written with dots, slashes or hyphens is a date ("Call 15.12.2026 for recheck"); one with
    // spaces is a phone's shape too ("Call 20 12 2019"), so it goes (adversarial pass 1, CUL-3087).
    if (!/\s/.test(run) && new RegExp(`^(?:${DATE.source})$`).test(run)) continue
    // After a verb ("call", "phone", "llame"), a schedule in multiples is a time to call ("Call at 6,
    // 12, 24, 48 and 72 hours"): adversarial pass 1. A small-step run stays a phone ("Ring 99 98 97 96
    // days"), and a noun label ("Tel", "Tlf", "Fax") always names a phone.
    if (/^(?:call|ring|phone|text|sms|llam|ll[aá]m)/i.test(m[0]) && isMultiplesSchedule(run, /^\s*(?:h|hrs?|hours?|horas?)\b/i.test(quote.slice(s + run.length)))) continue
    // A phone inside the run is cut to its end, so a dose after it stays ("Call 555-123-4567 250 mg").
    const win = phoneWindow(run)
    const end = win && !/^[.,]\d/.test(run.slice(win.end)) ? win.end : run.length
    out += quote.slice(at, s) + CUT
    at = s + end
  }
  return out + quote.slice(at)
}

// A number a comparison or a vital names, its range and its conversion. A grouped thousand ("2 500")
// is one number only when no digit follows it. A number glued to more digits by a hyphen or a dot is
// part of something else ("over 555-123-4567"), so it is not held.
const A_NUM = `(?:\\d{1,3}[ \\u00a0]\\d{3}(?![\\s\\-.,]?\\d)|\\d{1,5}(?:[.,]\\d{1,3})?(?!\\d))`
const A_CONVERSION = `(?:\\s*\\(\\s*\\d{1,3}[.,]\\d{1,2}(?:${RANGE_SEP}\\d{1,3}[.,]\\d{1,2})?\\s*\\)?)?`
const ANCHOR = `(?:\\b(?:temp(?:erature)?|weight|weighs?|over|above|under|below|exceeds?|exceeding|reach(?:es)?|more than|less than|fewer than|greater than|at least|at most|up to)\\b\\s*(?:is\\s*|of\\s*)?[:=]?\\s*|[<>≥≤]\\s*=?\\s*)(?<![\\d.,])`
// Two grouped thousands joined as a range ("under 2 500-2 600 (5.51-5.73)", CUL-3092); it must rise, each
// thousands group is one or two digits, and no label sits before it: "Call over 212 555-312 456" and
// "Account over 123 456-789 012" are a phone and an ID (privacy pass 2).
const A_GROUPED_RANGE = `\\d{1,2}[ \\u00a0]\\d{3}${RANGE_SEP}\\d{1,2}[ \\u00a0]\\d{3}(?![\\s\\-.,]?\\d)`
const GROUPED_RANGE_START = /^\d{1,2}[ \u00a0]\d{3}\s*[-–—‐‑−－]/
const ANCHOR_BEFORE = new RegExp(`${ANCHOR}((?:${A_GROUPED_RANGE}|${A_NUM}(?:${RANGE_SEP}${A_NUM})?)${A_CONVERSION})(?![\\-.,/]?\\d|[A-Za-z_])`, 'gi')
// A run of three or more after a comparison ("sodium above 160 155 150 trend", CUL-3092), held only when
// it is a schedule or a taper.
const A_LIST_NUM = '\\d{1,3}(?:[.,]\\d{1,2})?'
const ANCHOR_LIST = new RegExp(`${ANCHOR}(${A_LIST_NUM}(?:(?:\\s*,\\s*|\\s+|\\s*[-–]\\s*)${A_LIST_NUM}){2,})(?![\\d.,\\-–]?\\d)`, 'gi')
// The list itself: nine digits at most, so "above 47 48 49 50 51" stays cut; only rising or only falling;
// none 0-led.
function isAnchorList(list: string): boolean {
  // Whole digits only: a decimal's places are no phone's ("> 103.5 104 104.5": adversarial pass 2).
  const whole = list.replace(/[.,]\d+/g, '').replace(/\D/g, '').length
  if (whole > 9 || /(?:^|[^\d.,])0\d/.test(list)) return false
  if (isDecimalTaper(list)) return true
  if (!/^\d{1,3}(?:(?:\s*,\s*|\s+|\s*[-–]\s*)\d{1,3}){2,}$/.test(list)) return false
  const seps = list.split(/\d+/).slice(1, -1).map((s) => s.replace(/\s+/g, ' '))
  const n = list.split(/\D+/).map(Number)
  const d = n.slice(1).map((v, i) => v - n[i])
  // Nine digits is a whole mobile ("612 645 678", "555 666 777": privacy pass 2): a run that long holds
  // only as a schedule, or as readings that move by twelve or less ("160 157 150").
  return seps.every((s) => s === seps[0]) && (d.every((x) => x > 0) || d.every((x) => x < 0)) &&
    (whole <= 6 || holdsStepList(list, false) || d.every((x) => Math.abs(x) <= 12))
}
// A phone's or an identifier's label right before the comparison makes the run its number ("Call over
// 160 155 150", "Card over 4111 4222 g": privacy pass 1, CUL-3092).
// A verb counts only right before the comparison, so "Call if sodium above 160 155 150" keeps its trend; a
// noun label counts a few words back ("Contact Dr Lee at least …", "Fax number is over …": privacy pass 2).
const VERB_BEFORE_ANCHOR = /\b(?:call|ring|phone|text|reach|llam\w*)\b\.?[\s:#]*$/i
const NOUN_BEFORE_ANCHOR = /\b(?:tel(?:ephone)?|t[eé]l[eé]?(?:phone|fono)?|fax|sms|mob(?:ile)?|cell|whats\s?app|pager|contact|card|acct|account|iban|member|id|number|no|ref|policy)\b[^\d\n.;]{0,24}$/i
const labelBefore = (all: string, off: number) => {
  const lead = all.slice(Math.max(0, off - 40), off)
  return VERB_BEFORE_ANCHOR.test(lead) || NOUN_BEFORE_ANCHOR.test(lead)
}
const risingGrouped = (num: string) => {
  const m = new RegExp(`^(\\d{1,3})[ \\u00a0](\\d{3})${RANGE_SEP}(\\d{1,3})[ \\u00a0](\\d{3})`).exec(num)
  return !m || Number(m[1] + m[2]) < Number(m[3] + m[4])
}
const ANCHOR_AFTER = new RegExp(`(?<![\\d.,+\\u0000])(${A_NUM})(?=\\s*(?:or\\s+(?:more|higher|above|greater|over|less|lower|below|fewer|under)|and\\s+(?:up|above|over|under|below|less|lower))\\b)`, 'gi')
// A currency sign or code touching a number, never a money word: after a number, "or less / or more"
// beats a money word (PM ruling a on CUL-3093), so "amount 0.50 or less" keeps its number and "$150 or
// more" does not. The accepted leak is a price with a money word and no sign ("Cost 45.00 or more").
const SIGN_TOUCH_BEFORE = new RegExp(`(?:${SIGN}|\\b(?:${CURRENCY_CODES}|kr)\\b)[\\s:=#\\-–—]*(?:(?:up to|over|above|under|below|at least|at most|more than|less than)\\s*)?\\s*$`, 'i')
// A sign then a comparison is money too ("Estimate: $ under 2 500-2 600": privacy pass 2).
const MONEY_TOUCH_BEFORE = new RegExp(`(?:${SIGN}|\\b(?:${MONEY_WORDS}|${NEAR_MONEY_WORDS})\\b)[\\s:=#\\-–—]*(?:(?:up to|over|above|under|below|at least|at most|more than|less than)\\s*)?\\s*$`, 'i')
const SIGN_AFTER = new RegExp(`^\\s?(?:${SIGN}|(?:${CURRENCY_CODES}|kr)\\b)`, 'i')
const UNIT_THEN_LIST = /\b(?:days?|weeks?|hours?|hrs?|months?|d[ií]as|semanas|horas)\s+(\d{1,3}(?:(?:\s*,\s*|\s+|\s*[-–]\s*)\d{1,3}){2,})(?![\d.,]?\d)/gi
function anchoredNumbers(text: string, hold: (s: string) => string): string {
  const one = (whole: string, num: string, off: number, all: string, after = false) => {
    const at = whole.lastIndexOf(num)
    const s = off + at
    const e = s + num.length
    // A "+" before it is a country code; a phone shape inside it is never a threshold.
    if (all[s - 1] === '+' || phoneWindow(num)) return whole
    // Digits joined to it by separators alone are one run with it, and the run is what a phone screen
    // must see (privacy pass 1): "555-123-4567 or more", "Card … 1111 or more" are never held from the
    // left. From the right, only a run that is a phone by itself leaves the number a threshold ("temp
    // over 104 555-123-4567"); "temp over 555 1234" and a 3-3-4 starting at the number are one phone.
    if (/\d[\s\-–—‐‑−－().,/_|·]*$/.test(all.slice(Math.max(0, s - 40), s))) return whole
    const rest = /^[\s\-–—‐‑−－().,/_|·]*(\d[\d\s\-–—‐‑−－().,/_|·]*\d|\d)/.exec(all.slice(e))?.[1]
    if (rest) {
      const digits = rest.replace(/\D/g, '')
      if (digits.length < 7 || (/^\d{3}$/.test(num) && /^\d{7}$/.test(digits))) return whole
      // A group of four before more groups of four is a card's first group (privacy pass 2).
      if (/^\d{4}$/.test(num) && /^\d{4}(?:\D|$)/.test(rest)) return whole
    }
    // Money touching it makes it a price ("Deposit $150 or more", "Cost 45.00 or more", "Price up to
    // 45,00 €"): privacy pass 1. A money word with a clinical word between keeps the threshold ("total
    // bilirubin 0.50 or higher").
    if ((after ? SIGN_TOUCH_BEFORE : MONEY_TOUCH_BEFORE).test(all.slice(Math.max(0, off - 40), off) + whole.slice(0, at)) ||
      SIGN_AFTER.test(all.slice(e))) return whole
    return whole.slice(0, at) + hold(num) + whole.slice(at + num.length)
  }
  let out = text.replace(ANCHOR_LIST, (whole: string, list: string, off: number, all: string) =>
    isAnchorList(list) && !labelBefore(all, off) ? one(whole, list, off, all) : whole)
  out = out.replace(ANCHOR_BEFORE, (whole: string, num: string, off: number, all: string) =>
    risingGrouped(num) && !(GROUPED_RANGE_START.test(num) && labelBefore(all, off)) ? one(whole, num, off, all) : whole)
  out = out.replace(ANCHOR_AFTER, (whole: string, num: string, off: number, all: string) => one(whole, num, off, all, true))
  return out.replace(UNIT_THEN_LIST, (whole: string, list: string, off: number, all: string) =>
    holdsStepList(list, false) ? one(whole, list, off, all) : whole)
}

function withoutMeasures(raw: string): { text: string; held: string[] } {
  const quote = labelledPhones(readable(raw))
  const held: string[] = []
  const hold = (s: string) => { held.push(s); return `\u0000${held.length - 1}\u0000` }
  let text = ''
  let at = 0
  for (const m of quote.matchAll(MEASURE)) {
    const off = m.index ?? 0
    if (off < at) continue
    const before = digitRunBefore(quote, off)
    // A "+" anywhere in the separators before the run is a country code, however wide the gap
    // ("+   47 48 49 50 51 days", "+-47 …": privacy pass 2).
    let runStart = off - before.length
    while (runStart > 0 && RUN_CHAR.test(quote[runStart - 1]) && !/\d/.test(quote[runStart - 1])) runStart--
    const gap = quote.slice(runStart, off - before.length)
    const from = measureHold(m[0], before, gap.includes('+'), /\(\s*$/.test(quote.slice(0, off - before.length)),
      quote.slice(Math.max(0, runStart - 40), runStart))
    if (from === null) continue
    const start = Math.max(at, off - before.length + from)
    text += quote.slice(at, start) + hold(quote.slice(start, off + m[0].length))
    at = off + m[0].length
  }
  text += quote.slice(at)
  text = anchoredNumbers(text, hold)
  text = text.replace(DIGIT_RUN, (whole: string, off: number, all: string) => {
    const win = phoneWindow(whole)
    // The longest measure-shaped start of the run is what may be held ("103.5–104.5 3 or more
    // times" holds the range and leaves the count: adversarial pass 2).
    const run = win ? whole : measurePrefix(whole)
    const rest = whole.slice(run.length)
    // A threshold range or a conversion with a decimal in it and no unit after it is held whole,
    // whatever joins it ("100.5–102.5", "103.5 (39.7)", "101.5-102.5 (38.6-39.2)": adversarial
    // pass 1, CUL-3069), unless money is near it ("Fee 45.00-60.00": privacy pass 1) or a label is
    // glued after it ("9-5,4paws.com" is clinic hours and a host).
    if (!win && /\d[.,]\d/.test(run) && /\d\D+\d/.test(run.replace(/\d[.,]\d/g, '0')) &&
      (MEASURE_RUN.test(run) || MEASURE_LIST.test(run)) && !/[A-Za-z_]/.test(all[off + run.length] ?? '') &&
      !(WHOLE_CONVERSION_RUN.test(run) && (/\d/.test(rest) || /^\s*\)?\s*[\d\u0000]/.test(all.slice(off + run.length)) || moneyBefore(all, off))) &&
      !priceTouches(all, off, run.length)) return hold(run) + rest
    // A decimal before a run the phone screen takes, in a shape no phone window knows, is a threshold
    // ("Call if over 103.5 91 234 56 78 days", CUL-3077). Only a space joins them: "0.5-123.4567" is a
    // phone. A threshold's decimal is short, so "4111.111 1111 1111" shows no card's head, and a date
    // after it is screened as before ("39.5 20 12 2019": privacy pass 1). A leading zero is a trunk
    // prefix ("089.12 3456789"), and money before it makes it a price ("Cost: 45.5 1234567": privacy
    // pass 2).
    // A "+" before it makes it a country code ("+44.20 7946 0958").
    if (!win && all[off - 1] !== '+' && /^(?:0|[1-9]\d{0,2})[.,]\d{1,2}$/.test(run) && /^\s+\d/.test(rest) && NUMBER_SCREENS[0].test(rest) &&
      !new RegExp(DATE.source).test(rest.trim()) && !moneyBefore(all, off) &&
      !priceTouches(all, off, run.length)) return hold(run) + rest
    if (!win || win.start === 0) return whole
    // Money before it makes the decimal a price, never a threshold ("Fee 1.50 1234567 days").
    if (moneyBefore(all, off)) return whole
    const dec = /(?:^|[^\d.,])(\d+[.,]\d+)[^\d]*$/.exec(run.slice(0, win.start))
    if (!dec) return whole
    const ds = dec.index + dec[0].indexOf(dec[1])
    return run.slice(0, ds) + hold(dec[1]) + run.slice(ds + dec[1].length)
  })
  text = text.replace(DATE, (d: string, a?: string, _s1?: string, b?: string, _y1?: string, _y2?: string, _s2?: string, c?: string, e?: string) => {
    const ok = a !== undefined ? dayOrMonth(Number(a), Number(b)) : dayOrMonth(Number(c), Number(e))
    return ok ? hold(d) : d
  })
  for (const re of SPACED_ENDINGS) text = text.replace(re, '.')
  return { text, held }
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
function gluedCut(prefix: string | undefined, head: string, held: string[], heldIndex: string | undefined, tail: string, path: string | undefined): number {
  const labels = tail.slice(1).split('.')
  let last = -1
  labels.forEach((l, i) => { if (isHard(l) || WORD_ENDING.test(l)) last = i })
  // A two-letter ending on no list is never cut, path or not: "24hr.zz/x" cannot be told from
  // "3d.pu/pd worsens" or "2d.bp/hr high" (adversarial pass 2), so it is the accepted residual.
  if (last < 0) return 0
  const cutLen = labels.slice(0, last + 1).reduce((n, l) => n + 1 + l.length, 0)
  // Labels after the last ending are kept, path or not: "103.5.happypaws.com.vomiting/diarrhea"
  // keeps its condition, and "103.5[removed].evil/book" is not followable (PM ruling, CUL-3067).
  if (last > 0) return cutLen
  // Letters glued in front make the measure part of a label, so any ending is a host
  // ("happy24hr.Clinic"); a bare "24hr.Clinic" reads as a missing space (PM ruling C, CUL-3065).
  if (prefix) return cutLen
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
    const n = gluedCut(prefix, head, held, heldIndex, tail, path)
    if (n === 0) return m
    cut = true
    // A path belongs to the host, so it goes when the whole tail does.
    return (prefix ? '' : head) + CUT + (n === tail.length ? '' : tail.slice(n) + (path ?? ''))
  })
  return { out, cut }
}

// Every cut is CUT while the screens run, so a later screen sees it and touching cuts merge; it is
// written out as REDACTED at the end.
const CUT = '\u0001'
/** Where a cut was made: fixed text in the owner's words, pointing them back to the paper (the PM's
 *  rescreen, CUL-3087). The brackets set it apart from the paper's own words. draw.ts names it. */
export const REDACTED = '[removed: check the paper]'
// Cuts that touch, or sit apart only by separators or a currency sign, read as one.
const SIGNS_BETWEEN_CUTS = new RegExp(`(?:${SIGN})?\\u0001(?:[\\s\\-–—.,()/|·_${SIGN_CHARS}]*\\u0001)*`, 'g')
// A square-bracket area code of three digits goes with the phone cut right after it ("[555] 123-4567",
// CUL-3094); only at the start or after a phone's label, so "Seizures [3]", "Glucose [250] 555-123-4567" and
// "At [120] 555-1234 breaths" keep their numbers (review passes 1 and 2). The quote is never rewritten.
// deno-lint-ignore no-control-regex
const BRACKET_AREA_CODE = /(?<=(?:^|\b(?:call|ring|phone|ph|tel|telephone|fax|mob|mobile|cell|text)\b\.?\s*[:#]?\s*))(?:\+\d{1,3}[\s.\-–]*)?\[\s*\d{3}\s*\]\s*[-–.]?\s*\u0001/gi
// deno-lint-ignore no-control-regex
const HELD_THEN_EXTENSION = /\u0000(\d+)\u0000(\s*\)?\s*,?\s*)\b(?:ext|extn)\b\.?\s*[:#]?\s*\d{3,6}\b/gi
// An extension after a cut goes with it ("Call 555-123-4567 ext 12"): CUL-3094.
// deno-lint-ignore no-control-regex
const EXTENSION_AFTER_CUT = /\u0001\)?\s*,?\s*\b(?:ext|extn|extension)\b\.?\s*[:#]?\s*\d{1,6}\b/gi
// A card's or an account's label takes the number after it (CUL-3094): "Card ending 4111 or more" and
// "Acct 98765 kg" would otherwise read as a threshold and a weight once the label alone was cut. Four
// digits at least, so "Acct 3" is untouched; "account" only with "no", "number", "#" or a colon, so
// "take into account 1500 mg" keeps its dose; "discover" and a bare "ending in" are verbs.
// deno-lint-ignore no-control-regex
const ID_LABEL_NUMBER = /\b(?:(?:visa|mastercard|amex|american express|card ending(?:\s+in)?|acct)(?![a-z])|card\s*(?:no\.?|number|#)|account\s*(?:no\.?|number|#|:))\.?[\s:#.]*(?:(\d{4,}(?:[\s-]\d{4})*)(?![\d.,]?\d)|\u0000(\d+)\u0000)/gi
const GLOBAL_SCREENS = FILE_SCREENS.map((re) => new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g'))

/** Screens one quote: the text with every cut marked, and whether anything was cut. */
function screen(quote: string): { out: string; cut: boolean } {
  // Measured values are set aside first, so a threshold glued to a word ("103.5F.Dog") is never
  // read as a host and cut from a call line (privacy review, CUL-3029). A host glued to a
  // measure ("24hr.com") loses only what follows the number (CUL-3062).
  const { text, held } = withoutMeasures(quote)
  let out = cutGluedTails(text, held).out.replace(ID_LABEL_NUMBER, (whole: string, digits?: string, heldIndex?: string) => {
    // A year is a date ("Account: 2026 vomited", adversarial pass 2).
    if (digits !== undefined) return /^(?:19|20)\d{2}$/.test(digits) ? whole : CUT
    const h = held[Number(heldIndex)] ?? ''
    const lead = /^\d{4,}(?:[\s-]\d{4})*(?![\d.,]?\d)|^\d+/.exec(h)?.[0] ?? ''
    // Only the identifier goes; a unit the measure screen held after it stays ("Acct 98765 kg").
    // A held number is cut only with no unit after it ("Card ending 4111 or more"): "Visa 2000 mg" and
    // "Account: 12000 IU" are doses (review passes 1 and 2), so "Acct 98765 kg" keeps its number.
    const n = lead.replace(/\D/g, '').length
    return n >= 4 && !/^\s*[a-zµ%°]/i.test(h.slice(lead.length).replace(/^\s*or\s+\w+/i, '')) ? CUT + h.slice(lead.length) : whole
  })
  // An extension of three digits or more after a held conversion that closes its bracket ("47 (412.34) ext 5678").
  out = out.replace(HELD_THEN_EXTENSION, (whole: string, i: string, gap: string) =>
    /\(\s*[\d.,\s\-–]+\)?\s*$/.test(held[Number(i)] ?? '') ? `\u0000${i}\u0000${gap}${CUT}` : whole)
  for (const re of GLOBAL_SCREENS) {
    // Keep the whitespace a match swallowed, so the words around it stay apart.
    out = out.replace(re, (m) => CUT + (/\s+$/.exec(m)?.[0] ?? ''))
  }
  const cut = out.includes(CUT)
  // Cuts that touch, or sit apart only by separators or a currency sign, read as one.
  out = out.replace(SIGNS_BETWEEN_CUTS, CUT)
  // An opening bracket the cut left alone goes with it ("Call (555) 123-4567"); a closed one stays.
  // deno-lint-ignore no-control-regex
  out = out.replace(/\(\s*\u0001(?!\s*\))/g, CUT)
  out = out.replace(BRACKET_AREA_CODE, CUT).replace(EXTENSION_AFTER_CUT, CUT).replace(SIGNS_BETWEEN_CUTS, CUT)
  out = out.replaceAll(CUT, REDACTED)
  return { out: out.replace(/\u0000(\d+)\u0000/g, (_m, i) => held[Number(i)] ?? ''), cut }
}

export function screensFile(quote: string): boolean {
  return screen(quote).cut
}

/** A call line from paperwork is never dropped for carrying a number or a link: dropping
 *  it would lose a warning (I4). The screened words are cut out instead, so the condition
 *  still shows, nothing dialable or followable does, and each cut says to check the paper. */
export function redactFile(quote: string): string {
  return screen(quote).out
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

  // Concern lines are read last, under their own cap, so the owner's reasons never take a
  // found, decided or call line's place (adversarial pass 2 on CUL-3098). The output order is
  // the notes' order whatever the read order (the sort below).
  const isConcern = (item: unknown) => asRecord(item)?.kind === 'concern'
  const ordered = [...rawLines.filter((i) => !isConcern(i)), ...rawLines.filter(isConcern)]

  for (const item of ordered) {
    const r = asRecord(item)
    const kind = r?.kind
    const source = r?.source
    const quoteRaw = r?.quote
    if (!r || typeof kind !== 'string' || !(LINE_KINDS as readonly string[]).includes(kind) ||
        (source !== 'notes' && source !== 'file') || typeof quoteRaw !== 'string') {
      bump(out.dropped, 'malformed')
      continue
    }
    if ((kind !== 'call' && out.lines.filter((l) => l.kind !== 'call').length >= MAX_LINES) ||
        (kind === 'concern' && out.lines.filter((l) => l.kind === 'concern').length >= MAX_CONCERNS)) {
      bump(out.dropped, 'over_limit')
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
      if (kind === 'call' || kind === 'opinion' || kind === 'concern') {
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
      if (kind === 'concern' && concernScreened(notes, span, start, at, at + quote.length)) {
        bump(out.dropped, 'concern_attributed')
        continue
      }
      line = { source: 'notes', kind: kind as ModelKind, quote: span, start, end }
      const med = kind === 'concern' ? undefined : r.medicine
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
      if (kind === 'concern') { bump(out.dropped, 'concern_from_file'); continue }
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

/** True when `pos` sits below a "notes from the visit" heading: what follows it is the visit,
 *  never the owner's reason for going (CUL-3098, the mirror of beforeVisitHeading). */
export function afterVisitHeading(notes: string, pos: number): boolean {
  const m = VISIT_HEADING.exec(notes)
  return !!m && pos >= m.index
}

/** A concern sentence that reports someone's words or view: the vet, the clinic, anyone who
 *  "said" or "thinks". The owner's own reasons never need it, and a widened span that carries
 *  it would draw the vet's words, or a reassurance, as the owner's (CUL-3098, adversarial A, H).
 *  Errs toward dropping: a dropped concern loses an owner line, never a warning. */
export const CONCERN_ATTRIBUTED = /\b(?:vets?|veterinarian|dr|doctor|doc|clinic|nurse|tech|said|says|say|told|tells|tell|thinks?|thought|reckons?|according)\b/i

/** Words that say the worry was answered, settled or found clean: a result, a reassurance or a
 *  report of one. A concern carrying any is dropped whole, beside FILE_REASSURANCE and
 *  CONCERN_ATTRIBUTED (adversarial pass 2 on CUL-3098: "X-ray was clear so not worried
 *  anymore", "turned out to be nothing", "she mentioned it's just hairballs"). Errs toward
 *  dropping: a dropped concern returns the page to how it read before CUL-3098. "came back" is
 *  left off: "the cough came back after it ended" is a returning symptom, not a clean result. */
export const CONCERN_SETTLED = /\b(?:nothing|turned out|ruled out|benign|just|not worried|no longer|any ?more|clear(?:ed)?|explained|mentioned|apparently|per|veterinary|dvm|labs?|blood ?work|x-?rays?|ultrasound|results?|better|improv\w*|resolved|gone|settled|all good|good|great|reassur\w*|relieved)\b/i

/** True when a concern must not be drawn as the owner's own reason (CUL-3098). Widening that
 *  crossed a line break past the model's own words is dropped too: a heading ending in a colon
 *  runs on through the list under it, and the list may be the visit's results. */
export function concernScreened(notes: string, span: string, start: number, quoteStart: number, quoteEnd: number): boolean {
  const widenedAcrossLine = /\n/.test(notes.slice(start, quoteStart)) || /\n/.test(span.slice(quoteEnd - start))
  return widenedAcrossLine || CONCERN_ATTRIBUTED.test(span) || FILE_REASSURANCE.test(span) ||
    CONCERN_SETTLED.test(span) || afterVisitHeading(notes, start)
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
      // A sentence past the quote cap is cut to a window around the match, never dropped. The cap is
      // read on the redacted form too: a kept "2500 (5.51)" beside a cut "555-1234" can push a sentence
      // under the cap over it (adversarial pass 2, CUL-3077).
      if (e - s > MAX_QUOTE || redactFile(flat.slice(s, e).trim()).length > MAX_QUOTE) {
        // Cut on a space, never through a number or a host, so the screens see whole words
        // (privacy review residual: a cut could leave "23 4567" or ".com/book"). The window
        // shrinks until its REDACTED form fits the cap: the marker is longer than the number it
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
