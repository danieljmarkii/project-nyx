# Visit summary PR-07: updating a summary

**Date:** 2026-12-08
**One thing:** T5 L1 — The server decides "out of date"; the phone only draws what it is told · check: pending

[CUL-3027](https://linear.app/projectnyx/issue/CUL-3027), dispatched, BUILD. Shipped via #1687, left for the PM's merge: it changes an Edge Function, which deploys on merge, and the adversarial review ended at its cap.

## What happened

- The function now checks every stored summary against its visit each time it is read.
  - Words the summary quotes are gone from the notes or questions: the summary is deleted.
  - Otherwise it reports what changed, in one line: a file added since, the notes, or the questions.
  - It also sends back what the summary read and left out last time.
- The visit card offers **Update the summary** when the summary is out of date, and every summary offers it at its foot. Update opens the same sheet with last time's ticks: a new file is ticked and marked New, and a file the owner left out stays unticked.
- No migration was needed. Migration 129's stored record already held everything the check uses.
- The privacy reviewer failed pass 1 on a race. A delete that matched nothing, because another phone had just written a newer summary, answered "no summary" over a summary that still existed. Pass 2 passed.
- The adversarial reviewer failed both passes on the same idea in two shapes: the app treated a file it held back as one the owner chose to leave out.
  - In pass 1, a file still uploading.
  - In pass 2, a file held back by the picture limit once the owner unticked something else.
  - Either way the file never made the summary out of date, so a call instruction inside it would never be read.
  - Now only the owner's own untick counts as left out. That fix landed after the review cap, so no reviewer has read it; its tests fail when it is broken on purpose.
- Five lower findings are parked in one comment on the issue.

## Teach

### One thing — The server decides "out of date"; the phone only draws it (T5, L1)
An Edge Function is a small program that runs on Culprit's server instead of on the phone. Some jobs go there because the phone cannot be trusted to get them right. The phone may hold yesterday's copy of the visit, or miss a file another phone added. Today's job is one of those. Whether a summary still matches its visit is worked out on the server, which sees every file and the real notes. The phone draws whatever line the server sends.

**Like:** a library's catalogue says whether a book is checked out. Your note at home saying you returned it does not change the answer at the desk.

**In today's work:** `supabase/functions/summarize-visit/index.ts:416`
```ts
const stale = judgeStale(manifest, {   // compare what the summary read with the visit as the server sees it now
```

**Why it matters to you as PM:** when two phones disagree about a visit, the card on both says the same thing. That is also why PR-07 changes nothing in what the phone works out for itself.

**Check:** you add a photo to a visit on your iPad while your phone is offline. When the phone comes back online and you open that visit, which device decided whether the card says "was added after this was written", and what does the card say?
