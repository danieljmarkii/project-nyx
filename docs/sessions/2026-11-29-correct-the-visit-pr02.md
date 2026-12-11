# 2026-11-29 · Correct the visit PR-02: the one page's Visited face

**Date:** 2026-11-29
**One thing:** T2 L1 — Two writes that answer one question land together or not at all · check: pending

Shipped via #1625 (dispatched row, BUILD, plan-gated, Teach: yes). Waits on the PM's merge: the check holds it as a clinical surface, and the fold is a device check.

## What shipped

A saved clinic visit is now the one page's Visited face. Notes are capped at four lines with *Read more*, and the plan is the next section, so the Sep 16 visit (1,817 characters of notes) shows its trial row in the first screen. There is no *Edit*: ⋯ holds *Share*, Notes carries its own *Edit*, and Date, Where and who, and Reason each open one sheet that saves as typed. *Talked about at this visit* lists the answers given there, with *Show on Home again* and a snackbar *Undo*. A call, text or email keeps its shipped page.

The PM typed "Go" on the plan and its three forks: an ended trial's row opens the trial screen only when that screen would show that very trial; the date sheet ships a minimal unlink for a date that passes a linked item's start; *Undo* may write the answer back.

## What the reviews changed

The first adversarial pass broke the care answer path five ways, all on the quiet side. A second *Undo* left a twin answer standing. *Undo* after a date move wrote an answer dated to a day the visit no longer had. A date move left answers judged against the old day in both directions, because the server reads an answer's own date and never the visit's. The fixes: the date move takes back, inside its own transaction and chosen from the record, every answer it leaves misdated; *Undo* refuses a twin, a moved date and anything that is not a live exam; *Show on Home again* takes back every answer for the sign. The second and last pass held on all of them.

The same pass confirmed the class is live on `main` through *How did it go?* on a reopened visit. It is filed with `Live harm` and `Waiting on PM` and is not fixed here: this row closed only its own new writer, on the louder side.

`pm-feature-review` as Jordan added a *Done* to every sheet, the year on a visit from another year, and plainer wording on the Talked about row and its snackbar ("can raise", never "will show").

## What is not here

Ticks, the question sheet and *Add a question* (row 04). *Set*, *Add to this visit* and *Book it* still open How did it go? at the plan (rows 05, 06, 11). *Delete this visit* (row 10). The largest text and VoiceOver order beyond what shipped (CV-02.9).

## Teach

### Two writes that answer one question land together or not at all (T2, L1)
When the app saves something, it often has to change more than one thing. If the first change lands and the second fails, the record is left saying something nobody meant. A transaction is the database's way of grouping changes: either every one of them is kept, or none is, as if nothing had been tried.

**Like:** moving money between two accounts. Taking it out of one and putting it into the other are two steps. If the second step fails, you want the first undone, not the money gone.

**In today's work:** `lib/vetVisits.ts`, `moveVisitDateTakingOff`
`await db.withTransactionAsync(async () => {` Everything inside this block is one group. Moving a visit's date, taking a linked med off it, and taking back a "talked about it" answer all happen in here. If the visit turns out to be gone, the block throws, and the med stays linked and the answer stays as it was.

**Why it matters to you as PM:** the first version did these as separate steps, and the review found the gap between them: a date could move while the answer that depended on it stayed, keeping a concern off Home.

**Check:** the date sheet asks "keep the old date, or take these off?". Suppose the phone dies right after the med is taken off but before the date moves. With the transaction, what does the visit look like when you reopen the app, and what would it have looked like without one?
