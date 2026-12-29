# 2026-12-29 · The page itself (Record PR-04)

**Date:** 2026-12-29

**One thing:** D3 L1 — A test reads what the screen says, not what it looks like · check: pending

**Outcome:** shipped via #1887 ([CUL-3327](https://linear.app/projectnyx/issue/CUL-3327)). Icons, chart and entries on one page, moving together. The `record` switch is off for everyone.

## What was built

The page reads the whole record once and works out every day, gap and chapter from it. Only the rows are read in parts. So a drag to last spring reads last spring and nothing between, and the entries open there.

Whichever one the owner is touching leads. A drag moves the entries once, when it settles. A scroll moves the marker. A scroll the app makes moves nothing.

Five empty files hold the places for the count line, the cards, search, the warning and the summary, so the next rows can run side by side.

## What looking at it found

Every test was green. A photograph of the running page then showed:

| What the tests said | What the page looked like | Now |
|---|---|---|
| The icons are there | The icon row filled half the page, with the chart pushed below it | It takes its own height |
| The thread is there | It ran 16 points left of both the marker and the spine | It meets both |
| Each icon has its drawing | A short record was squashed into the right edge | It fills its box, as it fills the chart |

The tests found one the photograph never would. A list opened at the first day under a chapter gained the chapter's heading on coming back from an entry, which would have pushed the owner's place down.

## Calls the team made

- **The list is a stretch of days that grows both ways,** not a list that pages back from today. History's way would read two years to land on a day two years ago.
- **A view keeps the place in time.** Tapping *Vomiting* while on October stays on October.
- **A second tap on the tab goes to today and keeps the view,** as History does.
- **A visit, a course and a bowl show under *All* only,** as drawn. History shows them under every filter.
- **The rows are the shared ones, one size up.** Home and History do not change.

## What the reviews broke

Two code reviews, two product reviews and a second look, each with every test green.

| What happened | What an owner would have seen | Now |
|---|---|---|
| A pet switched on Home, then something logged | The entry missing from Record | Record reads again when it opens |
| Older days loading while the record was read again | A deleted entry back, a new one gone | Each read sees the other landed and reads again |
| Two looks at the photos, the older one landing last | "Worth a call" taken off its row | The newest look wins, whichever lands last |
| A link naming *Vomiting*, tapped while on June | "Nothing logged" over this week's vomits | It goes to today |
| A drag to the oldest screenful | The wrong day at the top | The oldest day can reach the top |
| A read that failed after a log | Nothing said | A line says the newest entries may be missing, with *Try again* |

| A call that landed while a read was out, whose own look at the photos then failed | "Worth a call" gone, and nothing said | An answer is laid over what is on screen when it is drawn |

The third row was opened by the first round's own fix, and the last by the second's. Ordering the answers one case at a time kept leaving another case, so there are now two rules: every look takes a number and a lower one never replaces a higher one, and an answer is laid over the screen as it is, never over a copy taken earlier.

The second look failed on that last row. Its fix came after it, with three tests, and no reviewer has read it.

## Teach

### One thing: a test reads what the screen says, not what it looks like (D3, L1)

Our automated tests build each screen as a list of parts: this word, that button, this drawing. They never lay it out, so no part has a size or a place. A test can prove the button is there. It cannot tell you the button is off the edge.

**Like:** checking a flat pack against its parts list. Every panel is in the box, and you still don't know if the wardrobe stands up.

**In today's work:** `components/record/ViewShelf.tsx`, in the styles at the foot of the file

```ts
shelf: { flexGrow: 0, flexShrink: 0 },   // the icon row: take your own height, no more and no less
```

Without that line the row stretched to fill half the page. Every test of the page passed with it missing, because every icon was present. A photograph of the running page showed it in a second.

**Why it matters to you as PM:** "all tests pass" is a claim about what is there, never about how it looks. That is why a new screen still goes to your phone.

**Check:** a session says "the new card is tested at the largest text size and all green". What could still be wrong with it when you open it on your phone?
