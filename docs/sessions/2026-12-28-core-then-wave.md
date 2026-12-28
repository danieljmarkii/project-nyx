# 2026-12-28 · The core first, then one wave of fixes (Workflow v3 PR-02)

**Date:** 2026-12-28

**One thing:** P3 L1 — Sequencing: what a small fix keeps from starting · check: pending

**Outcome:** shipped via #1871 ([CUL-3386](https://linear.app/projectnyx/issue/CUL-3386)). Dispatch builds a project's core first, says when it is done, tries once to break it, runs one wave of fixes sized at two thirds of the core, then lets it ship. The account of what was built and what the review broke is `docs/dispatch-retro-2026-12.md` § 11.9.

## Choices made on the way

| The call | The option not taken |
|---|---|
| The core stops before the device pass and the go-live | Every row on the path is core. On Links the wave would have opened after shipping |
| A *Before we ship* find nobody has read for who it reaches waits, by name | R8's "assume someone can" for every find. It holds for harm in full; for the rest it would have put every unread find ahead of the core again |
| The project's go covers the wave | A pick for each fix, the October 11 rule this replaces. The offer now says so in its own words |
| A harm find is set aside only on a quote of its own words, and the PM is asked by number before the ship step | A reader's plain yes or no |

## What to watch

**Record** is the first project it runs on. Its PR-13 ships the page while the AI trial can land after, so its page needs one line first: `Ships at (row): 13`. Without it, nothing on that page starts while a find is open. **Every project still running needs its line once**, written by dispatch where the page's own words settle it.

## Teach

### One thing — Sequencing: what a small fix keeps from starting (P3, L1)
Doing something small first feels free. It is not: while it runs, it holds a place, a file or your attention, and whatever needed that place waits. The cost of a small job is what it kept from starting.

**Like:** one checkout lane open. The person with three items still makes everyone behind them wait.

**In today's work:** `scripts/dispatch/plan.ts`
`if (launch.length + waveStart.length >= slots) break;`
There are only so many places. This line fills them with the project's own pieces first, and gives fixes what is left.

**Why it matters to you as PM:** on Weight, two small fixes went first and the second half of the project started almost 28 hours late. No one chose that delay.

**Check:** a project has six pieces left and one open place. A two hour fix that nobody outside your account can hit is ready. What does starting the fix now cost you?
