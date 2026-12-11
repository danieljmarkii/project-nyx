# 2026-12-01 · Correct the visit PR-06: the recheck can be changed or cleared

**Date:** 2026-12-01
**One thing:** T2 L1 — An Undo puts back only what is still missing · check: pending
**One thing (re-ask):** T2 L1 — Write only over the version you looked at · check: pending (asked again below; not yet answered)

Shipped via #1631 (dispatched row, BUILD, plan-gated, Teach: yes).

## What shipped

Once a recheck was set on a visit, the date was stuck. The row offered *Book it* and nothing else. Now the recheck row opens a sheet, on How did it go? and on the saved visit's page: *2 weeks · 6 weeks · Pick a date*, *Set*, *Book it*, and *Clear the recheck*. The chips count from the later of the visit's day and today, so an old visit never offers a date already gone. Nothing writes until *Set*. A clear acts at once and offers *Undo*; nothing confirms.

The PM typed `go` on the plan, which ruled the one stakes question: a clear writes the date to nothing and never cancels a booking. A booking made through *Book it* is the owner's own step and has its own *Change* and *Remove*. So that an owner is not left wondering why Home still shows a visit, the sheet names every recheck booking that still stands, with a door to it. If that read fails, the sheet says bookings could not be checked, never that there are none.

The recheck date turned out to have eight readers, and Home, the reminder and "Did it happen?" are not among them: they read bookings only. Each reader is tested on a set, a cleared and a past date: the list tag, the Pet tab card, the visit's page, a call's page, the share text, History, the booking sheet's seeded date, and the saved moment's line on How did it go?.

## What the reviews changed

Two adversarial passes, the cap.

Pass 1 held on every reader and on the writers. It broke four things in the diff, all fixed: a recheck booking dated on or before the visit was not named while Home still asked about it; an *Undo* tapped after leaving the screen put the date back while the page in front kept showing none; a refused clear claimed a cause it could not know; and the clear's "only if unchanged" condition had no test.

Pass 2 read the page host for the first time and found the *Undo* fix could still be beaten: leaving inside the 350 milliseconds before the snackbar shows let it appear over the next screen anyway. The wait is now a timer the recheck code owns, so leaving cancels its own *Undo* and nobody else's. Fixed after the second pass and proven by four mutants, not re-reviewed (the cap).

Nothing found in either pass could quiet a warning: no ask or warning reads the recheck date.

Not fixed here, because it is on `main` for the whole visit row: a second phone that has not synced can bring a cleared recheck back or erase a newly set one ([CUL-2944](https://linear.app/projectnyx/issue/CUL-2944)).

## What is not here

A recheck booked through *Book it* still reads "Not booked yet" until [CUL-2788](https://linear.app/projectnyx/issue/CUL-2788) is ruled. On a visit with no medication or trial, clearing the recheck removes the plan section, and with it the *Set* row; setting one again goes through *Add to this visit*. That and three smaller findings are parked on [CUL-2822](https://linear.app/projectnyx/issue/CUL-2822).

## Teach

Still open from yesterday: you take Zyrtec off the Sep 16 visit while the app is mid-sync, and the sync fetched Zyrtec a second earlier, still attached. With the "only if it is still the version I looked at" condition, what does the visit page show after the sync finishes, and what makes the phone and the server agree again?

### An Undo puts back only what is still missing (T2, L1)
An Undo looks like "reverse my last action", but the record may have moved since. Between the clear and the tap on Undo, someone can set a new date, or delete the visit. An Undo that simply writes the old value back would stamp over that newer answer. So the Undo is written as a condition: put the old date back only if the date is still empty and the visit is still there. If either changed, it does nothing and says so.

**Like:** you take a book off a shelf and a minute later decide to put it back. If the gap is still there, it goes back. If someone has shelved a different book in that gap, you do not shove theirs out to make room for yours.

**In today's work:** `lib/vetVisits.ts`, `restoreVisitRecheck`
`WHERE id = ? AND deleted_at IS NULL AND next_visit_at IS NULL`
"This visit, only if it has not been deleted, and only if its recheck date is still empty." The last part is the gap on the shelf: a date set since the clear makes this match nothing, so the newer date stays.

**Why it matters to you as PM:** every *Undo* you approve in a spec is a second write that can arrive late, so the question to ask of each one is "what if the thing changed in between?" The review's first pass tried exactly that here and the condition held.

**Check:** you clear a recheck around Oct 28, then within five seconds open the sheet again and set Dec 2, then tap the *Undo* still showing from the clear. What date does the visit show, and why is that the right one?

*A reading, since sync conflicts are live this week ([CUL-2944](https://linear.app/projectnyx/issue/CUL-2944)): Kleppmann, Designing Data-Intensive Applications, ch. 5, the section on last write wins.*
