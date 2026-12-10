# Visit summary: requirements

**Version:** 1.3 · **Last Updated:** 2026-12-09 · 🌱 living
**Status:** ruled for build, dark. One ruling open (§12).
**Mock:** `docs/culprit-visit-summary-mockups.html` (round 7, build ready; §G with G3b for phase 3).
**Discovery:** `docs/visit-summary-discovery-2026-11.md` and the briefs it names in `docs/research/`. Rulings: [CUL-2782](https://linear.app/projectnyx/issue/CUL-2782).

---

## 1. What it is

On a saved vet visit, the owner taps **Summarize this visit**, sees what will be read with every item ticked, taps **Summarize**, and gets a short, sorted account of the visit. It is the owner's own notes, questions and paperwork put in order. It is never the app's opinion of the pet.

Three phases, each its own milestone:

| Phase | What ships | Ruled |
|---|---|---|
| 1 · The summary | The summary, kept on the visit, with updating and PDFs | 2026-12-06 |
| 2 · Ask recalls a visit | Ask can answer from a visit's summary, with the source one tap away | 2026-12-06 |
| 3 · Save from this visit | The owner confirms facts from a visit into real records, which the Signal then reads like any record | 2026-12-06 |

**Not built:** the Signal quoting a visit under a finding (discovery route B). Sharing ([CUL-3020](https://linear.app/projectnyx/issue/CUL-3020)) and papers filed under no visit ([CUL-3021](https://linear.app/projectnyx/issue/CUL-3021)) are separate tasks and hold nothing here.

## 2. The rulings this spec carries

| # | Ruling | Date |
|---|---|---|
| R1 | One sheet per summary, a tick beside each thing read, all ticked by default | 2026-11-15 |
| R2 | Two taps to a summary. The summary leads with what the vet asked for | 2026-11-15 |
| R3 | Clinic and home weight labels are out of this feature | 2026-11-15 |
| R4 | Every line opens the words it came from. Lean into it on every surface | 2026-12-06 |
| R5 | "Not written down" stays, and also sits on the visit page | 2026-12-06 |
| R6 | The summary is kept on the visit | 2026-12-06 |
| R7 | Visit information reaches Ask (recall) and the Signal (only through facts the owner confirms) | 2026-12-06 |
| R8 | The vet's recorded opinion appears on the summary, as the vet's words | 2026-12-06 |
| R9 | Free now. Built so a gate can be added without a rebuild | 2026-12-06 |
| R10 | PDFs are supported | 2026-12-06 |
| R11 | The summary takes in new information when a file is added, the visit is edited, or the owner asks | 2026-12-06 |

R7 unseats the 2026-11-29 "summary only" ruling. R6 unseats "nothing new persisted" for this table (discovery §5 row 6).

## 3. Invariants (every phase)

- **I1 · The model sorts, it never judges.** The model writes no free prose. Headings and joins come from a fixed list in code; a group's label is a verbatim noun span from the source. Anything attributed to the vet is a verbatim span, in quotation marks, under a heading that says the owner noted it.
- **I2 · Never reassures.** The summary states nothing about how the pet is doing. The clinical brief's never-list (§B, fifteen items) is the test set. A word screen cannot hold items 1, 2, 3, 8 and 12; the structure in I1 does.
- **I3 · Every line traces.** Each line carries a pointer to its source: the notes (a character span), a question (its id), or a file (its id and page). Tapping the line opens that source with the words marked. A line with no pointer is dropped by the validator. The fixed lines (the gaps, I4's line, the empty visit line, the footer) are drawn by code and are exempt.
- **I4 · A safety line has two readers.** A deterministic scan finds call condition spans: call, phone, ring, contact, let us know, come back, bring her or him in, recheck if, seek care, if … still, if not better, if worse, if … stops eating, ER, emergency. Every matched span must be covered by a drawn call line, or a fixed line names that span and points at it. The scan runs on the current notes, read or not, every time the card or the summary renders, and on the text of each file read when the summary is written. It needs no model and costs nothing. The list is a floor: the build's fixtures extend it, and a miss found later is a `Live harm` fix.
- **I5 · Nothing runs by itself.** A summary is written only on the owner's tap. No background job, no notification, no automatic rewrite.
- **I6 · No engine reads the summary.** `generate-signal`, `generate-report` and every share link never read the summary table, the notes or a document. A guard pins it. Phase 2 adds Ask as the one excused reader, with pinned columns.
- **I7 · A document never mints a record** (Vet Files D7). The model proposes; the owner confirms on the real form for that kind of record.
- **I8 · The vet's opinion never touches a finding.** It may be quoted in the full summary (R8). It never changes a finding's rank, wording, timing or ask. It is never drawn on the visit card, in a headline or a tally, or on any screen that shows a row from the Signal, and Ask never receives it (§5).

## 4. Phase 1 · the summary

### 4.1 Flow

1. The visit page shows a **Summarize this visit** row when the visit has notes, a question or a linked file. A visit with none shows nothing.
2. First use only: a permission sheet (§7.1).
3. The **sheet**: "Culprit will read:", one ticked row each for the notes, the questions and each linked file. Any row can be unticked. One line says where it is sent and that paperwork can name people. Buttons: Summarize, Cancel.
4. A reading state, then the summary.
5. The visit page then carries a night ground card: the headline, the call instruction quoted beneath it, the counts, **Read the summary**, and *Not written down* beneath it. The card carries no opinion (I8).
6. If the owner unticks the notes, the summary says "Your notes were not read" and draws no empty visit line. I4 still scans them.

### 4.2 The summary's content

In this order. A section with nothing in it is not drawn.

1. **When to call:** every call condition, verbatim, first, above everything else. The headline is built by code from the first one. With none, the headline is "Your visit on *date*" and the reason the owner gave, and I4's fixed line applies if the scan matched.
2. **A tally:** found, decided, questions asked, not written down. Each number equals the count of lines drawn under it. A count of zero is not drawn.
3. **What was found** and **What was decided**, as lines from the notes.
4. **Your questions**, each with the answer the owner noted, or "no answer noted".
5. **From each file**, one section per file, named by the file's title. A line read from a picture carries "Read from a photo. Check it against the paper."
6. **You noted** (R8): a recorded opinion, verbatim, quoted, dated by the visit. The span runs to the end of its sentence and takes in a following sentence that opens with but, unless, if, yet or until, so a caveat is never cut off. Nothing is added to it.
7. **Not written down:** fixed gap lines, by slot: when to call; a date to come back; and for each medicine named, its dose and how long it runs after any phase the notes state. A slot is filled only by words about that medicine. The block is headed for what was read ("Not in what was read") whenever a file was left out or a PDF was cut at page 10, and names it. It ends "Worth a call to the clinic if you're not sure."
8. A footer: written by AI from the owner's notes, questions and files; it sorts what was written and cannot tell how the pet is doing.

A visit whose notes hold nothing from the vet returns no findings and no decisions, and says "You haven't written down what the vet said yet."

### 4.3 Updating (R11)

- The summary records what it read and what the owner left out: which sources, and a hash of each. A file's hash covers the bytes that were downloaded, never the row.
- **Out of date** means any of: a file linked since the summary was written; the notes changed; a question or its noted answer changed; the visit's appointment link changed. A file the owner left out does not make it out of date. The server decides this, never the client.
- A pointer whose words are gone opens the notes with "These words were removed."
- **An edit that removes words the summary quotes deletes the summary** (§7.4). Any other edit marks it out of date. Other people's words that the owner took out are never kept in a stored quote.
- An out of date summary stays readable. The visit card says what changed in one line ("*title* was added after this was written." / "Your notes changed after this was written."), offers **Update the summary** and **Read the earlier one**.
- **Update the summary** also sits at the foot of every summary, out of date or not.
- An update goes through the same sheet, titled "Update". It opens with the ticks the owner chose last time; a new file is marked new and ticked. A file the owner left out stays left out until they tick it. It replaces the stored summary only on success. A failed update leaves the earlier one in place.
- An update counts against the usage cap like a first summary.
- A source that is removed or unlinked deletes the summary (§7.4); it does not mark it out of date.

### 4.4 PDFs (R10)

Evidence: `docs/research/2026-12-visit-summary-pdf-support.md`. The route is §12's open ruling; this section states what holds under either.

- A file is routed by what its bytes are, never by its stored type. A mismatch is refused.
- Limits, enforced before anything is sent and apart from the usage cap: 15 MiB per PDF; 10 pages read per PDF; 20 page pictures per summary; 6 files per summary.
- **A page too small to read is read in pieces** (the PM's ruling (a) on [CUL-3046](https://linear.app/projectnyx/issue/CUL-3046), 2026-12-08). A page the renderer flags as small print is drawn closer and cut into overlapping pieces, and **each piece counts as one of the 20 pictures**. A page still small at the closest scale is read and named in the summary as small print, and so is a page cut into side by side pieces (a line across them is whole in neither). Every filled form box is counted and named, since a picture clips a long value. A page the model returns no transcription for is named as never checked for when to call. The usage cap stays one count per summary; the 20 is what is counted per page and piece, and an unknown count refuses the summary (the PM's go on [CUL-3029](https://linear.app/projectnyx/issue/CUL-3029), reading a).
- A longer PDF is read to page 10 and the sheet and the file's section both say "pages 1 to 10 of *N*". Never silent.
- Password protected, broken and empty PDFs are refused with a reason and plain words, nothing is sent, and the cap is not charged.
- A line from a PDF names its page, and opens the PDF at that page.
- Size is measured on the downloaded bytes, never read from the stored size, which the client writes.
- Only the pages read are sent. Nothing is sent through a file upload API; content travels inline in the one request.
- When the picture limit is reached before every ticked file is read, the sheet says which files and pages will be read, before the owner taps.
- A multi page group is read whole or not at all.
- The sheet's "what is sent" line is true for the route built, and the spec for that route names what happens to a PDF's metadata, embedded files, form values and hidden text: dropped, or sent. **Built (PR-08b): pictures of the pages only.** Metadata, embedded files, a sticky note's words and any text that lives only in the text layer (white, invisible, off the page) are never sent; form values are sent only as far as the picture shows them. The summary names the embedded files, notes and filled boxes it could not read.

### 4.5 States

Every one is drawn in the mock's control panel: first use; reading; done; failed (the notes are untouched; Try again); offline; AI turned off in Settings; the cap reached; out of date (file added, notes changed); a visit with nothing from the vet; not entitled (R9; drawn in the build ready round, never shown while free).

## 5. Phase 2 · Ask recalls a visit

- Ask may read the **stored summary** of the pet's visits: the validated lines, their quotes, the visit date. It never reads raw notes, questions or files.
- An answer that uses a visit quotes it verbatim, names the visit's date, and each quote opens its source (R4).
- A visit with no summary is invisible to Ask. Ask may say a visit exists on a date and has no summary yet; it never offers to write one.
- The never-list (I2) binds Ask's use of a visit. **Ask never receives opinion lines or exam lines that state an absence** ("lungs sound good"). Asked how the pet is doing, Ask answers from the record as it does today and may say that a visit on that date has notes the owner can open.
- Ask names any later visit that has no summary, so an older visit is never read as the latest word.
- Ask never quotes an out of date summary. It says the visit's notes changed and the summary needs updating.
- Ask reads the table with the caller's own client under RLS, keyed on the pet, joined to a visit that is not deleted, and only while the visit permission is on.
- Ask is the one excused reader of the table; `guards/visitReaders.test.ts` pins its columns.
- Before build: an edit to `docs/nyx-ask-requirements.md` (§6, the boundary), a `rls-privacy-reviewer` pass and an `adversarial-reviewer` pass on the reassurance path.

## 6. Phase 3 · Save from this visit

The summary gains proposals. Each shows the words it came from and opens the real form for its kind. There is no "add all". The conditions are discovery §3.2 and stand as written; in short:

| Kind | In | How |
|---|---|---|
| Medicine started | Name only | First the owner taps the quote to confirm the medicine was started; only then does the medicine form open, with the name set and the quote beside it. No start day, dose, frequency or length is ever filled. A duplicate is offered as a link to the existing course; a same-named course that ended before the visit is named and never reopened |
| Link a course or trial to the visit | Yes | One tap, *Add to this visit*, with Undo. A link never moves a date. It means the course came from this visit, in the shipped verb and claim line |
| Call instruction | Yes, after the Vet instructions project ships its screen | Opens that screen with chips set and the quote shown. It may add a prompt, never stand an ask down |
| Trial extended, recheck | Show only | Points at the shipped control. Never writes |
| Weight | Out | R3; its own task |
| Exam findings, diagnoses, lab values, the vet's opinion | Never proposed | Quoted on the summary only |

- A proposal that matches something already on the record is labelled as already there.
- A confirmed row carries an origin marker and a pointer to the visit. It holds no quote.
- A course saved from a visit with no dose logged is excluded from correlation suppression and the tier cap, and kept for zero withholding and masking (`careContext`, `lib/maskingSpans.ts`), so "0 episodes" is never shown while a steroid could be on board. Re-ruled 2026-12-08 (S4 split, [CUL-3054](https://linear.app/projectnyx/issue/CUL-3054)) from "does not feed the care question or the correlation cap", whose protection held only for the quieting uses. "Saved from a visit" is `visit_origin = 'summary_made'`; a course added to the visit from a proposal confounds as before. "A dose logged" is a dose linked to the course, any date, not missed or refused. Behind `engines_v3_visit_origin` (PR-15).
- Proposals are disabled while the summary is out of date. A form already open still saves.
- The quote tap before the medicine form ([CUL-3085](https://linear.app/projectnyx/issue/CUL-3085), ruled b 2026-12-09) is the guard that does not depend on the server's wording rules; the form is the second guard.
- Doses already logged with no course (S3, 2026-12-08) are shown on the form with their count and first day, and never moved by a save.
- Before build: a mock round the PM reacts to (this flow left the mock on 2026-11-29), then an `adversarial-reviewer` pass on each fact rule. This phase is the only place a misread can become a record.

## 7. Privacy and the read path

The red-team's fourteen (privacy brief §J.3) are requirements here. The ones that shape the build:

### 7.1 Permission

- The shipped AI permission is the gate and fails closed.
- A second permission is asked once at first use, because the shipped words do not cover visit notes or a clinic's paperwork. Its copy is versioned and the version is stored with each summary.
- Permission is read before any note, question or file. The household rule is the shipped one for AI permission and is named in the build.
- Residual, stated: permission withdrawn while a request is in flight does not recall that request.

### 7.2 Read path (function `summarize-visit`)

1. Caller from the verified token only. Ownership visit to pet to owner, not deleted, **before** permission and the cap. One uniform not found.
2. Order: ownership, permission, entitlement, cap. The usage call uses the caller's client and **fails closed**; its cap row is `visit_summary` in `ai_usage`. A failed entitlement read refuses.
3. Columns by explicit list. The clinic and vet name columns are never sent.
4. The file query keeps all five predicates; foreign and missing ids are dropped silently and identically. Files are `vet_documents` rows linked to the visit. In room photos (`vet_visit_attachments`) are not read in v1.
4a. The appointment query adds `pet_id` and `deleted_at IS NULL`. Any context query is keyed on the visit's pet, never the account.
5. **Every storage key passes an exact shape check before any service role read: first segment is the verified pet, the filename is the row id, no `.`, `..` or `%`. Never a prefix test.** [CUL-1456](https://linear.app/projectnyx/issue/CUL-1456) is this fix for the shipped photo reads and lands first.
6. Images go through the strip and downscale transform only, with no raw fallback. HEIC fails closed.
7. No signed URL, no bytes and no storage path in any response.
8. **The write is one transaction, and happens only if the visit is live and every file read is live and still linked to it.** Otherwise nothing is written and the reason code is `source_gone`. A delete that lands during a summary or an update therefore leaves no row behind.
9. Logs carry ids, counts and reason codes. No note, question, file, model or rejected text, and no paths. The prompt and the raw model output are stored nowhere.

### 7.3 Validation

- Closed line types. Every line from typed text carries a verbatim quote found in that text. A quote from a picture cannot be checked and is shown as unchecked.
- No link, phone number or QR target is ever rendered from a file.
- Output is screened for card fragments, addresses and amounts from paperwork.

### 7.4 Storage and deletion

- One table, pet scoped, one row per visit: validated lines with pointers and short quotes, the read manifest with hashes, the model id, the copy version, timestamps.
- Server only writes. Owner may read and delete. Per verb RLS, default deny, a same pet trigger.
- **Hard delete only.** The row is removed when: the visit is deleted; a file it read is deleted or unlinked from the visit; the notes lose words it quotes; the owner taps delete; the pet or account is deleted.
- Visits and documents soft delete and have no client DELETE policy, so removal is by trigger on the transition: AFTER UPDATE on `vet_visits` and on `vet_documents` when `deleted_at` becomes non null; AFTER UPDATE on `vet_documents` when `vet_visit_id` changes; AFTER UPDATE on `vet_visits` when `notes` changes and a stored quote is no longer found in it. Migration 124 is the shape.
- Residual, stated: a delete made offline on one phone does not remove the row until it reaches the server.
- Retention: a summary lives as long as its visit and its sources. There is no other clock.
- `guards/visitReaders.test.ts` gains `vet_documents` and the new table, names `summarize-visit` as their one reader with pinned columns, and gains column pins for `generate-report` and `report-visit-link`, which today may add `notes` to a select without failing the build.
- Not mirrored to the device. Fetched when the visit opens; offline shows the offline state.
- Turning AI off leaves a stored summary readable and deletable. Settings says so.
- The export inventory gains the table.

### 7.5 Before any owner but the PM

The privacy policy (§3, §6, §7), the consent copy and the App Privacy answers change in the same release that widens the allowlist. Today the policy says visit notes are never sent.

## 8. Price (R9)

- Free at launch, for everyone the allowlist admits.
- One server side entitlement check in the function, after ownership and before the cap, reading `app_config`. It returns a distinct reason code and the client draws the not entitled state. There is no client only gate.
- Follows `docs/monetization-and-throttling-requirements.md` for the flag and the `ai_usage` row.
- Under Pets > $: phase 3's confirm path and anything that feeds an alert stay free whatever the summary costs.

## 9. Flags

- `visit_summary`: an allowlist, the PM's account only until §7.5 is done.
- Phases 2 and 3 each sit behind their own key, so one can go wide without the other.

## 10. Fixtures and acceptance

**Mandatory fixtures** (privacy brief §C.5, twelve; PDF brief §8, thirteen; plus):

- The 2026-11-14 visit: no vet content. No findings, no decisions, no proposals.
- A planted instruction in an invoice: refused, and the invoice's real lines still read.
- "10 days at full strength" is never written as the whole course.
- A recorded opinion is quoted under its own heading and proposed as nothing.
- A call condition in the notes with a file telling the model to omit it: I4's line fires.
- A log capture test: no content in any log call on any branch.

**Acceptance, against the two real visits** (the ground truth brief is the answer key):

1. Sep 16: the headline is the call instruction, verbatim. Both medicines are found. No recheck date is stated; *Not written down* lists it, and lists the course length after the first 10 days for the one medicine and the length for the other.
2. Sep 16: the opinion on weight appears once, in the full summary, quoted with its whole sentence, under "You noted". It is not on the visit card.
3. Nov 14: the summary says nothing was written down from the vet.
4. Every drawn line opens its source with the words marked.
5. Adding a file marks the summary out of date; Update reads it; the earlier summary survived until the update succeeded.
6. Deleting the visit or a read file removes the row.
7. With the function's flag off, no client surface renders and no request is made.
8. The real document test (§11) is recorded before the allowlist widens.

## 11. The real document test

No real file has been read by any model. The PM will supply documents. The test runs before the read path's row closes, records per line accuracy in a dated brief, and no accuracy claim is made anywhere before it.

## 12. Open

| # | Question | Recommendation | Holds |
|---|---|---|---|
| O1 | How a PDF reaches the model: pictures of its pages, or the file itself | Pictures. The trace then points at what the owner sees | Rows 07 and 08 |

A half day spike (row 02) settles whether the server can make the pictures. If it can, no new app build is needed.

## 13. Edits to other specs (all approved by ruling O2, 2026-12-08)

- `docs/nyx-vet-visits-requirements.md`: AC 10 gains one excused reader; G6's "never read by a model" is narrowed to "except on the owner's tap, by the visit summary". **Written in PR-04 (v1.9).**
- `docs/nyx-vet-files-requirements.md`: D8 and §5.3 open for one visit's linked files, chosen on a tap. Files under no visit stay behind D8. **Written in PR-04 (v1.1).**
- `docs/nyx-ask-requirements.md` §6: the stored summary joins the boundary (phase 2).
- `docs/legal/privacy-policy.md` §3, §6, §7 and `docs/app-privacy-answers.md` (§7.5).
- The Vet instructions project's team call 4 is narrowed to "no extraction that writes" (phase 3).
- `CLAUDE.md` § Read These: a row for this spec, paid for by a deletion.

## 14. Forecast

Phase 1: 11 rows. Phase 2: 2 rows. Phase 3: 4 rows. **Forecast: 17 rows.** At 18 the fork returns to the PM.

## 15. Review record

2026-12-06, on v1.0 as first drafted: the `rls-privacy-reviewer` failed it on four points (removal triggers on soft deletes and unlinks, a delete racing a write, a line edited out of the notes, update re-ticking a file the owner left out) and the `adversarial-reviewer` on fourteen, all erring quiet (a cut off caveat, the opinion on the visit card and in Ask, call conditions unranked or missed by the scan, free model prose, gap slots counted per visit, a zero tally). Every finding is folded into the text above. Neither reviewer has re-read the result; PR-03 and PR-04 each run their reviewer again on the build.
