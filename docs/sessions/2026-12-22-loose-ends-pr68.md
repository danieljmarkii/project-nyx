# A cat gets the call 24 hours after she last ate well

**Date:** 2026-12-22
**One thing:** T5 L1 — Edge Functions: a stored answer carries a use by time, and the server sets it to the moment the answer will change · check: pending

**Outcome:** shipped via #1845 ([CUL-2394](https://linear.app/projectnyx/issue/CUL-2394)).

## What was wrong

The check for a pet with no good meals needed three poor meals on two days, and any good meal in 72 hours held it back. A cat fed once a day got her first warning about 49 hours after she stopped eating.

## What shipped

The PM's ruling (a) of 2026-11-29, for every species but a dog, on the server and the phone:

- Only what came after her last meal rated Most or All counts, and 24 hours must have passed since it. With no such meal, the clock starts at her first rating.
- One refused meal is enough. Meals picked at or half eaten need two, one of them picked at.
- The hours sent are the hours since that good meal, capped at 72, so installed builds print a true span.
- The cached Signal ends at the moment the rule will start to hold, and that rebuild is not lost at the daily cap.
- The phone reads 180 days of meals for this check, as the server does.
- Refusal is said first, everywhere. All refusals read "refused every meal"; a part eaten dinner and then refusals reads "refused the last 2 meals"; anything mixed says how many of her meals were refused and that none was eaten well.

Dogs fire exactly as before. Their card shares the sentence, so it says refusal first too.

## What the reviews broke

Every break was in what the card says or when it appears, never in whether the rule fires.

- **Cold read, pass 1:** the new card reached cats who used to read "Refused every rated meal" and called it "Reduced intake", against the ruling on CUL-2589. The food she normally eats was no longer named.
- **Adversarial pass 1 (FAIL):** the same wording on Home; five refusals read as one once the owner stopped rating; the rebuild at hour 24 could be lost to a fast phone clock, the daily cap, or a second start at local midnight.
- **Adversarial pass 2 (FAIL, the last allowed):** one part eaten dinner removed the refusal words again; the cap still won after an incomplete read; a cat whose earlier ratings were a free fed bowl waited as if new.
- **Cold read, pass 3:** the first fix for that dinner led with "refused the last meal" on a cat that had refused 45 of 60, the softest line on the sickest record. "The last N" now needs two or more, and to be all of her refusals.

- **Cold read, pass 4:** the report pages are clinic ready. Home's short line said "Refused 4 of 6 meals" and dropped "none eaten well"; it now says both.

All of them are fixed. The adversarial pass 2 fixes had no third pass. They were checked by a comparison against `main` instead: 120,000 cat and other checks and 60,000 dog checks, four seeds. No card lost except a cat with under 24 hours of ratings, no refusal wording softened, none that softens as time passes, no dog fires differently.

## Where the test cats went

About 60 tests used a cat a day or more past her last good meal to stand for "eating less than usual". That cat now gets this card. Where the test was about the older card, her good meal moved to 23 hours back. The day boundary tests (CUL-94, CUL-1797) read the older check on its own, so the new card cannot hide a fault in it.

## Teach

### One thing — A stored answer carries a use by time (T5, L1)

The server works out what Home should say and stores it, so the phone can show it at once. A stored answer is right when it is written and can go wrong later with nobody touching anything, because time itself is one of the facts. So each stored answer carries a time after which the phone must ask again.

**Like:** a parking ticket on the dashboard. It is true when printed, and it says on its face when to stop trusting it.

**In today's work:** `supabase/functions/generate-signal/index.ts`

`...signalExpiry(incompletePulls, nowMs, intakeFloorCrossingMs(...))`: "store this answer, and mark it as over at the minute this cat reaches 24 hours without a good meal."

**Why it matters to you as PM:** any rule that says "after 24 hours" needs an answer to "who looks at the clock?", or it fires when someone next happens to log.

**Check:** a cat is checked at hour 20, and the answer is stored as good for a full day. Her owner logs nothing more but opens the app at hour 30. What does Home show?
