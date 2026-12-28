# 2026-12-28 · The chart on the Record page (Record PR-03)

**Date:** 2026-12-28

**One thing:** D3 L1 — A test that says "nothing happened" must also show it can see something happen · check: pending

**Outcome:** shipped via #1882 ([CUL-3326](https://linear.app/projectnyx/issue/CUL-3326)). The chart draws every view in the mock, and dragging it reports the day. No screen shows it yet: the page is the next row.

## What was built

One file works out where every mark goes (`lib/recordChart.ts`) and one draws it (`components/record/RecordChart.tsx`). Symptom dots, lanes and food bars come from the day counts the caption already uses, so the drawing and the words cannot disagree. The whole record is drawn once, on a strip that slides under a 40 week window.

It was checked beside the mock in a browser, fed the mock's own record, at 320 and 390. Seven views of Nyx's record and five other pets matched, and a real pointer drag landed on the right day.

## What the reviews broke

The tests were green each time. Every break was something an owner logged that the chart did not show.

| What was logged | What the chart did | Now |
|---|---|---|
| *Hiding*, marked before the first meal | Dropped it | Names it under the chart |
| Only *Other*, or a kind from a newer app, for a week | Drew a blank week, like a quiet one | Names it under *All* |
| Only a dose, or only a weigh in, for a week | The same, after the first fix | Names those too |
| 30 vomits in one July week, one today | Shrank today's dot until the marker hid it | A dot is always wider than the marker's line |
| A dose today | The marker's line covered it | The line runs under the marks and breaks at a tick |
| A note the day before a visit and one the day of | The break for the second erased the first | All the breaks sit under all the ticks |
| *Hiding*, in a week of meals, seen under *All* | Drew nothing and said nothing | *Noticed* is named under the chart |
| Two medicines with no library entry | Drew one line for both | One line each |
| Nothing, for a week, under *Noticed* | VoiceOver said only the dates | It says *nothing logged* |

Two of those nine were opened or missed by the first round's own fixes, and the *Hiding* row came from the last look.

## Calls the team made

- **No new package for the drag.** The app has no native gesture or animation library, and adding one needs a new build. The finger is read by the app's own code; the marks are moved by the phone.
- **At most four words under *Noticed* and four lines under *Medicine*,** as drawn. Anything past the fourth is named in one line.
- **That line is new to the drawing.** Under *All* most pets will see it: *Also logged: Medicine, Weight*.
- **A symptom's name moves above its lane when it would cover a dot.** The mock's record left room for it. Most won't.
- **The marker's line runs under the marks.** The mock draws it on top.
- **The thread from the marker to the list is the page's,** since it needs the list. The chart hands over the marker's place for it.

## Teach

### One thing: a test that says "nothing happened" must show it can see something happen (D3, L1)

Most tests check that something appeared. Some check that something did not. The second kind has a trap: a test watching the wrong place also sees nothing, and passes. So it needs a second half that makes the thing happen on purpose and checks the watcher noticed.

**Like:** a smoke alarm that has never gone off. Either there was no fire or the battery is dead. You press the test button to find out which.

**In today's work:** `components/record/RecordChart.test.tsx`, in *reports each day, moves the marker, relights the chapter, and commits nothing*

```ts
expect(commits).not.toHaveBeenCalled();   // while the finger moves, nothing is drawn again
up(300, 40);                              // now lift the finger
expect(commits).toHaveBeenCalled();       // the same watcher sees that one
```

The first line is the promise: a drag never redraws the chart. The last is the test button.

**Why it matters to you as PM:** "no crashes reported" and "no owners complained" are this kind of claim. Before you trust one, ask whether the thing reporting it was switched on.

**Check:** a session tells you "the new screen sent no errors all week". What one question would tell you whether that is good news?
