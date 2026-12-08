# Nyx Vet Visits — The Appointment Companion — Requirements (CUL-878)

**Version:** 1.9 — **BUILD-READY** (the visit summary's one excused reader, AC 10 and G6, ruling O2 on CUL-3024, 2026-12-08; row 13's amendment to CV-13.2 and the new CV-13.4, CUL-2825, PM go 2026-12-02; correct the visit, §4.5 and §8.1, CUL-2820, PM rulings 2026-11-29; after the visit amended, §4.4, CUL-2756, PM rulings 2026-11-14; VV-5's rulings and build calls inline under ⚠ markers, 2026-09-11; Get ready's trial row grown into the recheck, TS-8, 2026-09-27; G6 amended for Design v2's one count, CUL-1570, PM-approved 2026-10-04; G6 and §4.1 record the GA'd read path, CUL-1071, PM-approved 2026-10-05) | **Date:** 2026-12-08 | **Status:** G1–G7 ruled by the PM (2026-09-10, the round-1 reactions) and the nine isolated persona interviews returned **2 BUILD · 7 BUILD WITH CONDITIONS · 0 DON'T BUILD**; every condition is folded in below as a rule or as an on-the-fly decision named on the issue that meets it. Ships **dark behind the `vet_visits` rollout flag** and retires it on a PM GA call. Mock round 2 (`docs/culprit-vet-visits-mockups.html`, one URL for every round) is the design authority; the evidence is `docs/research/2026-09-vet-visit-companion-evidence.md` 🧊; the build track is the Linear project **Vet visits — the appointment companion** (run order in §8 and on the project).

**Read with:** `docs/nyx-vet-report-requirements.md` §6 (the scope cascade keys off visits), `docs/nyx-vet-files-requirements.md` (D7, the VF substrate this reuses), `docs/nyx-ask-requirements.md` §3.3 (the rundown this promotes), `docs/nyx-beta-features-requirements.md` (the two-gate toggle this mirrors), `docs/nyx-notification-foundation-requirements.md` + CUL-253 (the reminder this unblocks), `docs/nyx-medication-logging-requirements.md` + `docs/nyx-diet-trial-requirements.md` (the flows the plan rows open), `docs/nyx-design-principles-v1_0.md` §3 + § Navigation.

---

## 0. Decision record

### 0.1 The rulings (PM, 2026-09-10 — reactions to round 1)

| # | Decision | Ruling |
|---|---|---|
| **G0** | **Feature toggle** | **Build behind a rollout flag; retire it at GA.** The `vet_visits` allowlist flag mirrors `daily_look` exactly (§5.5): a seed migration, a client key, a beta-shelf row, consumers behind `useAllowlistFlag && useBetaOptIn`. Flag-off is byte-identical to today. GA = a PM call, then a removal PR. |
| **G1** | What v1 is | **(a) The lifecycle, typed.** No microphone, no model call. |
| **G2** | Placement | **A1 + A2.** The Pet-tab "Vet visits" card is the home; the Home strip is the moment. No fifth tab. *"It's now weird to have Files as well as Visits"* — tabled by the PM (§10). |
| **G3** | The upcoming appointment's home | **A new `vet_appointments` table** (§5.1). |
| **G4** | Notes shape | **Structured plain text.** "Bolding is probably not happening if we're jotting notes in the room." |
| **G5** | When recording ships | **v1.x, after the App Store submission, behind the consent contract (§6).** "Good for v1.x; deep dive later." |
| **G6** | AI over the visit | **Deterministic first.** "Worth raising" quotes what the record already says; the summary and phrased questions are v2 behind a D2-class ruling **(⚠ 2026-12-08, ruling O2 on CUL-3024: never read by a model, except on the owner's tap, by the visit summary; `docs/nyx-visit-summary-requirements.md`)**; **live suggestions punted** ("makes a lot of sense to me"). **⚠ Amended 2026-10-04 (CUL-1570, GC-4 PR 3):** under Design v2 a Signal row quotes the sentence the finding's own **Signal screen** states, which for a counted finding (chronicity, worsening, reflection) is composed from the screen's bars (CUL-1568), so the number on this page equals Home's row and the screen's. Still quoted, never recounted on this page. See the B1 note in §4.1. **⚠ GA (2026-10-05, CUL-1071):** Design v2 is every account, so there is no redesign-off path: *Worth raising* (GC-4) quotes each counted finding's sentence **as its Signal screen states it**, read through the screen's own loader (`readScreenSentences`, `lib/getReadySignal.ts`, called from `app/rundown.tsx`), and falls back to the **cached sentence** when that read stalls past its bound or throws. |
| **G7** | Priority | **Greenlit as its own project**, after the submission cut and beside — never inside — Noticed. The PM's own visit is the dogfood pull; VV-5 is the cheap piece that can ride first once VV-1 and VV-2 land (§8). |
| **R-window** | The Home strip's window | "Fine anywhere between 3 and 7 days." **Five**, a constant, tunable at build (VV-5). |
| **R-share** | "Share the rundown" on Get ready | The PM doubted the rundown should go to the vet; all nine lenses agreed independently. **One primary, *Send the vet report*; the shipped text share (CUL-206) moves under ⋯ as *Copy as text*, addressed to no one** — Jordan and Sam both named the household as its reader. |
| **R-C1** | "Draft open-ended notes; jot down questions ahead of time — am I thinking about that right?" | Yes: questions are jotted **before** (Get ready, or one tap from the Home strip), notes are typed **during or after**, and the questions ride into the visit as ticks. A clarification, not a change. |
| **R-photo** | "Should the photo go in Files or live in this record?" | **Both, because it is one row:** Vet Files holds it, linked to the visit, filed under the visit's pet; the visit shows it under Paperwork. Never a second store. |
| **R-D1** | "If we have a medication logged, how do we start that med?" | **The row reads the record before it asks** (§4.1 D1): an existing course renders as a confirmation (*Keep · Changed · Stopped*); *Add* appears only for a course the record lacks and opens the real medication setup with the visit as its origin; *Later* keeps the visit saved with the row open. |
| **R-E** | E1 next/past, E2 empty + historic visits, plain text | Ruled as drawn. |

### 0.2 The team's verdict (nine isolated interviews, 2026-09-10)

**Jordan BUILD · Dr. Chen BUILD · Designer, Sam, Dir. of Engineering, Data Scientist, QA, Trust & Safety, Product Owner BUILD WITH CONDITIONS · none DON'T BUILD.** The conditions converged, and each is now a rule or a named decision:

| Condition | Named by | Where it landed |
|---|---|---|
| A safety or intake card leads; the appointment strip sits under the Signal in the trial strip's register; the visit never rewrites or re-dates a Signal string. | Designer, Sam, Dr. Chen | §4.1 A2 (a rule) + AC 3 |
| The strip asks once after the day passes, then leaves — never furniture for a month. | Designer | §4.1 A2b |
| "Worth raising" quotes the Signal's phrased sentence, never re-derives a count; caps at four; renders nothing when the record is quiet; never a preference word about a decline. | Data Scientist, Jordan, Sam, Dr. Chen | §4.1 B1 + AC 5 |
| A visit is a provenance anchor, never a source of numbers; the set of files that may read the visit tables is pinned by a guard. | Dr. Chen, Data Scientist | §5.6 (`guards/visitReaders.test.ts`) + AC 10 |
| Every row the after-visit screen creates is a local `synced = 0` write — and today the medication write is **remote-first** (`components/profile/AddMedicationModal.tsx:284`), so a local-first `startRegimen()` is a prerequisite PR. | Dir. of Engineering, QA | §5.4 + VV-3 |
| Same-pet triggers on `medications.vet_visit_id` and `diet_trials.vet_visit_id` (the 045 bare-FK class). | Data Scientist | §5.1 |
| The C1 draft needs a home before the visit row exists. | Data Scientist | §5.1 `vet_appointments.notes_draft` |
| A visit delete is invisible to the deployed report until CUL-19 runs; ship the column, hold the control. | Dir. of Engineering, QA, Product Owner | §4.1 D3 + VV-6's on-the-fly decision |
| The report's window anchors **strictly before today**, so a same-day report does not yet start from the visit; the saved moment must not say "from today". | QA | §4.1 D2 + AC 9 |
| The after-visit screen writes `pet_id` from the appointment, never from `activePet` (the shipped screen does the latter at `app/vet-visit.tsx:117`). | Data Scientist, QA | §4.1 D1 + AC 11 |
| Flag-off is byte-identical, proven by a snapshot that toggles the flag. | QA | AC 0 |
| The submission binary declares no microphone; VV-7 never merges before the submission build is cut — a toggle hides a screen, not a purpose string. | Trust & Safety | §6.1 + §8 |
| A written ruling on why typed notes soft-delete while a v1.x transcript hard-deletes. | Trust & Safety | §6.2 |
| The board tells the truth: own project, milestones, dependencies, related issues linked and left open. | Product Owner | §8 + the Linear project |
| Booking offers "Also for {other pet}" in multi-pet accounts; the diet row offers "add the food to the library" beside "start a trial"; the med row and the trial row carry *Stopped* / *Ended · Switched*. | Sam, Dr. Chen | §4.1 D1, E3 |

### 0.3 Decisions left to the issue (the PM's ask: decide on the fly while building)
Each build issue carries a **Decide on the fly** section with the team's default. They are listed in §8 per PR so nothing is decided silently and nothing blocks a start.

---

### 0.4 Correct the visit (CUL-2820; PM rulings 2026-11-29, typed "Go with your recommendations on D1 to D6", "Go 13" and "Go with your recommendations on O1 to O3")

| # | Decision | Ruling |
|---|---|---|
| **D1** | What leads the Visited face | Notes capped at four lines, then the plan (round 6's order). |
| **D2** | How a visit is corrected | Each section where it sits, in its own sheet. No Edit mode. |
| **D3** | What a saved visit may claim | Only a course or trial that began on or after the visit's day and is tied to no other visit. Unseats §4.4 R3 as a link rule. |
| **D4** | The safety net on a cancelled booking | No confirm: *Undo* at the moment plus a *Didn't happen* list. Home's *It didn't* unchanged. Keeps C-21. |
| **D5** | What may change pets | Bookings only. A visit under the wrong pet is deleted and logged again. |
| **D6** | The booking behind a deleted visit | It returns to *Waiting on you*, with its questions. |
| **Size** | The project against its forecast of 9 | 13 rows: a schema row lets a visit with no booking hold questions (§4.5, §8.1). |
| **O1** | D3's window (after the critique) | An untied item may also attach to a visit it was running on; bounded at the pet's next live visit. *Take off* always offers *Undo*. |
| **O2** | In-room photos on a deleted visit | They go with the visit; the confirm names how many. No schema change. |
| **O3** | A deleted booked visit's notes | They go back to the booking's `notes_draft`. |
| **Hybrid** | (2026-11-19) | Round 6's one page replaces the separate screens; the write paths ship with it. §4.4 R4 retires. |

## 1. The jobs (PM-defined, 2026-09-09)

The PM's framing: *get a pet owner positioned to leverage their data during a vet visit, and during a visit take the input of what we know in the moment and make suggestions.* Three moments:

1. **Before** — know when it is, bring the record (the report), know what to say (the rundown), know what to ask.
2. **During** — capture what the vet said without losing the room to the phone.
3. **After** — the plan: what changed (a med, a diet, a recheck), where the paperwork went, what the next visit needs to know.

**Why this matters more to Culprit than to a generic pet app:** the visit is the *origin event of the wedge*. "Sent home with a diet trial or a symptom-monitoring directive" happens in that room, and today the directive enters the app only if the owner separately finds medication setup and trial setup. The after-visit capture is where the directive enters the record, as confirmations of things the vet just said.

**The user moment (v1):** Jordan is in the parking lot after a 15-minute recheck. The app already knows it was Tuesday at Riverside with Dr. Chen. Jordan types two sentences, taps *Keep* on the probiotic, *Oct 28* on the next-visit row, photographs the discharge sheet, and is done before the car warms up. Five days before Oct 28 the Home strip says *Vet visit on Tuesday*, and Get ready is one tap.

---

## 2. What exists today (code audit, verified at file:line 2026-09-09/10)

| Piece | Where | State |
|---|---|---|
| `vet_visits` table | `supabase/migrations/001_schema.sql:165` — `visited_at DATE NOT NULL`, `clinic_name`, `vet_name`, `reason`, `notes`, `next_visit_at DATE`, `updated_at` trigger | Live; synced both ways (`lib/sync.ts:1170/1184` push — **the push enumerates columns**, so a new column must join it (the events precedent at 1059); `:2259/2275` hydrate); local mirror `lib/localSchema.ts:130`; in the wipe set. No `deleted_at` — **no delete path exists for a visit.** |
| `vet_visit_attachments` | migration 003 + hardening 043 | Legacy per-visit photo attach. Superseded by Vet Files; gains no new writer. |
| The capture screen | `app/vet-visit.tsx` — photo step → details (date · clinic · vet · reason · notes `maxLength={600}` at :332 · next visit) → "Vet visit logged"; presented as a **modal** route (`app/_layout.tsx:294`) | **Write-only: rendered nowhere.** Writes `pet_id` from `activePet` at save time (`:117`) and names it (`:179`) — the CUL-574 shape the replacement must not inherit. Sole door: Ask → rundown → the "No prior visit logged" tile (`lib/rundown.ts:57, 873`; `app/rundown.tsx:67`). |
| The rundown | `lib/rundown.ts`, `app/rundown.tsx`, `components/ask/RundownTileRow.tsx` (Ask A6) | Shipped, deterministic, offline, capped-safe. **`readLastVisitDate` takes `MAX(visited_at)` with no upper bound** (`:642–649`). Share = plain text via the OS sheet (CUL-206). Entry: two accent chips in `app/ask.tsx:289, 387`. |
| The report's window | `supabase/functions/generate-report/report.ts:711–716` | Rung 1 = the most recent visit **strictly before today** — a future-dated row is ignored, and **a visit logged today anchors the window from tomorrow**. The row pull (`index.ts:809`) reads every row unfiltered; its redeploy is held (**CUL-19**, v13 live). |
| Vet Files | B-478 VF-0→VF-6 (July); `vet_documents.vet_visit_id` optional link; the picker lists every visit row unbounded (`lib/vetDocumentDetail.ts:189–192`) | Shipped. D7: a document never mints or re-dates a visit. |
| Medication setup | **`components/profile/AddMedicationModal.tsx` — an RN `Modal` hosted by the Pet tab (`app/(tabs)/profile.tsx:1581`)**, writing `supabase.from('medications').insert` **remote-first** (`:284`; "Could not save" at `:298`) although a `medications` push queue exists (`lib/sync.ts:1768`). `app/medication-capture.tsx` writes a catalog row + first dose; `app/medication/[id].tsx` edits the catalog. There is **no regimen route**. | The premise "opens the medication setup flow" was wrong in two ways: it is a modal, and it is remote-first. Both are VV-3/VV-4's work. |
| Diet-trial setup | `startDietTrial` (`lib/dietTrialSetup.ts:932`, local-first by design, `:16–22`), `StartTrialInput` (`:286`), the INSERT in one transaction (`:939–953`), `getActiveTrialForPet` (`:593`); `components/…/StartTrialModal.tsx` whose `onStarted` is `() => void` and discards the id (`:77, :343`); "Snap a new food" routes out to `/food-capture`. | Local-first already; needs `vetVisitId` threaded and the id returned. |
| Home order | `app/(tabs)/index.tsx:182–200`: `SignalZone` → `TrialStrip` ("a trial is context, not an insight") → `MedStrip`s → `TodayZone` → `TrendZone` | The context strips sit **under** the Signal. The appointment strip joins them. |
| The toggle primitive | `lib/appConfig.ts:85–111` (`ALLOWLIST_FLAG_KEYS`, `ALLOWLIST_FLAGS_UNSET`, `resolveAllowlistFlag`), `lib/betaFeatures.ts:124–146` (the registry, `serverCost`), `app/settings/beta.tsx:74, 86–87` (the glyph case; `useAllowlistFlag && useBetaOptIn`), migration `063_daily_look_config.sql:88–91` (the seed) | The daily look's N-0 is the template, verbatim. |
| Local-first plumbing | `LOCAL_WIPE_TABLES` in **`lib/hydration.ts:241`** (children first); the hydration order in **`lib/sync.ts:2785–2838`** (`hydrateFromCloud`, parents first, `vet_visits` at ~2811); `delete-account` cascades from `auth.users`/`pets` with no enumeration (`index.ts:6–7`) | Two lists, two directions. |
| Reminders | CUL-253 (B-662) | Data-gapped on an upcoming-visit fact; `vet_appointments` is that fact. |
| Related | CUL-397 (talking points on the report send), CUL-435 (D8-gated extraction), CUL-467 (Vet Files entry depth), CUL-206 / CUL-216 (rundown follow-ups: the share's label; "new foods since last visit" keys off the first-ever feed) | Linked "relates to"; none absorbed. |

**Consequences the design carries:** a logged visit is clinically load-bearing (it moves the report window — from tomorrow); the reader set that assumes "a `vet_visits` row is a visit that happened" is why the upcoming appointment gets its own table; and the medication write must go local-first before a plan row may open it.

---

## 3. Evidence base — conclusions (the full brief is `docs/research/2026-09-vet-visit-companion-evidence.md`)

_Three isolated research agents ran in parallel on 2026-09-09 (competitive · legal/T&S · technical); only the conclusions are restated here. Competitor facts are re-verified at use._

### 3.1 Competitive
- **The parts are commodities; the loop is whitespace.** Recording and transcription are OS-level on iPhone; clinic-side AI scribes already record a rising share of exam rooms and emit client summaries. No product, owner-side or human-side, combines **prep before → capture during → the visit landing in the owner's own longitudinal record after**. `[E]`
- **One owner-side app already records visits — Pawtient AI** (Dec 2025, one App Store rating): "first to record your vet visit" is a claim to retire. **Fi Intelligence** owns the phrase "vet visit companion" without recording anything. `[E]`
- **Nobody generates questions from the pet's own record, and nobody does anything live in the room** — the empty shelf "Worth raising" stands on. `[E]`
- **Don't sell the transcript** (Abridge's patient app died to clinician-side distribution); sell the record the visit lands in. 40–80 % of medical information is forgotten immediately; 72 % of patients listen to a recording; over half share it with a care partner. `[E]`
- **Consent is a design norm before it is a law**: every scribe vendor, AAHA, Medcorder and Apple converge on *ask first*. Two positioning claims: *prepared before, captured during, in your record after — at any clinic* and *bring the clinic's summary in, too*. `[E]`

### 3.2 Legal / Trust & Safety (diligence, not legal advice)
- The owner is the recorder; eleven states need every participant's consent or knowledge for an in-person recording (CA, FL, IL, MD, MA, MI, MT, NH, OR, PA, WA; DE treated the same); Nebraska and 38 others are one-party. `[E]`
- *In re Otter.AI* (N.D. Cal., 2026-08-13) draws the app-maker line: a vendor that transcribes and hands the transcript back is a tool; one that retains and trains is a party. Never hold raw audio server-side, never train, no independent use. `[E]`
- Apple 2.5.14 (consent + visible/audible indication), 5.1.2(i) (an in-app permission before personal data goes to third-party AI, 2025-11-13) and **5.1.1(ix)** (sensitive information → a legal entity, not an individual) make the LLC already on the attorney brief a prerequisite of the microphone release. On-device transcription keeps the App Privacy label's Audio Data at *No*. `[E]`
- The waiting room is off limits (non-participant interception has no exception anywhere); no speaker identification (BIPA / CUBI / RCW; three live suits); live suggestions are the highest-risk item (real-time streaming of third parties' speech). `[E]`
- The lane's recommendation is G5; it added the audible start announcement (§9 conflict 3) and foreground-only capture.

### 3.3 Technical feasibility
- **The Claude API accepts no audio**; server transcription is a second vendor and a second processor. On-device transcription is the single-vendor, privacy-clean path. `[E]`
- iOS 26's SpeechAnalyzer is the one on-device engine that handles a 30-minute consult (~2 % / ~5 % WER vs ~9 % / ~16 % legacy), reachable from Expo managed through a thin local Swift module; older iOS is undocumented past a minute; Android is weak. `expo-audio` background recording is eight months old with a predecessor's history of lock-screen and phone-call failures → spike first. `[E]`
- Rich text is not worth v1 (ruled). A post-visit summary ≈ $0.015–0.045 per visit; live suggestions ≈ $0.08–0.29. `[E]/[A]`
- Six spikes with pass criteria precede VV-7 (evidence brief §3.5).

---

## 4. The proposal

### 4.1 v1.0 — the lifecycle, typed (mock round 2, §A–§E)

**The toggle (G0).** Every surface below renders only when `useAllowlistFlag('vet_visits') && useBetaOptIn('vet_visits')`; flag-off the tree is byte-identical to today — `app/vet-visit.tsx`, Ask's `log-visit` tile, the Pet tab's vet section and Home unchanged (AC 0). GA is a PM call (flip `enabled: true`, then a removal PR that deletes `app/vet-visit.tsx`).

**The home (Pet tab, mock A1).** A "Vet visits" card between Vet report and Vet Files: the next appointment leads, the last visit's plan sits under it in one line, "Open visits" is the door. At zero visits the card renders E2's two doors in place of the appointment and the plan line (Principle 5). The list (E1): *Next* then *Past*, newest first; each past row carries the plan it left behind as tags **derived from linked records, never typed**. The empty state (E2) is the primary screen for most owners.

**Booking (mock E3).** "Add" asks one thing first — *already happened, or booked?* A booked visit takes a date (required), an optional time, clinic/vet prefilled from the last visit, a reason. **"Also for {other pet}"** renders only in a multi-pet account and books a second appointment row under the other pet (the Vet Files D13 duplicate-on-add shape); each pet's Home shows its own. The last visit's `next_visit_at`, when present, seeds the sheet. No reminder is scheduled here (CUL-253's, unblocked).

**The moment (Home, mock A2).** Inside the window — **five days** before through the day of — the appointment strip renders **under the Signal, in the trial strip's register** (`index.tsx:182–200`): a context strip, never an insight. **Rule:** a live safety or intake card always renders above it, its own ask intact; no Signal string is changed, dated or re-phrased because an appointment exists; the strip never gains urgency styling. Two doors: **Get ready** and **Add a question**. The report send lives inside Get ready.

> **⚠ RULED 2026-09-11 (CUL-903, VV-5 build).** *Add a question* is a **DOOR into Get ready**, not a sheet on Home. The register rule (`docs/nyx-med-strip-requirements.md` §0.1) bounds what Home may write, and D1's second clause forbids a control that opens a FORM there. Two halves, ruled separately: ***It didn't*** writes `cancelled_at` **from the strip** — a third Home write class, PM-approved as a Tier-2 amendment because it passes D1's own test (the app is describing the row on screen as it asks about it, and the control opens nothing); ***Add a question*** navigates, because typing is a form. **Home gains a confirmation and still carries no form.** The questions still save to `vet_appointments.questions` — from Get ready, which is where mock B1 already draws them. Enforced by `guards/homeWrites.test.ts`, which red on the first companion node mounted on Home and is what sent this to the PM before the strip was built.

**After the day (mock A2b).** If the appointment's day passes with no visit logged, the strip asks **once**: *Did Tuesday's visit happen?* — *Yes — how did it go?* opens D1 prefilled; *It didn't* cancels the appointment (`cancelled_at`). Either way the strip leaves Home. Never a second ask.

**Before — "Get ready" (mock B1).** The shipped rundown by a job title, reached from the strip, the Pet-tab card, the list and Ask (`/rundown` gains an `appointmentId` param; Ask keeps its chips). Three blocks and one primary:
- **The rundown**, the shipped screen verbatim (AC 4).
- **Worth raising** — deterministic, **one source per row, quoted never re-derived**: the leading Signal findings render their own phrased, count-anchored sentence from the cached payload (the Change Contract; never a new count with a new window — CUL-746) **⚠ (G6 amendment, CUL-1570): under Design v2, the Signal screen's own sentence where that screen composed one from the same cached finding, read through the screen's loader (`lib/getReadySignal.ts`); anywhere the screen kept the engine's words (the escalate-only gate, a masking span, a floor read), or its read failed, or the cache regenerated between the two reads, the cached sentence. With the redesign off, the cached sentence and no screen read;** **⚠ GA (2026-10-05, CUL-1071): the redesign-off branch is gone; this is the one path.** `app/rundown.tsx` calls `readScreenSentences(petId, findings, nowMs)` for the counted findings only (`isCountedFinding`), bounded by `answeredWithin(…, SIGNAL_CACHE_WAIT_MS)` (4s). Each counted finding quotes the screen's composed sentence when the screen read is `ready`, composed one, and is about the same finding (`screenSentenceKey`); otherwise the row quotes the cached sentence (`buildWorthRaising` in `lib/getReady.ts`: the screen's sentence `?? f.text`). A stall past the bound or a throw returns no screen sentences at all, so every row quotes its cached sentence and the page still renders; a not-ready screen logs why. A non-counted finding never takes the screen read. the active trial's day-of and coverage from `TrialFacts`; a course with no end recorded in the H1 register; the weight gap when no weigh-in is recent. **Capped at four; the section is absent when the record is quiet** (never "nothing to raise"); never *fussy / picky / preference* about a decline (the intake invariant); a safety finding always leads the list.
- **Your questions** — typed once (here or from the strip), stored on the appointment, carried into the visit as ticks, kept on the visit afterwards. Never read by a model in v1.
- **Send the vet report** (primary). ⋯ holds **Copy as text** (the CUL-206 share, renamed and demoted, for the human going in with the pet) and **Change the appointment**.

> **⚠ BUILD CALLS 2026-09-11 (CUL-903), recorded because each narrows a sentence above.**
> 1. **The cap of four binds the RECORD's rows, not the owner's questions.** Capping the merged list would mean typing a fifth question deletes a Signal finding — the app discarding a safety sentence because the owner had a lot to ask. Rendering follows mock B1 exactly: one numbered list, headed *Worth raising* when derived rows exist and *Your questions* when only the owner's do.
> 2. **Safety findings sit ABOVE the cap.** The Signal's findings are unbounded server-side, and Principle 3 says safety insights "are never dropped to honor a layout cap". Below them the order is trial → course → weight → the remaining Signal findings, which is the issue's own source set with one change: a wedge owner at a recheck FOR the trial, whose Signal carries four benign findings, would otherwise open this page and find no mention of the trial.
> 3. **The weight row ships with NO duration threshold.** *"When no weigh-in is recent"* needs a meaning for *recent*, and a threshold in days would be a new claim over a new window on the one page whose entire rule is that it makes none (G6 / CUL-746) — with no constant anywhere in the app to mirror, this module would be deciding alone how long is too long between weigh-ins for any species, age or condition. Two **record-anchored** gates instead: no weigh-in at all (asked of the rundown's own tile), or the newest weigh-in **predates the last logged visit** — *the vet's own number is still the newest one*. The row prints a **date**, never a duration (C-19). It under-fires for a first-time owner, which is the direction this page may be wrong in.
> 4. **Get ready reads `readSignalCache` directly, never `useSignal()`** — that hook refreshes a stale cache through `functions.invoke('generate-signal')`, i.e. the Haiku phrasing call, so the obvious wiring would have broken AC 4's zero-model-calls promise on any cache older than 24h. The cache is a network read, so offline the Signal rows are absent while the local rows still build; the section **names the gap** rather than falling silent, because an owner who cannot tell "nothing standing" from "we could not look" reads the first and walks into the room reassured (C-12).

> **⚠ RULED 2026-09-26, BUILT 2026-09-27 (T-3 of `docs/nyx-trial-screen-requirements.md`; TS-8, CUL-1304). Get ready is the recheck's one home, and its trial row grows into the vet's recheck questions.** Behind `trial_screen` (flag-off, the row above is unchanged), the trial row keeps its place and its one slot against the cap and carries Dr. Chen's recheck checklist as its headings, in his order: *anything besides the trial diet* · *is {pet} eating the trial diet* · *what have {pet}'s symptoms done* · *what else is {pet} on* · *what does {pet} weigh*. Every answer is **quoted, never recounted** (G6): the trial's answers are lines of the trial screen's own model (`buildTrialScreenModel`, so every number equals the screen's for the same record, including every line the screen withholds over a pet that may not be eating), and the medication and weight answers are the rundown's own tiles (the medication answer carries the current regimens AND the past-12-months courses with their dates, so an antiemetic dose-logged through the trial is under the vet's question rather than only in the block below). Four rulings (PM, 2026-09-27):
> 1. **A question the record cannot answer is left out,** never answered with "none" or a gap line. The vomiting sentence is withheld over a pet that may not be eating, and a heading with nothing under it would read as "no vomiting" over exactly that cat. *(Build reading, PM-agreed 2026-09-27: the rundown's own record statements — "None active", "No weigh-ins logged" — are quoted as answers, as the rundown and Worth raising's weight row already print them; the ruling governs a WITHHELD or unrecorded answer, which is never replaced with a line.)*
> 2. **The weight is said once.** With the grown row on the page, build call 3's weight row folds into its *weigh* question (its date claim first, the range under it).
> 3. **Active trials only**, as the row above. A trial ended before the recheck has no row (CUL-1340 holds it).
> 4. **A trial row carrying a safety line** (a trial refusal's register, or the call-today ask under an intake decline) **joins the safety band above the cap**, after the Signal's and the device's intake rows; a decline headline the list already states is not repeated inside it.
>
> Over a pet that may not be eating, where the strip's comparison is withheld, *what have {pet}'s symptoms done* quotes the trial screen's *For the call* count instead (T-4: presence only, always with its last date, never zero or a comparison), so Get ready never says less than the screen in the escalating direction.
>
> Two build rules from the adversarial pass: **one vomiting comparison per page** (when the Signal's own `trial_response` row is printed, the recheck drops its symptoms question and the Signal's row stays, since it may be the escalating one; G6 / CUL-746), and **a heading never promises more than its answer holds** (Dr. Chen's "chewables included" waits on CUL-1342, because the answer counts feedings only; PM-agreed 2026-09-27).
>
> The duplication with the rundown tiles below (CUL-967) is unchanged by this and stays that issue's call.

**During — "At the vet" (mock C1).** Opened from Get ready on the day (Get ready stays the day's primary door, so the tap on the leash lands on the numbers). One plain-text field, **autosaved to `vet_appointments.notes_draft`** as it is typed (a phone call loses nothing); the prepared questions as ticks (`questions[].asked_at`); **Photograph the paperwork** → Vet Files under the visit's pet with `vet_visit_id` set at save and no document type asked (D11). No toolbar, no mic.

**After — "How did it go?" (mock D1).** Every field prefilled from the appointment; `pet_id` comes **from the appointment** (never `activePet`); saving with nothing typed is allowed; an open row is never a blocker (*Later* is a row's resting state). The plan rows **read the record before they ask** (CUL-825: ask the record at press time, not state):
- **An active course** (`medications WHERE pet_id AND status='active'`) renders as a confirmation — *Keep* (links the course: `UPDATE … SET vet_visit_id, updated_at, synced = 0`; `started_at` never moves), *Changed* (opens the course's edit with the visit linked; never a second course that would split a dose count), *Stopped* (the owner action the H1 register requires; ends the course).
- **Started something new?** → *Add* opens the real medication setup **hosted inside the after-visit route** (one `Modal` presented by a pushed route — the CUL-662 pin), which returns the new regimen id to the row with no navigation; the label photo works there tomorrow. **Prerequisite: the medication write is local-first (VV-3).**
- **A running trial** (`getActiveTrialForPet`) renders *Keep* (link only) · *Ended* (`endActiveTrial` with the visit linked) · *Switched* (end + `startDietTrial` with `vetVisitId`, one flow). No trial → *Start a trial* opens the setup with the visit linked (the id returned — `StartTrialModal.onStarted` gains it).
- **A new food to try?** → `/food-capture` with a **resume-on-focus ref** (the `profile.tsx:264–272` shape: the pending link lives in a ref consumed once on focus, never in state — CUL-170); the food lands in the pet's library.
- **Next visit** → a new appointment pre-computed from the vet's words ("in six weeks") or a date.
- **Paperwork** → Vet Files, linked — including **the clinic's own summary** when the practice uses a scribe.
> **⚠ AMENDED 2026-11-14 (§4.4, CUL-2756):** this screen also opens for a **saved** visit, by visit id (R1); its fields save as typed once the visit exists and *Save* becomes *Done* (R5); **Next visit** records a date and never books (R2); a running trial gains **Extended** (R6). Where this paragraph and §4.4 disagree, §4.4 wins.

The saved moment (D2) names the pet and states the consequence honestly: **"Your next vet report starts from this visit"** (the window anchors strictly before today, so a report cut in the parking lot still runs to yesterday — never say "from today") and "since last visit on Home resets"; lists what was linked; the Vet Files offline line verbatim.

**The visit afterwards (mock D3).** Notes, the plan as live links whose numbers come from the linked records (never copied), the paperwork from Vet Files, "asked N of M". ⋯ holds *Edit* and *Delete*. **Delete ships only once CUL-19 has deployed** the reader that honours `deleted_at` (VV-6's on-the-fly decision); when it ships, the confirm names two facts — the report window moves back, and the linked course and trial survive.

> **⚠ AMENDED 2026-11-14 (§4.4, CUL-2756):** *Edit* opens How did it go? for this visit, and an *Add to the plan* row (rendered on an empty visit too) opens it at the plan; the five-field edit screen retires (R1). Plan rows open the course and the trial they name; unasked questions are named; *Results arrived?* files under the visit; *Share* sends plain text (R7).

**History.** A visit renders as a date-only item at the top of its day card (a square mark, *Vet visit · reason · clinic*; tap → the visit; History v2 spec §3.5 rule L). It is **not an `events` row** and never enters the correlation engine, a count, a coverage line or Patterns (AC 10).

**The report.** No render change in v1. The cascade already consumes the new visit. *v1.x candidate (Dr. Chen):* a "Visits" line in the appendix — rides CUL-19.

**Reminders.** CUL-253 becomes a pure consumer of `vet_appointments` (T-2d / T-1d, category `vet_visit`, door → Get ready); its own issue under the notification foundation's posture.

**What v1 explicitly does not do:** no microphone, no transcript, no model call, no rich text, no Home entry outside the window, no fifth tab, no clinic-side surface, no calendar write, no visit delete before CUL-19 runs (§10).

### 4.2 v1.x — the recording (mock §C2–C3 boxed; the contract in §6)

Ships in a build **after** the App Store submission (G5), as VV-7 after its spikes. The spine: consent every time (a per-recording acknowledgment that is never remembered); state never hidden; exam room only; foreground only with the screen awake; on-device transcription (iOS 26 SpeechAnalyzer through a thin local module; older iOS only if spike S2 proves it; Android notes-only); audio never leaves the phone; no speaker identification; delete either at any time; disclosures move first. The one open design decision inside it is the audible start announcement (§9, conflict 3).

### 4.3 v2.0 — AI over the visit (G6; gated)

The visit summary (mock B2 as an option), phrased question suggestions over the deterministic rows, and — only ever as an experiment gated on real visits showing the pre-visit list insufficient — live suggestions (§9, conflict 1). Each needs a D2-class PM + T&S ruling first. Cost envelope: a summary ≈ $0.015 (Haiku 4.5) to $0.045 (Sonnet 4.6) per visit; live ≈ $0.08–0.29.

---

### 4.4 v1.1 — after the visit (CUL-2756; PM rulings 2026-11-14; frames: `docs/culprit-after-the-visit-mockups.html`, build ready, https://claude.ai/artifact/3Zcj93P98DGCxartvTfgDS)

**Why.** The PM saved a real visit on 2026-11-14 and could not get back to its plan: the booking redirects to the read-only visit, and *Edit* held five fields. A Jordan and Sam review the same day (CUL-2755) found the rest: typing could be lost on back, the recheck wheel booked on its first stop (CUL-1150), and the trial had no *Extended*. The build track is the Linear project **Vet visits: after the visit**.

**R1 · A saved visit reopens.** `app/vet-visits/after.tsx` accepts `?visit=<id>` for any saved visit, with or without a booking, and never creates a second row (`ensureVisit` is seeded from the record). Fields, paperwork (by visit), answered care signs and settled rows rebuild from the record. The visit page's *Edit* opens it; an *Add to the plan* row opens it scrolled to the plan and renders on an empty visit. The empty-visit line reads "This visit has a date and a place so far. Add what the vet decided whenever you have it." `app/vet-visits/edit.tsx` retires.

**R2 · The recheck is a date until the owner books it.** The Next visit row offers *2 weeks · 6 weeks · Pick a date*; the wheel only moves a candidate, and nothing writes until *Set*. *Set* writes `vet_visits.next_visit_at` and **never** calls `bookVetAppointment`. The row reads "Recheck around {date} · Not booked yet" with *Book it*, which opens the booking sheet seeded with the date. Once an appointment for the pet exists for that recheck, the row reads the appointment, not `next_visit_at`. Every reader that treated the visit's recheck as an appointment (the list's plan tags, the Pet-tab card, the Home strip) shows a date until a booking exists.

**R3 · No per-visit verdict.** Nothing stores what was decided per visit. A reopened item started or linked at this visit renders as "linked to this visit" with no chip lit. Keep / Changed / Stopped render only for an active course already linked to this visit; another active course gets no chip on a reopened visit, because *Keep* links first-wins and would claim a visit the course never came from.
   > **⚠ AMENDED 2026-11-29 (CUL-2820, D3):** a saved visit may now *attach* a course or trial that began on or after its day and is tied to no other visit (§4.5). The chip rule above stands.

**R4 · Built on the shipped screens.** Round 6's one-page redesign (mock §A–§E) stays the ruled long-term direction, unscheduled; nothing in §4.4 may block it.
   > **⚠ RETIRED 2026-11-29 (CUL-2820, the hybrid):** the one page is scheduled as the Correct the visit project (§4.5, §8.1).

**R5 · Nothing typed is lost.** Once the visit exists, its fields save as typed (debounced `updateVisitDetails`, the in-room notes' pattern). Back, *Done* and an app kill keep the text. There is no *Cancel*. The saved moment (D2) plays on the first *Done* only; a reopen returns to the visit, and a moved date still shows the report-window note (`readVisitConsequence`).

**R6 · Extended.** A running trial's chips are *Keep · Extended · Ended · Switched*. *Extended* opens an inline panel (*10 weeks · 12 weeks · Pick a date*) and writes nothing until *Extend the trial*, which calls `extendTrial` with the vet's call recorded and links the trial to the visit if unlinked. The trial screen, the milestone decision and the vet report read the new end.

**R7 · The visit afterwards.** Course rows open the Pet-tab course; trial rows open the trial screen. Unasked questions are listed by name under "Not asked · n of m". *Results arrived?* files a document under the visit in Vet Files. *Share* sends plain text through the system share sheet: what the vet said, the plan, the recheck, addressed to no one, free, stating no count. On the visit day, once the appointment time passes (noon for a booking with no time), the Home strip's door becomes *How did it go?* (navigation only; Home writes nothing new). In the room, *Finish {pet}'s visit* is a labelled row in the body, not a header word.

**Out of §4.4:** a vet's food change that isn't a trial (discovery, PR-07); "when to call the vet" (the Vet instructions project, CUL-2743; its spec lands in that project's PR-01); two cats on one trip and whether *Talked about it* quiets a Home concern (CUL-2755).

### 4.5 v1.2 — correct the visit (CUL-2820; PM rulings 2026-11-29; frames: `docs/culprit-correct-the-visit-mockups.html` round 2, build ready, https://claude.ai/artifact/ESc1eGWnPDFBd3EdESjTkz)

**Why.** The CUL-2819 audit (2026-11-19) found 11 things an owner cannot correct about a vet visit and 10 that are hard to find. Each screen was built for the moment of entry and nothing required a way back. The PM ruled the hybrid (2026-11-19): round 6's one page (ruled 2026-09-17, never cut into build rows) replaces the separate screens, and the missing write paths ship with it. The build track is the Linear project **Vet visits: the visit can be corrected**, 13 rows (§8.1). Rulings D1 to D6 and the size are §0.4.

**The one page.** A visit is one page with three faces, picked by the clock: **Booked** (from booking to the day), **Today** (the visit's local day), **Visited** (once a `vet_visits` row exists). Every door lands on it. Get ready, Take notes, How did it go? and the read-only visit retire as screens (row 13); their content is the page's sections. A face indicator shows where the clock is; it is not a control.

**Corrected where it sits (D2).** No Edit mode. Each section opens its own sheet, one hosted `Modal` per page (CUL-662), and each sheet changes one thing and saves as typed (§4.4 R5). A sheet changes what the visit *says about* a course, trial or document, never the item itself.

**Questions have one home per visit.** A visit with a booking reads and writes its booking's `vet_appointments.questions`, before and after the visit. A visit logged with no booking holds them in `vet_visits.questions` (row 03). No path writes both. Each element gains an optional `answer` string.

**What a saved visit may claim (D3, widened by O1).** A course or trial may be attached to a saved visit when it is tied to no other live visit, it began on or after the visit's local day or was running on that day, and it began before the pet's next live visit's day. Checked at attach and move only, never retroactively. Others are listed with the reason, never hidden ("Started Aug 30, before this visit" only when it had ended by then; "Started Nov 20, after the Nov 14 visit"; "On the Jul 16 visit"). *Move to another visit* offers only visits this rule allows. This unseats §4.4 R3's "no chip on a course this visit did not start" as a *link* rule; R3's chip rule (*Keep · Changed · Stopped* only for a course linked to this visit) stands.

**One safety net per destructive action (C-21, kept).** Removing a question, taking an item off a visit, clearing a recheck, and *It didn't happen* / *Remove* on a booking act at once and offer *Undo* (`Snackbar`); none confirms. Deleting a visit confirms, because notes cannot be recreated, and offers no *Undo*. Moving a booking to another pet confirms in its sheet; a move is not destructive and carries no *Undo* as well.

**Cancelled bookings (D4).** A cancelled booking keeps its questions and notes and sits in a *Didn't happen* list on the vet page, from which *Put it back* restores it. Home's *It didn't* is unchanged and shows no *Undo*: a restore from Home would be a write class Home does not have (`guards/homeWrites.test.ts`).

**Pets (D5).** Only a booking not yet logged as a visit may change pets. A saved visit offers no pet change; one under the wrong pet is deleted and logged again.

**Deleting a visit (D6, with O2 and O3).** A soft delete (`deleted_at`). The visit's booking returns to *Waiting on you* with its questions, and the visit's notes are written back to the booking's `notes_draft` (O3), so delete, move the booking to the right pet, and log again keeps them; notes are lost only on a visit with no booking. Linked courses, trials and documents stay on the record, untied. In-room photos (`vet_visit_attachments`, NOT NULL, ON DELETE CASCADE) go with the visit (O2): the confirm names how many, they are shown nowhere afterwards, and their stored files are removed under the existing deletion policy; no schema change. A *talked about it* answer (`care_acknowledgements`) given at the deleted visit stops counting, so a concern it quieted shows on Home again: the louder side, since a visit that did not happen cannot have told a vet anything.

**Ruled after the critique (PM, 2026-11-29, typed "Go with your recommendations on O1 to O3"; briefs in `docs/correct-the-visit-critique-2026-11.md` and on CUL-2820).**
- **O1 · D3's window.** An untied item may attach to a visit it was running on, bounded at the pet's next live visit (above). *Take off* always offers *Undo*: the item can always be attached again.
- **O2 · in-room photos.** They go with a deleted visit; the confirm names how many.
- **O3 · a deleted booked visit's notes.** They go back to the booking's `notes_draft`.

#### Acceptance criteria by row (each row's issue carries its own; the issue's newest comment wins on conflict)

**One fixture for every row:** Nyx; visits Jul 16, Sep 16 and Nov 14 of 2026; on Sep 16 a Royal Canin Selected Protein trial that began Aug 4 and ended Oct 18, linked to Sep 16; *Nyx - Invoice* filed under Sep 16; two owner questions on the Sep 16 booking, both asked; 1,817 characters of notes. Its weekdays are 2026's. The round's critique is `docs/correct-the-visit-critique-2026-11.md`.

**Row 02 · The Visited face**
- CV-02.1 The Visited face renders, in order: the header (date eyebrow, "{pet}'s vet visit", clinic · vet · reason), the face line (plain text in eyebrow weight, current face in primary ink, no track, no pill, not touchable: `owningTouchable` null), Notes capped at four lines with *Read more* only past four lines, The plan, Raised, Paperwork, Talked about at this visit, Reports for this visit, The visit (facts). A section with no rows collapses to one add row; a visit with nothing shows the shipped empty line. On a visit with no booking the Raised add row renders only once `vet_visits.questions` exists (row 03); both states are tested.
- CV-02.2 The fold is checked on device in row 02's QA script at 390×844 and 320×568 on the Sep 16 fixture (1,817-character notes, one ended trial, one document, two asked questions): the first plan row is in the first screenful. A structural test pins Notes at `numberOfLines={4}` and The plan as the next section.
- CV-02.3 Raised shows each question's wording; the label reads "Raised · n of m" where `askedSummary` returns `{asked, total}` and every face builds its label from it, counting owner questions only (record rows are not questions); an unasked question is listed by name. One test renders all three faces from one fixture and asserts the same m. Answers render from row 04.
- CV-02.4 Talked about reads `care_acknowledgements` by `vet_visit_id`. Its row action reads *Show on Home again* and writes a retraction through `lib/careAnswers.ts`, then offers the snackbar *Undo*.
- CV-02.5 The recheck row reads booked when `recheckBookingFor` finds a booking; an ended trial's row opens the trial (`lib/visitPlanDoors.ts`).
- CV-02.6 ⋯ holds *Share* and, once row 10 lands, *Delete this visit*; there is no *Edit* and no pet change. Each fact row (date, where and who, reason) opens a one-field sheet that saves as typed. Until rows 05, 06 and 11 merge, the plan's *Set*, *Add* and chips keep opening `app/vet-visits/after.tsx` at the right anchor, so no shipped correction path disappears on a TestFlight cut; each of those rows retires exactly the door it replaces, with a route test. A date edit that crosses a linked item's start lists those items and asks whether to keep the old date or take them off.
- CV-02.7 Every string names the record's pet (`resolveRecordPetName`); with the active pet switched, every write lands under the visit's pet (frame F7). (The `vet_visits` flag is retired, so AC 0 no longer applies.)
- CV-02.8 Loading uses `WhorlSpinner`; a failed read shows "This visit could not be opened just now." with *Try again*; a soft-deleted visit opened from an old link shows "This visit is no longer on the record."
- CV-02.9 At the largest accessibility size the fixture still clamps notes to four lines with *Read more*, every text node scales, the subtitle renders, and the face line hides above `AX3`. At 320pt nothing truncates. VoiceOver follows frame F8's order, with the header as one element; a sheet sets `accessibilityViewIsModal`, focus moves to its title and returns to the row that opened it.
- CV-02.10 *New kit parts:* `VisitPage`, `FaceLine`, `CareAnswerRow`; each is an export with a co-located test. Plan rows reuse `PlanActionRow` and the glyphs each surface already ships for a trial, a medication and a recheck.

**Row 03 · Schema: `vet_visits.questions`** (own PR, Migration Safety Pre-flight, applied on the PM's typed `apply <NNN>`)
- CV-03.1 One additive migration: `vet_visits.questions JSONB` nullable, with the `vet_appointments.questions` CHECKs (an array; `length(questions::text) <= 65536`). Rollback: drop the column. Backfill: none. Destructive: n.
- CV-03.2 Local DDL, the enumerated `vet_visits` push, hydration and the remote mapper carry the column; a round-trip sync test proves it.
- CV-03.3 The element shape `{id, text, source, source_ref, asked_at, answer?}` is shared by both columns. `parseAppointmentQuestions` keeps `answer` (bounded by `ANSWER_MAX_LENGTH`) and passes unknown keys through, proven by a round-trip test; one resolver, `questionsHomeFor(visitId)`, picks the column for every writer. A build older than this row strips `answer` on its next write: recorded as a 1.2.0 residual.
- CV-03.5 The same migration adds a BEFORE UPDATE trigger on `vet_visits` refusing `deleted_at` going from NOT NULL back to NULL, with a stable C-31 message, so a second phone's stale save cannot revive a deleted visit.
- CV-03.4 RLS is unchanged (the column rides the existing owner policy); `rls-privacy-reviewer` confirms and reports the attack it tried.

**Row 04 · Questions at every stage**
- CV-04.1 On all three faces a question's tick toggles `asked_at` in one write, and the row opens the question sheet: reword, answer, asked on or off, remove (on the Booked face: wording and *Remove* only). The answer is bounded at entry, and a test asserts the 12-question worst case stays under 60,000 characters, below the push bound.
- CV-04.2 *Remove* acts at once with *Undo*; no confirm.
- CV-04.3 *Add a question* works on all three faces and on a visit with no booking (into `vet_visits.questions`). A test asserts no write path writes both columns for one visit.
- CV-04.4 `saveNotesDraft` refuses a logged or cancelled booking.
- CV-04.5 Wording, ticks and answers survive logging the visit, a kill and relaunch, and offline (queued with `synced = 0`).
- CV-04.6 *Copy as text* and *Share* carry each question's wording and answer.
- CV-04.7 The sheet has empty, offline (`synced = 0`) and failed states, and moves focus to its title and back. *New kit parts:* `QuestionRow`, `QuestionSheet`, `ToggleRow`; the tick reuses the shipped stroke.

**Row 05 · Attach, take off and move**
- CV-05.1 *Add to this visit* lists the pet's courses and trials. *Attach* is enabled only under D3 as widened by O1 (no other live visit; began on or after the visit's local day or running on it; began before the pet's next live visit's day); the rest render disabled with their reason ("Started Aug 30, ended before this visit", "Started Nov 20, after the Nov 14 visit", "On the Jul 16 visit"). Fixtures cover each boundary: started on the visit day, running on it, ended the day before, started on the next visit's day.
- CV-05.2 *Take off this visit* sets `vet_visit_id` to null and nothing else: doses, status and dates unchanged (row counts asserted). The snackbar reads "Off this visit · {item}" with *Undo*, and no confirm (C-21: one net; under O1 the item can always be attached again).
- CV-05.3 *Move to another visit* lists only visits D3 allows for that item and writes one compare-and-set update in the same module as the first-wins writers. "Tied to no other visit" means no other *live* visit.
- CV-05.4 A document's sheet offers *Open it*, *File under another visit* and *Take off this visit*; taking it off keeps the file in Vet Files with `vet_visit_id` null. Deleting a file stays a Vet Files action.
- CV-05.5 After attach, take off and move, the page's plan, `readVisitLinks`, the History row and the vet page's file grouping each show the item under its current visit (client-reader tests). The vet report reads the link as the server holds it (CUL-2770: a contact's "Started:" list and a course's source line), so report tests pin the same three states: a course prints under its current visit and no other, nothing once taken off, and no "Started" claim for a course attached to a visit it was already running on. _(Corrected 2026-11-30, CUL-2821, PM-approved: this line first said the report attributed nothing to visits, which predated CUL-2770.)_
- CV-05.6 AC 15 is amended (⚠ there): a reopened older visit may attach a course under D3; the *Keep · Changed · Stopped* chips still render only on a course linked to this visit.
- CV-05.7 `adversarial-reviewer`: try an old visit claiming a newer prescription; try leaving a course linked to two visits; take the Sep 16 trial off, let the *Undo* lapse, re-attach (must succeed); try an Aug visit claiming a course that began after the Nov 14 visit (must be refused); state the counterexample and why it held.
- CV-05.8 A trial kept at one visit and ended at another stays with the visit that first linked it (first wins); a test on that fixture. The sheets have empty ("Nothing on Nyx's record can be added to this visit."), offline and failed states. *New kit parts:* `AddToVisitSheet`, `AttachRow`, `LinkedItemSheet`, `PaperworkSheet`, `VisitPickerPanel`.

**Row 06 · The recheck**
- CV-06.1 The recheck row opens a sheet: *2 weeks · 6 weeks · Pick a date*, computed from the later of the visit's day and today, move a candidate only; *Set* writes `next_visit_at` and creates no `vet_appointments` row; *Book it* opens the booking sheet seeded; *Clear the recheck*, in neutral ink, writes null with *Undo*.
- CV-06.2 After a clear, no Home strip, Pet tab line, plan tag or reminder mentions the recheck (each reader tested on a cleared date, and on a past-dated recheck, which raises no Home ask). *New kit part:* `RecheckSheet`; `RecheckRow` extends.
- CV-06.3 `adversarial-reviewer`: a cleared recheck must not leave Home asking about it.

**Row 07 · A cancelled booking comes back**
- CV-07.1 *It didn't happen* and *Remove* on the vet page and on Change act without a confirm and show *Undo*. `cancelVetAppointment` refuses a booking already logged as a visit (zero rows, throws); fixture: a booking with both `vet_visit_id` and `cancelled_at` set is never produced.
- CV-07.2 The vet page gains *Didn't happen*, rendered only when it has a row; each row names its date, reason and question count, and mentions notes only when `hasNotesDraft(notes_draft)` is true; the list excludes logged bookings. *Put it back* clears `cancelled_at` and the booking returns to *Upcoming* or *Waiting on you* by its date.
- CV-07.3 Questions and `notes_draft` are unchanged through cancel and restore (asserted equal).
- CV-07.4 Home's *It didn't* keeps its confirm and shows no *Undo*; `guards/homeWrites.test.ts` is unchanged and green. Its body changes to the kept form, "It moves to Didn't happen on {pet}'s vet page with your {n} questions.", and a test asserts no caller says the prep goes with it once a restore exists (team call; D4 counts the list as the later way back, not a second net at the moment). *New kit part:* `CancelledRow`.

**Row 08 · A booking moves to another pet**
- CV-08.1 *Change this appointment* shows a *Who* row only when the account holds two or more active pets, and only on a booking not yet logged.
- CV-08.2 The move writes `pet_id` only to a pet the account holds; a cross-tenant probe returns not-found; `rls-privacy-reviewer` reports the attack it tried.
- CV-08.3 Owner-typed questions (`source: 'owner'`) and `notes_draft` travel; rows drawn from the first pet's record (`source: 'record'`) are dropped, and the confirm names how many.
- CV-08.4 A reminder for the booking is rescheduled under the new pet's name. The sheet has offline and failed states. *New kit parts:* `MovePetSheet`, `PetRow`.

**Row 09 · The vet area** (round 6 §B)
- CV-09.1 The Pet tab carries one Vet card, which opens one vet page; the Vet visits, Vet report and Vet Files cards retire.
- CV-09.2 The vet page orders: what is next, the report row, *Waiting on you*, the visits (upcoming above past), the files grouped by the visit they came from and then unfiled, *Didn't happen*.
- CV-09.3 The card's empty test counts a passed booking (audit; `lib/vetVisits.ts` `buildVetVisitsCardModel`).
- CV-09.4 One add, which asks happened or booked first.
- CV-09.5 With two pets each pet's card and page show only that pet's rows. `pm-feature-review` as Sam.

**Row 10 · Deleting a visit**
- CV-10.1 ⋯ *Delete this visit* shows one confirm of at most four sentences (a copy test), leading with what is lost for good, when anything is (the notes and questions of a visit with no booking; the in-room photos with their count), then the booking that returns with its question count and the notes, what stays, and that a *talked about* answer from this visit shows on Home again. A report-window sentence renders only when the deleted visit is the latest live visit before today, and names the previous live visit through a new reader, or the 90-day fallback when there is none.
- CV-10.2 The delete sets `vet_visits.deleted_at` through one writer; nothing is hard-deleted.
- CV-10.3 Exactly `medications`, `diet_trials` and `vet_documents` linked to the visit get `vet_visit_id` null in the same write; their own rows are otherwise unchanged. `vet_visit_attachments` stay on the soft-deleted visit and are read nowhere (a reader test); their stored files are removed under the existing deletion policy, which row 10's plan names and `rls-privacy-reviewer` confirms.
- CV-10.4 The booking whose `vet_visit_id` pointed at the visit has it cleared and reappears in *Waiting on you* with its questions (D6), and the visit's notes are written to its `notes_draft` (O3; asserted equal). A test runs delete, reopen from *Waiting on you*, Save: one live visit results.
- CV-10.5 In the delete's write, a retraction row goes in through `lib/careAnswers.ts` for every live acknowledgement naming the visit; no reader changes. A deno careState test shows the concern unquieted.
- CV-10.7 Two devices: a pulled tombstone beats a local unsynced edit, which is dropped and surfaced, never quarantined; with row 03's trigger the server refuses the revival. `adversarial-reviewer` tries this case and the care-answer case.
- CV-10.6 Every reader of `vet_visits`, the report generator included, filters `deleted_at`; `guards/visitReaders.test.ts` pins it. `rls-privacy-reviewer` and `adversarial-reviewer` both run.

**Row 11 · The Today face**
- CV-11.0 A passed booking with no visit (including one a delete returned) opens the Today face with its date in the eyebrow; its ⋯ holds *Change this appointment* and *It didn't happen*.
- CV-11.1 On the visit's local day the page shows Notes first (a field that autosaves), To raise with ticks and answers, Paperwork, the plan (*Keep · Extended · Ended · Switched*), and *Save {pet}'s visit*.
- CV-11.2 *Save* writes one `vet_visits` row through `logVisitFromAppointment`, moves `notes_draft`, never writes a second row, and the page turns to Visited.
- CV-11.3 Kill the app mid-sentence, relaunch: the draft is there (AC 6 carried).
- CV-11.4 Exactly one `Modal` is presented at a time (CUL-662). The plan chips write only at *Save*, and they are exempt from D3 on the day: they record what the vet decided at this visit.
- CV-11.5 The face carries 320pt, largest-text and two-pet ACs as CV-02.9 and CV-02.7 do.

**Row 12 · The Booked face**
- CV-12.1 From booking to the day the page shows To raise (owner questions and the *Worth raising* quotes, capped at four, safety first), Notes as a field, *Remind me* with its state and its door to Settings, the rundown link, and *Send the vet report* as the one primary. ⋯ holds *Change this appointment*, *It didn't happen* and *Copy as text*.
- CV-12.2 AC 4 and AC 5 hold on the face (the rundown byte-identical, zero model calls, the quotes verbatim).
- CV-12.3 A report sent for this booking shows under *Reports for this visit*, and stays there once the visit is logged.
- CV-12.4 The face carries 320pt, largest-text and two-pet ACs as CV-02.9 and CV-02.7 do.

**Row 13 · Every door lands on the one page**
- CV-13.1 The Home strip, a reminder tap, the History visit row, the Pet tab card, the vet page rows (*Waiting on you* included, per CV-11.0) and every `?visit=` deep link open the one page at its face.
- CV-13.2 `app/vet-visits/at-the-vet.tsx`, `app/vet-visits/after.tsx` and the Get ready route stop being reachable; each old route redirects to the page or is removed, and a route guard lists every door.
   > **⚠ AMENDED 2026-12-02 (CUL-2825, the PM's go, option 1):** `app/vet-visits/after.tsx` stops being reachable *for a visit*. It stays as *What did the vet say?*, the screen a call, text or email has (Vet contacts §4.3, C1 to C5), which the one page does not draw. Its route lets in only a record that says phone, text or email; an exam, a booking, a record whose channel this phone never learned, a missing row and a failed read each redirect to the page. The only senders are the add sheet after saving a contact and a saved contact's *Add to the plan* (`guards/visitDoors.test.ts`). `at-the-vet.tsx` is removed; `/rundown` with an `appointmentId` redirects to the page.
- CV-13.3 `guards/homeWrites.test.ts` stays green; §4.4 R4 is retired (⚠ there).
- CV-13.4 *Talked about it* (the PM's ruling on CUL-2941, 2026-12-01, option 1). The Visited face's *Talked about at this visit* section lists, under the answers already given and under its own heading (*Did this come up at the visit?*; a concern nobody has answered never sits under *Talked about*), one row per concern Home is still raising that this visit can answer: the server wrote a care state that still takes an answer (raised, raised again, or a booked visit), the visit's local day is on or after the concern's `answerableFrom`, and no answer for that sign stands on the visit. The row names the sign only. The press goes through `lib/careAnswers.ts` (`answerVisitConcern`, source `visit_answer`, dated the visit's day, under the visit's pet), which re-reads the visit and refuses unless it is live, says `in_clinic` and is not dated ahead of today; `lib/visitConcernAnswer.ts` asks the offer again first and hands the writer the day it judged, and the row goes in through one statement that repeats every condition. The page holds one lock across an answer given or taken back, a date move and a turn into a call. A refusal writes nothing and the page re-reads. Home's concerns unread draws no row and no claim that there are none (C-12). The answer's way back is *Show on Home again* (CV-02.4). No other surface writes a visit answer; the in-room concern ticks retire with the notes screen. `adversarial-reviewer` runs on this path.
- CV-13.5 On the visit's day every door that says *Get ready* lands on the Today face, so that face draws what the record raises (*Worth raising*, the list the Booked face draws, read only, above the owner's questions) while the visit is unsaved. A quiet record whose reads all answered draws no card; a read that is out, failed or incomplete says so (C-12). Added after `pm-feature-review` found the retired Get ready screen's safety rows missing from the page carried into the room; which face a booking shows before its time on the day is filed for the PM, and this is the louder state until it is ruled.

## 5. Data model & architecture

### 5.1 Schema (VV-1; final DDL at build, own PR, Migration Safety Pre-flight)

```sql
-- The booked-but-not-yet-happened visit. Separate from vet_visits so every
-- existing reader that assumes "a vet_visits row happened" stays true (G3):
-- the rundown's MAX(visited_at) (lib/rundown.ts:642) and the Vet Files picker
-- (lib/vetDocumentDetail.ts:189) are unbounded; the report skips today/future.
CREATE TABLE vet_appointments (
  id            UUID PRIMARY KEY,
  pet_id        UUID NOT NULL REFERENCES pets(id) ON DELETE CASCADE,
  scheduled_at  TIMESTAMPTZ NOT NULL,          -- a time matters for the reminder and the window
  clinic_name   TEXT,
  vet_name      TEXT,
  reason        TEXT,
  questions     JSONB,                          -- [{id, text, source: 'record'|'owner', source_ref, asked_at}]
  notes_draft   TEXT,                           -- the C1 draft, before a visit row exists
  visit_id      UUID REFERENCES vet_visits(id) ON DELETE SET NULL,  -- filled when the visit is logged
  cancelled_at  TIMESTAMPTZ,
  deleted_at    TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- RLS default-deny; owner policy per pet (the vet_visits_owner shape); SELECT/INSERT/UPDATE only, no DELETE verb (the 044 precedent).
-- Same-pet trigger over visit_id (the 023/041/045 mechanism, SECURITY DEFINER, negative-EXISTS, fails closed).

ALTER TABLE vet_visits    ADD COLUMN deleted_at   TIMESTAMPTZ;                                          -- the column ships now; the control waits for CUL-19 (§4.1 D3)
ALTER TABLE medications   ADD COLUMN vet_visit_id UUID REFERENCES vet_visits(id) ON DELETE SET NULL;
ALTER TABLE diet_trials   ADD COLUMN vet_visit_id UUID REFERENCES vet_visits(id) ON DELETE SET NULL;
-- Same-pet triggers on BOTH new links (the 045 bare-FK class: FK checks bypass RLS). vet_documents.vet_visit_id already has one.
```

- **`questions` as JSON, not a table:** never queried across visits, ≤ a dozen strings with an `asked_at`, moved from the appointment onto the visit at save. Promote to a table if any surface ever counts them (Data Scientist: acceptable; flagged).
  > **⚠ AS SHIPPED, and AMENDED 2026-11-29 (CUL-2820):** the questions stay on the booking after the visit is saved (a saved visit reads them through it). A visit logged with no booking gains `vet_visits.questions` (same shape and bound; row 03 of §8.1), and each element an optional `answer`. One home per visit, never both (§4.5).
- **`notes_draft` on the appointment** is the C1 draft's home: D1 creates the visit row and moves the draft into `vet_visits.notes`. No phantom visit rows; D7-clean.
- **Migration Safety Pre-flight:** additive (`n`); rollback = `DROP TABLE vet_appointments; ALTER TABLE … DROP COLUMN …`; backfill N/A.
- **Attendance:** logging a visit from an appointment writes the `vet_visits` row (`visited_at` = the appointment's local date, `pet_id` from the appointment) and sets `visit_id`; the appointment then leaves Home and *Next*. Logging a visit with no appointment is the repaired path.
- **Links are provenance, not truth:** a course or a trial linked to a visit says *where it came from*; its dates and counts stay its own (CUL-746 — one population, one owner; TG-5 — a link never moves a date). *Already on it* is an UPDATE of the link only; *new* carries the link in the same INSERT, inside the trial's existing transaction, never a follow-up UPDATE a crash can lose.

### 5.2 Local-first plumbing (VV-1)
- `vet_appointments` DDL joins `BASE_SCHEMA_SQL` (`lib/localSchema.ts`) and **`LOCAL_WIPE_TABLES` in `lib/hydration.ts:241`, children first** (before `vet_visits`); the hydration order in **`lib/sync.ts:2785–2838`, parents first** (after `vet_visits`, no local FK — the Vet Files precedent). `hydration.test.ts` reds otherwise.
- The push: a new LWW queue entry via `serializeQueuePush('vet_appointments', …)`; every mutation moves `updated_at` (`syncQueue.test.ts`). **`vet_visits`' push enumerates columns (`lib/sync.ts:1184–1189`) and gains `deleted_at`;** so do `medicationRowToRemote` / `dietTrialRowToRemote` and the hydration mappers for the two new links (`lib/medications.ts:156, 259, 1549, 1570`; `lib/dietTrialMirror.ts:295`; `lib/sync.ts:2464, 2576`).
- The draft autosave is a local write with `synced = 0` like any other; `questions[].asked_at` too.

### 5.3 Readers gain `deleted_at IS NULL` (VV-1, inert on the report until CUL-19)
`report.ts` (the pull at `index.ts:809`), `lib/rundown.ts` `readLastVisitDate` / `readSinceVisitChanges`, `lib/vetDocumentDetail.ts` `VET_VISIT_OPTIONS_QUERY`, hydration. The report's change lands on `main` and is inert until the CUL-19 redeploy, which gains this reader as a third rider — the reason the delete *control* waits (§4.1 D3).

### 5.4 The medication write goes local-first (VV-3 — a prerequisite)
`AddMedicationModal.tsx:284` inserts remote-first and shows "Could not save" offline (`:298`), while `lib/sync.ts:1768` already drains a `medications` queue. VV-3 adds **`startRegimen()` in `lib/medicationSetup.ts`** in the `startDietTrial` shape (`lib/dietTrialSetup.ts:16–22, 932–953`): the local INSERT with `synced = 0` in one transaction, the id returned, the queue pushing. The modal calls it (Jordan in the parking lot gets the same offline behaviour on the Pet tab); the plan row calls it with `vetVisitId`. `RegimenWritePayload` (`lib/medications.ts:1570`) carries `vet_visit_id`.

### 5.5 The toggle (VV-0 — mirrors the daily look's N-0 verbatim)
- **The seed migration — `0NN_vet_visits_config.sql`, at the next free number when VV-0 is built** (064 went to Noticed N-1's `looks`, #820, while this spec was being written; 065 is free as of 2026-09-10 — check `supabase/migrations/` first)**:** `INSERT INTO app_config (key, value) VALUES ('vet_visits', '{"enabled": false, "allowlist": []}') ON CONFLICT (key) DO NOTHING` (`063:88–91`) — seed-first, default nobody; cohort enablement (the PM's uid) is a later recorded config UPDATE, never baked into the seed; the App Review demo account is never allowlisted.
- **Client:** `'vet_visits'` in `ALLOWLIST_FLAG_KEYS` and `ALLOWLIST_FLAGS_UNSET` (`lib/appConfig.ts:85–111`); a `BETA_REGISTRY` row (`lib/betaFeatures.ts:124–146`, title "Vet visits", `serverCost: false` — no server function reads the key; neither `ask` nor `generate-signal` reads `vet_visits`); the glyph/hint case in `app/settings/beta.tsx:74`; consumers behind `useAllowlistFlag('vet_visits') && useBetaOptIn('vet_visits')` (`lib/betaFeatures.ts:289`).
- **Flag-off byte-identical** (AC 0): a snapshot test toggles the flag and diffs Home, the Pet tab's vet section, `/rundown` and `app/vet-visit.tsx`; run red by rendering one new card flag-off.
- **Retirement:** a PM GA call flips `enabled: true`; a removal PR deletes the key, the registry row, `app/vet-visit.tsx` and Ask's `log-visit` tile.

### 5.6 Guards the build meets, and one it adds
`hydration.test.ts` (wipe set); `syncQueue.test.ts` (`updated_at` moves); `guards/recordPetName.test.ts` (every visit surface names the *record's* pet via `resolveRecordPetName(pets, appt.pet_id)`); `guards/completionCard.test.ts` (the saved moment is a completion surface); `guards/haptics.test.ts` (a visit save is a soft moment); the accent-on-light and Geist guards; the CUL-662 pin (exactly one `Modal` in the after-visit tree with the medication sheet open and closed). **New: `guards/visitReaders.test.ts`** — enumerates the files allowed to `SELECT` from `vet_visits` / `vet_appointments` or read `vet_visit_id`; a select added to `detection.ts`, `analytics.ts`, any coverage line or Patterns panel reds the build; proven by mutation (C-18). **⚠ 2026-09-28 (AC 10 as amended):** the one engine reader is the Signal shell, registered with its column list; `detection.ts` and `phrasing.ts` stay pinned at zero reads.

---

## 6. Security, privacy & the recording contract

### 6.1 v1 (typed) — nothing new crosses a boundary
Per-pet RLS on the new table; same-pet triggers on the three links; no new bucket; no new secret; no model call; **no microphone in the submission binary** — VV-7 never merges before the submission build is cut (a toggle hides a screen, not a purpose string); verified on the built artifact (`Info.plist` carries no `NSMicrophoneUsageDescription`). The new rows join the deletion cascade (by `pets` cascade; `rls-privacy-reviewer` probes it — AC 12), the export scope line (doc-only today: no export function exists in `supabase/functions/`), and `wipeLocalSession`.

### 6.2 Soft delete vs hard delete — the written ruling
Typed notes (`vet_visits.notes`) are the owner's own words about the visit and **soft-delete** like every other record (the house rule; a delete must be reversible and the report window must be able to move back). A v1.x transcript is a **verbatim capture of a third party's speech** and **hard-deletes** on the owner's request: an honest erasure story for other people's words beats reversibility. The line is verbatim capture, and it is written here so VV-7 does not re-derive it. Flagged for the Dir. of Engineering as the second documented exception to the soft-delete rule.

### 6.3 v1.x — the consent contract (binding when VV-7 opens)
One all-party posture everywhere (the app collects no location, so it cannot know the state).
- **A first-use sheet, once per account** (re-shown after twelve months or a policy change; full-screen, never modal-on-modal): what recording does, that it captures everyone in the room, that audio stays on the phone and only the transcript syncs, that some states require everyone's agreement and the owner is responsible for asking, with the ask-your-vet script. **Copy constraints:** never state or imply recording is legal for this owner; never "you don't need permission in your state"; never frame the vet's refusal as an obstacle; never promise the transcript is complete.
- **Every recording — the gate (mock C2)**: one un-pre-checked acknowledgment — *"Everyone in the room knows I'm recording and is okay with it"* — stored as `consent_acknowledged_at`; not remembered, not skippable; plus *start once the exam-room door is closed*. No auto-start, nothing from the widget.
- **At start — the audible announcement** (*"Culprit is recording this visit"*, captured in the recording): the statutory form of consent in Washington, Oregon's "specifically informed", the defeat of Massachusetts' secrecy element, Apple's own choice. **T&S default: on and locked. Designer dissent recorded (§9). PM decision at VV-7.**
- **While recording (mock C3)**: a persistent pill on every reachable screen; foreground only, screen kept awake; Pause and Stop one tap each; auto-stop at 60 min.
- **Stop → review → keep or discard**: the transcript is shown before anything leaves the device; lines deletable; Discard deletes audio and partial transcript at every point.
- **On-device transcription only**; no silent server fallback; raw audio never uploaded, deleted when the transcript is saved or discarded (24 h ceiling), registered in `wipeLocalSession`; the transcript a pet-scoped row, synced like notes, exported, purged with the account, **hard-deleted on request** (§6.2).
- **"Summarize" is a separate explicit action** (v2) with a first-use 5.1.2(i) disclosure naming Anthropic; never auto-summarise.
- **No diarization, no speaker labels, no voice enrolment.** **Never built:** covert or screen-off mode, auto-start, background capture, a public share link for transcripts, any Culprit use beyond the owner's record, any "it's legal here" copy.
- **Disclosures in the same PR:** the microphone purpose string via the audio plugin (no background audio mode), `docs/legal/privacy-policy.md` (§1, §3, §6, §7 + a "Recording other people" section), `docs/app-privacy-answers.md` re-checked, a counsel-drafted Terms addition; verified on the built artifact and by a packet capture showing audio never hits the network. `rls-privacy-reviewer` runs on VV-7.

### 6.4 Questions only counsel can answer (Tier-2 addition to `docs/legal/attorney-brief.md`; the full ten in the evidence brief §2.11)
1. Does an in-app acknowledgment plus an audible announcement captured in the recording satisfy Massachusetts, Oregon, Washington and Illinois — is a *spoken* announcement required?
2. Should an LLC be formed before any microphone feature ships (Apple 5.1.1(ix); CIPA § 637.2 and BIPA per-violation damages)?
3. Post-Otter "tool" status under CIPA § 631; is sending the *transcript* to Anthropic a third party "learning the contents"?
4. Does content-based speaker labelling invite a voiceprint claim; do Illinois users need a written release?
5. The Terms addition's value; whether release needs re-acceptance.

---

## 7. Acceptance criteria (v1)

0. **Flag-off is byte-identical:** with `vet_visits` unset, Home, the Pet tab's vet section, `/rundown` and `app/vet-visit.tsx` render the same tree as `main` — a snapshot test toggling the flag, run red by rendering one new card flag-off.
1. From the Pet tab an owner reaches Vet visits in ≤2 taps; from Home inside the window, Get ready in 1.
2. Booking takes ≤10 s with only a date required; clinic/vet prefill from the last visit; "Also for {pet}" renders only in multi-pet accounts and creates a second row under the other pet.
3. The Home strip renders only inside the window (5 days), **under the Signal and any safety or intake card**, never changes a Signal string, disappears when the visit is logged or the appointment is cancelled, and after the day passes asks exactly once.
4. Get ready renders the shipped rundown **byte-identical** to `/rundown` (`toJSON()` deep-equal over one fixture DB) and makes **zero model calls** (a `fetch` / `functions.invoke` spy through mount and every tap); it works offline and capped.
5. "Worth raising" quotes the Signal's phrased sentence verbatim from the cached payload (under Design v2, the Signal screen's composed sentence for a counted finding, per the G6 amendment), caps at four, and **renders no section** for a quiet record; a safety finding leads; no row ever contains *fussy*, *picky* or *preference* about a decline (a guard over the row copy).
6. In-visit notes autosave to the appointment: kill the app mid-sentence → relaunch → the draft is there; a question tick survives the same.
7. After-visit: saving with nothing typed is allowed; an active course renders *Keep / Changed / Stopped* and *Keep* leaves `COUNT(*) WHERE status='active'` unchanged with `vet_visit_id` set; a running trial renders *Keep / Ended / Switched*, never a second trial; *Add* presents **exactly one `Modal`** (the CUL-662 pin) and a new regimen lands as a local row with `synced = 0` and `vet_visit_id` in the same insert — **under a mocked-offline client** (fails today; VV-3's condition); the next-visit row creates a `vet_appointments` row; *Later* saves the visit with the row open. *(⚠ Superseded 2026-11-14 by AC 17: the next-visit row writes `next_visit_at` only and creates no appointment; §4.4 R2.)*
8. The saved moment names the pet, says "starts from this visit" (never "from today"), and lists what was linked; the offline line is present.
9. Logging a visit today changes the default window of a report generated **tomorrow** to start on the visit's day (the report's rung 1 is strictly before today — asserted, not assumed); a report generated the same day still runs to yesterday and the copy never claims otherwise. *(Delete reversal is VV-6's AC, gated on CUL-19.)*
10. A visit row in History taps to the visit; `guards/visitReaders.test.ts` pins the reader set — visits never appear in any count, coverage line, Patterns panel or engine input.
   > **⚠ AMENDED 2026-09-28 (CUL-1139; Engines v3 AC 10 ruling of 2026-09-26, wording approved 2026-09-28):** one reader crosses the line, and only with dates and owner answers. The Signal engine's shell (`supabase/functions/generate-signal/` outside `detection.ts` and `phrasing.ts`, which stay in the guard's must-stay-clean list) may read `vet_visits.visited_at`, `vet_appointments.scheduled_at` / `cancelled_at` / `deleted_at`, and the owner's acknowledgement rows, by explicit column list, to set a finding's care state and to state a visit date on EN-10's context line. No visit, appointment or answer enters a count, a floor, a window or a test statistic: every count the care state speaks is computed from events alone, from a date the owner's answer names. Notes, reasons, clinic and vet names never leave the vet tables for an engine. The guard's allow-set gains the shell with `kinds: ['table']` and a column-list assertion (PR-22). Spec: `docs/nyx-care-state-requirements.md`.
   > **⚠ AMENDED 2026-12-08 (ruling O2 on [CUL-3024](https://linear.app/projectnyx/issue/CUL-3024), the visit summary spec §13):** one more excused reader, and the only one that reads a visit's words. `supabase/functions/summarize-visit/`, on the owner's tap, reads one visit's notes, questions, date and reason, its live bookings' questions and the Vet Files linked to it, by pinned column lists, to sort them into quoted lines (`docs/nyx-visit-summary-requirements.md`). It counts nothing; no engine, report or share link reads its result (I6). `guards/visitReaders.test.ts` registers it, pins its columns, and pins `generate-report` and `report-visit-link` so neither can add `notes` to a select.
11. Multi-pet: every visit surface names the record's pet via `resolveRecordPetName`; open D1 for pet A, switch the store's active pet to B, save → `vet_visits.pet_id === A` (`app/vet-visit.tsx:117` is the bug this catches).
12. Cross-tenant probe on `vet_appointments` and the three links returns uniform not-found; `delete-account` leaves zero rows (verified count); `rls-privacy-reviewer` reports the attack it tried.
13. Theme tokens only; `ChipGroup` for the happened/booked choice and the plan chips; no `ActivityIndicator`; hit areas ≥44 pt; `ThemedText` throughout; every plan row's chips obey the adjacent-controls gap rule.
14. *(§4.4 R1)* A saved visit with a booking and one without both open How did it go? from *Edit* and from *Add to the plan*; the screen writes no second `vet_visits` row (count asserted) and *Add to the plan* renders on a visit with no plan.
15. *(R3)* Reopening an older visit while a newer, unlinked course is active renders no chip on that course; no action on the reopened screen changes that course's `vet_visit_id`.
   > **⚠ AMENDED 2026-11-29 (CUL-2820, D3):** *Attach* on the visit page may set it when the course began on or after the visit's day and is tied to no other visit (CV-05.1, CV-05.6). No chip lights on it until it is linked.
16. *(R5)* Type in How did it go? after the visit exists, press back (and separately kill the app), reopen: the text is there. A reopen with no change writes nothing (`updated_at` unchanged).
17. *(R2)* Moving the recheck wheel writes nothing; *Set* writes `next_visit_at` and creates **zero** `vet_appointments` rows; the row reads "Not booked yet"; no Home strip, reminder or "Did it happen?" exists for an unbooked recheck.
18. *(R6)* *Extended* to 12 weeks moves the trial's end on the trial screen, the milestone and the vet report; no surface asks about the old end; the trial carries the visit link.
19. *(R7)* Each plan row on the visit opens its course or trial; an unasked question is listed by name; a result filed from the visit carries `vet_visit_id`; the share text contains only fields the record holds and no count.
20. *(R7)* On the visit day after the appointment time the strip's door is *How did it go?*; `guards/homeWrites.test.ts` stays green.
21. *(R1, R5)* Every reopened surface names the record's pet; switching the active pet mid-edit writes under the visit's pet.

---

## 8. PR plan — the run order (the Linear project carries the same table)

One PR per session; each with its DoD, the persona line, `code-reviewer` before push; `rls-privacy-reviewer` on VV-1 and VV-3; `pm-feature-review` on VV-6. Design authority: mock round 2.

| PR | Scope | Depends on | Decide on the fly (default marked) |
|---|---|---|---|
| **VV-0** | **The flag.** The seed migration (the next free number — 064 is Noticed N-1's) seeds `vet_visits` dark; the client key; the `BETA_REGISTRY` row; the `beta.tsx` case; the AC 0 snapshot harness. No consumer. | nothing — **start now** | Key name (`vet_visits` ✓ vs `vet_visit_companion`); whether the PM's uid is allowlisted at seed (no ✓ — a later config UPDATE, the 063 lesson). |
| **VV-1** | **The schema + plumbing.** `vet_appointments` (+ RLS, no DELETE verb, same-pet trigger), `vet_visits.deleted_at`, `medications.vet_visit_id` + `diet_trials.vet_visit_id` (+ their same-pet triggers). Local DDL, wipe set (children first), hydration order (parents first), the push queue, the enumerated `vet_visits` push gaining `deleted_at`, the two link mappers. Readers gain `deleted_at IS NULL` (report inert until CUL-19). `guards/visitReaders.test.ts`. Migration Safety Pre-flight. | VV-0 merged | `questions` JSON ✓ vs a child table; `notes_draft` on the appointment ✓ vs a phantom visit row; ship `deleted_at` now ✓ (the control waits) vs with VV-6. |
| **VV-2** | **The home.** Pet-tab "Vet visits" card (A1, incl. the zero-visit state), the list (E1), the empty state (E2), booking (E3, "Also for {pet}"), the visit detail read-only (D3 without ⋯), all behind the flag. | VV-1 | "Add" asks happened-or-booked first ✓ vs two buttons; time optional ✓; the card's position between Vet report and Vet Files ✓. |
| **VV-3** | **The medication write goes local-first.** `startRegimen()` in `lib/medicationSetup.ts` (the `startDietTrial` shape); `AddMedicationModal` calls it; `RegimenWritePayload` carries `vet_visit_id`; `StartTrialModal.onStarted` returns the id; `startDietTrial` takes `vetVisitId`. No visible change flag-off beyond offline now working on the Pet tab. **Parallel-safe with VV-2** (disjoint files). | VV-1 | Adopt local-first for every caller ✓ vs only the plan row (the modal's offline "Could not save" is the bug Jordan named). |
| **VV-4** | **The visit.** "At the vet" (C1: the draft autosave, the ticks, paperwork → Vet Files linked under the visit's pet), "How did it go?" (D1: record-aware rows, the one hosted `Modal`, the resume-on-focus ref for `/food-capture`, *Later*), the saved moment (D2), the visit as written (D3 with Edit). Replaces `app/vet-visit.tsx` behind the flag (the file itself goes at GA). | VV-2, VV-3 | The after-visit screen as a pushed route ✓ (so it may present one Modal) vs the modal presentation the old screen has; *Changed* opens the course edit ✓ vs a mini-form; *Switched* = end + start in one flow ✓; where the recheck's "in six weeks" is parsed (a date picker seeded at +6 weeks ✓ vs free text). |
| **VV-5** | **The moment + Get ready.** The Home strip under the Signal (A2) with the window constant, the ask-once state (A2b), *Add a question*; `/rundown` promoted to Get ready (B1) with "Worth raising" quoting the Signal, the questions block, one primary, ⋯ *Copy as text* + *Change the appointment*; Ask keeps its chips. **Parallel-safe with VV-4** after VV-2. | VV-2 | Window = 5 ✓ (3–7 ruled fine); the strip's slot — between the Signal and the trial strip ✓ vs after the med strips; the "Worth raising" source set (Signal findings + trial + no-end course + weight gap ✓) and cap (4 ✓); the *Copy as text* label ✓ vs *Keep a copy*. |
| **VV-6** | **History row + delete + the finish pass.** The timeline row type; the ⋯ *Delete* with its two-fact confirm **only if CUL-19 has deployed**; `nyx-voice` over every string; `pm-feature-review` (Jordan + Sam); the §7 AC walk; the on-device QA script on the PM's own appointment. | VV-4, VV-5 | Delete ships now with a confirm naming the report lag vs **waits for CUL-19** ✓ vs CUL-19 gains this reader as a third rider (also ✓ — file the rider either way). |
| **VV-GA** | **General availability.** The PM's GA call → `enabled: true` → the removal PR (the key, the registry row, `app/vet-visit.tsx`, Ask's `log-visit` tile) — never silent. | VV-6 + the PM's own dogfood pass | The bake period (the PM's next real visit ✓ vs a fixed date). |
| **VV-7** *(v1.x)* | **The recording.** Spikes S1/S2/S4 first; then the consent contract §6.3, purpose string, policy + App Privacy + Terms edits in the same PR; `rls-privacy-reviewer`. **After the App Store submission build is cut, never before.** | a shipped v1; G5 | The audible announcement (T&S default-on locked vs Designer tap-only — §9 conflict 3); which iOS floor (26 only ✓ vs the legacy engine if S2 passes). |
| **v2** | The summary, phrased questions; live suggestions only as an experiment — own spec after the D2-class ruling. | G6 | — |

**Critical path:** VV-0 → VV-1 → VV-2 → VV-4 → VV-6 → VV-GA. **Parallel lanes:** VV-3 ∥ VV-2; VV-5 ∥ VV-4. **The one shared file to expect a collision on:** `app/(tabs)/profile.tsx` (VV-2's card vs VV-3's modal change) — sequence or rebase. **Deploy needs:** none (no Edge Function changes; the report reader lands inert). **Held:** CUL-19 gates only the delete control.

**Per-session kickoff prompts:**
- *VV-0:* "Build VV-0 from `docs/nyx-vet-visits-requirements.md` §5.5 — the `vet_visits` rollout flag: the seed migration at the next free number (mirror 063 verbatim; 064 is taken by Noticed N-1), the client key, the registry row, the `beta.tsx` case, and the AC 0 flag-off snapshot harness. No consumer. Schema-isolated."
- *VV-1:* "Build VV-1 from §5.1–5.3, §5.6 — `vet_appointments` + the three links + `vet_visits.deleted_at` with their same-pet triggers, the local-first plumbing (wipe set in `lib/hydration.ts`, hydration order in `lib/sync.ts`, the enumerated push), the reader sweep, and `guards/visitReaders.test.ts`. Migration Safety Pre-flight in the PR body; `rls-privacy-reviewer` mandatory."
- *VV-2 → VV-5:* "Build VV-{n} from §4.1 / §8 against mock round 2 (`docs/culprit-vet-visits-mockups.html`). Check the issue's *Decide on the fly* section and §0 before deviating from any frame."
- *VV-6:* "Run VV-6 from §8 — the History row, the delete control if CUL-19 has run, the voice pass, `pm-feature-review`, the §7 AC walk, the Manual QA script on the PM's own appointment."

---

### 8.1 Correct the visit — the run order (CUL-2820; the Linear project **Vet visits: the visit can be corrected** carries the same table)

Forecast 13 rows, ruled 2026-11-29; at 14 the fork returns to the PM. ACs per row are §4.5. Every row: one PR, `code-reviewer` before push, the issue's own reviewers.

| Row | Issue | What it is | After | Done when | Verify with |
|---|---|---|---|---|---|
| 01 | CUL-2820 | The rounds, this amendment, the run order | — | Round 2 ratified, §4.5 approved, the run order rewritten | `/design-critique` light; the PM's review |
| 02 | CUL-2817 | The one page: the Visited face | 01 | CV-02.1 to CV-02.8 pass; the Sep 16 visit's plan is in the first screen | Component tests on the 1,817-character fixture; `pm-feature-review` as Jordan |
| 03 | CUL-2931 | Schema: `vet_visits.questions` | 01 | The migration is applied and the column syncs both ways (CV-03) | Migration Safety Pre-flight; `rls-privacy-reviewer`; sync round trip |
| 04 | CUL-2818 | Questions at every stage | 02, 03 | A question can be corrected on all three faces and on a visit with no booking (CV-04) | Tests per face; `code-reviewer` |
| 05 | CUL-2821 | Attach, take off and move a med, trial or document | 02 | D3 holds and the report attributes each item to its current visit (CV-05) | `adversarial-reviewer`; report attribution tests |
| 06 | CUL-2822 | The recheck can be changed or cleared | 05 | A cleared recheck leaves no reader asking about it (CV-06) | `adversarial-reviewer`; each recheck reader on a cleared date |
| 07 | CUL-2823 | A cancelled booking comes back | 01 | *Undo*, *Didn't happen* and *Put it back* work; Home unchanged (CV-07) | `guards/homeWrites.test.ts`; restore tests |
| 08 | CUL-2824 | A booking moves to another pet | 07 | Only owner-typed content travels, only between the account's pets (CV-08) | `rls-privacy-reviewer`; same-pet trigger test |
| 09 | CUL-2928 | The vet area: one card, one page, one add | 02, 07 | One Vet card opens one vet page (CV-09) | `pm-feature-review` as Sam; component tests |
| 10 | CUL-2826 | A visit can be deleted | 04 | Soft delete behind one confirm; the booking returns with its questions; a talked about answer stops quieting Home (CV-10) | `rls-privacy-reviewer` and `adversarial-reviewer`; `guards/visitReaders.test.ts` |
| 11 | CUL-2929 | The one page: the Today face | 04 | Notes, ticks, answers, paperwork, the plan and Save on the day (CV-11) | Kill and relaunch test; `pm-feature-review` as Jordan |
| 12 | CUL-2930 | The one page: the Booked face | 11 | To raise, notes, the reminder state and the report before the day (CV-12) | AC 4 and AC 5 carried; component tests |
| 13 | CUL-2825 | Every door lands on the one page; the old screens retire | 09, 12 | Every door opens the one page and the old routes are gone (CV-13) | A route guard listing every door; `pm-feature-review` |

**Critical path to a visit the PM can read and correct:** 01 → 02 → 03 → 04 → 05. **Never at the same time:** 02, 04, 10, 11 and 12 (the page); 05 and 06 (the plan sheets); 07, 08 and 09 (the appointment writers and `app/vet-visits/index.tsx`); 13 last. **Allowed together once 01 merges:** 02, 03 and 07.

## 9. Persona positions & recorded conflicts

- **Designer:** the lifecycle shape; a state strip inside a window, never a standing entry; one primary on Get ready; structured fields over rich text; the empty state as the primary screen. *Condition met:* the strip under the Signal; the ask-once state.
- **Dir. of Engineering:** `vet_appointments` (the reader set is the argument); the medication write local-first before a plan row may open it; the hosted single Modal; no microphone in the submission binary; the delete control waits for CUL-19.
- **Data Scientist:** visits are provenance anchors, never counts; the reader guard; triggers on both links; "Worth raising" quotes, never re-derives; `questions` as JSON is acceptable until something counts them; the draft has a home.
- **Dr. Chen:** *Stopped* / *Ended · Switched* on the plan rows (the recheck is where a failed course or trial is ended); the recheck date lands as an appointment that reappears on Home; the rundown is not for the vet — the report is.
- **Jordan:** two taps and zero typing in the parking lot; *Later* on every row; Get ready stays the day's primary door; the photo one tap from the visit; "Worth raising" never more than four.
- **Sam:** the intake card leads; "Also for Juniper" at booking; "add the food to the library" beside "start a trial"; never *fussy / picky / preference* about a decline; each pet's Home shows its own appointment.
- **QA:** AC 0, 4, 7, 9 and 11 get explicit verification steps; the same-day lag is asserted, not assumed; the offline med write is the condition.
- **Product Owner:** own project after the submission cut, beside Noticed; VV-5's early ride needs its own dependency line (it has one: VV-2); CUL-253 / CUL-397 / CUL-467 / CUL-206 / CUL-216 linked and left open; CUL-878 closed by the rulings.
- **Trust & Safety:** §6 in full; the disclosures-in-the-same-PR rule; the written soft-vs-hard-delete line; VV-7 after the submission cut.

**Recorded conflict 1 — live suggestions in the room: punted by the PM (2026-09-10).** Dr. Chen / Jordan / Designer / Engineer's dissent stands as the reason; a v2 experiment only if real visits show the pre-visit list insufficient.

**Recorded conflict 2 — recording in v1: ruled v1.x (G5, 2026-09-10).** The AI-first instinct is preserved as VV-7's mandate, after the submission cut.

**Recorded conflict 3 — the audible announcement at the start of a recording (v1.x, VV-7):**
> **Trust & Safety:** the acknowledgment tap is the owner's *claim*; the spoken line captured in the audio is the *record* that the room was told — the only element that maps onto a statutory consent form (Washington), Oregon's "specifically informed", and Apple's own call-recording precedent. Default on, not user-disableable.
> **Designer:** a phone announcing itself in a small exam room is socially awkward and will make owners skip the feature; the tap already carries the consent, and the visible recording state is honest.
> **Dr. Chen:** the announcement is what makes the clinic staff comfortable; the vet-side scribes ask out loud too.
> **PM decision needed at VV-7:** default-on and locked (T&S), default-on with a settings opt-out (compromise), or tap-only (Designer). No v1 impact.

---

## 10. Parked (not dropped)

- **Files and Visits as two cards** — "it's now weird to have files as well as visits" (PM, tabled). A later question about whether Vet Files becomes a section inside Visits.
- **The visit delete control** — VV-6, only once CUL-19 has deployed the reader (or with an honest lag line; decided on the issue).
- **The report's "Visits" appendix line** — v1.x, rides CUL-19.
- **Appointment reminders** — CUL-253, unblocked by VV-1; stays under the notification foundation.
- **Calendar write** (EventKit) — a permission and a new capture class; own discovery.
- **Share-sheet import** (CUL-467's fix) — the clinic-scribe client summary is the first document class it should be designed around.
- **Offering the recording from the prep card in the waiting room** — VV-7's design, not v1.
- **"What we changed" hand-back to the clinic** — composes with CUL-397 and the report's share.
- **Multi-pet appointments as a linked pair** — two rows today.
- **Household** — follows B-292.
- **Live suggestions** — conflict 1.

---

## 11. Follow-ups & flagged doc edits (Tier 2 — PM confirmation before writing)

- `docs/legal/attorney-brief.md`: §6.4's questions as a "recording feature" addendum; the LLC becomes a prerequisite of the microphone release — **proposed, gated on VV-7.**
- `docs/legal/privacy-policy.md`, `docs/legal/terms-of-service.md`, `docs/app-privacy-answers.md` — **written in VV-7's PR, not before.**
- `docs/nyx-vet-report-requirements.md` §6: a soft-deleted visit is excluded from rung 1 — **lands with VV-1.**
- `docs/nyx-ask-requirements.md` §3.3: the rundown gains a second door, a "Worth raising" block and the demoted share — **lands with VV-5**; CUL-206 gets a comment.
- `docs/nyx-notifications-v2-requirements.md:108` and CUL-253: the "column vs tiny table" question is answered by G3 — **comment on CUL-253.**
- `docs/nyx-medication-logging-requirements.md`: the regimen write goes local-first — **lands with VV-3.**
- CLAUDE.md Read-These row: updated to v1.0 BUILD-READY (Tier 1, inline).

---

## 12. Version history

| Version | Date | Summary |
|---|---|---|
| 0.1 | 2026-09-09 | Discovery draft from the PM brainstorm: the code audit, the lifecycle proposal, the G1–G7 briefs, the recording contract, mock round 1. |
| 1.0 | 2026-09-10 | **BUILD-READY.** The PM's round-1 reactions applied as rulings (G0 the toggle, G1–G7, the window, the demoted share, the photo's home, the record-aware plan rows); nine isolated persona interviews (2 BUILD · 7 BUILD WITH CONDITIONS · 0 DON'T BUILD) folded in as rules and on-the-fly decisions; **premises corrected at file:line** — the medication setup is a remote-first Modal, not a route (→ VV-3); the report's rung skips today/future (→ the same-day lag and the saved-moment copy); the wipe set lives in `lib/hydration.ts` and the hydration order in `lib/sync.ts`; the `vet_visits` push enumerates columns; the C1 draft had no home (→ `notes_draft`); the two new links need same-pet triggers; the delete control waits for CUL-19. Mock round 2 as one proposal; the VV-0 → VV-GA run order with a decide-on-the-fly column. |
| 1.3 | 2026-09-28 | **AC 10 amended** (CUL-1139, the Engines v3 care state): the Signal engine's shell may read visit and appointment dates and the owner's acknowledgement rows by column list; no visit enters a count. §5.6 and AC 10 carry ⚠ markers. Spec: `docs/nyx-care-state-requirements.md`. |
| 1.5 | 2026-10-05 | **Design v2 GA** (CUL-1071, PM-approved): G6 and §4.1 record the one read path for *Worth raising* (GC-4): each counted finding's sentence as its Signal screen states it (CUL-1570, `readScreenSentences`), the cached sentence when that read stalls past its 4s bound or throws. The redesign-off branch is gone. Inline under ⚠ GA markers. |
| 1.6 | 2026-11-14 | **After the visit (§4.4, CUL-2756).** The PM's rulings R1 to R4 on CUL-2755 plus the review's R5 to R7: a saved visit reopens by id, fields save as typed, the recheck is a date until booked, *Extended* on the trial, live rows, results and share on the visit, a one-tap finish on the day. §4.1 After and The visit afterwards carry ⚠ markers; ACs 14 to 21. Frames: `docs/culprit-after-the-visit-mockups.html` (build ready). |
| 1.7 | 2026-11-29 | **Correct the visit (§0.4, §4.5, §8.1, CUL-2820).** The PM's rulings D1 to D6 and the 13-row size: the one page scheduled, corrections in place, D3's attach rule, *Undo* plus *Didn't happen* for a cancelled booking, bookings-only pet moves, the soft delete returning its booking, and `vet_visits.questions` for a visit with no booking. Numbered ACs CV-02 to CV-13. After the round 2 critique (`docs/correct-the-visit-critique-2026-11.md`), its corrections as team calls and the PM's O1 to O3: D3 widened to a running window bounded at the next visit, in-room photos go with a deleted visit, a deleted booked visit's notes go back to its booking. §4.4 R3, R4, §5.1 and AC 15 carry ⚠ markers. Frames: `docs/culprit-correct-the-visit-mockups.html` round 2 (build ready). |
| 1.8 | 2026-12-02 | **Row 13 (CUL-2825).** CV-13.2 amended: `after.tsx` stays as the contact screen only (the PM's go, option 1). CV-13.4 added: *Talked about it* per open concern on the Visited face (the PM's ruling on CUL-2941, option 1). CV-13.5 added: the Today face draws *Worth raising*. |
| 1.9 | 2026-12-08 | **The visit summary's reader (ruling O2, CUL-3024).** AC 10 gains one excused reader, `summarize-visit`, the only one that reads a visit's words, on the owner's tap, by pinned columns. G6's "never read by a model" narrows to "except on the owner's tap, by the visit summary". ⚠ markers on G6 and AC 10. |
