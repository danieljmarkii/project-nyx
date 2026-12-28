# 2026-12-28 · The numbers behind the Record page (Record PR-02)

**Date:** 2026-12-28

**One thing:** C3 L1 — A number has to say which days it covers, or the reader picks for you · check: pending

**Outcome:** shipped via #1877 ([CUL-3325](https://linear.app/projectnyx/issue/CUL-3325)). Four pure modules give the new page its icons, weeks, chapters, count line and *Go to a date* list. Nothing draws them yet.

## What was built

Every number is a sum of the day counts History already keeps, so the chart, the caption, the count line, the day headers and the list agree by construction. One test proves it through the real database reads, for every view, on a record with a trial, two visits, three unlogged weeks and a new year in it. It runs in four time zones.

## What the reviews broke

All five criteria tests were green both times. Every break was in what a sentence let an owner conclude.

| The line said | What was true | Now |
|---|---|---|
| 48 days with nothing logged, 21 of them since the visit | The 27 left over read as the window before the visit. They were months older | Each window says how many of its days have entries |
| 3 vomits since, 12 until the next | The same rate, over 11 days and 60 | Each row says how many days it covers |
| No itches logged in 30 days | 20 vomits in those 30 days | Under All, a span names every symptom it holds |
| No vomits logged | Five of the week's seven days were empty | The empty days are said beside it |
| 30 meals in 30 days | The last ten were refused | Refused and unfinished meals are said beside the count |
| No vomits logged in 84 days, on a trial nobody closed | The count stopped in April. Twelve vomits came in July | It counts through today |
| 25 days with nothing logged | All older than both windows | It says *before that* |
| 10 logged | Ten doses, all refused, under All | It says so there too |
| April, 1 vomit, over March, 16 | April was three days old | An unfinished month says where it stops |
| None logged in the 2 days since the visit | Today was still empty | It says *nothing logged yet today* |

The unclosed trial's row was opened by the first round's own fix. The second round's fix opened one more: *nothing logged yet today* on a day the owner had answered a look. It says *nothing else logged yet today* there.

## Calls the team made

- **The words above were added to a page the PM ruled right as drawn.** Each one adds a fact beside a count. None removes one. The drawn sample changes by two words: *1 day with nothing logged before that*.
- **A week holding only an answered look is still hatched.** Looks are not entries, and the count line already calls those days empty.
- **Two breaks within 14 days are merged from the newest back,** so a run of weekly visits thins out instead of collapsing into its last one.
- **A visit counts from the day after it,** the rule every other surface uses, so the last chapter and *since the last visit* always start on the same day.
- **Where the merge folds a trial's first or last days into a neighbour, the chapter's name says so** (*The rabbit trial and after*).

## Teach

### One thing: a number has to say which days it covers (C3, L1)

A count is always a count over some stretch of days. When one sentence holds two counts over two different stretches and names only one of them, the reader fills in the other, and they usually pick the kinder one. Nothing in the sentence is false. It still misleads.

**Like:** a bank text that says "you spent $200 this week, $900 last week, 3 purchases not shown". If the three are from last year, you will still take them off last week.

**In today's work:** `lib/recordCounts.ts:343`

```ts
const where = comparison === null ? '' : comparisonHasGaps(comparison) ? ' in all' : ' before that';
```

This picks the words after "25 days with nothing logged". With no visit to compare, it adds nothing. With an empty day inside either stretch, it says "in all", because each stretch has already given its own number. With every empty day older than both, it says "before that".

**Why it matters to you as PM:** when you read a mock, each number in it can be right while the sentence is wrong. Ask of every number: which days?

**Check:** the page says "2 vomits since the visit, 12 before it" and nothing else. The owner logged on 9 of the last 28 days, and on all 28 before. What would they most likely believe, and what one fact would stop them?
