# Visit summary PR-08b: PDFs in the summary

**Date:** 2026-12-09
**One thing:** D5 L1 — What a reviewer looks for: a fix for one reviewer's finding can open the hole the other reviewer guards · check: pending

[CUL-3029](https://linear.app/projectnyx/issue/CUL-3029) and [CUL-3046](https://linear.app/projectnyx/issue/CUL-3046), dispatched, BUILD, plan gated (the PM's go, reading a: one usage count per summary). Shipped via #1690, left for the PM's merge: it deploys two Edge Functions on merge.

## What happened

- The summary reads PDFs as pictures of their pages, made on the server, as the owner, never with the service role.
  - Locked, broken, empty and XFA files are refused before anything is sent or counted.
  - A long file is read to page 10, and the sheet, the section and *Not in what was read* all say so.
  - Every line from a PDF names its page and opens the PDF there.
- [CUL-3046](https://linear.app/projectnyx/issue/CUL-3046) ruling (a) lives in the renderer. A page too small to read is drawn closer and cut into pieces, and each piece counts toward the 20. Filled form boxes are counted and named.
- The brief's thirteen fixtures pass through the real renderer, the hidden text fixture included.
- **The privacy reviewer** passed the full PR. Its delta reviews then failed twice on my own along-the-way fix to the link screen:
  - First, I narrowed the domain endings to stop `better.Clinic` from cutting words out of a call line, which let `portal.happypaws.clinic` through.
  - Second, I made the word endings lowercase only, which let `PORTAL.HAPPYPAWS.CLINIC` through.
  - The third shape passed. Only a lowercase word, a dot and a Capitalised ending is let through.
- **The adversarial reviewer** failed both passes. Every break was quiet, and each one was fixed and pinned by a test that fails when the fix is undone:
  - A call line dropped for a missing page.
  - Call words split across a page break or a line wrap.
  - An answer cut at the token ceiling and read as complete.
  - Lines cut across side by side pieces.
  - A glyph floor fooled by fonts whose box runs tall.
  - An empty transcription counted as read.
  - A call sentence dropped for its length.

  The pass 2 fixes landed after the review cap, so no reviewer has read them.

## Teach

### One thing — What a reviewer looks for: a fix for one finding can open the hole the other reviewer guards (D5, L1)
Two reviewers read this PR with different jobs. One tries to make the summary quieter than the paper: a warning dropped, a call cut short. The other tries to make it leak: a link, a phone number or an address from a clinic's paperwork drawn on screen. A screen that cuts web addresses out of a quote sits exactly between them. Cut too much and you cut a warning. Cut too little and you draw a link. When I fixed the first reviewer's finding I loosened the screen, and the second reviewer caught the leak twice before the shape held.

**Like:** adjusting a smoke alarm so toast stops setting it off. Turn the sensitivity down too far and it stays quiet through a real fire. Each adjustment needs the other test run again.

**In today's work:** `supabase/functions/summarize-visit/validate.ts:106`
```ts
// One dot, Capitalised ending: only after a label that starts with a capital or a digit.
new RegExp(`\\b[A-Z0-9][A-Za-z0-9-]*\\.(?:${capitalised})\\b`),   // "Happypaws.Clinic" is screened; "better.Clinic" (a missing space) is not
```

**Why it matters to you as PM:** when a reviewer's finding is fixed, the fix itself is new code, so the review that matters is the one run after it, by the reviewer guarding the opposite risk.

**Check:** a later PR widens this screen so `better.Clinic` is cut again. Which reviewer's finding does that reopen, and what would an owner see in a call line?
