# Visit summary PR-04: the function that writes a summary

**Date:** 2026-12-08
**One thing:** D3 L1 — A test proves what it was run under, and nothing about a setting it never saw · check: pending

[CUL-3024](https://linear.app/projectnyx/issue/CUL-3024), dispatched, BUILD, plan-gated; the PM's go was typed in the session. Shipped via #1682, left open for the PM's merge.

## What happened

- Built `supabase/functions/summarize-visit/`: the gate, the privileged reads, one forced model call, the validator, I4's deterministic call scan, and the drawing. Every word an owner reads is either a fixed string or a verbatim quote with a pointer. Added a `read` action that deletes a stored summary when a file it read has new bytes ([CUL-3043](https://linear.app/projectnyx/issue/CUL-3043)).
- The PM's go named no option for the live model run, so the session took the recommendation (a). The secure form refused to store a key for Anthropic's own host, so it fell to (c): acceptance 1 to 3 holds on recorded model outputs only, and the live run is handed to PR-09.
- Both reviewers failed both passes, the cap.
  - The privacy pass found data-loss paths. A Storage blip deleted a summary. A swap during the model call destroyed the earlier one. A post-commit delete could hit a newer row. Then a "not found" test was too wide, and a phone screen I had narrowed let foreign numbers through.
  - The clinical pass found sixteen ways a warning could be dropped or softened. Four of them were made by my own first-round fixes. Each counterexample is pinned in `review.test.ts`.
  - The one QUIET residual left, a paperwork call line seen only through the model's own transcription, is filed as [CUL-3047](https://linear.app/projectnyx/issue/CUL-3047) and blocks go-wide.
- CI's first run failed on every summarize test. The cause is today's One thing.

## Teach

### One thing — A test proves what it was run under (D3, L1)
A test is an experiment: set things up, run the code, check the result. It only tells you about the conditions it ran in. Here the function's tests passed on my machine, where I had switched on a permission to read settings. GitHub's checker runs without that permission. There, reading the AI key crashed quietly, and every summary test reported a failed AI call.

**Like:** a car that passes inspection on a warm afternoon tells you nothing about how it starts at minus ten.

**In today's work:** `supabase/functions/summarize-visit/model.ts`
```ts
function apiKey(): string {
  try {
    return Deno.env.get('ANTHROPIC_API_KEY') ?? ''   // read the key; without permission this line throws
  } catch {
    return ''                                        // so a missing permission now means "no key", not a crash
  }
}
```

**Why it matters to you as PM:** "all green locally" is evidence only about the local setup, which is why the PR's own CI run, not the session's word, is what the merge gate reads.

**Check:** A session reports "tests pass" after running them with a clock set to UTC, and CI also runs them in Honolulu and Chatham time. What could still fail, and where would you see it?
