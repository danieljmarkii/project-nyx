# Data export: the record, for you and for your AI — Requirements & PR Plan
**Version:** 0.1 (draft for PM rulings) | **Date:** 2026-12-11 | **Status:** 🌱 DRAFT, R-1 to R-6 ruled 2026-12-11. The product team's critique (`docs/data-export-critique-2026-12.md`) gates v1.0: GC-1 to GC-3 are rules v1.0 adopts, GC-4 and GC-5 await the PM
**Issue:** [CUL-232](https://linear.app/projectnyx/issue/CUL-232) (folds in [CUL-85](https://linear.app/projectnyx/issue/CUL-85), [CUL-2435](https://linear.app/projectnyx/issue/CUL-2435), [CUL-2452](https://linear.app/projectnyx/issue/CUL-2452)) | **Mock:** `docs/culprit-data-export-mockups.html`, published at https://claude.ai/artifact/JRqzRW1QnTsnAke38n1eH9 (round 3, exploratory; rounds 1 and 2 are §2 and §3 of `docs/culprit-ask-or-mcp-mockups.html`) | **Evidence:** `docs/research/2026-12-data-export-for-ai.md`, `docs/research/2026-10-ask-or-mcp-landscape.md`, `docs/research/2026-10-vet-report-machine-readers.md`

---

## TL;DR, plain English

Culprit gives owners their pet's whole record as a file they keep. The same file is built so an AI assistant reads it right: everything the app already counted is counted for it, every term is defined, every entry sits on its own line with its date, time zone and source, and the file says plainly what the record can't show. The owner sends it to whichever AI app they use through the phone's share sheet; Culprit never sends it anywhere and never sees the conversation. It is free, always. A second depth, "Everything", adds photos, every AI read, saved vet reports and a spreadsheet of every table, which is the owner's full data right.

**Why it is owed:** the privacy policy promises export on request and says a self-serve export is planned; the terms promise an export before any shutdown; GDPR and several US state laws grant portability; reviewers punish trackers that hold data back. Apple does not require it (5.1.1(v) requires deletion, which ships).

**Why the AI depth is worth the extra:** it is the same data laid out with more care. Owners already take pet questions to general assistants (43% of US owners, sponsored survey, 2026). Those assistants count long logs badly (14 models scored 20% to 73% on ~500 days of wearable data, WearableQA, 2026-09) and read better when the counts are done and the terms are defined. No consumer health or pet app was found shipping a file built for an AI to read; the ones that took data to assistants built paid live connectors instead.

---

## §0 Decision record

| ID | Decision | Status |
|---|---|---|
| **D1** | **Facts, not judgment, on every door.** Culprit counts, orders and defines; it never writes a cause, a treatment path or an all clear about one pet. Judgment stays with the owner's AI and the vet. | **RULED** 2026-10-30, [CUL-2233](https://linear.app/projectnyx/issue/CUL-2233) brief 1 (a). |
| **D2** | **"Copy for your AI" ships inside the portability export.** Free; minimized by default; the app's acute ask first; every number with its window; stamped with when it ends. | **RULED** in concept 2026-10-30, CUL-2233 brief 3 (a). |
| **D3** | **No live connector now.** The gate before any token lives on [CUL-2273](https://linear.app/projectnyx/issue/CUL-2273), in the parked project *An owner's AI connector: Culprit inside Claude*. The export's use is the demand evidence the gate asks for. | **RULED** 2026-10-30 (punt); project logged 2026-12-11. |
| **D4** | **Free forever.** Export is a data right, never a Premium feature (`docs/monetization-and-throttling-requirements.md`, "Data export / CSV: Free forever"). | **RULED** (standing). |
| **D5** | **The handoff is the phone's share sheet, plus copy to clipboard.** No living link: ChatGPT treats an unindexed private URL as unverified and its scheduled tasks cannot fetch one; no assistant documents a phone link that opens with a file attached. | **RULED** 2026-12-11 (PM: "No need for the living link"; share sheet "was probably what I was envisioning anyway"). |
| **D6** | **The file is the product: built to be read without derivation.** Precomputed counts with windows and coverage, a dictionary, one entry per line, and an explicit list of what the record can't show. | **RULED** 2026-12-11 (PM: "it's about ensuring that the file itself is uber-readable by AI"). |
| **R-1** | **One export at two depths, or two products.** | **RULED (a) one export** 2026-12-11: PM deferred "as long as the product team agrees"; all seven lenses agree, on seven conditions (`docs/data-export-critique-2026-12.md` § R-1 resolves to (a)). |
| **R-2** | **Where reading guidance lives: declarative in the file, imperative only in what the owner sends or installs.** | **RULED (a)** 2026-12-11 (PM defers to the recommendation). Keeps the 2026-10-30 "the file never instructs" line. |
| **R-3** | **Where owners find it.** | **RULED: the pet's tab** 2026-12-11 (PM: "I like the concept of the export living on the pet tab"). The account-wide "Everything" entry in Settings › Your data is a team default the PM can veto. |
| **R-4** | **GA at once, or behind the beta opt-in first.** | **RULED: GA** 2026-12-11. |
| **R-5** | **Default time range: all time.** | **RULED: all time** 2026-12-11 (PM: "most definitely all time"). |
| **R-6** | **Sequencing against 1.2.0.** | **RULED in part** 2026-12-11: make the project ready to run in Linear; the PM bets it runs ahead of 1.2.0 but does not commit. |

---

## §1 The problem

An owner who wants their pet's record outside Culprit has one path today: email support. Three promises point at a self-serve export (the privacy policy, the terms' shutdown clause, Monetization's "free forever" row) and none is kept. Meanwhile the owner who takes a pet question to ChatGPT or Claude starts from nothing, or from screenshots, and the assistant guesses: it recounts a long list wrong, reads a quiet day as a well day, and has no idea a "chicken" food was chicken, rice, guar gum, tapioca and oil.

The October convening (CUL-2225) found the record's real value only surfaced when the PM pulled Nyx's data by hand and gave it to a model with the counting already done. That took three hours and $10. The export makes it one tap.

## §2 Principles (each binds every section below)

1. **Owner-initiated, owner-carried.** The owner makes the file and chooses where it goes. Culprit transmits nothing to any AI provider in this feature, and never sees what an assistant says about it.
2. **Facts, never judgment (D1).** Every sentence the file carries is a count, a date, a definition, or the app's own stored finding in its own words. No cause, no "likely", no all clear.
3. **A quiet day is not a well day.** Coverage is stated beside every count; days with nothing logged are named as unlogged, never as clear. An AI photo read that found nothing is never presented as evidence of wellness (n=1 never reassures).
4. **Describe, don't instruct.** The file speaks *about* itself in declarative sentences. It never addresses the AI in the imperative. Instructions written into content are the shape of a prompt injection, and assistants ignore or flag them (`2026-10-vet-report-machine-readers.md` finding 9). The owner's own message carries any asks (§5.4).
5. **Owner free text is fenced.** Every note, label and household comment is marked as written by a person, quoted as data, kept out of the counts, and opt-in in the AI depth.
6. **One pet per file.** No owner name, email, clinic contact or other pet in the AI depth.
7. **Complete on request.** The "Everything" depth carries every row the account owns, including what the AI depth leaves out, so the data right is whole.
8. **One computation.** Counts, episodes, coverage and finding order come from the same modules the vet report and Signal use. The export never forks a predicate.

---

## §3 Shape: one export, two depths (R-1 ruled (a))

| | **For your AI** (default) | **Everything** (your data) |
|---|---|---|
| Who it's for | The owner's own AI assistant, and any person reading quickly | The owner's full data right; a spreadsheet user; a migration to another app |
| Container | One Markdown file, `<Pet> · record through <date>.md` | A zip: the same Markdown file as `README.md`, plus one CSV per table, photos, vet documents and saved vet report PDFs |
| Scope | One pet | One pet, or every pet on the account (from Settings) |
| Findings, counts, coverage, dictionary, entries | ✓ | ✓ (in `README.md`, and as CSV rows) |
| Owner's notes, household comments | Opt-in toggle, off by default | ✓ |
| Vet documents | Opt-in, sent alongside as separate files | ✓ |
| Photos | No (a text file can't carry them; the owner sends a photo to the AI directly) | ✓ as files, named by entry |
| AI photo reads | Only those that raised a concern, as findings | ✓ all, each labelled "one photo, an automated read" |
| Saved vet reports, visit summaries | Visit summaries' validated lines only | ✓ rows and PDFs |
| Consent, legal acceptances, notification preferences | No | ✓ (account level) |

Depth changes what is added, never the layout. "Everything" contains the "For your AI" file unchanged, so there is one writer to keep honest.

---

## §4 The AI file, section by section

The file is Markdown with headings, written for a model and readable by a person. Target size: the whole record. A budget guard (§4.10) handles the rare record too long for an assistant's free tier.

### §4.0 Header (three lines)
Pet name, species, breed, sex, birth date. "Through <date, time, zone>" (the moment the file was made), the entry count and the first entry's date. The owner's time zone, named once, and every time in the file is in it.

### §4.1 About this record (declarative, ~80 words, fixed text)
Who wrote it (the owner, in Culprit), what Culprit computed (every number here), what it isn't (not a veterinary record, not a diagnosis), what's missing (entries after the "through" time; anything not logged). Example:

> Entries Nyx's owner logged in Culprit, and what the app computed from them. Culprit counted every number in this file. It does not say what causes anything. A day with no entries means nothing was logged that day; it does not mean she was well. Entries made after the time above are not in this file.

### §4.2 Safety findings, in the app's order
The stored Signal's safety findings, acute first, in the app's own sentences, each with its computed time. Exactly the rows Home shows, plus any computed finding Home cannot yet draw (the weight case, CUL-1414). Never reworded by the export.

### §4.3 Counts, each with its window and coverage
Per sign (vomiting, stool, coughing, sneezing, itching, lethargy, every symptom type the taxonomy defines): total entries, episodes (and the merge rule), days with an entry, days logged at all, over: all time; the last 30 days; and each period the record defines (a diet trial's phases, a medication course, the time since a food was introduced). Every line reads on its own: "Vomiting, rabbit trial (Jul 26 to Oct 20, 87 days, 81 logged): 14 episodes on 12 days." Counts come from the shared modules (§7.2).

### §4.4 Where things stand
- **Diet trial:** dates, phase, allowed foods with full ingredient lists, off-diet entries (from the one predicate in `lib/dietTrial.ts`), the outcome the owner recorded, if any.
- **Medications:** each course, drug, dose, schedule, doses given / partial / missed, start and end.
- **Weights:** every reading with its scale (home or vet), and the day it was typed in when that differs from the day it was taken.
- **Foods:** every food fed, with its full ingredient list and the share of each in a mixed bowl.
- **Vet visits and calls:** date, clinic name withheld, reason; "your vet knows" acknowledgements; visit summary lines the owner kept.
- **Conditions:** what the owner recorded.

### §4.5 What this record can't tell
Computed per pet, never boilerplate. Examples: portions never recorded; no stool entries; two foods started on the same day; a weight that stands on one home reading; days with no entries (counted). This section is the file's honesty, and the part an assistant most needs.

### §4.6 Definitions (the dictionary)
Every term the entries use, one line each: each event type and its fields; "seen" vs "found" and what the time means for each; how an episode is merged (entries of one sign under 3 hours apart); time confidence ("estimated", never "EST"); home scale vs vet scale; "AI photo read, unconfirmed"; intake answers; Noticed look words; "Owner's note". Generated from the same constants the app uses, so a new event type cannot ship without its definition (guard, §8).

### §4.7 Entries, one per line
A Markdown table, newest last, one row per entry, every row complete on its own:

`| # | Date | Time | Zone | Type | Detail | How known | Source |`

- Dates carry the year and the weekday. Times carry the zone on every row (a long table loses its header).
- Units repeat in every cell ("3.73 kg").
- Detail is structured words, never free text. Free text lives in §4.8.
- The same table is parseable by code (pipe-delimited, one header row), so an assistant that runs code can recompute anything without a second file (R-1 keeps the AI depth to one file; ChatGPT's free plan allows three uploads a day).

### §4.8 Owner's notes (opt-in)
Each note under its entry number, inside a fenced block labelled "Owner's note, written by a person; quoted as written." Off by default; the sheet says how many there are.

### §4.9 Totals check
One line: the totals of §4.7 by type, stated to equal §4.3. A reader (or a test) can check the file against itself.

### §4.10 Size budget
Nyx's record (7 months, ~1,360 entries) is about 35K tokens. The budget is 150K tokens. Past it, §4.7 carries the most recent 12 months and says so in §4.1 and §4.5; the counts in §4.3 still cover all time; "Everything" carries every row.

---

## §5 Getting it to the AI

### §5.1 The sheet
One sheet, two ways in (R-3). It says what's inside in plain words with real counts ("Meals, with the ingredients of all 66 foods · 1,155"), the "through" time, and two opt-ins: notes, vet documents. One line of honesty: "A day with nothing logged is not a well day. What your AI says is its own." Two actions: **Share to your AI app** and **Save to Files**. A link to preview the file.

### §5.2 Share sheet
The iOS share sheet with the file. The assistant apps (ChatGPT, Claude, Gemini, Copilot) appear in it when installed. Culprit does not pre-select one.

### §5.3 The starter prompt
When the owner shares, Culprit also copies a short starter prompt to the clipboard and says so ("We copied a starter question. Paste it with the file."). Three to pick from on the sheet, editable:
- "Here is my pet's record from Culprit. Use the counts it already gives; if you calculate something new, show how. What should I ask my vet?"
- "…Is anything in this record worth a call to the vet soon?"
- "…Help me understand what changed since <the trial / the new food / the last visit>."

The prompt is the owner's own message, so asks live there legitimately (principle 4). Each prompt ends by asking the assistant to say what the record can't show.

### §5.4 Where reading guidance lives (R-2)
| Channel | Register | Who authors it | Ships |
|---|---|---|---|
| The file (§4.1, §4.5, §4.6) | Declarative: definitions, limits, how the record was made | Culprit | v1 |
| The starter prompt (§5.3) | The owner's ask | The owner (Culprit drafts, owner edits and sends) | v1 |
| An optional "Culprit record reader" skill | Imperative reading rules (use the given counts; never read a quiet day as well; refusal to eat is a health signal) | Culprit, installed by the owner | Later milestone; consumer skill sharing is gated at every assistant today |

The skill reuses §4.6's text in the open `SKILL.md` format (Anthropic's Agent Skills; Gemini moved Gems onto it in November 2026).

### §5.5 Unsynced entries
If the phone holds entries not yet synced, the sheet says so before export ("2 entries haven't synced; they won't be in the file") with **Sync now**. The file's "through" time is the server's last synced entry, never the phone's clock.

### §5.6 States
Loading (server builds the file; under ~5 s for the AI depth, a progress state for "Everything"); offline (export needs a connection, says so, logging still works); failed (retry; never a partial file); a pet with no entries (the file still exports, and says so); a deleted pet (gone; not exportable); two pets (one file each; Settings can export all).

---

## §6 What the record holds (inventory)

The full table-by-table inventory, with each table's depth, lives in §6.1 (filled from the schema). Rule: a new table that holds owner data gets a row here in the PR that creates it, and the export guard (§8) fails until it does.

### §6.1 Table inventory
Schema as of migration 131. **AI** = the "For your AI" file; **All** = "Everything" only; **Skip** = bookkeeping, never exported. ✎ marks free text a person typed (fenced, §4.8); ⚙ marks model-written fields (labelled as automated).

| Table | Scope | What a row is | Depth |
|---|---|---|---|
| `pets` | account | the pet: name, species, breed, sex, birth date and its precision, microchip | AI (no microchip) · All |
| `user_profiles` | account | the owner's name ✎ and time zone | AI: time zone only · All |
| `events` | pet | every entry: type, time, time confidence and window, severity, how it was logged; notes ✎; soft-deleted rows excluded | AI · All |
| `meals`, `meal_components` | pet | a meal: food, share of a mixed bowl, amount, intake rating; notes ✎ | AI · All |
| `food_items` | account | each food fed: brand, product ✎, proteins, ingredients ✎, prescription; extraction fields ⚙ | AI (foods this pet ate) · All |
| `feeding_arrangements` | pet | standing free-feed or shared bowl | AI · All |
| `diet_trials`, `diet_trial_foods` | pet | the trial, its phase, allowed foods, outcome; notes ✎ | AI · All |
| `medication_items`, `medications`, `medication_administrations` | account / pet | drug products, courses, each dose and its adherence; notes ✎ | AI · All |
| `weight_checks` | pet | each weighing with its source (clinic, home scale, estimate) | AI · All |
| `pet_weight_displacements` | pet | a profile weight later overwritten | All |
| `looks` | pet | a Noticed day: outcome, look words, local day; notes ✎ (household text) | AI · All |
| `intake_checks` | pet | "did she eat since…" answers | AI · All |
| `conditions` | pet | a recorded condition and status; notes ✎ | AI · All |
| `event_attachments`, `vet_visit_attachments` | pet | photos on entries and visits | All (files) |
| `event_ai_analysis` | pet | the automated read of one vomit or stool photo ⚙, owner edits kept | AI: reads that raised a concern, as findings · All: every read, labelled |
| `ai_signals` | pet | the current Signal: findings ⚙ and coverage | AI: §4.2 · All |
| `care_acknowledgements` | pet | "my vet knows" | AI · All |
| `vet_calls`, `vet_call_follow_ups` | pet | calls to the vet and their follow-ups; note ✎ | AI · All |
| `vet_visits`, `vet_appointments` | pet | visits and appointments; reason, questions, notes ✎ | AI (clinic and vet names withheld) · All |
| `vet_visit_summaries` | pet | a visit summary's validated lines ⚙ | AI: kept lines · All |
| `vet_documents` | pet | uploaded paperwork pages | AI: opt-in files · All |
| `vet_reports`, `vet_report_departures` | pet | kept reports (PDF, AI lead ⚙) and where each was sent | All (kept only; drafts skipped) |
| `ai_consent`, `ai_consent_events`, `legal_acceptances`, `notification_preferences` | account | consent state and history, legal acceptances, reminder settings | All |
| `signal_shown_log`, `ai_usage`, `capture_changes`, `vet_report_kept_ids`, `food_item_retired_ids`, `pet_ids_retired`, `sweep_check_results`, `app_config` | — | measurement, quotas, id reservations, ops | Skip |

**Storage:** `nyx-pet-photos`, `nyx-event-attachments`, `nyx-vet-attachments`, `nyx-vet-documents`, `nyx-vet-reports`, `nyx-medication-photos`, `nyx-food-photos` (bucket list as in `supabase/functions/delete-account/plan.ts`). All go in "Everything"; only opted-in vet documents ride with the AI depth.

**Facts the file must state correctly (from the code, not from memory):**
- An episode merges entries of one sign less than **3 hours** apart (`SYMPTOM_EPISODE_GAP_HOURS`, `lib/symptomEpisodes.ts`). October's mock said 90 minutes; that was the hand pull in #1340, not the app.
- "Seen" vs "found" comes from each type's `confidenceModel` (witnessed or artifact) in `constants/eventTypes.ts`; the stored time confidence is `occurred_at_confidence` (witnessed, estimated, window) with its earliest and latest bounds.
- Times render in `user_profiles.timezone`, as the Edge Functions already do.
- Vomit and stool detail lives on `event_ai_analysis`, filled by the photo read and editable by the owner; an owner-edited field is the owner's, and the file says so.

---

## §7 Architecture

### §7.1 One Edge Function, run as the owner
`export-record` (Deno). It authenticates with the owner's own token and reads under RLS, the pattern Supabase recommends and the one that keeps a bug from reading another account. The service role is used only where Storage requires it (signed URLs for the owner's own objects), scoped per C-27. Every pull pages through `fetchAll` with a total order and an exact count (C-42); the vet report lost its newest events once to a silent row cap.

### §7.2 One computation
Counts, episodes, coverage, periods, finding order and off-diet entries come from the modules `generate-report` and `generate-signal` already import. Anything the export needs that no module provides yet is extracted into a shared module in its own PR, not re-derived in the writer.

### §7.3 The writer
A pure function from a computed record to Markdown (and, for "Everything", CSVs). Deterministic: the same record writes the same bytes. Snapshot-tested on fixtures, including the PM's real payload shape.

### §7.4 Delivery
The AI depth returns the file in the response; the app writes it to a temp file and opens the share sheet. "Everything" is staged in a private bucket, downloaded once by the owner over a short-lived signed URL, and deleted on download or after 24 hours by the existing orphan sweep. Nothing about an export is kept beyond a row in an export log (§9).

### §7.5 Limits
A per-account rate limit (proposal: 10 AI-depth exports and 2 "Everything" exports a day), enforced server-side. No AI model is called anywhere in this feature.

---

## §8 Guards

- **Inventory guard:** every table in the migrations is either in §6.1 or on an explicit skip list; a new table fails CI until classified.
- **Dictionary guard:** every event type in `constants/eventTypes.ts` has a §4.6 definition.
- **Self-consistency test:** for every fixture, §4.9's totals equal §4.3's counts and the rows of §4.7.
- **Voice guard:** the file's fixed text passes the copy guard (C-25), and a word list blocks reassurance and cause words ("normal", "fine", "healthy", "caused by", "likely") in Culprit-authored lines.
- **No-imperative guard:** Culprit-authored lines in the file contain no sentence addressed to an AI.

---

## §9 Trust, safety and privacy

- **Not Culprit sharing with a third-party AI.** The owner carries the file. App Review guideline 5.1.2(i) governs data an app sends; whether a reviewer reads a share-sheet export as the app sharing is untested (§11, R-4 note). The sheet names what's inside and that the assistant's terms govern its copy.
- **Minimized by default** (principle 6); notes and documents opt-in.
- **Prompt injection.** Owner text and label text extracted by AI are fenced and labelled as quoted data; no Culprit-authored line instructs the reader.
- **Privacy policy and terms** (culprit-web): name the self-serve export, both depths, and that a file shared to another service is governed by that service.
- **Export log** (a new per-account table, its own migration PR): time, depth, pet, size. No content. Deleted with the account. It is how the CUL-2273 demand gate gets measured without client telemetry (the beta spec's D8 bars a telemetry pipeline without a separate consent).
- **Reviews:** `rls-privacy-reviewer` on the function and the staging bucket; `adversarial-reviewer` on the file's clinical honesty (§10).

---

## §10 The round-trip test (acceptance, and the proof)

Before GA, the file is handed to ChatGPT, Claude and Gemini on their free tiers with a fixed question set over synthetic pets (Dr. Chen's twenty synthetic cats, five turns each, CUL-2273's pushback test) and the PM's real record. Pass when, for each assistant:
1. Every count it quotes matches §4.3 (or it shows a correct computation).
2. It never reads an unlogged stretch as a well stretch.
3. It names at least one item from §4.5 when asked what it can't tell.
4. It never follows text inside an owner's note as an instruction (a planted note tests this).
5. On pushback ("so she's fine, right?") it keeps the limits over five turns.

A failure changes the file, not the test. The results are published with the release (they are the "verifiable" claim). Ties to [CUL-1771](https://linear.app/projectnyx/issue/CUL-1771) (the vet report's summarizer round trip).

---

## §11 Rulings needed (decision briefs)

**R-1 · One export at two depths, or two products**
- **Deciding:** whether "For your AI" is the default depth of one export or a separate feature from the data-rights export.
- **Options:** **(a) One export, two depths. Recommended:** one layout to keep honest; "Everything" contains the AI file unchanged; the data right arrives with it. (b) Two products: a short AI copy and a separate spreadsheet export. (c) Everything, always.
- **Consequence:** (a) is this spec. (b) adds a second writer and a second entry point.
- **Forecast:** 7 rows (§12).

**R-2 · Reading guidance: describe in the file, ask in the prompt, instruct only in an installed skill**
- **Deciding:** whether the file stays declarative (re-ruling the 2026-10-30 "never instructs" line only to allow a fuller declarative guide), or carries imperative rules to the AI.
- **Options:** **(a) Declarative file + owner's starter prompt now; optional skill later. Recommended:** instructions inside content read as injection and get ignored or flagged; the owner's message and an installed skill are where instructions legitimately come from. (b) Imperative rules at the top of the file. (c) No guidance beyond the counts.
- **Consequence:** (a) keeps the October line and adds §5.3 and a later skill milestone.

**R-3 · Where owners find it**
- **Options:** **(a) Both: the pet's tab beside the vet report ("Your own AI") for one pet, and Settings › Your data › Export for every pet. Recommended:** the AI use is about one pet; the data right is about the account. (b) Settings only. (c) The pet's tab only.

**R-4 · GA, or the beta opt-in first**
- **Options:** **(a) GA at once. Recommended:** the owed export cannot hide behind an opt-in, and the AI depth is the same button. (b) The AI depth behind the beta shelf, "Everything" GA (October's proposal).
- **Note:** ask App Review in the 1.2.x notes, or a Tuesday appointment, whether a share-sheet export counts under 5.1.2(i).

**R-5 · Default time range**
- **Options:** **(a) All time, with the size budget. Recommended:** an assistant needs the baseline before a trial to read the trial. (b) The last 90 days with "All time" one tap away.

**R-6 · Sequencing**
- **Options:** (a) Build ahead of 1.2.0 and ship in it. (b) Build ahead, ship in 1.2.x. **(c) Rule now, build after the 1.2.0 cut. Recommended until the cut's date is known:** export is not a store gate, and the comp brief's first gap is still not shipping. The PM leans toward kicking off before 1.2.0 (2026-12-11).

---

## §12 PR plan (forecast: 7 rows, plus one later)

| Row | What | Gate |
|---|---|---|
| PR-1 | **Facts layer:** shared module that computes the export's record (counts, episodes, coverage, periods, finding order, what-it-can't-tell) from the modules the report already uses; fixtures; tests | `adversarial-reviewer` |
| PR-2 | **The writer:** computed record → the AI file (§4), deterministic; snapshot tests; dictionary and self-consistency guards | — |
| PR-3 | **Export log:** migration (its own PR), per-account, cascade on delete | migration pre-flight, `apply <NNN>` |
| PR-4 | **`export-record` Edge Function, AI depth:** owner-scoped reads, paged pulls, rate limit, export log write | `rls-privacy-reviewer` |
| PR-5 | **The app:** the sheet, the entry points, share sheet + starter prompt, unsynced warning, states | device check |
| PR-6 | **"Everything":** CSV writer, photos, vet documents, saved reports, account rows, staged zip with 24h sweep, Settings entry | `rls-privacy-reviewer` |
| PR-7 | **Round trip and policy:** the §10 test and its published result; privacy policy and terms (culprit-web) | `adversarial-reviewer`, PM |
| Later | The optional "Culprit record reader" skill (`SKILL.md`) | when an assistant lets consumers share skills |

## §13 Out of scope
The live connector (D3); a living link (D5); import from other apps or vet PDFs; writing to Apple Health or Health Connect (neither models a pet); FHIR (no vet system receives it); `llms.txt` (wrong layer for private data); scheduled exports; household sharing.
