# 2026-12-01 · Correct the visit: Copy as text carries a trial's safety lines

**Date:** 2026-12-01
**One thing:** D2 L1 — A type is a promise about what a function will look at · check: pending

Shipped via #1634 (dispatched adhoc row, BUILD, plan-gated, Live harm, Teach: yes).

## What shipped

Copy as text turns the page's *Worth raising* list into a message for whoever takes the pet in. A pet on a diet trial has one row there, and under it the screen draws the vet's recheck questions: is she eating it, what have the symptoms done, what else is she on, what does she weigh. When the pet is refusing the trial food, the refusal and the "needs a call today" ask are answers under the eating question. The copied text printed the row's title and dates and nothing under them. A cat refusing 3 of the last 4 trial meals reached the text as "Rabbit trial · day 23 of 56" and two dates.

The text now prints what the screen draws under the row: the "What the vet will ask" line, every question, every answer, in the vet's order and the screen's words. Nothing is chosen or re-derived. Printing only the safety lines would have left behind the vomiting count the refusal face shows for the call, and the stale-weight claim, which the page states nowhere else once a trial row is on it.

One new sentence. The screen shows the newest three doses given by mouth and a button to the full list ("See all 7 logged doses given by mouth"). A text has no button, so it says the number instead: "7 logged doses given by mouth. The newest are listed here."

The cause was small. Both callers already handed the whole row to the text builder, recheck included. The builder's own description of a row listed three fields, so it never looked at the fourth. Two files of product code were never touched: the fix is the builder alone.

## What the review changed

One adversarial pass, PASS, nothing blocking. It compared every kind of *Worth raising* row with the text, checked both callers still carry the recheck at copy time, and removed the print line in a scratch copy: 10 tests went red.

It left three residuals. Two are fixed here. The dose sentence first read "7 logged doses given by mouth in all", and "in all" claimed more than the count holds: a plain tablet is not in that list, it is under *What else is she on?*. The words are gone. The parity test searched for each line as a substring, which let a short answer match inside a later line; it now compares whole lines in order.

The third is parked on the issue: a safety line is drawn in the symptom ink on screen and has no marker in plain text. Its words and its place (first under its question) are unchanged, so nothing is softer in content. Adding a prefix word is a clinical wording call and not this row's.

## Tests

- A hand fixture: a flagged trial row prints the refusal, the ask, the count and a labelled medication, in order, under the row.
- A parity over the real trial records the recheck suite already loads (refusing, refusing with a chewable, a slip, free-fed, a daily chewable past the cap, each with and without a vomiting count and an intake decline): every line the screen draws is a whole line of the text, in the screen's order.
- The capped total prints only when the list is capped.
- A row with no recheck prints exactly as before.

## Teach

### A type is a promise about what a function will look at (D2, L1)

Every function in this codebase states, up front, the shape of what it accepts: "give me a row with a text, a detail and a source." That statement is called a type. The checker enforces it in one direction only: you must supply at least those fields. It says nothing if you hand over more. The function simply never looks at the extras, and no error appears anywhere.

**Like:** a form at a counter with three boxes. You can staple a doctor's note to it. The clerk processes the three boxes and files the form. Nobody refused the note, and nobody read it.

**In today's work:** `lib/rundown.ts:628`

```ts
recheck?: TrialRecheck;
```

This one line adds a fourth box to the form. `recheck` is the box's name, `TrialRecheck` is what goes in it (the vet's questions and their answers), and the `?` means the box may be empty, since most rows have no trial. Before this line the screens were already handing the recheck over. The text builder had no box for it, so the refusal never reached the copy.

**Why it matters to you as PM:** "the data is passed in" and "the data is used" are two different facts, and only a test that reads the output can tell you the second one.

**Check:** A new kind of row is added next month that carries a warning in a new field, and both screens pass the whole row to Copy as text. With no other change, does the warning appear in the copied text, and does anything fail to tell us?
