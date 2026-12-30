// CUL-3567: a red flag card over a record that was only partly read.
//
// The card's ask belongs to one photo's read, so its tier cannot be raised alone: "call your vet now"
// would land on a photo that did not say it. And joining two finished cards loses whatever each had
// already folded away. So the card remembers the photo READS behind it, each with
// the date of the run that last saw it, and an incomplete read hands the ones it did not
// reach to `detectIncidentRedFlags` beside its own. The engine builds the card, its dates, its clauses
// and its count from them. One thing is louder than a whole read: under a "now", a flagged photo with no
// tier is a call today (`photoCardFrom`). A read is remembered for CARRY_MAX_DAYS from the
// run that saw it, and remembering it again never moves that date.
//
// One call cannot be handed over as a read: an earlier "now" whose date cannot be read, or whose photo
// was reached and no longer says it while other photo rows are missing (another "now" may be among
// them). That one is said as what it is, an earlier read's (`earlierCall`).

import { detectIncidentRedFlags, deriveIncidentFlags, incidentCategory, type DetectionConfig, type DetectionInput, type Finding, type IncidentAnalysisInput } from './detection.ts'
import { storedInstant } from './careState.ts'
import { dayKeyFromIndex, localDayIndex } from '../../../lib/utils.ts'

type Card = Extract<Finding, { type: 'incident_red_flag' }>
type Flag = Card['flags'][number]

/** One photo's read as a card remembers it. Only a read that calls or carries a flag is kept. */
export interface SeenRead {
  id: string | null
  at: string
  call: 'call_now' | 'call_today' | null
  said: string | null
  flags: Flag[]
  /** The run that last saw it. */
  from: string
  /** Taken off a card with no list (saved before there was one, or damaged). It names only its latest
   *  "now", so older ones may stand behind it. */
  offCard?: true
  /** A saved later call today may be dated by when it was said, so `at` may be no photo's own time. */
  maybeSaidAt?: true
}
export interface EarlierCall {
  at?: string
  said?: string
  from: string
}
/** On a card, a read of the card's own run carries no `from`: it is the row's, which the reader fills in. So
 *  two builds of one record write the same card, which is how a dropped build knows its warning stands
 *  (`standsForUnsaved`, index.ts). */
export type PhotoCard = Card & { photoReads?: (Omit<SeenRead, 'from'> & { from?: string })[]; earlierCall?: EarlierCall }

export interface PhotoMemory {
  reads: SeenRead[]
  earlier: EarlierCall | null
  /** Something the card was built from is past its days, so the saved card says too much. */
  expired: boolean
}

/** The fields the detector and this file write. They move together or not at all. */
const PHOTO_FIELDS: readonly string[] = [
  'flags', 'mostRecentFlaggedIso', 'mostRecentFlaggedLocalDay', 'flaggedIncidentCount', 'callOnly', 'tier', 'tierIso', 'tierLocalDay',
  'tierReadIso', 'laterCallTodayIso', 'laterCallTodayLocalDay', 'callTodaySaidIso', 'photoReads', 'earlierCall',
]
const FLAG_ORDER: readonly Flag[] = ['blood', 'foreign_material']
/** More photos than a card needs to say what it says; the loudest and newest are kept. */
const MAX_READS = 40

const real = (iso: unknown): iso is string => Number.isFinite(storedInstant(iso))
const ms = (iso: string): number => Date.parse(iso)
const loudness = (r: Pick<SeenRead, 'call'>): number => (r.call === 'call_now' ? 2 : r.call === 'call_today' ? 1 : 0)
const later = (a: string, b: string): string => (ms(b) > ms(a) ? b : a)

/**
 * What a saved card (already mended) was built from. Where it has no list, or a damaged one, its reads are
 * taken off the card itself. `fromOf` dates a
 * stored run, `recent` is the CARRY_MAX_DAYS test: both are the pipeline's, for every carried card.
 */
export function photoMemoryOf(card: PhotoCard, originIso: string, fromOf: (from: unknown) => string, recent: (iso: string) => boolean): PhotoMemory {
  const listed: unknown = card.photoReads
  const reads: SeenRead[] = []
  let whole = Array.isArray(listed)
  for (const r of Array.isArray(listed) ? listed as Partial<SeenRead>[] : []) {
    const flags = Array.isArray(r?.flags) ? FLAG_ORDER.filter((k) => r.flags?.includes(k)) : []
    const call = r?.call === 'call_now' || r?.call === 'call_today' ? r.call : null
    if (!r || !real(r.at) || (call === null && flags.length === 0)) whole = false
    else reads.push({ id: typeof r.id === 'string' ? r.id : null, at: r.at, call, said: real(r.said) ? r.said : null, flags, from: fromOf(r.from), ...(r.offCard === true ? { offCard: true } : {}), ...(r.maybeSaidAt === true ? { maybeSaidAt: true } : {}) })
  }
  const saved = card.earlierCall as Partial<EarlierCall> | null | undefined
  let earlier: EarlierCall | null = saved && typeof saved === 'object'
    ? { ...(real(saved.at) ? { at: saved.at } : {}), ...(real(saved.said) ? { said: saved.said } : {}), from: fromOf(saved.from) }
    : null
  // A list that does not hold what its own card says is a damaged one too.
  if (reads.length === 0 && earlier === null) whole = false
  if (card.tier === 'call_now' && earlier === null && !reads.some((r) => r.call === 'call_now')) whole = false
  if (!whole) {
    const off = offCard(card, originIso, earlier !== null)
    earlier ??= off.earlier
    reads.push(...off.reads.filter((r) => !reads.some((x) => ms(x.at) === ms(r.at))))
  }
  const kept = reads.filter((r) => recent(r.from))
  const expired = kept.length < reads.length || (earlier !== null && !recent(earlier.from))
  return { reads: kept, earlier: earlier !== null && recent(earlier.from) ? earlier : null, expired }
}

/** The reads a card names, off its own fields. A "now" with no readable date or said-at is kept apart. */
function offCard(card: PhotoCard, from: string, earlierSaved: boolean): { reads: SeenRead[]; earlier: EarlierCall | null } {
  const reads: SeenRead[] = []
  const add = (at: string, over: Partial<SeenRead>) => {
    const same = reads.find((r) => ms(r.at) === ms(at))
    if (same) Object.assign(same, over)
    else reads.push({ id: null, at, call: null, said: null, flags: [], from, offCard: true, ...over })
  }
  const { tierIso, tierReadIso, mostRecentFlaggedIso, laterCallTodayIso, callTodaySaidIso } = card
  let earlier: EarlierCall | null = null
  if (card.tier === 'call_now' && !earlierSaved) {
    if (real(tierIso) && real(tierReadIso)) add(tierIso, { call: 'call_now', said: tierReadIso })
    else earlier = { ...(real(tierIso) ? { at: tierIso } : {}), ...(real(tierReadIso) ? { said: tierReadIso } : {}), from }
  }
  const flagged = real(mostRecentFlaggedIso) ? mostRecentFlaggedIso : real(tierIso) ? tierIso : from
  if (card.tier === 'call_today') add(real(tierIso) ? tierIso : flagged, { call: 'call_today', said: real(tierReadIso) ? tierReadIso : null })
  if (card.flags.length > 0) add(flagged, { flags: card.flags })
  if (real(laterCallTodayIso)) add(laterCallTodayIso, { ...(laterCallTodayIso === callTodaySaidIso ? { maybeSaidAt: true } : {}), call: 'call_today', said: real(callTodaySaidIso) ? later(laterCallTodayIso, callTodaySaidIso) : laterCallTodayIso })
  else if (card.tier === 'call_now' && real(callTodaySaidIso) && real(tierReadIso) && ms(callTodaySaidIso) > ms(tierReadIso)) add(callTodaySaidIso, { call: 'call_today', said: callTodaySaidIso, maybeSaidAt: true })
  return { reads, earlier }
}

/** This run's reads of the family. `whole`: every photo row loaded. `settled`: and no entry is waiting on
 *  the phone, so a photo that is not among them is gone. */
export interface PhotoRun {
  photos: readonly IncidentAnalysisInput[]
  whole: boolean
  settled: boolean
  input: DetectionInput
  config: DetectionConfig
}

const asInput = (r: SeenRead, family: Card['incidentType']): IncidentAnalysisInput => {
  const blood = r.flags.includes('blood')
  return {
    eventId: r.id ?? `seen:${r.at}`,
    incidentType: family === 'vomit' ? 'vomit' : 'diarrhea',
    occurredAt: r.at,
    bloodPresent: family === 'vomit' && blood ? 'fresh_red' : null,
    stoolBloodPresent: family === 'stool' && blood ? 'yes' : null,
    foreignMaterialPresent: r.flags.includes('foreign_material') ? 'yes' : null,
    call: r.call,
    writtenAt: r.said,
    callSaidAt: r.said ?? r.at,
  }
}

const loudestFirst = <T extends Pick<SeenRead, 'call' | 'at'>>(reads: readonly T[]): T[] =>
  [...reads].sort((a, b) => loudness(b) - loudness(a) || ms(b.at) - ms(a.at)).slice(0, MAX_READS)

/** This run's reads that call or carry a flag, as its card remembers them. */
function readsOf(photos: readonly IncidentAnalysisInput[], windowMs: number, nowIso: string): Omit<SeenRead, 'from'>[] {
  return photos.filter((a) => ms(nowIso) - ms(a.occurredAt) <= windowMs).flatMap((a) => {
    const flags = deriveIncidentFlags(a)
    const call = a.call === 'call_now' || a.call === 'call_today' ? a.call : null
    const said = real(a.callSaidAt) ? a.callSaidAt : real(a.writtenAt) ? a.writtenAt : null
    return call === null && flags.length === 0 ? [] : [{ id: a.eventId, at: a.occurredAt, call, said, flags }]
  })
}

/** A whole read's card, unchanged but for the list of its reads, so the next part read can tell which
 *  of them it reached. Nothing on the card is decided by the list. */
export function withPhotoReads(card: PhotoCard, run: PhotoRun): PhotoCard {
  const photos = run.photos.filter((a) => incidentCategory(a.incidentType) === card.incidentType)
  return { ...card, photoReads: loudestFirst(readsOf(photos, run.config.incidentRedFlag.windowDays * 86_400_000, run.input.now)) }
}

/**
 * The family's card from this run's reads and the remembered ones it did not reach, or null when
 * neither says anything. `base` is the card whose other fields stand. A reached photo speaks for
 * itself, so a call or a flag the owner took off it does not return. One that is not there at all was
 * deleted when the photos are settled; otherwise it may be unread, so it stays for its days.
 */
export function photoCardFrom(base: PhotoCard, memories: readonly PhotoMemory[], run: PhotoRun): PhotoCard | null {
  const family = base.incidentType
  const nowIso = run.input.now
  const windowMs = run.config.incidentRedFlag.windowDays * 86_400_000
  const photos = run.photos.filter((a) => incidentCategory(a.incidentType) === family)
  const inWindow = photos.filter((a) => ms(nowIso) - ms(a.occurredAt) <= windowMs)
  // A photo too old for the detector that still says the same has aged, not been answered: its call was
  // made to the owner inside its days, so it stays remembered for the rest of them.
  const saidAt = (a: IncidentAnalysisInput, iso: string) => [a.callSaidAt, a.writtenAt].some((x) => real(x) && ms(x) === ms(iso))
  const reached = (r: Pick<SeenRead, 'id' | 'at' | 'call' | 'maybeSaidAt'>) => photos.filter((a) =>
    (r.id !== null ? a.eventId === r.id : ms(a.occurredAt) === ms(r.at) || (r.maybeSaidAt === true && saidAt(a, r.at))) &&
    (inWindow.includes(a) || (r.call === null ? deriveIncidentFlags(a).length === 0 : a.call !== r.call)))

  const missed: SeenRead[] = []
  const earlier: EarlierCall[] = []
  for (const m of memories) {
    for (const r of m.reads) {
      const again = reached(r)
      if (again.length > 0) {
        if (r.call === 'call_now' && r.offCard && !run.whole && again.every((a) => a.call !== 'call_now')) earlier.push({ at: r.at, ...(r.said ? { said: r.said } : {}), from: r.from })
        continue
      }
      if (run.settled && r.id !== null && !photos.some((a) => a.eventId === r.id)) continue
      const twin = missed.findIndex((x) => (x.id !== null && r.id !== null ? x.id === r.id : ms(x.at) === ms(r.at)))
      if (twin === -1) missed.push(r)
      else if (ms(r.from) > ms(missed[twin].from) || (ms(r.from) === ms(missed[twin].from) && loudness(r) > loudness(missed[twin]))) missed[twin] = r
    }
    if (m.earlier === null) continue
    const again = m.earlier.at === undefined ? [] : reached({ id: null, at: m.earlier.at, call: 'call_now' })
    if (!(again.length > 0 && (run.whole || again.some((a) => a.call === 'call_now')))) earlier.push(m.earlier)
  }

  const mine = readsOf(photos, windowMs, nowIso)
  const photoReads = loudestFirst([...mine, ...missed])
  if (photoReads.length === 0 && earlier.length === 0) return null

  // Under a "now", a flagged photo with no tier of its own is a call today, which is what its card asked
  // for (`incidentRedFlagAsk`) and what its record says: the phone ranks a day-old "now" under that ask,
  // so on its own the "now" would ask for less than the card before it.
  const saysNow = earlier.length > 0 || photoReads.some((r) => r.call === 'call_now')
  const asToday = (a: IncidentAnalysisInput): IncidentAnalysisInput =>
    saysNow && !a.call && deriveIncidentFlags(a).length > 0 ? { ...a, call: 'call_today', writtenAt: null, callSaidAt: a.occurredAt } : a
  const rows = [...inWindow, ...missed.map((r) => asInput(r, family))].map(asToday)
  // A remembered read is dropped by its run's date, not by the photo's age, as every carried card is.
  const wide = { ...run.config, incidentRedFlag: { ...run.config.incidentRedFlag, windowDays: run.config.incidentRedFlag.windowDays * 3 } }
  const build = (from: IncidentAnalysisInput[]): Card | null => detectIncidentRedFlags({ ...run.input, incidentAnalyses: from }, wide).find((c) => c.incidentType === family) ?? null
  let built = build(rows)
  // One call read with no stamp turns the engine to event order for them all, which would unsay a later
  // call the last card said. Its write stands in for the stamp then, only to add that clause.
  if (built?.tier === 'call_now' && built.laterCallTodayIso === undefined && missed.length > 0) {
    const { laterCallTodayIso, laterCallTodayLocalDay } = build(rows.map((a) => (a.call && !real(a.callSaidAt) && real(a.writtenAt) ? { ...a, callSaidAt: a.writtenAt } : a))) ?? {}
    if (laterCallTodayIso !== undefined) built = { ...built, laterCallTodayIso, laterCallTodayLocalDay }
  }
  // A call that may be no photo's own time says its clause and is not counted as one more photo.
  const uncounted = built?.callOnly ? missed.filter((r) => r.maybeSaidAt).length : 0
  const rest = Object.fromEntries(Object.entries(base).filter(([k]) => !PHOTO_FIELDS.includes(k)))
  const card = (from: Card | null, over: object): PhotoCard => {
    const photo = Object.fromEntries(Object.entries({ ...from, ...over }).filter(([k, v]) => PHOTO_FIELDS.includes(k) && v !== undefined))
    if (uncounted > 0) photo.flaggedIncidentCount = Math.max(1, Number(photo.flaggedIncidentCount) - uncounted)
    return { ...rest, ...photo, photoReads } as unknown as PhotoCard
  }

  // The earlier "now" said last. One with no said-at is never dated by the phone, so it is the latest.
  const saidMs = (iso: string | undefined) => (iso === undefined ? Infinity : ms(iso))
  const call = [...earlier].sort((a, b) => saidMs(b.said) - saidMs(a.said) || ms(b.from) - ms(a.from))[0]
  if (call === undefined || (built?.tier === 'call_now' && saidMs(built.tierReadIso) >= saidMs(call.said))) return built === null ? null : card(built, {})

  // Its later call today, by the engine's rule: after the "now" by the event, or said after it.
  const eventMs = ms(call.at ?? call.said ?? call.from)
  const calledMs = ms(call.said ?? call.at ?? call.from)
  const today = rows.flatMap((a) => {
    if (a.call !== 'call_today') return []
    const said = real(a.callSaidAt) ? later(a.occurredAt, a.callSaidAt) : a.occurredAt
    return ms(a.occurredAt) > eventMs ? [{ iso: a.occurredAt, said }] : ms(said) > calledMs ? [{ iso: said, said }] : []
  })
  const latest = today.map((t) => t.iso).reduce<string | undefined>((a, b) => (a === undefined ? b : later(a, b)), undefined)
  const said = [built?.callTodaySaidIso, built?.tier === 'call_today' ? built.tierReadIso : undefined, ...today.map((t) => t.said)].filter(real).reduce<string | undefined>((a, b) => (a === undefined ? b : later(a, b)), undefined)
  const dayOf = (iso: string | undefined) => {
    if (iso === undefined || run.input.timezone === undefined) return undefined
    return dayKeyFromIndex(localDayIndex(ms(iso), run.input.timezone))
  }
  const flagged = built !== null && built.flags.length > 0
  return card(built, {
    ...(flagged ? {} : { flags: [], callOnly: true, mostRecentFlaggedIso: call.at ?? call.from, mostRecentFlaggedLocalDay: dayOf(call.at ?? call.from), flaggedIncidentCount: built?.flaggedIncidentCount ?? 1 }),
    tier: 'call_now',
    tierIso: call.at,
    tierLocalDay: dayOf(call.at),
    tierReadIso: call.said,
    laterCallTodayIso: latest,
    laterCallTodayLocalDay: dayOf(latest),
    callTodaySaidIso: said,
    earlierCall: call,
  })
}

/** What a card remembers, which its row keeps BESIDE it. Every reader of a saved card hands the card on
 *  (Ask relays it whole to the model), and none of this is said by the card: not a list of photos, nor a
 *  softer card under a louder one. */
const MEMORY_KEYS = ['photoReads', 'earlierCall', 'ownCard'] as const
type Kept = Partial<Record<(typeof MEMORY_KEYS)[number], unknown>>

export function memoryApart<E extends { finding: unknown }>(entry: E): E & { memory?: Kept } {
  const finding = { ...(entry.finding as Record<string, unknown>) }
  const memory: Kept = {}
  for (const k of MEMORY_KEYS) {
    if (finding[k] !== undefined) memory[k] = finding[k]
    delete finding[k]
  }
  return Object.keys(memory).length === 0 ? entry : { ...entry, finding, memory }
}

/** A saved entry's card with its own memory back on it, and none the card itself was given. */
export function withMemory(finding: Record<string, unknown>, memory: unknown): Record<string, unknown> {
  const kept = (memory && typeof memory === 'object' ? memory : {}) as Kept
  const card = { ...finding }
  for (const k of MEMORY_KEYS) {
    delete card[k]
    if (kept[k] !== undefined) card[k] = kept[k]
  }
  return card
}

/** The last run that saw anything a remembered card is built from: the date it is carried under. */
export function lastSeen(m: PhotoMemory): string {
  return [...m.reads.map((r) => r.from), ...(m.earlier ? [m.earlier.from] : [])].reduce(later)
}
