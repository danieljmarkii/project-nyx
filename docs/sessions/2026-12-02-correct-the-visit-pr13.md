# Correct the visit PR-13: every door opens the one page, and the old screens retire

**Date:** 2026-12-02
**One thing:** D4 L1 — A guard is a test that reads the code itself, and it is only trusted once breaking the code turns it red · check: pending

Shipped via #1639. Row 13 of the Correct the visit project (CUL-2825), with the ruled *Talked about it* row (CUL-2941, option 1). Dispatched, plan-gated: the PM typed "go, option 1" on the plan.

## What shipped

- **Doors.** The Home strip, a reminder's tap, the trial screen's row, History, the Pet tab card, the vet page and a course's source line all open `app/vet-visits/[id].tsx`. *Add a question* arrives with the add sheet up. Back on a cold start lands on the record's pet's vet page.
- **Retired.** Take notes is removed. Get ready (`/rundown` with an `appointmentId`) redirects to the page. *How did it go?* redirects for a visit; the file stays as *What did the vet say?* for a call, text or email.
- **Talked about it.** One row per open concern on the Visited face, under its own heading, written through `lib/careAnswers.ts`.
- **The guard.** `guards/visitDoors.test.ts` lists every door and reds a new sender to a retired route.

## The fork the survey found

The plan assumed `after.tsx` could be deleted. It could not: it is still the only screen a call, text or email has (Vet contacts §4.3). The PM ruled option 1: retire it for a visit, keep it for a contact, behind a route gate that lets in only a record that says phone, text or email. CV-13.2 carries a ⚠ amendment.

A second thing the same screen held surfaced during the build: under the vet contacts switch, it was the only place a saved visit could be changed to a call, text or email. That is kept, behind the same switch, as chips in the visit's ⋯ menu, and its placement is parked for the PM with the team's recommendation (a *How* row in the visit's facts).

## What the reviews changed

**`adversarial-reviewer`, pass 1.** One quieting break. The page gave each write its own lock, and the answer's checks were not atomic with its insert. A *Talked about it* press overlapping a date move left an answer dated a day the visit no longer had; one overlapping a turn into a call left a contact holding an answer. Fixed with one statement that repeats every condition and is bound to the day the offer judged, and one page lock across an answer, a date move and a turn into a call.

**`adversarial-reviewer`, pass 2.** Held on the page. Still open underneath it: the date move and the turn into a call each had a gap of their own (a read, then a write), and a second stacked copy of the visit page could land an answer inside it with exact timing. The reviewer tested the fix shape in a scratch copy across 144 interleavings. Applied: the move writes the day before it reads the answers to take back, and the turn sweeps again once the record says contact. Each has a test that lands the press at the exact statement the pass named, and the move's test fails against the old ordering. This was the second of two passes; no third was run.

The first version of that race test landed the press after the date write, where the old ordering refused it too. It passed against the bug. It was rewritten to land right after the move's read, which is where the two orderings differ.

**`pm-feature-review`.** Two things fixed here. Open concerns sat under *Talked about at this visit*, which printed an unanswered concern under a claim that it was discussed; they now sit under a question. And on the visit's day every *Get ready* door lands on the Today face, which did not draw the record's *Worth raising* rows that the retired Get ready screen led with; it now does. Which face a booking shows before its time on the day is filed for the PM.

**`code-reviewer`.** No blocking bug. Three layout captures pointed at retired routes; the page's two setups were not mutually exclusive.

## What the guard found

Written to list the doors in the plan, the guard's discovery scan reported two the plan had missed: the Pet tab card's next visit, and a Home concern's *How did it go?*. Both already opened the page. They are registered now, so the list is the tree's and not the plan's.

It was proven by mutation twice: pointing the trial screen back at the Get ready route, and adding a sender to the after route from a Home file. Each turned it red.

## Residuals

- The server never checks an answer's date against its visit's current date. Older than this row and live; filed as live harm with every instance the two passes named.
- The contact screen still carries the visit code it can no longer reach; filed as cleanup.
- A re-read that started before a write can paint over the page's newer state for a moment. The record is right; the next read corrects the page.

## Teach

### D4 — A guard is a test that reads the code itself (L1)

Most tests run a piece of the app and check what comes out. A guard does something different: it opens the app's own source files, as text, and checks a rule about how the code is written. Here the rule is "nothing in the app may send an owner to a screen we retired." A normal test cannot check that, because it would have to tap every button in the app. A guard just reads every file and looks.

**Like:** a building inspector who does not test each fire door by starting a fire. She walks every corridor with the floor plan and checks that no door has been bricked up or left opening into a room that was demolished.

**In today's work:** `guards/visitDoors.test.ts`

```
expect(filesWhere((c) => PAGE_TARGET.test(c))).toEqual(Object.keys(DOORS).sort());
```

In plain words: "find every file that opens a visit, and insist that list is exactly the list we wrote down." When this first ran, it failed. It had found two doors nobody had listed in the plan. That failure was the guard doing its job.

A guard that has never failed has not been tested. So before trusting it, the session broke the app on purpose: it pointed one button back at a retired screen and checked the guard went red, then put the button back. That is "proven by mutation."

**Why it matters to you as PM:** when a ruling says "X is gone" or "only Y may do Z", a guard is what keeps it true after the session that built it has ended, so the ruling does not depend on the next reviewer remembering it.

**Check:** a later session adds a new button on Home that opens a vet visit, and forgets to add it to the guard's list. What happens when it pushes, and is that a failure of the guard or the guard working?
