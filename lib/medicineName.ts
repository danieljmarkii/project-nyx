// A medicine's name on a visit summary proposal: its key, and the screen that says a label is a
// name and nothing else. Shared by the server (supabase/functions/summarize-visit/proposals.ts,
// which proposes) and the phone (lib/visitSummaryModel.ts, which decodes, and lib/visitProposals.ts,
// which matches), so the two can never disagree (C-34). Imports nothing, so an Edge Function can
// take it.
//
// THE KEY is Class A only (the canonical keys rule, docs/nyx-multi-protein-requirements.md §10 D3a):
// case, accents, spacing, apostrophe spelling and edge punctuation. Never an abbreviation or a
// synonym: "Pred" is not "prednisolone", so a summary that says "Pred" never resolves to a course
// named prednisolone (round 7, G1). Convergent, pinned by a property test.
//
// THE SCREEN (adversarial pass 2, CUL-3036). A denylist of doses and diagnoses is never closed, so
// the shape does the work: a name is ONE word (letters, an inner hyphen or apostrophe), so nothing
// can ride beside it ("Clavamox tomorrow", "pred five", "Apoquel ASAP" are refused whole, never
// trimmed). A two-word product ("Simparica Trio") is refused too: a missed proposal costs the owner
// one typed name on the form they open anyway. The word lists then catch the one-word things that
// are not drugs: a class, a sign, a diagnosis, a body part, a number, a time, an opinion.

export function medicineNameKey(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[’']/g, "'")
    .replace(/\s+/g, ' ')
    .replace(/^[\s.,;:'"()-]+|[\s.,;:'"()-]+$/g, '');
}

export const MAX_NAME = 30;

// A class of drug is not a drug (round 7 rule 2, G1).
const CLASS = [
  'steroid', 'steroids', 'antibiotic', 'antibiotics', 'antihistamine', 'antihistamines', 'antifungal',
  'antifungals', 'anti-inflammatory', 'anti-inflammatories', 'nsaid', 'nsaids', 'painkiller',
  'painkillers', 'probiotic', 'probiotics', 'dewormer', 'dewormers', 'wormer', 'heartworm',
  'cleaner', 'medicine', 'medicines', 'medication', 'medications', 'med', 'meds', 'supplement',
  'supplements', 'cream', 'ointment', 'shampoo', 'spray', 'vaccine', 'vaccines', 'injection',
  'injections', 'antacid', 'anti-nausea', 'antinausea', 'sedative', 'sedatives', 'antiparasitic',
  'drops', 'drop', 'topical', 'oral', 'pill', 'pills', 'tablet', 'tablets', 'capsule', 'capsules',
  'liquid', 'chew', 'chews', 'chewable', 'treat', 'treats', 'food', 'diet', 'prescription', 'rx',
  'insulin', 'fluids', 'antiemetic', 'antiemetics', 'analgesic', 'analgesics', 'immunosuppressant',
  'diuretic', 'laxative', 'stool', 'softener', 'prevention', 'preventive', 'preventative',
];
// A sign, a diagnosis, a body part or a parasite is not a drug.
// symptom-list-ok: words a medicine NAME may not be, read only to refuse a proposal's label; no
// count, lane or membership reads it, so a sign missing here can only let a non-drug word open a form.
const CONDITION = [
  'infection', 'infections', 'allergy', 'allergies', 'disease', 'syndrome', 'cancer', 'tumor',
  'tumour', 'mass', 'ibd', 'ibs', 'fever', 'cough', 'coughing', 'vomit', 'vomiting', 'diarrhea',
  'diarrhoea', 'polyp', 'polyps', 'ulcer', 'ulcers', 'parasite', 'parasites', 'worm', 'worms',
  'mite', 'mites', 'yeast', 'bacteria', 'virus', 'fracture', 'lesion', 'rash', 'hotspot', 'giardia',
  'coccidia', 'diabetes', 'ckd', 'uti', 'utis', 'cushing', 'cushings', "cushing's", 'addison',
  'addisons', "addison's", 'hyperthyroid', 'hypothyroid', 'itch', 'itching', 'itchy', 'pruritus',
  'ringworm', 'kidney', 'kidneys', 'liver', 'flea', 'fleas', 'tick', 'ticks', 'ear', 'ears', 'eye',
  'eyes', 'skin', 'stomach', 'gut', 'bladder', 'heart', 'lung', 'lungs', 'asthma', 'seizure',
  'seizures', 'epilepsy', 'anxiety', 'pain', 'nausea', 'mange', 'demodex', 'parvo', 'herpes', 'fiv',
  'felv', 'pancreas', 'obesity', 'weight', 'dental', 'teeth', 'tooth', 'constipation', 'incontinence',
  'urine', 'blood', 'murmur', 'lump', 'cyst', 'wound', 'abscess', 'sneezing', 'sneeze', 'congestion',
  'limp', 'limping', 'lethargy', 'appetite', 'thirst', 'gas', 'hairball', 'hairballs', 'crystals',
  'stones', 'reflux', 'colic', 'dermatitis', 'atopy', 'leptospirosis', 'lyme', 'heartworms',
  // Adversarial pass 2 (2026-12-09).
  'hypertension', 'thyroid', 'pyoderma', 'tapeworm', 'tapeworms', 'hookworm', 'hookworms',
  'roundworm', 'roundworms', 'whipworm', 'whipworms', 'flutd', 'renal', 'hepatic', 'cardiac',
  'diabetic', 'arthritic', 'allergic', 'workup', 'bloodwork', 'scrape', 'biopsy', 'xray', 'x-ray',
  'ultrasound', 'surgery', 'dental', 'cleaning', 'recheck',
];
// A number, an amount, a time, a schedule or an opinion is not a name.
const NOT_NAME = [
  'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
  'fifteen', 'twenty', 'thirty', 'half', 'quarter', 'double', 'single', 'once', 'twice', 'thrice',
  'daily', 'weekly', 'monthly', 'nightly', 'bid', 'sid', 'tid', 'qid', 'eod', 'prn', 'mg', 'mcg',
  'ml', 'cc', 'dose', 'doses', 'dosage', 'day', 'days', 'week', 'weeks', 'month', 'months', 'hour',
  'hours', 'today', 'tomorrow', 'tonight', 'yesterday', 'now', 'asap', 'monday', 'tuesday',
  'wednesday', 'thursday', 'friday', 'saturday', 'sunday', 'january', 'february', 'march', 'april',
  'june', 'july', 'august', 'september', 'october', 'november', 'december', 'morning', 'evening',
  'night', 'lifelong', 'forever', 'ongoing', 'chronic', 'acute', 'probably', 'maybe', 'again',
  'more', 'less', 'extra', 'new', 'same', 'current', 'previous', 'taper', 'tapering', 'full',
  'strength', 'fine', 'good', 'normal', 'okay', 'ok', 'concerned', 'worried', 'healthy', 'great',
  'better', 'worse', 'well', 'clear', 'stable', 'improving', 'it', 'this', 'that', 'them', 'her',
  'him', 'something', 'anything', 'nothing', 'thirteen', 'fourteen', 'sixteen', 'eighteen',
  'mon', 'tue', 'tues', 'wed', 'thu', 'thur', 'thurs', 'fri', 'sat', 'sun', 'jan', 'feb', 'mar',
  'apr', 'jun', 'jul', 'aug', 'sep', 'sept', 'oct', 'nov', 'dec', 'tab', 'tabs', 'caps', 'wk',
  'wks', 'hr', 'hrs', 'q', 'am', 'pm',
];
const NOT_A_DRUG = new Set([...CLASS, ...CONDITION, ...NOT_NAME]);
// Endings that name a condition, not a drug.
const CONDITION_ENDING = /(?:itis|osis|emia|aemia|oma|pathy|iasis|algia|plasia|uria|ism|isms|itides|derma|tension|worms?)$/;
// Given only by needle at the clinic: out of v1 (discovery §3.2).
export const INJECTION_ONLY: ReadonlySet<string> = new Set([
  'cytopoint', 'convenia', 'depo-medrol', 'depomedrol', 'solensia', 'librela', 'proheart', 'adequan',
]);

/** True when `label` is one medicine's name and nothing else. Refused, never trimmed. */
export function isMedicineNameOnly(label: string | null | undefined): boolean {
  if (typeof label !== 'string') return false;
  const key = medicineNameKey(label);
  if (key.length < 3 || key.length > MAX_NAME) return false;
  // One word: letters, with an inner hyphen or apostrophe. No space, digit, period or symbol.
  if (!/^\p{L}+(?:['-]\p{L}+)*$/u.test(key)) return false;
  if (NOT_A_DRUG.has(key) || INJECTION_ONLY.has(key)) return false;
  // Each part of a hyphenated or possessive word is screened too: "pred-taper", "Apoquel-BID".
  for (const part of [key, ...key.split(/['-]/)]) {
    if (NOT_A_DRUG.has(part)) return false;
    if (part.length > 5 && CONDITION_ENDING.test(part)) return false;
  }
  return true;
}
