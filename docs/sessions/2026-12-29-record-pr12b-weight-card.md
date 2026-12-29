# Record: the weight card leaves the profile (PR-12b)

**Date:** 2026-12-29
**Issue:** CUL-3354, shipped via #1902.
**One thing:** S3 L1 — A switch can take something away, so "off" is checked against an app that never had the switch · check: pending

With Record open for the account, the pet profile shows no weight card and nothing stands in its place. The weight tile on the vet visit rundown opens Record's Weight view. With Record closed, both are what they were.

## What was decided

- **The card, its list of readings and the `weight` focus stay in the code.** They go with the old screens, on the day Record opens for everyone.
- **A rundown about a pet that is not on screen** opens Record without choosing a view, like the other tiles there. Weight would otherwise show the wrong pet's weights. Whether a tile may switch the pet is an open question for the PM (CUL-1252).

## How "unchanged" was proven

The new test draws the real card and compares three trees: Record closed, a tab that never asks about Record, and Record open. Closed must equal the second. Closed with the card lifted out must equal open. The test was then broken three ways (the card always shown, never shown, a line left in its place) and failed each time. Once, by hand, the closed tab was also compared with the profile file on `main`, and they were the same.

## Teach

### One thing: a switch can take something away (S3, L1)

A flag is a row in the database that the app reads to decide how to behave. Most flags add something, so "off" is easy to picture: the new thing isn't there. This one removes something. "Off" now means the old card is still there, and the risk is an owner without Record losing it by accident.

**Like:** a shop testing a layout without the coat rack. You check the ordinary shop against a photo from before the test began, not against the test shop.

**In today's work:** `app/(tabs)/profile.tsx`, above the Conditions card

```tsx
{recordOpen ? null : (   // Record open for this account: draw nothing. Otherwise: the card, as before
```

**Why it matters to you as PM:** you can turn Record on for yourself today and know that nobody else's profile moved.

**Check:** if the phone can't reach the server and has no saved answer about Record, does the owner see the weight card or not, and why is that the safer way to be wrong?
