// Table stakes, counted (CUL-3346). Three passes used the words with no number behind
// them. One reader codes what each store listing STATES; this counts the codes, compares
// two codings, and checks the reader against a text search.
//
// WHAT A COUNT HERE IS NOT. A listing that says nothing is coded no, so every count is a
// floor. The apps are our own watchlist, which leans toward small new ones. And common is
// not wanted: adults were indifferent to 51 of 52 exercise app features, the most common
// ones included (docs/research/2026-12-competitive-practice.md), so a count alone never
// makes a feature table stakes; the run's gap rows carry what owners say beside it.

import * as crypto from 'node:crypto';

import type { Snapshot, StoreRecord, WatchedApp } from './snapshot.ts';

/** Bump when a definition changes: two codings under different books are not comparable. */
export const CODEBOOK_VERSION = 1;

/** What the reader sees of one listing, and what the fingerprint covers. */
export const listingText = (r: { name: string; description: string }): string => `${r.name}. ${r.description}`;
export const fingerprint = (text: string): string => crypto.createHash('sha1').update(text).digest('hex').slice(0, 12);

export const CODING_RULE =
  'Use only the text in front of you, never what you know of the app. Code each listing for whether the text STATES that the app offers the feature to pet owners (yes) or not (no). Marketing adjectives alone do not count. A negated mention ("no AI", "does not...") is no. "Coming soon" is no. A paid tier feature is yes. When the text does not say, it is no.';

export const CODEBOOK: Record<string, string> = {
  reminders_care: 'reminds the owner about medication, vaccines, preventives, refills or appointments',
  reminders_any: 'any reminder or notification the owner can set or receive about pet care (includes feeding, walks)',
  medication: 'log or schedule medication',
  vaccines: 'store vaccine records',
  weight: 'record weight',
  meal_log: 'record meals, food or feedings as entries',
  symptom_log: 'record symptoms, incidents or health observations (including vomiting, itching)',
  stool_log: 'record stool, poop or potty events',
  sharing: "more than one person can use or see the same pet's record (family, sitter, partner)",
  multi_pet: 'more than one pet',
  vet_share: 'a report, summary, PDF or link the owner can give a vet',
  pdf: 'PDF export',
  data_export: 'CSV, JSON, spreadsheet or full data export (not only a PDF report)',
  photo_attach: 'attach photos to entries, records or a journal',
  video_attach: 'attach video to entries or records',
  ai_any: 'any AI feature',
  ai_chat: 'owner can chat with or ask an AI',
  ai_photo: 'AI reads a photo of the pet, its waste, skin, or food label',
  doc_reader: 'reads or imports a vet document, record, invoice or lab result into data (not mere storage)',
  doc_store: 'stores documents or records as files',
  voice: 'log by voice or dictation',
  siri: 'Siri, Shortcuts or App Intents',
  widget: 'home or lock screen widget',
  watch: 'Apple Watch',
  live_activity: 'Live Activity or Dynamic Island',
  trends: 'charts, trends or patterns over time',
  food_link: 'relates food or ingredients to symptoms or reactions',
  diet_trial: 'a structured elimination or food trial',
  food_scan: 'scans a food label or barcode',
  toxic: 'toxic food, plant or safe-food lookup',
  appointments: 'records or schedules vet appointments',
  qol: 'mood, energy, wellness or quality-of-life score the owner records or sees',
  expenses: 'tracks pet spending',
  on_device: 'says data stays on device, works offline, or needs no account',
  free_core: 'says core tracking is free with no subscription',
  dark_mode: 'dark mode',
};

export type CodedApp = {
  id: number;
  name: string;
  ratings: number;
  /** YYYY-MM-DD */
  firstReleased: string;
  /** Fingerprint of the text that was coded. Same text, same codes: only a changed listing is read again. */
  text: string;
  yes: string[];
};
export type Coding = { date: string; codebook: number; source: string; apps: CodedApp[] };

/** An app with this many ratings has been used by enough people to say what they expect. */
export const RATED_MIN = 20;
const NEW_MONTHS = 6;

/** First day of the month NEW_MONTHS before the month after `date`: a December run counts from July 1. */
export function newSince(date: string): string {
  const [y, m] = date.split('-').map(Number);
  const months = y * 12 + (m - 1) - (NEW_MONTHS - 1);
  return `${Math.floor(months / 12)}-${String((months % 12) + 1).padStart(2, '0')}-01`;
}

export type Tally = { feature: string; all: number; rated: number; fresh: number; core: number };
export type Tallies = { apps: number; rated: number; fresh: number; core: number; rows: Tally[] };

export function tally(coding: Coding, coreIds: number[] = []): Tallies {
  const since = newSince(coding.date);
  const core = new Set(coreIds);
  const rated = coding.apps.filter((a) => a.ratings >= RATED_MIN);
  const fresh = coding.apps.filter((a) => a.firstReleased >= since);
  const chosen = coding.apps.filter((a) => core.has(a.id));
  const has = (apps: CodedApp[], f: string) => apps.filter((a) => a.yes.includes(f)).length;
  const rows = Object.keys(CODEBOOK)
    .map((feature) => ({ feature, all: has(coding.apps, feature), rated: has(rated, feature), fresh: has(fresh, feature), core: has(chosen, feature) }))
    .sort((a, b) => b.all - a.all || a.feature.localeCompare(b.feature));
  return { apps: coding.apps.length, rated: rated.length, fresh: fresh.length, core: chosen.length, rows };
}

/** Listings that gained or dropped a feature, among apps in both codings. Null when the codebooks differ. */
export function codingMoves(prev: Coding, next: Coding): { feature: string; gained: string[]; lost: string[] }[] | null {
  if (prev.codebook !== next.codebook) return null;
  const before = new Map(prev.apps.map((a) => [a.id, a]));
  return Object.keys(CODEBOOK)
    .map((feature) => {
      const gained: string[] = [];
      const lost: string[] = [];
      for (const b of next.apps) {
        const a = before.get(b.id);
        if (a === undefined) continue;
        const [was, is] = [a.yes.includes(feature), b.yes.includes(feature)];
        if (is && !was) gained.push(b.name);
        if (was && !is) lost.push(b.name);
      }
      return { feature, gained, lost };
    })
    .filter((m) => m.gained.length + m.lost.length > 0);
}

/** Text searches for the features plain words can find. Leads for a second look, never a count. */
const PATTERNS: Record<string, RegExp> = {
  reminders_any: /\bremind(er|ers|s|ed)?\b/i,
  medication: /\bmedication|\bmeds?\b|\bmedicine|\bdose|\bpills?\b|prescription/i,
  vaccines: /vaccin|immuni[sz]ation|\bshots\b/i,
  weight: /\bweigh(t|ts|-in|ing)\b(?!-loss)/i,
  symptom_log: /symptom/i,
  multi_pet: /multiple pets|multi-?pet|all (of )?your pets|unlimited pets|every pet|several pets|each pet|as many pets/i,
  pdf: /\bpdf/i,
  data_export: /\bcsv\b|\bjson\b|data export|spreadsheet export|export (all )?(your|my|the)? ?(data|records|history|logs)/i,
  ai_any: /\bAI\b|\bA\.I\.|artificial intelligence|GPT|machine learning/,
  siri: /\bsiri\b|shortcuts\b/i,
  widget: /\bwidgets?\b/i,
  watch: /apple watch|watchos/i,
  appointments: /appointment|vet visit/i,
  dark_mode: /dark mode/i,
};

export type Disagreement = { feature: string; agreePct: number; textOnly: string[]; readerOnly: string[] };

/** Where the reader and a text search part, worst first. A low number is a definition to tighten or a batch to read again. */
export function crossCheck(coding: Coding, textOf: (id: number) => string | null): Disagreement[] {
  return Object.entries(PATTERNS)
    .map(([feature, rx]) => {
      const textOnly: string[] = [];
      const readerOnly: string[] = [];
      let read = 0;
      for (const a of coding.apps) {
        const text = textOf(a.id);
        if (text === null) continue;
        read += 1;
        const [t, r] = [rx.test(text), a.yes.includes(feature)];
        if (t && !r) textOnly.push(a.name);
        if (r && !t) readerOnly.push(a.name);
      }
      const agreePct = read === 0 ? 0 : Math.round((100 * (read - textOnly.length - readerOnly.length)) / read);
      return { feature, agreePct, textOnly, readerOnly };
    })
    .sort((a, b) => a.agreePct - b.agreePct);
}

/** One listing to read. The reader gets `n` and the text, never the ratings or which app matters to us. */
export type ListingToRead = { n: number; id: number; name: string; ratings: number; firstReleased: string; text: string };
export type ReadPack = { toRead: ListingToRead[]; carried: CodedApp[] };

/**
 * Which listings need reading. One whose text has not changed since the last coding keeps
 * its codes with today's ratings, unless the codebook changed, which voids them all.
 */
export function readPack(snap: Snapshot, watched: WatchedApp[], last: Coding | null): ReadPack {
  const before = new Map(last !== null && last.codebook === CODEBOOK_VERSION ? last.apps.map((a) => [a.id, a]) : []);
  const toRead: ListingToRead[] = [];
  const carried: CodedApp[] = [];
  const live = watched
    .filter((w) => w.tracker)
    .map((w) => ({ w, r: snap.apps[w.id] ?? null }))
    .filter((x): x is { w: WatchedApp; r: StoreRecord } => x.r !== null);
  for (const { w, r } of live) {
    const text = listingText(r);
    const old = before.get(w.id);
    if (old !== undefined && old.text === fingerprint(text)) carried.push({ ...old, ratings: r.ratings });
    else toRead.push({ n: toRead.length + 1, id: w.id, name: w.name, ratings: r.ratings, firstReleased: r.firstReleased, text });
  }
  return { toRead, carried };
}

/** Batches small enough for one reader to hold, cut only between listings. */
export function batches(entries: ListingToRead[], maxChars = 60_000): ListingToRead[][] {
  const out: ListingToRead[][] = [];
  let size = 0;
  for (const e of entries) {
    if (out.length === 0 || size + e.text.length > maxChars) {
      out.push([]);
      size = 0;
    }
    out[out.length - 1].push(e);
    size += e.text.length;
  }
  return out;
}

/** What the reader returns: the listing's number and the codes it states. */
export type ReadCode = { n: number; yes: string[] };

/**
 * The reader's codes joined back to the apps, with the carried ones. Throws on a listing
 * it skipped, coded twice or coded with a word outside the book: a dropped listing would
 * read as an app with no features and lower every count.
 */
export function joinCodes(codes: ReadCode[], pack: ReadPack, date: string): Coding {
  const problems: string[] = [];
  const seen = new Map<number, ReadCode>();
  const asked = new Set(pack.toRead.map((e) => e.n));
  for (const c of codes) {
    if (!asked.has(c.n)) problems.push(`listing ${c.n} was not in the pack`);
    if (seen.has(c.n)) problems.push(`listing ${c.n} coded twice`);
    seen.set(c.n, c);
    for (const f of c.yes) if (!(f in CODEBOOK)) problems.push(`listing ${c.n}: "${f}" is not in the codebook`);
  }
  for (const n of asked) if (!seen.has(n)) problems.push(`listing ${n} was not coded`);
  if (problems.length > 0) throw new Error(problems.join('\n'));
  const read = pack.toRead.map(({ n, id, name, ratings, firstReleased, text }) => ({
    id, name, ratings, firstReleased, text: fingerprint(text), yes: [...new Set(seen.get(n)?.yes ?? [])].sort(),
  }));
  const apps = [...pack.carried, ...read].sort((a, b) => a.name.localeCompare(b.name) || a.id - b.id);
  return { date, codebook: CODEBOOK_VERSION, source: `${read.length} listings read; ${pack.carried.length} unchanged since the last coding and carried.`, apps };
}

/** The coding as committed: one app to a line. */
export const codingText = (c: Coding): string =>
  `{\n  "date": ${JSON.stringify(c.date)},\n  "codebook": ${c.codebook},\n  "source": ${JSON.stringify(c.source)},\n  "apps": [\n${c.apps.map((a) => `    ${JSON.stringify(a)}`).join(',\n')}\n  ]\n}\n`;
