# Visit summary PR-06: the screens

**Date:** 2026-12-08
**One thing:** S3 L1 — A flag hides the door on the phone; the server is still the lock · check: pending

[CUL-3026](https://linear.app/projectnyx/issue/CUL-3026), dispatched, BUILD. Shipped via #1684, left open for the PM's merge (a guard file changed, so the merge is the PM's).

## What happened

- Built the owner's side of the visit summary from round 6 of the mock:
  - the row on the visit page, in every state: ready, offline, AI reads off, never asked, the cap, not entitled
  - the first use permission, and the tick sheet
  - the reading and failed states, and the summary itself on a night hero
  - the screen a line opens with its words marked
  - the night card the visit page keeps, with the AI line under it, as the PM ruled
- The summary is fetched every time and never stored on the phone. With the flag off, nothing renders and no request is made; a test compares the visit page against the page with the feature absent.
- The privacy reviewer broke one boundary on pass 1. A link from outside the app could carry a send set in its address, so a summary could be written from things the owner never ticked. The send set and every summary line now travel in memory under a one-time key, and an outside link carries nothing to read.
- The product reviewer, walking it as Jordan, found three blockers on pass 1:
  - the card dropped a call line that only the safety scan had found
  - an empty spacer appeared on every visit page with the flag off
  - a clinic's paperwork was headed "In your words"
- My own pass-1 fix then made a stored summary vanish while its only file was still uploading. Both reviewers caught it on pass 2, and it is fixed and tested. Both reviews ended at their two-pass cap on FAIL for that one finding. No pass 3 ran over the fix.

## Teach

### One thing — A flag hides the door; the server is the lock (S3, L1)
A feature flag is a row in the app's settings table that turns a feature on for some accounts and off for everyone else, without a new app release. The phone reads the row and, when it says off, draws nothing and asks the server for nothing. The phone's copy can be stale, though, and a link can open a screen directly. So the server reads the same row on every request and refuses if it is off. The phone's check keeps the screen clean. The server's check is the one that keeps anything from being sent.

**Like:** a shop puts a "closed" sign on the door, and also locks it. The sign stops most people trying; the lock is what actually stops the one who ignores it.

**In today's work:** `components/visitSummary/VisitSummarySlot.tsx`
```
const flagOn = useAllowlistFlag('visit_summary');   // read this owner's answer from the settings row
if (!flagOn) return null;                            // off: draw nothing, and the hook below never runs, so no request
```

**Why it matters to you as PM:** widening the allowlist in PR-10 is one row edit, and it takes effect on both sides at once. Until then, a link that reaches the summary screen still gets nothing from the server.

**Check:** if your phone still had yesterday's settings saying the summary is on, but the row had been switched off this morning, what would you see when you tap *Summarize this visit*, and would anything be sent?
