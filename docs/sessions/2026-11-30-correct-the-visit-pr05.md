# 2026-11-30 · Correct the visit PR-05: attach, take off and move a med, trial or document

**Date:** 2026-11-30
**One thing:** T2 L1 — Write only over the version you looked at · check: pending
**One thing (re-ask):** T2 L1 — Two writes that answer one question land together or not at all · check: pending (asked again below; not yet answered)

Shipped via #1627 (dispatched row, BUILD, plan-gated, Teach: yes). Waits on the PM's merge: the check holds it as a clinical surface.

## What shipped

A saved vet visit can now be corrected in what it claims. *Add to this visit* lists the pet's medications and trials and lets the visit attach the ones it may, each of the others listed with the reason it cannot. A plan row opens a sheet that takes the item off the visit, moves it to another visit, or opens it. A document row opens a sheet that opens it, files it under another visit, or takes it off; the file stays in Vet Files. Taking something off acts at once and offers *Undo*; nothing confirms.

The rule for what a visit may claim is one pure function (`lib/visitClaim.ts`): tied to no other live visit, began on or after the visit's day or was running on it, and began before the pet's next visit. The sheet, the move picker and the writers all read it, and the writers re-run it inside their own transaction.

The PM typed "go with your recommendations on A, B and C" on the plan: this row takes a narrow slice of the visit page after row 04 landed, fixes the sync refill in `lib/sync.ts`, and corrects CV-05.5 in the spec (the vet report has attributed a course to its visit since [CUL-2770](https://linear.app/projectnyx/issue/CUL-2770)).

## What the reviews changed

Two adversarial passes, the cap. The rule and the writers held on every attack the spec requires in both. Sync broke in both.

Pass 1: a take off that landed inside a sync was overwritten by the older copy the sync had already fetched. The first cut had guarded only one of two steps, and it compared the phone's clock with the server's. Pass 2: the document sync had no guard at all, so a two-page document could end up half filed. All three tables now write only over the version the sync judged, the link refill runs only when both copies are the same version, and a document's take off and *Undo* check what they are replacing. Eleven mutants across those guards each fail a test.

Nothing found in either pass could quiet a warning. Every break was a course or document shown under a visit the owner had taken it off.

Not fixed here, because they are on `main` for every table and not this row's to reach: the same gap on every other synced table ([CUL-2938](https://linear.app/projectnyx/issue/CUL-2938)), and a stale second phone or a slow phone clock putting a link back (two instances added to [CUL-2806](https://linear.app/projectnyx/issue/CUL-2806)).

## What is not here

The recheck's *Set* and *Book it* still open How did it go? (row 06). The Today and Booked faces (rows 11, 12). The sheets are on the clinic visit page only; a call, text or email record keeps its current body (team call on [CUL-2821](https://linear.app/projectnyx/issue/CUL-2821)).

## Teach

Still open from yesterday: the date sheet asks "keep the old date, or take these off?". If the phone dies after the med is taken off but before the date moves, what does the visit look like when you reopen the app with a transaction, and what would it have looked like without one?

### Write only over the version you looked at (T2, L1)
The app keeps its own copy of your record on the phone and trades changes with the server in the background. That trade takes a moment: it looks at a row, decides the server's copy is newer, and then writes it. If you change the row in that moment, the trade is about to write over something it never saw. The fix is to make the write conditional: "replace this row, but only if it is still the one I looked at." If it changed, the write does nothing and the next trade sorts it out.

**Like:** editing a shared document from a printout. You print the page, mark it up for ten minutes, then retype your marked-up page over the live one. Anything a colleague typed in those ten minutes is gone. The safe habit is to check the live page still matches your printout before you replace it.

**In today's work:** `lib/sync.ts`, the medication sync
`WHERE medications.synced = 1 AND medications.updated_at IS ?`
The first half was already there: only write over a row with nothing waiting to upload. The second half is today's: only write if the row's "last changed" stamp is still the one read a moment ago. That stamp is the printout.

**Why it matters to you as PM:** without it, taking a medication off a visit could silently undo itself during a sync, and the vet report would go on naming a visit you had corrected. Two review passes found it; the tests could not, because each write was right on its own.

**Check:** you take Zyrtec off the Sep 16 visit while the app is mid-sync. The sync fetched Zyrtec a second earlier, still attached. With the new condition, what does the visit page show after the sync finishes, and what makes the phone and the server agree again?
