# Record: search, filters and date ranges (PR-07)

**Date:** 2026-12-29
**Issue:** CUL-3331, shipped via #1891.
**One thing:** D3 L1 — A test can ask two parts of the app the same question and fail when the answers differ · check: pending

Search opens in Record's header. What it finds is on the chart and in the entries, and History's filters and date ranges come with it. Links that name a date range now land on it.

## What was decided

- **One read answers both.** `readMatches` names every matching entry and its day, over the whole date range. For a search or a filter, the chart and the list both draw from that, and it uses the condition History's own page uses. The chart cannot show a week the list does not.
- **A search, a filter or a date range is one more view of the page.** Everything the page already did (jumping, growing, photo reads, re-reads) works for it unchanged.
- **A date range alone keeps All's drawing,** cut to its days. The first cut drew bars of everything logged. For a pet fed daily that is a solid block showing how much was logged, not how she is doing.

## What the reviews broke

Both failed the first commit. The matching itself held; what went wrong was around it.

| Break | What an owner would have seen |
|---|---|
| A second search that failed | "Nothing found", under words nobody had looked for |
| Nothing found inside a filter and a date range | "No vomits mention it", with the range left out |
| Cancel from September | Today's entries under a September week |
| Words cleared, then Cancel | The chart and the entries on different days |
| Cancel back to a view that had since lost its last entry | The old search still drawn, with no way out |

Four of the five came from several small ways out of a search, each moving the view, the entries or the marker, and none moving all three. There is now one way out (`show` in `RecordScreen.tsx`), and links use it too.

## Teach

### One thing: a test can ask two parts of the app the same question (D3, L1)

Most tests check one answer that somebody worked out by hand: put in this, expect 6. This one works out no answers. It asks the chart, the list and the old History page the same question, and fails if any of them disagree.

**Like:** three people counting the till separately. You don't need to know the right total to know something is wrong when their numbers differ.

**In today's work:** `lib/recordFound.test.ts`, in the first test

```ts
expect([name, await listed(data, view)]).toEqual([name, history]);   // Record's list against History's page: the same entries, on the same days
```

It runs that for 14 filters, in every date range, with seven searches: several hundred combinations nobody could have written out by hand.

**Why it matters to you as PM:** when a new screen replaces an old one, "it matches the old one everywhere" can be proven rather than sampled. It is the claim to ask for.

**Check:** the chart, the list and History all agree, and all three leave out an entry you know you logged. Does this test pass or fail?
