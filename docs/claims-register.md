# Claims register: what Culprit may say about itself

**Version:** 0.1 (proposed, not ratified) · **Last Updated:** 2026-12-10 · **Source:** the December 2026 competitive pass ([CUL-3105](https://linear.app/projectnyx/issue/CUL-3105))

> ⚠ **Status: a draft awaiting a ruling.** Whether this register exists at all, and whether listing copy must draw from it, is decision D4 on [CUL-3113](https://linear.app/projectnyx/issue/CUL-3113). Until that is ruled, nothing here binds any surface and `docs/store-listing-copy.md` stays the source for the listing. If D4 rules against it, delete this file.

## What this is

One list of the sentences Culprit may print about its own behaviour, on the App Store listing, the website, App Review notes and anywhere else outside the app. Each sentence was attacked with a counterexample run through the real code, and the wording here is the wording that survived. A claim is a promise the code has to keep, so each row names the code it rests on.

**The rule it proposes.** A sentence about what the product does goes on a public surface only if it is on this list, as written. A new sentence gets a row first, with a counterexample tried against it. A change to a module in the "rests on" column re-opens its rows.

**Recheck.** Every competitive pass re-attacks the list (the method is `docs/research/2026-12-competitive-evidence.md` §8). The evidence for each row is that file's §1.

## May say

| # | Sentence, as written | Rests on | Held by | Must not become |
|---|---|---|---|---|
| A | "A photo read's verdict is never an all-clear: the calmest thing it says is 'Keep an eye out'." | `supabase/functions/_shared/incident-analysis.ts`; the two analysis cards in `components/event/` | The verdict's value set. The words around the verdict are not screened ([CUL-2211](https://linear.app/projectnyx/issue/CUL-2211)) | "never reassures", "never tells you everything is fine" |
| B | "Culprit asks your permission once before any photo is sent to AI. Until you say yes, no photo is sent. You can change your answer in Settings." | `supabase/functions/_shared/aiConsent.ts` | `_shared/aiConsent.guard.test.ts`, `guards/aiConsent.test.ts` | "photos are only analysed when you ask" |
| C | "The report is put together by code from your records, not written by AI. Where it quotes an AI read of a symptom photo, it says so." | `supabase/functions/generate-report/render.ts` | Probe only; no asserting test | "everything AI in the report is labelled" (names read from a label photo print unlabelled) |
| D | "Every food pattern in the report is either statistically tested or labelled 'Not confirmed'." | `generate-report/render.ts`; `generate-signal/detection.ts` | Probe only | "statistically proven". The tested half is empty today |
| E1 | "Rate your cat's meals, and once Culprit has a few days of ratings, it flags a day of eating little that same day. Food left out all day isn't counted." | `generate-signal/detection.ts` | Probe only | "from day one", or any form without the condition |
| E2 | "If your pet refuses a food they've eaten well at least three times on earlier days, Culprit flags it for up to two days. This works from the meals you rate." | `generate-signal/detection.ts` | Probe only | dropping "up to" or "on earlier days" |
| F1 | "Culprit's Home, trial screen and vet report never print 'no off-diet foods logged'." | `lib/dietTrial.ts`; the trial renderers | `lib/dietTrialCard.test.ts` and `supabase/functions/generate-report/trial.test.ts` assert the string's absence on the Home card and the report; the trial screen was searched by hand | a claim about every surface. Ask can still say it |
| F2 | "The vet report says how many days had a meal logged, next to what it says about the trial." | `generate-report/render.ts` | Probe only | (as written) |
| F3 | "A week with meals logged on fewer than four days is never shown as a clean week." | `generate-report/render.ts` | Probe only | (as written) |
| G | "Every pattern card shows the counts it rests on." | `lib/signalCopy.ts` | Probe only | any wording that implies the card's sentence agrees with the counts ([CUL-3112](https://linear.app/projectnyx/issue/CUL-3112)) |
| H | "Photograph the label and Culprit reads the protein ingredients it names, keeping hydrolyzed proteins separate. Fats, oils, broths, digests, grains and vegetables are not counted." | `supabase/functions/extract-food-from-photo/index.ts`; `lib/protein.ts` | Probe only. How many it finds is model behaviour and unmeasured | any accuracy figure |
| I1 | "Deleting your account requires your password." | `supabase/functions/delete-account/index.ts`; `lib/account.ts` | Read in code. **Confirm on a device before printing** | (as written) |
| I2 | "Free. No paywall on care." | No purchase code exists | True while `paywall_enabled` is off. The onboarding paywall mock says "Start 7-day free trial" | (as written) |
| I3 | "No affiliate or retailer links." | Every outbound link in the app | Search of the code | a claim about ownership, which is a company fact |
| J | "The most urgent eating alerts use fixed wording, not AI." | `supabase/functions/generate-signal/index.ts` (the fixed-wording list) | Probe only | "eating alerts never use AI" |

**Also sayable, from the surface audit:** logging a repeat meal in two taps; mixed meals; an AI permission screen before any label photo; an optional evening summary and optional vet visit reminders; everything free today.

"Probe only" means a throwaway script printed what the real module returned and a reviewer read it. Nothing fails the build if the behaviour changes. Turning the rows that matter most into asserting tests is the natural next step if D4 ratifies the register.

## Must not say, in any form

- **Availability:** "available on the App Store", "download", any rating or user count, "in beta", "on TestFlight", a version number.
- **Intelligence:** "finds the food", "identifies the trigger", "statistically proven", "low false alarms", "elimination and reintroduction", "never reassures", "AI stool analysis" as a proven feature.
- **The report:** "no AI text in the vet report", "vet-approved", "clinical-grade" as a third party's judgement, "share a link with your vet", "keeps a copy of every report".
- **Dark or unbuilt features:** the visit summary, vet contacts, Ask, saved reports, medication reminders, push notifications, export, household sharing, offline use, iPad, Android, dark mode, Siri.
- **Privacy and trust:** "photos are only read when you ask", "our privacy policy lists every AI use" ([CUL-1769](https://linear.app/projectnyx/issue/CUL-1769)), "open source", "we collect crash reports".
- **Rivals:** anything stronger than their own listing text until the phone pass lands ([CUL-1777](https://linear.app/projectnyx/issue/CUL-1777)); "the only"; a search rank as a fixed number; "has search volume" on the strength of autocomplete.

## Change log

| Date | Change |
|---|---|
| 2026-12-10 | First draft, 15 sentences, from the December competitive pass. 8 held as first written, 6 were narrowed to the wording above, 1 (C) was rewritten after its second sentence broke. Proposed; awaits D4 |
