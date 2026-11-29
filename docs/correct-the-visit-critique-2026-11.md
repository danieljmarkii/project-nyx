# Correct the visit, round 2: the design critique (2026-11)

🧊 A dated review; not edited after the fact. **Issue:** CUL-2820 · **Target:** `docs/culprit-correct-the-visit-mockups.html` round 2 (build ready) and `docs/nyx-vet-visits-requirements.md` v1.7 §4.5 · **Feeds:** the 13 build rows (§8.1) · **Depth:** light, 4 lenses + verifier + synthesis (6 agents) · **Date:** 2026-11-29

## Verdict: ready with conditions

The page reads as one page. Most of D1 to D6 maps onto writers that already ship, and all four lenses returned READY_WITH_CONDITIONS for [CUL-2820](https://linear.app/projectnyx/issue/CUL-2820). The serious problems are in what §4.5 says, not in the drawing. Under D3 as ruled, taking a pre-dated trial off a visit is Undo-only and can never be put back. The delete flow can be undone by a second phone, leaves Home quiet about a concern it should raise again, strands in-room photos, and shows a confirm whose report-window line is false on the PM's own record. Several acceptance criteria also cannot be built or tested as written: a flag that no longer exists, report attribution the report does not do, a fold measured by Jest, an answer key the shipped parser strips, and kit parts no row owns. Two PM rulings are needed before rows 05 and 10: how a taken-off link stays recoverable under D3, and what happens to in-room photos when a visit is deleted. Everything else is a team-written AC correction at row 01, and the forecast stays at 13 rows if the tombstone trigger rides row 03.

| Lens | Verdict | Why |
|---|---|---|
| Sr. Product Designer (DES) | ready with conditions | The page reads as one page and D1 puts the plan in the first screenful. But a take-off D3 won't let you remake is Undo-only, and the delete confirm claims a report-window change that is false on the real record. |
| Pet Owner Jordan (JOR) | ready with conditions | Most fixes take one to three taps. Two things gate rows: a notes-kept line that is false after a delete, and a diet trial that can't be put back once taken off. A passed booking with no visit also has no face. |
| Dir. of Engineering with Sr. QA (ENG) | ready with conditions | The design maps onto shipped writers. Several ACs are wrong against the code: a retired flag, report attribution the report doesn't do, a care-state reader that can't see the visit, a stale Home confirm, delete resurrection under last-write-wins, and an answer key the parser strips. |
| Mock round contract (KIT) | ready with conditions | The marker, theme tokens and the Visited state set are all present. But 15 new parts are owned by no row, tags are wrong or missing, frames are narrower than labelled, and the other faces and the sheets lack their states and ACs. |

## What the lead did with it (same session)

- **Spot-checked in code:** `cancelVetAppointment` has no `vet_visit_id` guard (GAP-7); `parseAppointmentQuestions` rebuilds each element from named keys, so an `answer` would be stripped (GAP-2); no migration guards `vet_visits.deleted_at` against going back to null, only events have that guard in 089/090 (BRK-2); `readVisitConsequence` reasons only about the latest visit (BRK-1). All hold.
- **Not filed as live harm:** every confirmed defect sits in a path the 13 rows will build, not in shipped code. GAP-7's live effect is nil today: `readAppointmentForVisit` does not filter `cancelled_at`, so a visit keeps its questions. Each is an AC correction in §4.5.
- **Applied as team calls in spec §4.5 and the round:** G-2 (the tombstone trigger rides row 03; retractions through `lib/careAnswers.ts`; the two-device test), G-4 (the parser keeps `answer`, one `questionsHomeFor` resolver), G-5 (row 02 keeps the doors into `after.tsx` until rows 05, 06, 11), G-6 (the AC correction pass), WBC-1 to WBC-4, GAP-10, GAP-12 to GAP-17, MFU-1, PMD-2 (Home keeps its confirm, kept-form body), and the weekdays fixed to 2026 (GAP-15). Forecast unchanged at 13.
- **For the PM, recorded in §4.5 as O1 to O3:** G-1 with PMD-4 (D3's window and its bound, before row 05), G-3 (in-room photos on a deleted visit, before row 10), PMD-3 (a deleted booked visit's notes go back to the booking, before row 10).
- **Parked:** BKL-1 (an ended trial cannot be reopened when *Ended* was tapped by mistake) and BKL-2 (no border-width token), in the parked-findings comment on CUL-2820.

## Gating changes

- **G-1 (pm_ruling):** Decide how a link taken off a visit stays recoverable under D3, before row 05. *Why:* Under D3 as ruled, Take off on any chip-written, pre-dated trial or course is Undo-only and cannot be redone. Delete then relog ends the same way.
  - **Running window (recommended)**: Also allow attaching an untied item running on the visit's day; Take off keeps Undo.
  - Same visit only: Keep D3, but an item untied from a visit stays attachable to that visit.
  - Confirm instead: Keep D3 as ruled; Take off confirms when D3 won't re-admit the item.
- **G-2 (rule):** Harden the visit delete. Row 03's migration adds a trigger refusing deleted_at going back to null on vet_visits. Row 10 writes care-answer retraction rows through lib/careAnswers.ts instead of a reader rule, adds the two-device resurrection test, and runs adversarial-reviewer, rls-privacy-reviewer and the Trust & Safety lens. *Why:* Without it, a second phone revives a deleted visit, and Home stays quiet about a concern the delete should raise again.
- **G-3 (pm_ruling):** Decide what happens to a visit's in-room photos (vet_visit_attachments) when the visit is deleted, before row 10. *Why:* The column is NOT NULL ON DELETE CASCADE, so the photos cannot be untied. Today they would be stranded unseen on a soft-deleted visit, and this is health-photo deletion, on the never-list.
  - **Named and deleted (recommended)**: The confirm names the photo count; they go with the visit and are purged under the deletion policy.
  - Kept in Vet Files: Make the link nullable so the photos survive in Vet Files; needs a schema row.
  - Block delete: Refuse the delete while in-room photos exist.
- **G-4 (rule):** Rows 03 and 04 make the questions parser keep 'answer' and unknown keys, bound the answer at entry under the 60,000 push bound, and route every writer through one questionsHomeFor resolver. Answer rendering moves from row 02 to row 04. *Why:* Otherwise every installed build strips answers, and an oversized list pushes null and erases the questions everywhere.
- **G-5 (sequencing):** Row 02 keeps doors into after.tsx for the recheck, plan add and chips until rows 05, 06 and 11 merge, and each of those rows retires exactly its own door. CV-02.7's flag-off clause is dropped. *Why:* There is no flag, so as written row 02 removes shipped correction paths on any TestFlight cut taken before rows 05, 06 and 11.
- **G-6 (rule):** Row 01 makes one AC correction pass on §4.5. It covers the delete confirm's window line (BRK-1), the passed-booking face (GAP-5), the notes-kept condition (GAP-6), cancel refusing a logged booking (GAP-7), client-reader tests instead of report attribution (GAP-8), the gate and ⋯ lines (GAP-9), the on-device fold check (GAP-11), the 320pt, largest-text and VoiceOver ACs (GAP-12), the sheet and face states (GAP-13), Home's kept-form copy (PMD-2), and each row's 'New kit parts' line (MFU-1). *Why:* Each is an AC a row cannot build or test correctly from §4.5 as written.

## The critique

### BRK-1 · The delete confirm says the report will start from Jul 16, which is false on the PM's record, and it buries the permanent loss

*broken, high, lenses DES, ENG, gates the next step.* Where: §E1 frame-30, proto-06; spec CV-10.1; lib/vetVisits.ts readVisitConsequence

The confirm ends 'Nyx's next vet report starts from the Jul 16 visit instead', but the page draws a later Nov 14 visit, so readVisitConsequence returns isLatest false for Sep 16. No reader returns a previous visit's date. The body is about 70 words in six sentences and never says the delete is permanent.

**Counterexample:** Visits Jul 16, Sep 16, Nov 14. Delete Sep 16: the report anchor stays Nov 14, but the confirm says Jul 16. Delete Nov 14 instead: only then should the line appear, and it should name Sep 16.

**Resolution:** CV-10.1: the window sentence renders only when the deleted visit is the latest live visit before today. It names the previous live visit through a new reader, or gives the 90-day fallback copy when there is none. The body leads with 'Its notes are deleted for good.' and is capped at four sentences, checked by a copy test.

**Verification:** CONFIRMED by the verifier against mock lines 500, 736, 785 and readVisitConsequence.

### BRK-2 · A second phone with an unsynced edit can undo a visit delete and bring back an empty live visit

*broken, high, lenses ENG, gates the next step.* Where: §4.5 D6, CV-10.2; lib/sync.ts:1795-1803, 3600-3612; no tombstone guard on vet_visits

The vet_visits push sends deleted_at straight from the local row. Hydration skips local rows with synced = 0, so a device holding an unsynced edit never takes in the tombstone. No migration stops deleted_at going back to null on vet_visits; only events have that guard (089/090).

**Counterexample:** Phone B is offline. Phone A deletes Sep 16, which unties the trial and invoice and returns the booking. B fixes a typo and comes online. The server row is live again, with no plan and no questions, while the same booking sits in Waiting on you, so the next How did it go? makes a second Sep 16 visit.

**Resolution:** Row 03's migration adds a BEFORE UPDATE trigger refusing NOT NULL to NULL on vet_visits.deleted_at, with a stable C-31 message, and rls-privacy-reviewer reruns. Row 10 adds a two-device test, plus an AC that a pulled tombstone beats a local unsynced edit, which is dropped and surfaced rather than quarantined.

**Verification:** CONFIRMED: push, hydrate and migrations grep reproduce it.

### WBC-1 · The face indicator is drawn as a segmented control but does nothing when tapped

*works_but_confusing, medium, lenses DES, JOR.* Where: Every face (frame-01/02, 20, 22, proto-01); mock CSS .seg-row 122-124; spec §4.5 'it is not a control'

It renders with a track and a raised pill on the current face, like an iOS segmented control. The prototype marks it aria-hidden, so a sighted owner gets a dead tap and a VoiceOver user hears nothing. It also costs about 50pt of the first screenful.

**Counterexample:** Jordan on the Visited face taps Booked to see what he planned to ask, twice. Nothing happens, and he backs out thinking the app froze.

**Resolution:** Row 02: render it as a plain step line in eyebrow weight, no track or pill, current face in primary ink, or drop it, since the eyebrow already names the face. A test asserts owningTouchable is null. Rows 11 and 12 reuse it. Team call.

**Verification:** CONFIRMED for both lenses from the CSS and the frame-01 render.

### WBC-2 · A standing 'Undo' button on a weeks-old Talked about row means something different from every other Undo

*works_but_confusing, low, lenses DES.* Where: §A2 frame-04; spec CV-02.4

Every other Undo on the page is a short-lived snackbar. This one is a permanent row action with no object, and tapping it brings a concern back onto Home.

**Resolution:** CV-02.4 names the action 'Show on Home again' and offers the snackbar Undo after it, through lib/careAnswers.ts's retraction writer.

**Verification:** CONFIRMED, mock lines 231 and 787-822.

### WBC-3 · The snackbar 'Taken off · Royal Canin…' reads as 'the dog was taken off the food'

*works_but_confusing, low, lenses JOR.* Where: proto-04; spec CV-05.2, CV-05.4

The snackbar outlives the sheet and drops 'this visit'. To a diet-trial owner, 'taken off' a food means stopped feeding it. CV-05.2 and CV-05.4 specify no string.

**Resolution:** CV-05.2 and CV-05.4 fix the copy as 'Off this visit · {item}' with Undo, asserted in row 05's component test.

**Verification:** CONFIRMED, mock lines 809 and 815.

### WBC-4 · Plan row glyphs are unnamed text marks, so the rows don't say which shipped glyph to use

*works_but_confusing, low, lenses KIT.* Where: frame-01, 11, 42, 44 (.pr .g)

The '◐' glyph renders as a clipped sliver, which is a studio rendering defect. But no data-kit names the glyph, and PlanActionRow takes a glyph node.

**Resolution:** Rows 02 and 05 state that plan and attach rows use the glyph each surface already ships for a trial, a medication and a recheck. No new glyphs.

**Verification:** MOCK_ARTIFACT, kept because the verifier says rows 02 and 05 must still specify the glyph.

### GAP-1 · With no flag left, row 02 removes today's ways to correct a visit before their replacements land

*design_gap, high, lenses ENG, gates the next step.* Where: spec CV-02.6, CV-02.7, §8.1 rows 02, 05, 06, 11; app/vet-visits/[id].tsx:150,172

The vet_visits flag was retired at GA (grep finds none), so CV-02.7's 'Flag-off is byte-identical' cannot be tested. CV-02.6 makes after.tsx unreachable at row 02, but the recheck sheet, Add to this visit and the Today face's trial chips only arrive in rows 05, 06 and 11.

**Counterexample:** Row 02 merges and a TestFlight cut is taken before row 06. The PM opens Sep 16 to set the recheck. Set has no sheet behind it and after.tsx is unreachable, so the R2 write that works today is gone.

**Resolution:** Drop the flag-off clause from CV-02.7. CV-02.6: until rows 05, 06 and 11 merge, Set, Add and the chips open after.tsx at the right anchor. Each of those rows retires exactly the door it replaces, with a route test.

**Verification:** CONFIRMED by flag grep and [id].tsx doors.

### GAP-2 · The new answer key is stripped by the shipped parser and has no length bound

*design_gap, high, lenses ENG, gates the next step.* Where: spec CV-02.3, CV-03.1, CV-03.3, CV-04.1; lib/vetVisits.ts:1528-1556; lib/sync.ts:2080-2125

parseAppointmentQuestions rebuilds each element from five keys, so 'answer' is dropped by every installed build and by setQuestionAsked's write-back. Past 60,000 characters parseQuestionsForPush sends null, which erases the server list under last-write-wins, and no answer bound is named. CV-02.3 (row 02) renders answers before the parser changes in rows 03 and 04.

**Counterexample:** (a) An answer typed on the new build is erased for both phones when a partner on 1.2.0 unticks another question. (b) Twelve questions each answered with a pasted 5,000-character discharge note push as null and erase the list everywhere.

**Resolution:** CV-03.3: the parser preserves answer (bounded by ANSWER_MAX_LENGTH) and passes unknown keys through, proven by a round-trip test. CV-04.1 bounds the answer at entry and asserts the 12-question worst case stays under 60,000. One resolver, questionsHomeFor(visitId), picks the column. Answer rendering moves from row 02 to row 04. Old-build stripping is recorded as a 1.2.0 residual.

**Verification:** CONFIRMED from parser and push bound code.

### GAP-3 · CV-10.5 relies on a care-state reader that cannot see the visit; the shipped retraction row is the right tool

*design_gap, high, lenses ENG, gates the next step.* Where: spec CV-10.5; supabase/functions/generate-signal/index.ts:1183-1196; lib/careAnswers.ts

Home's care state is derived in generate-signal, whose care_acknowledgements pull does not select vet_visit_id. care_acknowledgements is append-only, and lib/careAnswers.ts already writes retraction rows that every reader respects.

**Counterexample:** A vomit concern is quieted by a visit_answer on Sep 16. The owner deletes the visit and only the client changes, so generate-signal still counts the acknowledgement and Home stays quiet. The louder side never shows, which breaks n=1 never reassures.

**Resolution:** CV-10.5: in the delete's write, a retraction row goes in for every live acknowledgement naming the visit, through lib/careAnswers.ts. No reader changes. A deno careState test shows the concern unquieted. adversarial-reviewer tries the BRK-2 resurrection case.

**Verification:** CONFIRMED, select list at index.ts:1189.

### GAP-4 · Deleting a visit strands or cascades its in-room health photos, the confirm never names them, and the mock contradicts CV-10.3

*design_gap, high, lenses ENG, verifier, gates the next step.* Where: spec CV-10.1, CV-10.3; mock row table line 646 'attachments untouched'; lib/localSchema.ts:328 vet_visit_attachments NOT NULL ON DELETE CASCADE

vet_visit_attachments.vet_visit_id is NOT NULL ON DELETE CASCADE, so in-room photos cannot be untied. They stay on a soft-deleted visit with no way to reach them. The mock says 'attachments untouched' while CV-10.3 and the confirm untie items. This is deletion plus health photos, which is on the never-list, yet no reviewer is assigned.

**Counterexample:** Delete a Nov 14 visit that has two in-room photos. The photos disappear from every surface, and the confirm never said they would.

**Resolution:** CV-10.3 lists exactly medications, diet_trials and vet_documents as untied, and states the photos' fate per the PM ruling. The confirm names the photo count. The mock's row 10 line is corrected. Row 10 runs rls-privacy-reviewer and the Trust & Safety lens.

**Verification:** CONFIRMED by ENG-10's verifier (localSchema.ts:328). The never-list classification was added by the verifier.

### GAP-5 · A passed booking with no visit has no face, and that is exactly where D6 sends a deleted visit's booking

*design_gap, medium, lenses JOR, gates the next step.* Where: spec §4.5 'The one page', CV-10.4, CV-11.1, CV-13.1, CV-13.2; app/vet-visits/index.tsx

Booked runs up to the day, Today is the day, and Visited needs a vet_visits row, so a booking whose day has passed with no visit fits none of them. Today, 'Yes, how did it go?' opens after.tsx, which row 13 retires. The prototype opens the Today face, but no AC says so.

**Counterexample:** Delete the visit, then tap 'Yes, how did it go?' three weeks later. Rows 11 and 13 can each pick a different face, and the D5 wrong-pet path needs Change this appointment there.

**Resolution:** §4.5 and CV-11.1: a passed booking with no visit opens the Today face with its date eyebrow, and its ⋯ holds Change this appointment and It didn't happen. CV-13.1 routes Waiting on you there. CV-10.4 tests delete, reopen, Save.

**Verification:** CONFIRMED; it also covers every ordinary unanswered passed booking.

### GAP-6 · A Didn't happen row could claim 'your notes kept' on a booking whose notes were cleared at Save

*design_gap, medium, lenses JOR, gates the next step.* Where: spec CV-07.2, CV-10.4; mock lines 459, 740; lib/vetVisits.ts:2205-2209

logVisitFromAppointment sets notes_draft to null at Save, so a booking D6 returns has no notes. The prototype hard-codes 'questions and your notes kept'. Frame D1's row is true only because that booking was cancelled before it was logged, and a builder copying it would claim notes every time.

**Counterexample:** Delete Sep 16 (1,817 characters of notes), tap It didn't happen, then Put it back. The row promised notes, and the notes are empty.

**Resolution:** CV-07.2: a row mentions notes only when hasNotesDraft(notes_draft) is true, tested on a D6-returned booking and a booking cancelled before it was logged. CV-10.4's assertion on notes_draft follows the PMD-3 ruling.

**Verification:** MOCK_ARTIFACT in the prototype harness. Kept because the verifier says CV-07.2 must specify the condition (corrected to design_gap, medium, gating).

### GAP-7 · Cancel does not refuse a booking that is already logged, so one booking can be both cancelled and a visit's home for questions

*design_gap, medium, lenses ENG, gates the next step.* Where: lib/vetVisits.ts:1594-1613 cancelVetAppointment, 1807-1815; AppointmentStrip markAppointmentAsked; spec CV-04.4, CV-07.1, CV-07.2

cancelVetAppointment matches 'id = ? AND deleted_at IS NULL' and never checks vet_visit_id. readAppointmentForVisit ignores cancelled_at. Home's asked marker is per device and nothing clears it on Put it back.

**Counterexample:** Phone A logs the Sep 16 booking. Phone B, offline, taps It didn't happen. The booking now has vet_visit_id and cancelled_at both set. It shows in Didn't happen while the visit edits the same list, and Put it back then fails logVisitFromAppointment's guard.

**Resolution:** CV-07.1: cancel refuses a logged booking with a zero-row throw. CV-07.2: the Didn't happen reader excludes logged bookings, and Put it back clears Home's asked marker on the restoring device. Fixture: a booking with both vet_visit_id and cancelled_at set. The cancel guard can be filed today.

**Verification:** CONFIRMED from cancel and reader SQL.

### GAP-8 · CV-05.5 asks for report tests on attribution the vet report does not do

*design_gap, medium, lenses ENG, gates the next step.* Where: spec CV-05.5, §8.1 row 05; supabase/functions/generate-report/index.ts:1312

Across supabase/functions/, vet_visit_id appears only in report-visit-link. generate-report pulls visits for scope only, so a report test has nothing to assert.

**Counterexample:** Attach the Sep 30 Cerenia course to Sep 16. The PDF is identical before and after, so CV-05.5 passes without proving anything.

**Resolution:** Replace CV-05.5 with client-reader tests. After attach, take off and move, the page plan, readVisitLinks, the History row and the vet page's file grouping each show the item under its current visit. Report attribution, if wanted, is a separate Tier-2 issue.

**Verification:** CONFIRMED by grep.

### GAP-9 · Several ACs and frames disagree on gates, order and the ⋯ menus, so rows can't be built from §4.5 alone

*design_gap, medium, lenses DES, ENG, gates the next step.* Where: spec CV-02.1, CV-02.6, CV-04.1, CV-11.1, CV-12.1, §8.1; frame-34 (F1), frame-10 (B2)

F1 draws 'Add a question' on a no-booking visit, while B2 says the section does not render before row 03, and row 02 may merge first. Nothing covers the Today face's ⋯ items. CV-04.1 doesn't say whether 'What the vet said' and 'Asked at the visit' hide on Booked. CV-02.1's order omits the face indicator.

**Counterexample:** Row 02 builds F1 as drawn and ships an add row on a no-booking visit with no column to write to.

**Resolution:** CV-02.1: on a no-booking visit, the Raised add row renders only once vet_visits.questions exists (test both states), and its order includes the face indicator. CV-04.1: on Booked, the sheet shows wording and Remove only. CV-11.1 lists the Today face's ⋯ items.

**Verification:** CONFIRMED; part (2), the order, is weaker.

### GAP-10 · The question count label and CV-02.3 disagree with askedSummary, and the denominator rule is unstated

*design_gap, low, lenses DES, ENG.* Where: spec CV-02.3, CV-08.3; lib/vetVisits.ts:1521 askedSummary; frames 02, 10, 22

CV-02.3 says 'Raised · n of m' comes from askedSummary, which returns 'Asked n of m'. Labels differ in unit ('2 OF 2' against '1 of 2 asked'), and source:'record' rows can live in questions, so m is undefined.

**Counterexample:** A builder implements CV-02.3 literally and ships 'Asked 2 of 2' where the frame says 'Raised · 2 of 2'.

**Resolution:** askedSummary returns {asked, total}, and every face builds its label from it with one unit. CV-02.3 states whether record rows count toward m. One test renders all three faces from one fixture and asserts the same m.

**Verification:** PLAUSIBLE: the three-way disagreement did not reproduce, but the narrower mismatch did (corrected to design_gap, low, not gating).

### GAP-11 · CV-02.2's first-screenful rule can't be met by component tests, and the frames are drawn narrower than labelled

*design_gap, low, lenses ENG, KIT, gates the next step.* Where: spec CV-02.2, §8.1 row 02; studio CSS .frame width 300px, .f320 260px

Jest has no layout engine, so 'component tests' cannot measure a fold. The 390pt frames render at 300pt and the 320pt frame at 260pt, with no fold line. The plan header in frame-01 sits at about 415pt, not 830pt, so the narrow frames are conservative.

**Counterexample:** Row 02 passes every component test while the plan sits below the fold on an SE with the 1,817-character notes, and nothing catches it.

**Resolution:** CV-02.2 is checked on device in row 02's QA script at 390×844 and 320×568 with the 1,817-character fixture, plus a structural test (Notes numberOfLines = 4, and the plan as the second section). The studio width fix is optional.

**Verification:** ENG-10(1) CONFIRMED. KIT-04 is a MOCK_ARTIFACT with its fold misread, kept because the rows must specify a measured fold.

### GAP-12 · No CV AC covers 320pt, largest text or VoiceOver, and the largest-text frame neither tests the cap nor draws the subtitle

*design_gap, medium, lenses KIT, verifier, gates the next step.* Where: spec CV-02 lines 254-332; mock F5-F8, lines 159-163, 573-578, 597

Only CV-02.8 and CV-04.5 touch states beyond the default. F6 is about xxxLarge, its one-sentence note never truncates although 'Read more' shows, the eyebrow stays textXS, and F6 drops the clinic · vet · reason subtitle, which is the header line that grows most at accessibility sizes. F7 cites 'spec AC 11' rather than a CV id.

**Counterexample:** At AX5 with the real 1,817-character notes, the header, subtitle and a three-line food name push the plan below the fold. Every CV-02 AC still passes, and F8's VoiceOver order is lost.

**Resolution:** Add CV-02 sub-ACs. At the largest accessibility size, the fixture clamps to four lines with Read more, every text node scales, the subtitle renders, and the indicator hides above a named threshold. At 320pt nothing truncates. VoiceOver follows F8's order, with the header as one element. Re-point F7 to CV-02.7.

**Verification:** KIT-05 and KIT-07 CONFIRMED; KIT-05's section-label claim was wrong. The verifier added the subtitle gap.

### GAP-13 · States are specified only for the Visited face; the Booked and Today faces and every sheet lack theirs

*design_gap, medium, lenses KIT, gates the next step.* Where: mock §F (all Visited), §B1-B6, §C1, §C2, §D3; spec CV-02.8

Nothing covers an empty AddToVisitSheet, a failed or queued sheet write, a sheet at largest text, CV-02.8's 'no longer on the record' state, or the Booked and Today faces at 320pt, largest text or with two pets.

**Counterexample:** The Nov 14 visit has no course started on or after Nov 14, so B3's group is empty, and nothing says whether it hides or shows a line.

**Resolution:** Rows 04, 05, 06 and 08 add ACs for their sheet's empty, offline (synced = 0) and failed states, and for focus moving to the title and back. Row 05 names the copy for when nothing qualifies. Rows 11 and 12 carry 320pt, largest-text and two-pet ACs. Row 02 tests the deleted-visit state.

**Verification:** CONFIRMED (severity corrected to medium).

### GAP-14 · First-wins chips leave open which visit owns a trial kept at one visit and ended at another

*design_gap, medium, lenses verifier, gates the next step.* Where: lib/vetVisits.ts linkTrialToVisit (WHERE vet_visit_id IS NULL); spec CV-05.1, CV-11.1

If an earlier visit's Keep already linked the trial, tapping Ended at Sep 16 writes nothing, so the visit that ended the trial never gets it. D3 then also blocks a later re-attach.

**Counterexample:** The trial is kept at Aug 20 and ended at Sep 16. Sep 16 shows no trial, and its Add sheet refuses it as 'Started Aug 4, before this visit'.

**Resolution:** Row 05 (or row 11) states which visit owns such a trial: the first link, or the ending visit through a compare-and-set move. Test it on a fixture with the trial kept at one visit and ended at another.

**Verification:** Added from the verifiers' missed list; the mechanism matches the first-wins SQL confirmed in DES-01.

### GAP-15 · The fixture's dates contradict each other: the trial's start date and weekdays that fit no single year

*design_gap, low, lenses verifier, gates the next step.* Where: mock Booked face 'Day 49 of 56', B4 'on or before Aug 4, when it began', 'Tue, Sep 16', 'Thu, Nov 14'

Day 49 of 56 four days before Sep 16 puts the start around Jul 26, but B4 says Aug 4. 'Tue, Sep 16' is 2025, but in 2025 Nov 14 falls on a Friday.

**Counterexample:** Row 05's D3 tests take Aug 4 from B4, while row 12's Booked test takes Jul 26 from the day count. The same fixture then passes one test and fails the other.

**Resolution:** Row 01 fixes one fixture: one trial start date and real dates in one year. Every row's tests use it.

**Verification:** Added from the verifiers' missed list.

### GAP-16 · On an old visit the recheck sheet offers past dates, and 'No recheck needed' claims a fact the record can't hold

*design_gap, medium, lenses DES.* Where: §B5 frames 15/16; spec CV-06.1, CV-06.2

The chips compute from the visit day, so 6 weeks gives Oct 28 when it is already Nov 29. 'No recheck needed' writes null, which renders 'No recheck set', and it is drawn in danger ink.

**Counterexample:** Open Sep 16 on Nov 29 and tap 6 weeks: next_visit_at is a past date, and no AC says whether Home asks about it.

**Resolution:** CV-06.1: chips compute from the later of the visit day and today, and the clear is labelled 'Clear the recheck' in neutral ink. CV-06.2 adds a past-dated fixture to every recheck reader, none of which raises a Home ask.

**Verification:** CONFIRMED.

### GAP-17 · D3 is checked only at attach time, so a later date edit or a link to a deleted visit breaks it unseen

*design_gap, medium, lenses ENG.* Where: spec CV-02.6, CV-05.1, CV-05.3; lib/vetVisits.ts:2246-2320; migration 067

The date sheet calls updateVisitDetails with no D3 re-check. 'Tied to no other visit' reads vet_visit_id IS NULL, so a course linked to a soft-deleted visit is stuck. Move needs a second writer on the column.

**Counterexample:** Sep 16 has a trial that started Sep 16, and the owner changes the date to Sep 17. The visit now claims an item D3 would refuse.

**Resolution:** CV-02.6: a date edit that crosses a linked item's start lists those items and asks the owner to keep the old date or take them off. CV-05.1: 'no other visit' means no other live visit. CV-05.3: move is compare-and-set in the same module as the first-wins writers.

**Verification:** PLAUSIBLE: the 067 deleted_at behaviour was not fully confirmed.

### GAP-18 · Many in-phone elements are untagged, and the §G prototype has no tags

*design_gap, low, lenses KIT.* Where: phones A3 to F7, §G prototype script

The prototype script has 0 data-kit attributes. Most untagged elements repeat A1's tagged parts.

**Resolution:** Row 01 states that untagged repeats inherit A1's tags and that §G is a stand-in. Row 02 names the F5/F6 plan row as PlanActionRow.

**Verification:** PLAUSIBLE: the counts were not reproduced (corrected to low).

### MFU-1 · 15 new kit parts are owned by no row, and the tags are wrong for four parts

*missing_follow_up, medium, lenses KIT, gates the next step.* Where: mock data-kit 'new:' tags; §H; spec §4.5; components/vetvisits/PlanRows.tsx, RecheckRow.tsx

None of the new: parts appears in the spec or in §H. VisitPickerPanel exists nowhere in code yet is not tagged new. RecheckRow and PlanActionRow ship but are tagged new. 'PlanRows trial' names a file, not its export, PlanChipRow.

**Counterexample:** Row 04 writes QuestionRow inline, row 11 writes it again, and the two drift. Row 06 forks the shipped RecheckRow.

**Resolution:** Each row's issue carries a 'New kit parts' line (02: VisitPage, FaceIndicator, CareAnswerRow; 04: QuestionRow, QuestionSheet, ToggleRow; 05: AddToVisitSheet, AttachRow, LinkedItemSheet, PaperworkSheet, VisitPickerPanel; 06: extends RecheckRow, adds RecheckSheet; 07: CancelledRow; 08: MovePetSheet, PetRow). Plan rows reuse PlanActionRow and PlanChipRow. A part is done when it is an export with a co-located test.

**Verification:** KIT-01 CONFIRMED (corrected to medium). KIT-02 CONFIRMED by code grep.

### PMD-1 · Better than the rule, D3: taking off a pre-dated link is Undo-only, and once the Undo lapses nothing puts it back

*pm_decision, high, lenses DES, JOR, gates the next step.* Where: §B4 frame-14, proto-04, §B3; spec D3, CV-05.1 to CV-05.3, CV-10.3; lib/vetVisits.ts:2299-2320

The ruling is D3 (2026-11-29), which protects an old visit from claiming a newer prescription. Shipped Keep, Extended and Ended chips link a trial that began earlier (first-wins, no date rule), which is how Sep 16 holds the Royal Canin trial. Once the Undo lapses, Attach is disabled and Move offers only visits on or before the start. Deleting the visit and logging it again ends the same way, which breaks C-21's recreatability test.

**Counterexample:** The trial began Aug 4 and Jordan tapped Ended on Sep 16. Weeks later he taps Take off and misses the Undo. The trial now belongs to no visit, Attach says 'before this visit', Move never offers Sep 16, and the owner cannot fix it.

**Resolution:** Recommended: an untied item may also attach to a visit whose day falls inside its running window. This is exactly what the chips write, so the protection still holds and no new kind of claim is created. If D3 stays as ruled, Take off on an item D3 won't re-admit confirms instead of offering Undo. CV-05.7 adds the Sep 16 case: take off, let the Undo lapse, re-attach. §4.5 states that the Today face's chips are exempt from D3 on the day.

**Verification:** CONFIRMED for both lenses. JOR-02 was corrected to broken; it is kept as pm_decision because it challenges a ruling with new evidence.

### PMD-2 · Better than the rule, D4: Home's unchanged It didn't confirm will say the questions are gone once row 07 keeps them

*pm_decision, medium, lenses ENG, gates the next step.* Where: components/vetvisits/AppointmentStrip.tsx:195-260; lib/vetVisits.ts:1617-1650, 1700-1730; spec D4, CV-07.4

The ruling is D4's 'Home unchanged', which protects Home's write classes (guards/homeWrites). Home's confirm says 'Your 2 questions for this visit go with it', but row 07 keeps and restores them, so the copy becomes false. Copy is not a write, so the protection still holds if the string changes.

**Counterexample:** On Nov 6 the owner taps It didn't, reads that her questions go, and retypes them into a new booking. The originals sit in Didn't happen.

**Resolution:** Team call: CV-07.4 changes the body to a kept form ('It moves to Didn't happen on {pet}'s vet page with your N questions.'), with a test that no caller says 'go with it' once a restore exists. The remaining PM question is whether Home keeps the confirm. Team recommendation: keep it, since the Designer's own D4 reading counts the list as a later way back, not a second net at the moment.

**Verification:** CONFIRMED; the false copy alone gates row 07.

### PMD-3 · Better than the rule, D6: the wrong-pet hint sends the owner into a delete that loses the notes and orphans the booking

*pm_decision, medium, lenses DES, JOR.* Where: §A3 frame-06 hint; §E1; §D3 frame-28; spec D5, D6, CV-10.1, CV-10.4; lib/vetVisits.ts:2207

The hint reads 'Under the wrong pet? Delete it and log it again.' D6 returns only the questions. notes_draft was nulled at Save, so the 1,817 characters typed in the room are lost. The booking also lands back under the first pet, and the intended path (Change, then Who) is never named.

**Counterexample:** Two cats. Jordan follows the hint, logs Sep 16 again under Miso with empty notes, and Nyx's page now asks whether Sep 16 happened.

**Resolution:** Recommended: deleting a booked visit writes its notes back to the booking's notes_draft, so delete, move and log keeps them, and the loss line applies only to a visit with no booking. In every option, the hint becomes 'Under the wrong pet? Delete it, then move its booking.', and the confirm adds one line on moving the booking when the account has two or more pets.

**Verification:** Both CONFIRMED. Option (a) extends D6 rather than reversing it.

### PMD-4 · Open item: bound D3 at the pet's next saved visit

*pm_decision, medium, lenses DES, JOR, ENG, KIT.* Where: §B3 frame-12; spec §4.5 'Open for the PM at row 05', CV-05.1, CV-05.3, CV-05.7

Under D3 as ruled, the Jul 16 visit can attach Prednisolone, which started Sep 16 and is untied. Both visits are at 'Completely Cat Clinic', so opening the wrong one takes one tap. The cost is one query next to readVisitConsequence's later-visit count.

**Counterexample:** Open Jul 16 by mistake and attach Prednisolone, and the plan then credits July with a September prescription. Against the bound: a course meant to start after the next recheck is refused, which errs quiet, not wrong. Edge: two visits on one day must both accept that day's start.

**Resolution:** Recommended: bound D3 at the next live visit's day, checked at attach and move only and never retroactively, with the reason string 'Started after the {date} visit'. A start on a day with two visits is eligible for both. Row 05 builds D3 as ruled until the PM answers.

**Verification:** All three lenses CONFIRMED. KIT confirms no new part is needed.

### BKL-1 · An ended trial can't be reopened when Ended was tapped by mistake

*backlog, medium, lenses JOR.* Where: lib/dietTrialSetup.ts (endActiveTrial, changeTrialWindow, extendTrial; no reopen)

Tapping Ended instead of Extended and saving leaves no way back. Off-diet foods stop being read against the trial.

**Counterexample:** The vet says stay on to week 12. Jordan taps Ended by mistake, and a day-60 treat no longer counts as off-diet.

**Resolution:** File one diet-trial issue (reopen within N days, with its own net) and point row 05's issue at it in a Linear comment. CV-11.1 states that the chips write only at Save.

**Verification:** PLAUSIBLE (corrected to backlog): outside the 13 rows.

### BKL-2 · The mock types border widths, and the kit has no border-width token

*backlog, low, lenses KIT.* Where: mock phone CSS 1px and 1.5px; constants/theme.ts

The tick ring is drawn at 1.5px, and no border-width token exists.

**Resolution:** Row 04's QuestionRow uses the shipped tick's stroke. Add a border-width token to an existing theme class issue.

**Verification:** CONFIRMED (corrected to backlog).

## Conflicts

- {"topic": "What a deleted booked visit does with its notes", "sides": [{"lens": "Sr. Product Designer", "position": "Deleting a booked visit should write its notes back to the booking's notes_draft, so the wrong-pet path keeps 1,817 typed characters (DES-05 option a)."}, {"lens": "Pet Owner Jordan (with the verifier's sharpened AC)", "position": "CV-10.4 should assert the returned booking's notes_draft stays null, and the Didn't happen row names notes only when a draft exists (JOR-01)."}], "pm_decision_needed": "PMD-3: do a booked visit's notes return to the booking on delete (which widens D6), or are they deleted with the visit, with the hint and confirm naming the loss?"}

## What held

- Designer: D1 on the real 1,817-character notes. At 390pt the notes cap at four lines and the first plan row sits at about 48% of the viewport. At 320pt the food name wraps without truncating.
- Designer: tried to find a sheet that edits two records. Every sheet changes only this visit's link, never the trial, course or file.
- Designer and Jordan: one net per action held for Remove a question, It didn't happen, Move to Miso and Delete. The only failure is the D3 take-off.
- Jordan: rewording a question takes two taps plus typing, well under 10 seconds, and the tick stays a separate toggle.
- Jordan: the Add sheet shows ineligible courses disabled, each with a plain reason, instead of hiding them, so the rule teaches itself.
- Engineering: two visits cannot hold one course. A single vet_visit_id column with first-wins writers resolves a two-device race to one visit.
- Engineering: D5 composes with D6 without a pet change on a saved visit, and migration 067 already makes vet_visits.pet_id immutable.
- Engineering: D3's date check is a fixed-width DATE day-key compare, so timezone drift does not apply unless a value goes through new Date('YYYY-MM-DD').
- Engineering: the report window after a delete already holds, because generate-report filters deleted_at on vet_visits.
- Engineering and Jordan: Home's It didn't gains no write and no Undo, and the vet page sits outside Home's import closure, so guards/homeWrites stays green.
- KIT: every var() inside a phone resolves to a theme.css token, and no raw colour appears in phone CSS, inline styles or the prototype markup.
- KIT: CareAnswerRow needs no schema row. care_acknowledgements.vet_visit_id already exists with an index (migration 082).

## Refuted or a mock artifact

- {"source_id": "DES-04", "title": "The three-surface question count disagreement", "why": "Partly refuted. The Booked record row is a quoted WorthRaisingList row, not a questions element, and Today and Visited share m = 2. Only the narrower mismatch between CV-02.3 and askedSummary survives, as GAP-10."}
- {"source_id": "KIT-04", "title": "'First screenful unproven: the plan header sits at about 830pt'", "why": "Mock artifact with a misread. 830px at 2x is about 415pt, and the narrow studio frames are conservative. Only the requirement for a measured fold check survives, in GAP-11."}
- {"source_id": "KIT-05", "title": "'The section label stays unscaled at largest text'", "why": "Refuted in part: .big .lbl does scale to textSM. The rest survives in GAP-12."}
- {"source_id": "JOR-01", "title": "'Frame D1's Didn't happen row is false'", "why": "The false line exists only in the prototype harness. D1's row is a booking cancelled before it was logged, where the notes do survive. The conditional AC survives as GAP-6."}
- {"source_id": "KIT-09", "title": "The clipped plan-row glyph", "why": "The clipping is a studio font and CSS artifact. Only the instruction to name the shipped glyph survives, as WBC-4."}

## Method

Lenses: Sr. Product Designer, Jordan, Dir. of Engineering with QA, the mock round contract. One verifier across every finding, then a synthesis. Renders: `scripts/design-critique/render.mjs` at 390 and 1280 wide (112 entries, 0 page errors) plus ten bespoke shots of the §G prototype walked at 390pt. Agents read the repo and wrote only to the scratch folder; every repo file and Linear post is the lead's. Run `wf_bde2b00e-53b`.
