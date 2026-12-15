# Codebase checkup, 2026-12-15

🧊 Frozen: the first full baseline run of `/audit`, for [CUL-3193](https://linear.app/projectnyx/issue/CUL-3193). A correction is added at the foot, never in place.

_A full run on `1d0eea704`: 8 lenses, 39 agents. 177 findings were read; 0 refuted and 0 thrown out for naming no real file, no evidence, or a rewrite. A finding marked "read from code" is a cause someone read, not a number someone measured. Every finding in full, with its evidence and the refuter's proof, is in `docs/audits/2026-12-checkup-detail.md`._

## The one thing

Make every rule that the phone, the Signal engine, Ask and the vet report each hold their own copy of come from one shared place or be compared by a test, starting with the handful where the vet report and Home already disagree and where Ask's safety screen is weaker than the Signal's. That single habit is behind most of the findings that can soften a warning or a number a vet reads, and it is cheap: most fixes are one small test or one shared file.

## The lead's notes

- **What ran.** 39 agents over about 12.7 hours: 23 readers across eight lenses, one refuter per lens, a critic that named four gaps, four follow up readers and their refuter. 192 raw findings merged to 177, in 25 classes.
- **How far to trust it.** The refuters reproduced 191 of 192 and refuted none. A result that clean deserves doubt, so the lead opened the code behind every finding in the two sections below (needs your ruling, fix now) and behind three more that turned out to be filed already: 59 findings, and all 59 match the code as claimed. In 26 cases the refuter narrowed or corrected a detail without overturning the finding; each correction is printed with its finding in the detail file.
- **Three the lead would weigh differently.** The report's narrower diet (HOT2-1) is a recorded choice on the report side while the Signal moved on, so it is a ruling, not a slip. The discarded AI sentence (HOT5-1, already filed) and the doubled report build (DAT1-1-6) carry a warning tag for what is mostly wasted work. The recovery path that stopped running on 2 December (HOT7-1) is news, and the dead code cut already filed as [CUL-2959](https://linear.app/projectnyx/issue/CUL-2959) would delete its last caller: fix this one first.
- **Already filed, so not suggested again.** Five findings matched open issues and are in the ledger: two on the Pet tab's medication lists ([CUL-938](https://linear.app/projectnyx/issue/CUL-938)), the unreachable lines in the call screen ([CUL-2959](https://linear.app/projectnyx/issue/CUL-2959)), the AI sentence the Signal discards ([CUL-1426](https://linear.app/projectnyx/issue/CUL-1426)) and two saves at the same instant ([CUL-2955](https://linear.app/projectnyx/issue/CUL-2955)).
- **Production numbers are thin.** The advisors, query statistics and function timings come from a database with a handful of accounts. They show shape (58 performance advisor notes, repeated work per request), not load.
- **Six of the 39 agents broke one rule.** The routine bars agents from Linear and GitHub; six made read only lookups there (issue reads, the branch rules on `main`, CI timings). Nothing was written, no agent touched Supabase, and the repo was unchanged. Some of that reading produced real evidence, so the rule needs a ruling: see the retro on [CUL-3193](https://linear.app/projectnyx/issue/CUL-3193).
- **The routine was repaired as it ran.** The first ranking threw out 31 sound findings (absolute file paths, the word "rewrite" in a harmless fix), the synthesis abridged every finding's evidence, and "do not worry" swallowed the whole cost to change lens. All are fixed in this run's PR, with tests.

## Where the lenses disagree

Six conflicts. Each is yours to rule; none is resolved here.

**1. Where the Pet tab's medication lists are read from**

> **Staff engineer, structure:** Read Current medications from the phone's own copy so the card works with no signal (HOT11-4).
> **React Native performance engineer:** Leave the Current card on the server on purpose, as the clinical backstop for the dose count; move only Past medications to the phone (PRF1-03).
> **PM decision needed:** Should Current medications read from the phone (works offline, may lag another phone) or stay on the server (always the server's count, blank offline)?

**2. Fix the Home strip's wording, or delete the strip**

> **Staff engineer, structure:** Correct the strip's count, its ask and its spoken label (HOT8-1, HOT8-3, HOT8-7).
> **Engineer, dead weight:** The card and strip that draw those lines are rendered by no screen and should be deleted (DED1-01).
> **PM decision needed:** Delete the retired Home card and strip first, so wording fixes land only on lines an owner can see?

**3. Run fewer tests before merge while GitHub enforces nothing**

> **Engineer, cost to change, and Test and CI engineer:** Take the slow merge script test out of cloud pushes and the three timezone runs (AXP1-01, TST1-3).
> **Engineer, cost to change:** GitHub requires no check on `main` today, so local and CI runs are the only block, and the 2026-11-21 rule says each zone runs everything (AXP1-09).
> **PM decision needed:** Create the GitHub required check rule first and then trim, or trim now and accept that only the steward gate blocks a bad merge?

**4. Clean up the giant files now, or protect running work**

> **Staff engineer, structure, and Engineer, cost to change:** Many small move only and comment only PRs across the nine hottest files (HOT1-03, HOT1-04, HOT4-6, HOT9-8).
> **Their own cautions:** Each such PR conflicts with every open branch on that file, and even a comment edit redeploys two server functions until HOT9-1 lands.
> **PM decision needed:** Schedule a quiet window for the file splits and comment clean up, or keep feature work flowing and take them only as files are touched?

**5. What a screen shows when the eating read did not answer**

> **Reliability engineer:** On the "when to call the vet" sheet an unanswered eating read should fail closed and say to call, as a failed events read already does (RELF2-1).
> **Reliability engineer, on Home and Patterns:** An unanswered read must never be shown as a not eating fact, so Patterns should say nothing and Home should offer a retry (RELF2-2, RELF2-4).
> **The standing T-20 ruling:** Every line on the emergency sheet is a positive fact or nothing, which is why the sheet stays calm today.
> **PM decision needed:** When the phone cannot tell whether the pet has been eating, should each surface go loud, stay silent, or say plainly that it could not check, and does that answer replace the T-20 ruling for the emergency sheet?

**6. Patch Ask's banned word list, or stop letting the model write those sentences**

> **Test and CI engineer:** Add the missed phrases to Ask's list and pin every term with a test (TSTF4-2, TSTF4-6).
> **The 2026-12-11 ruling for the Signal ([CUL-3112](https://linear.app/projectnyx/issue/CUL-3112)):** A word list cannot hold the "intake is not preference" line, so every eating card became code written.
> **PM decision needed:** Is a longer, fully tested word list enough for Ask, or must Ask's eating and "nothing found" statements be written by code as the Signal's now are?

## Needs your ruling: it can lose data, quiet a warning or leak

### The vet report and the engine see different facts (4)

- **A pill treat logged twice counts as ordinary food in the report's analysis.** The report names a treat as food used to give medication, while its own correlation counts that treat as a normal food exposure.
  felt by a vet · medium payoff · small effort · measured · reproduced. Fix: Resolve the paired meal through the duplicate map once, for both the analysis and the diet table; about 15 lines plus a test. `supabase/functions/generate-report/report.ts:4351-4360` and 3 more (HOT2-2)
- **The vet report looks for food links on a narrower diet than Home does.** A vet reads a report for a dog on duck food that also lists chicken: Home counted the chicken, the report's own association run did not.
  felt by a vet · medium payoff · medium effort · measured · reproduced. Fix: Add a test comparing the two mappers, then the PM rules: pass the full set to the report or record primary-only as a decision. `supabase/functions/generate-report/report.ts:4363-4371` and 4 more (HOT2-1)
- **The report can miss a free-fed bowl its own analysis counted.** A vet reads a report whose analysis set a meal aside as free-fed while the diet section lists no free-fed food.
  felt by a vet · small payoff · small effort · measured · reproduced. Fix: One shared function for free-fed bowls in scope, used in all three places. `supabase/functions/generate-report/report.ts:4421-4427` and 3 more (HOT2-3)
- **The vet report flags 'nothing unusual' against refused meals only on the same day.** A vet reads 'marked nothing unusual on 2 of the 2' with no conflict line for a cat whose last four rated meals, on the two days before, were all refused.
  felt by a vet · medium payoff · medium effort · measured · reproduced. Fix: Also count a 'nothing unusual' day that follows recent refusals, with wording for the two cases; it needs new fixtures and the vet cold read. `supabase/functions/generate-report/noticed.ts:767` and 1 more (RELF2-3)

### A recovery path that no longer runs (1)

- **The fix for a refused course or trial has not run since 2 December.** An owner whose medication course was refused over a bad visit link sees 'couldn't be saved' with no way to fix it, and the course never reaches the server or the vet report.
  felt by an owner · medium payoff · small effort · measured · reproduced. Fix: Call the repair from a screen load that still runs, with a test, and add it to the keep list of the filed dead-code cut. `lib/vetVisits.ts:2445` and 6 more (HOT7-1)

### Warning words that disagree between surfaces (2)

- **A red-flag card can say 'one photo' when the count is only a minimum.** Part of a cat's record did not load; the card says photos showed possible blood but the script to read to the vet says 'From: 1 logged photo'.
  felt by an owner · medium payoff · small effort · measured · reproduced. Fix: Carry the minimum mark to the phone and have the six lines say 'at least'; the PM signs the words. `lib/signalCopy.ts:628` and 7 more (HOT8-1)
- **An unfamiliar eating warning ranks softest in the two-pet banner.** On an older app build, one cat's page says 'call your vet today' while Home's banner shows the other cat's milder card.
  felt by an owner · small payoff · small effort · measured · reproduced. Fix: Derive the rank from the same ask the card already shows. `lib/signalCopy.ts:2076` and 3 more (HOT8-2)

### The 'visit booked' quiet line going wrong (3)

- **A months-long problem can be quieted again by each new booking.** A cat has vomited weekly for four months; the owner never answered 'How did it go?' after a visit ten weeks ago, books another, and the card stops saying a visit is worth booking.
  felt by an owner · medium payoff · small effort · measured · reproduced. Fix: Count the one quiet window from the course's real first day, and add a test built the way the engine really reports a long course; clinical logic, so it takes the adversarial pass. `supabase/functions/generate-signal/careState.ts:1417` and 4 more (HOTF1-1)
- **A booking with no time can be read as the day before.** An owner books Friday's appointment without a time, and on Friday morning the card already says 'Thursday's visit. How did it go?'
  felt by an owner · small payoff · small effort · measured · reproduced. Fix: When the server has no time zone for the owner, take no booking into account so the ask stays, and correct the phone-side comment. A date column that closes the rest is a migration of its own. `supabase/functions/generate-signal/careState.ts:1641` and 4 more (HOTF1-2)
- **A cancelled visit keeps quieting the card until the phone reconnects.** An owner cancels the vet visit with no signal, and Home still says 'Visit booked. Worth mentioning the vomiting' with no nudge to book one.
  felt by an owner · small payoff · medium effort · read from code · reproduced. Fix: When drawing the quiet line, check the phone's own copy for a cancelled booking or a taken-back answer and show the ask instead. This bends the written rule that the phone never works out a care state, so the PM rules first. `lib/careState.ts:35` and 5 more (HOTF1-3)

### Sync that stalls, parks or overwrites entries (3)

- **A server outage can use up every queued entry's retries.** The server was read-only for an afternoon; now the app says a pile of entries could not be saved and each must be reopened and saved by hand.
  felt by an owner · medium payoff · small effort · measured · reproduced. Fix: Treat those four exact error codes as 'come back later', with tests. `lib/syncQueue.ts:136` and 4 more (REL1-2)
- **Photo uploads go ahead of doses and safety re-checks when reconnecting.** An owner who logged a vomit with photos and a dose offline reconnects on a weak signal, and the dose and the re-check wait behind the photos.
  felt by an owner · medium payoff · small effort · read from code · reproduced. Fix: Move both photo upload loops to the end of the push cycle. `lib/sync.ts:6314` and 5 more (HOT6-1)
- **A background pull can briefly undo a just-saved edit.** An owner undoes an event while a pull is mid-flight and the event reappears until the next pull.
  felt by an owner · small payoff · medium effort · read from code · plausible, not reproduced. Fix: Add the version check to the other twelve tables, events and vet visits first. `lib/sync.ts:4959-4976` and 8 more (HOT6-5)

### Failures that tell nobody (9)

- **A second watcher on one photo read crashes and leaves no fallback.** An owner opens a vomit record on a weak connection and the screen keeps saying it is working with nothing set to stop it.
  felt by an owner · medium payoff · small effort · measured · reproduced. Fix: Give each watch its own channel name and set the timers before opening it. `lib/analysis.ts:344-361` and 6 more (REL2-3)
- **A failed cleanup can leave Home showing the older, calmer Signal.** An owner logs a vomit on a patchy connection and Home keeps the earlier calm Signal until the next rebuild.
  felt by an owner · medium payoff · small effort · read from code · reproduced. Fix: Read the delete's error and stop before the insert, as the insert already does. `supabase/functions/generate-signal/index.ts:1004` and 3 more (HOT5-3)
- **A failed lookup is read as 'no earlier vomits', so no escalation.** An owner logs a third vomit of the day while one database read hiccups, and the read comes back as an ordinary 'monitor'.
  felt by an owner · medium payoff · small effort · read from code · reproduced. Fix: Stop with an error when any of those reads fails, so the incident is retried instead of completed blind. `supabase/functions/analyze-vomit/index.ts:889` and 4 more (DAT1-1-1)
- **The 'when to call the vet' sheet can list not eating as unmet after a failed read.** A cat has refused two bowls, the phone's meal read errors, and the 'When to call the vet' sheet lists 'Not eating for a day' as not yet met where it would otherwise say to call today.
  felt by an owner · small payoff · small effort · measured · reproduced. Fix: A clinical brief for the PM first: when the eating read did not answer, have the sheet fail closed as it already does for a failed events read. About ten lines and two tests. `lib/emergencyDoorRead.ts:26` and 3 more (RELF2-1)
- **A photo removed offline can stay on the server and in the vet report.** An owner with no signal removes a photo and sees it go, but the next vet report for that pet can still include it.
  felt by an owner · medium payoff · medium effort · read from code · reproduced. Fix: Read both results and keep a local 'removal owed' marker the next sync retries. `lib/attachments.ts:56-74` and 3 more (REL2-1)
- **A corrected photo read can leave old chips on Home and History.** An owner corrects a read to say there was blood, and Home and History keep the old read until the next sync.
  felt by an owner · small payoff · small effort · read from code · reproduced. Fix: Start the existing retry watch when the refresh fails. `lib/analysis.ts:566` and 1 more (REL2-7)
- **One failed storage read can erase the trial warning ledger.** An owner on a diet trial is re-warned about foods already flagged, and a food later taken out of a bowl does not get its warning back.
  felt by an owner · small payoff · small effort · read from code · reproduced. Fix: Use the 'did the read answer' pattern its three sibling stores already have. `lib/trialContaminant.ts:1243` and 3 more (REL3-4)
- **When Ask breaks, its 'can't answer' reply drops the live safety warning.** An owner whose cat has a live 'call your vet today' finding asks a question while the model service returns a broken reply, and sees 'can't answer right now' with no safety card above it.
  felt by an owner · small payoff · small effort · read from code · reproduced. Fix: Treat a broken reply as an ordinary failed call so the safety warning is attached, and attach it in the last-resort handler too; one test. `supabase/functions/ask/index.ts:1203` and 4 more (TSTF4-7)
- **A forced sign-out wipes unsent entries without saying so.** An owner opens a password-reset link with entries stuck unsent, is signed out and wiped, and is never told those entries are gone.
  felt by an owner · small payoff · medium effort · read from code · reproduced. Fix: Carry the unsent count into the note already shown on the sign-in screen. `lib/recoveryDeepLink.ts:456-464` and 3 more (REL2-6)

### Screens that wait on the network needlessly (3)

- **The phone's own 'call your vet' line waits on a hung request.** On a weak connection an owner logs a third vomit and the phone's own 'call your vet' line does not appear until the request gives up.
  felt by an owner · medium payoff · small effort · read from code · reproduced. Fix: Show the preview after the first answer or 1.5 seconds, whichever comes first. `components/event/VomitAnalysisSection.tsx:309` and 2 more (PRF2-2-02)
- **Switching pets blanks the Signal until the network answers.** An owner with two pets flips to the second and back and waits for the same findings, seeing 'building' where the answer just was.
  felt by an owner · medium payoff · small effort · read from code · reproduced. Fix: Seed from the last answered Signal held in memory, marked not current; clinical review first. `hooks/useSignal.ts:210` and 2 more (PRF2-2-04)
- **The other pet's safety banner vanishes when a read fails.** An owner with two pets returns to Home in a dead spot and the banner about the other pet's red flag disappears.
  felt by an owner · medium payoff · small effort · read from code · reproduced. Fix: Use the reader that falls back to the last answered Signal. `lib/signal.ts:1141-1157` and 3 more (REL2-2)

### Server work whose result is thrown away (1)

- **The Signal reads every dose and throws the rows away.** Nobody could say who meets this.
  felt by nobody · small payoff · small effort · measured · reproduced. Fix: Skip the read while the switch is off. `supabase/functions/generate-signal/index.ts:785` and 2 more (DAT1-1-6)

### AI answers that can reassure when they must not (1)

- **Ask's safety screen passes 'she may just be choosy'.** An owner on the Ask allowlist asks why her cat is leaving food, and Ask can answer 'She may just be choosy about that food' because no word in it is on the banned list.
  felt by an owner · medium payoff · medium effort · measured · reproduced. Fix: First add the missed phrase families to the list and pin all 21 sentences as rejected. Then the PM rules whether Ask's eating and 'nothing found' statements must be written by code, as ruled for the Signal. `supabase/functions/ask/answer.ts:948` and 4 more (TSTF4-2)

### One account's data left behind after sign-out (1)

- **An interrupted sign-out wipe is never finished.** Someone signs out on a shared phone, the app is killed mid-wipe, and their remaining rows stay when the next person signs in.
  felt by an owner · small payoff · medium effort · read from code · reproduced. Fix: Set a 'wipe owed' flag before wiping and finish the wipe on the next launch; needs the privacy review. `lib/session.ts:217-223` and 4 more (REL2-5)

## Fix now

- **Most cloud pushes wait about three minutes on an unrelated test.** A cloud session changes one line in a screen, pushes, and waits about three minutes on a test of the merge script it never touched.
  felt by you, building · large payoff · small effort · measured · reproduced. Fix: Skip that one test in the hook unless the push touches the merge scripts or the CI file. `.githooks/pre-push:142` and 2 more (AXP1-01)
- **The app's list of card types is a hand copy that has already drifted.** A new safety card added on the server passes every check and never shows on the phone.
  felt by an owner · medium payoff · small effort · measured · reproduced. Fix: One test file that fails the type check until each server type has a client row or a written reason. `supabase/functions/generate-signal/detection.ts:854` and 3 more (HOT4-1)
- **The cat 24 hour eating rule is computed twice and never compared.** A cat owner could see 'call your vet today' on one screen and a softer line on another if one copy is edited.
  felt by an owner · medium payoff · small effort · measured · reproduced. Fix: Add the field to the existing comparison test; it passes as is. `supabase/functions/generate-signal/detection.ts:4482` and 2 more (HOT4-2)
- **One bad row can stop a whole table from syncing down to a phone.** After one odd row, a good share of the meals and doses logged on one phone never show up on the partner's phone.
  felt by an owner · medium payoff · small effort · measured · reproduced. Fix: Catch per row in the six loops, skip and log the bad one, let the rest land. `lib/sync.ts:4248` and 4 more (REL1-1)
- **No test covers pulling more than 1,000 rows to a new phone.** If this ever broke, a new phone would be missing months of meals and nothing would say so; today's code is correct.
  felt by an owner · medium payoff · small effort · measured · reproduced. Fix: One test that feeds 1,001 rows and expects 1,001. `lib/sync.ts:960-987` and 4 more (TST1-1)

Also worth it, 23 more:
- Phone copies of server safety words and thresholds are mostly unchecked `lib/signalCopy.ts:2020` (HOT8-4)
- Trial copy edits redeploy the detection engine for nothing `lib/dietTrial.ts:275-532` (HOT9-1)
- The trial file is 60% comment and four comments are wrong `lib/dietTrial.ts:9` (HOT9-8)
- The report can call the prescribed diet an off-list food `supabase/functions/generate-report/trial.ts:1222` (HOT3-1)
- The documented server-code check fails at once in a fresh session `CLAUDE.md:119` (AXP1-03)
- The status card has tripled in size and lists the wrong live tracks `STATUS.md:56` (AXP1-05)
- The rulebook is at its size limit while repeating rules `CLAUDE.md:157` (AXP1-06)
- Two stray bytes hide the food detail screen from every code search `app/food/[id].tsx:338` (DED1-05)
- Patterns can say a healthy pet's eating needs attention `app/insights/index.tsx:375` (RELF2-2)
- A slow gate test runs four times on every PR, three for nothing `guards/mergeCheck.test.ts:145` (TST1-3)
- No test would notice Ask showing an answer its safety gate rejected `supabase/functions/ask/index.ts:498` (TSTF4-1)
- No test covers the vet report's AI lead when its checker call fails `supabase/functions/generate-report/aiLead/leadPipeline.ts:356` (TSTF4-3)
- Three visit summary safety checks are tested only alongside a neighbour `supabase/functions/summarize-visit/validate.ts:1161` (TSTF4-5)
- The vet report fetches up to 40 photos one at a time `supabase/functions/generate-report/index.ts:1136` (DAT1-1-2)
- Opening the report composer reads the whole record two or three times `supabase/functions/generate-report/index.ts:2049` (HOT3-2)
- Dropping a column from a Signal read would fail no test `supabase/functions/generate-signal/index.ts:817` (HOT5-4)
- The medication card blinks to grey bars on every return to the Pet tab `app/(tabs)/profile.tsx:664` (PRF1-01)
- Returning to a record blanks its food and medication sections `app/event/[id].tsx:300` (PRF3-3-02)
- Opening a visit re-downloads every file its summary read `supabase/functions/summarize-visit/index.ts:516` (DAT2-2-1)
- Summarising a visit does all its file work in single file `supabase/functions/summarize-visit/index.ts:260` (DAT2-2-2)
- The new report rewrites old sentences by exact wording, unchecked `supabase/functions/generate-report/backSheetsV2.ts:590` (HOT1-02)
- A saved visit's page spins while it waits on the network `app/vet-visits/[id].tsx:346` (PRF2-2-01)
- Saving a weigh-in waits on the network before the form closes `app/log.tsx:863` (RELF3-1)

## Fix this quarter

- **The report's trial block is two jobs in one 1,100 line function.** A session fixing one sentence of the vet report's trial block must hold 1,100 lines to know which half it is editing.
  felt by you, building · medium payoff · medium effort · measured · reproduced. Fix: Cut the function in two at its natural seam with identical output, then let v2 call the halves and delete the two regexes. `supabase/functions/generate-report/render.ts:4003` and 4 more (HOT1-01)
- **The nine biggest files are the nine most changed.** A session changing one line of the vet report pages through an 846 KB file it cannot hold at once, and waits because only one open PR may touch it.
  felt by you, building · large payoff · large effort · measured · reproduced. Fix: Move the stylesheet and the small formatting helpers into their own files first, then one section per PR, each a pure move. `supabase/functions/generate-report/render.ts:117` and 9 more (HOT1-03)
- **Over half the report renderer is review history in comments.** Every session opening the report renderer pays for half a megabyte of review narrative before reaching the code.
  felt by you, building · medium payoff · medium effort · measured · reproduced. Fix: Comment-only PRs, one hot function at a time: keep the rule sentence and ticket, move the story to the lessons doc. `supabase/functions/generate-report/render.ts:588` and 3 more (HOT1-04)
- **The report assembler is one 2,913 line function.** A session adding one report field must learn which of three identical meal lists to read, and a fix to one copy misses the others.
  felt by you, building · medium payoff · medium effort · measured · reproduced. Fix: Compute the meal list once, then lift sections out one PR at a time. `supabase/functions/generate-report/report.ts:4843-7755` and 4 more (HOT2-4)
- **The one minute duplicate window has an unlinked private copy.** The vet report could count two bloody vomits and Home three if one window is retuned.
  felt by a vet · small payoff · small effort · measured · reproduced. Fix: Import the shared constant in the engine. `supabase/functions/generate-signal/detection.ts:8024` and 3 more (HOT4-4)

Also in this band, 48 more:
- The detection engine is one 535 KB file every lane must edit `supabase/functions/generate-signal/detection.ts:115` (HOT4-6)
- Engine comments still call live features switched off `supabase/functions/generate-signal/detection.ts:868` (HOT4-7)
- The booking column list is typed in nine places `lib/sync.ts:2857-2859` (HOT6-6)
- The vet visits file is four jobs in 3,497 lines `lib/vetVisits.ts:94` (HOT7-2)
- A new trial stop reason would print as a raw code `lib/dietTrialCard.ts:3008` (HOT7-4)
- The two-pet banner's safety order is checked against typed numbers `lib/signalCopy.ts:2718` (HOT4-8)
- One new eating warning means edits in thirteen functions `lib/signalCopy.ts:681` (HOT8-3)
- A 124 line chart model has had no screen since August `lib/signalCopy.ts:1576` (HOT8-5)
- The copy file also holds chart geometry and safety ranking `lib/signalCopy.ts:1437` (HOT8-6)
- The timeline query is typed three times `lib/db.ts:1168-1198` (HOT9-2)
- A food with an accented capital shows no eating note `lib/db.ts:1690-1691` (HOT9-3)
- A meal logged at exactly midnight can drop from the day summary `lib/db.ts:1159-1163` (HOT9-7)
- The Signal makes its setup reads one after another `supabase/functions/generate-signal/index.ts:652` (DAT1-1-7)
- No test can run the Signal's request handler `supabase/functions/generate-signal/index.ts:601` (HOT5-2)
- The engine version is one 1,574 character line nobody enforces `supabase/functions/generate-signal/index.ts:143` (HOT5-5)
- Files say CI must pass to merge; GitHub enforces nothing `.githooks/pre-push:11` (AXP1-09)
- The old Home insight card is still in the code ten weeks after retirement `components/home/InsightCard.tsx:618` (DED1-01)
- A check against printing a false zero is attached to nothing `lib/lookTwins.ts:87` (DED1-03)
- The audit's '1,529 unused exports' figure is mostly noise `scripts/audit/collect.sh:32` (DED1-10)
- The link from the add sheet to the call screen is untested `app/vet-visits/index.tsx:340` (HOT11-5)
- Only one of nineteen pull routines is checked for missing columns `lib/dietTrialMirror.test.ts:735-738` (HOT6-2)
- Tests find sync code by searching its text `lib/hydrateConfidenceBackfill.test.ts:154-155` (HOT6-3)
- No check controls the time of day tests run at `jest.clockSkew.js:21-26` (TST1-4)
- Thirty banned reassurance words in Ask can be deleted with tests green `supabase/functions/ask/answer.ts:948` (TSTF4-6)
- Signing out during a background sync can warn of an unsaved entry `lib/sync.ts:6426` (REL1-4)
- The report's security note says it never writes storage; it does `supabase/functions/generate-report/index.ts:11` (HOT3-5)
- No test can run the report's request handler `supabase/functions/generate-report/index.ts:2087` (HOT3-7)
- Phone and server each spell the Signal request's fields `supabase/functions/generate-signal/index.ts:616` (HOT5-7)
- A failed read of care answers makes every answered concern ask again all day `supabase/functions/generate-signal/index.ts:1335` (HOTF1-5)
- Switching pets can leave the Vet card blank `app/(tabs)/profile.tsx:619` (HOT11-8)
- Done on the call screen waits on a network read `app/vet-visits/after.tsx:1318` (PRF2-2-05)
- A failed lookup makes the app re-analyse a photo already read `components/event/VomitAnalysisSection.tsx:375` (PRF2-2-03)
- A photographed incident first flashes 'Add photo' `app/event/[id].tsx:341` (PRF3-3-01)
- The record screen asks the database again for what it already has `app/event/[id].tsx:380` (PRF3-3-03)
- Session instructions describe arrangements that were retired `.claude/skills/steward/SKILL.md:70` (AXP1-07)
- The size limit's error suggests fixes that no longer exist `guards/claudeMdBudget.test.ts:158` (AXP1-10)
- A long lab PDF can fail to summarise and still use up a daily summary `supabase/functions/summarize-visit/model.ts:35` (DAT2-2-3)
- The daily storage sweep checks accounts one at a time `supabase/functions/sweep-orphaned-storage/plan.ts:324` (DAT2-2-4)
- A meal logged from a food photo lacks its wet or dry tag at first `app/food-capture.tsx:786` (HOT10-10-1)
- Home has no pet name until the network answers on every cold start `hooks/usePet.ts:71` (PRF1-02)
- The app loads all its code before showing the first screen `metro.config.js:16` (PRF1-04)
- The first screen does not wait for the local database to be ready `app/_layout.tsx:159` (PRF2-2-08)
- Paperwork photographed at a visit can end up unfiled `lib/visitDaySave.ts:163` (REL3-1)
- A saved trial choice can later be announced as not saved `lib/visitDaySave.ts:158` (REL3-2)
- A failed permission check cancels reminders the owner turned on `lib/notifications.ts:363` (REL3-3)
- A failed read leaves today's look as a grey bar with no Undo `components/surfaces/home/LookHeader.tsx:478` (RELF2-4)
- Two Patterns test suites replace the eating rule with 'always true' `app/insights/index.test.tsx:44` (RELF2-6)
- Ask never retries a rejected answer, though the spec says it does once `supabase/functions/ask/index.ts:431` (TSTF4-9)

## Do not worry about it

- **The sync file is seven jobs in 6,433 lines.** Left alone because the fix costs more than it returns. `lib/sync.ts:83-1236` (HOT6-4)
- **The report's entry file mixes record reading and request routing.** Left alone because the fix costs more than it returns. `supabase/functions/generate-report/index.ts:176` (HOT3-3)
- **The database file does three unrelated jobs and hides a loop.** Left alone because the fix costs more than it returns. `lib/db.ts:259-560` (HOT9-9)
- **Vet prep re-reads the Signal over the network for every finding.** Left alone because the fix costs more than it returns. `lib/signalScreen.ts:1508` (HOT10-10-5)
- **An edit can say 'Couldn't save' over a time and note that did save.** Left alone because the fix costs more than it returns. `app/edit-event.tsx:778` (RELF3-3)

## Looked bad, is fine

- Staff engineer, structure: symptomChart and proteinTimelineChart (render.ts:583-1288, read in full): tried to find the bars, the alt text and the notes disagreeing about a measured zero versus an unread week. Each chart reads one predicate…
- Staff engineer, structure: The label maps at render.ts:518-564 against the app's enum lists: tried to find a stored value the report cannot name. All 7 Bristol types and 7 stool colours in components/event/stoolFields.ts:23-40 and all 10…
- Reliability engineer, offline and sync: A row marked synced before the server acknowledged it: could not build one. pushRows marks only the ids the upsert's `.select('id')` returned and records the rest as RLS-filtered…
- Reliability engineer, offline and sync: A row queue wedged by one bad row: could not. Any non-transient batch error makes pushRows re-send each row alone (lib/sync.ts:908-929), the four terminal codes park at once and anything else parks at…
- React Native performance engineer: app/_layout.tsx: what it starts before first paint. At module load: SplashScreen.preventAutoHideAsync (72), startReducedMotionRead (77), installCrashHandlers (82), clearExamCopy (88). In render, above the…
- React Native performance engineer: app/_layout.tsx: the 8 discarded promises the pack counts are lines 72, 136, 141, 144, 276, 332, 440 and 468. Each is a best-effort call (splash control, cached config, beta opt-ins, config refresh…
- Postgres and Edge Function engineer: Lead 1, Realtime WAL polling (89,736 calls): killed as a defect. `grep -rnE "\.channel\("` over non-test code returns one hit, lib/analysis.ts:345; the subscription is filtered to one event id, and tears…
- Postgres and Edge Function engineer: Lead 4, PostgREST schema cache reloading 559 times: could not tie it to anything in the repo. `grep -rnil "notify pgrst\|reload schema"` over supabase/migrations, scripts and .github finds nothing; no…
- Engineer, dead weight: Three of knip's four 'unimported files' are live Edge Function entry points: supabase/functions/reap-report-drafts/index.ts (pg_cron, supabase/migrations/118_vet_report_draft_lifetime.sql:327, plus…
- Engineer, dead weight: A debug path in the shipped app: none found. app/_layout.tsx:168-175 loads lib/lookDevSeed.ts and lib/devColdStart.ts with require() inside `if (__DEV__)`; app/ has no diagnostics route (lib/retiredStorage.ts:18-25…
- Test and CI engineer: lib/sync.ts:5530-5600 (reconcileByAbsence, the delete-by-absence pass) looked like the riskiest untested branch in sync and is covered: lib/mealComponents.test.ts:348-507 drives the ghost, the unsynced row, the shifted…
- Test and CI engineer: guards/visitReaders.test.ts:92 (the 36-entry ALLOWED registry) looked like a registry grown into exemptions and is not: it carries a stale-entry check, per-entry kinds, and a by-name MUST_STAY_CLEAN list at line 469…
- Engineer, cost to change: The merge gate is written three times (.claude/skills/steward/SKILL.md:76-83, .claude/commands/dispatch.md:284-298, scripts/sweep/prompt.ts) and I looked for drift between the copies…
- Engineer, cost to change: scripts/steward/merge-check.sh (read 1-973): I looked for an exit that does not say how to repair it and found none. Line 358 names `git fetch --unshallow origin`, line 859 names `npm ci`, line 214 names the flag…
- Trust and Safety / Privacy: record_ai_usage over /rest/v1/rpc as user B, passing user A's pet id as p_scope_id. HELD: the body takes the uid only from auth.uid() and writes or reads ai_usage rows keyed on user_id = v_uid…
- Trust and Safety / Privacy: record_capture_change over RPC as user B with pet A's id, and with a pet id that does not exist. HELD: the caller check runs first, `pets.id = p_pet_id AND user_id = (SELECT auth.uid())`, and raises one constant…

233 more attempts that held, each in full, in `docs/audits/2026-12-checkup-detail.md`.

## The numbers

| | This run |
|---|---|
| Source lines | 335,550 |
| Test lines | 382,748 |
| Source files over 1,000 lines | 59 |
| Largest source file, lines | 13,672 |
| Migrations | 131 |
| Dependencies | 41 |
| `as any` casts | 8 |
| Empty catch blocks | 3 |
| Promises whose failure is thrown away | 63 |
| Console calls in source | 938 |
| Files nothing imports | 4 |
| Exports and types nothing uses | 1,529 |
| Copied code, percent of source | 0.4 |
| Hook dependency warnings | 42 |
| Import cycles | 0 |
| Known vulnerabilities in shipped dependencies | 19 |
| CI, minutes per green run | 8.1 |
| Supabase advisor findings | 64 |

Largest file: `supabase/functions/generate-report/render.ts`.

## Suggested issues

Nothing below is filed. Reply `file`, `file except 2 4` or `no`.

| # | Suggested issue | Priority | Places |
|---|---|---|---|
| 1 | The vet report and the engine see different facts | High | 5 |
| 2 | A recovery path that no longer runs | High | 1 |
| 3 | Warning words that disagree between surfaces | High | 3 |
| 4 | The 'visit booked' quiet line going wrong | High | 3 |
| 5 | Sync that stalls, parks or overwrites entries | High | 5 |
| 6 | Failures that tell nobody | High | 14 |
| 7 | Screens that wait on the network needlessly | High | 7 |
| 8 | Server work whose result is thrown away | High | 2 |
| 9 | AI answers that can reassure when they must not | High | 1 |
| 10 | One account's data left behind after sign-out | High | 1 |
| 11 | Checks that are slow or fail before they start | Medium | 3 |
| 12 | Two sides agree by spelling, nothing checks | Medium | 9 |
| 13 | Tests that would not catch a break | Medium | 9 |
| 14 | Huge files every session must wade through | Medium | 8 |
| 15 | Comments that no longer match the code | Medium | 4 |
| 16 | Instructions and reports that no longer match reality | Medium | 6 |
| 17 | A file code search cannot see | Medium | 1 |
| 18 | Server work repeated or done one step at a time | Medium | 6 |
| 19 | Screens that flash or re-read for no reason | Medium | 4 |
| 20 | Review history stored in code comments | Low | 1 |
| 21 | The same logic hand-copied in several places | Low | 3 |
| 22 | Code no screen or caller reaches | Low | 3 |
| 23 | Small things missing from a screen | Low | 5 |
| 24 | Request handlers no test can run | Low | 3 |
| 25 | Work done at launch that could wait | Low | 2 |

### 1. The vet report and the engine see different facts

Priority High · state Todo · 5 places · class `report-engine-mismatch`

**TL;DR, plain English:** The report names a treat as food used to give medication, while its own correlation counts that treat as a normal food exposure. Resolve the paired meal through the duplicate map once, for both the analysis and the diet table; about 15 lines plus a test.

**Yours to rule before work starts** (stakes: server code over health data (supabase/); stakes: clinical surface (by name)).

- A pill treat logged twice counts as ordinary food in the report's analysis: `supabase/functions/generate-report/report.ts:4351-4360` and 3 more (HOT2-2)
- The vet report looks for food links on a narrower diet than Home does: `supabase/functions/generate-report/report.ts:4363-4371` and 4 more (HOT2-1)
- The report can miss a free-fed bowl its own analysis counted: `supabase/functions/generate-report/report.ts:4421-4427` and 3 more (HOT2-3)
- The vet report flags 'nothing unusual' against refused meals only on the same day: `supabase/functions/generate-report/noticed.ts:767` and 1 more (RELF2-3)
- The report can call the prescribed diet an off-list food: `supabase/functions/generate-report/trial.ts:1222` and 3 more (HOT3-1)

### 2. A recovery path that no longer runs

Priority High · state Todo · 1 place · class `stranded-recovery`

**TL;DR, plain English:** An owner whose medication course was refused over a bad visit link sees 'couldn't be saved' with no way to fix it, and the course never reaches the server or the vet report. Call the repair from a screen load that still runs, with a test, and add it to the keep list of the filed dead-code cut.

**Yours to rule before work starts** (stakes: clinical surface (by name); stakes: privacy, Storage, deletion, export or share links (by name)).

- The fix for a refused course or trial has not run since 2 December: `lib/vetVisits.ts:2445` and 6 more (HOT7-1)

### 3. Warning words that disagree between surfaces

Priority High · state Todo · 3 places · class `safety-copy-drift`

**TL;DR, plain English:** Part of a cat's record did not load; the card says photos showed possible blood but the script to read to the vet says 'From: 1 logged photo'. Carry the minimum mark to the phone and have the six lines say 'at least'; the PM signs the words.

**Yours to rule before work starts** (stakes: clinical surface (by name); stakes: privacy, Storage, deletion, export or share links (by name)).

- A red-flag card can say 'one photo' when the count is only a minimum: `lib/signalCopy.ts:628` and 7 more (HOT8-1)
- An unfamiliar eating warning ranks softest in the two-pet banner: `lib/signalCopy.ts:2076` and 3 more (HOT8-2)
- Patterns can say a healthy pet's eating needs attention: `app/insights/index.tsx:375` and 2 more (RELF2-2)

### 4. The 'visit booked' quiet line going wrong

Priority High · state Todo · 3 places · class `care-quiet-error`

**TL;DR, plain English:** A cat has vomited weekly for four months; the owner never answered 'How did it go?' after a visit ten weeks ago, books another, and the card stops saying a visit is worth booking. Count the one quiet window from the course's real first day, and add a test built the way the engine really reports a long course; clinical logic, so it takes the adversarial pass.

**Yours to rule before work starts** (stakes: server code over health data (supabase/); stakes: clinical surface (by name)).

- A months-long problem can be quieted again by each new booking: `supabase/functions/generate-signal/careState.ts:1417` and 4 more (HOTF1-1)
- A booking with no time can be read as the day before: `supabase/functions/generate-signal/careState.ts:1641` and 4 more (HOTF1-2)
- A cancelled visit keeps quieting the card until the phone reconnects: `lib/careState.ts:35` and 5 more (HOTF1-3)

### 5. Sync that stalls, parks or overwrites entries

Priority High · state Todo · 5 places · class `sync-stall`

**TL;DR, plain English:** The server was read-only for an afternoon; now the app says a pile of entries could not be saved and each must be reopened and saved by hand. Treat those four exact error codes as 'come back later', with tests.

**Yours to rule before work starts** (stakes: privacy, Storage, deletion, export or share links (by name); stakes: clinical).

- A server outage can use up every queued entry's retries: `lib/syncQueue.ts:136` and 4 more (REL1-2)
- Photo uploads go ahead of doses and safety re-checks when reconnecting: `lib/sync.ts:6314` and 5 more (HOT6-1)
- A background pull can briefly undo a just-saved edit: `lib/sync.ts:4959-4976` and 8 more (HOT6-5)
- One bad row can stop a whole table from syncing down to a phone: `lib/sync.ts:4248` and 4 more (REL1-1)
- Signing out during a background sync can warn of an unsaved entry: `lib/sync.ts:6426` and 3 more (REL1-4)

### 6. Failures that tell nobody

Priority High · state Todo · 14 places · class `swallowed-error`

**TL;DR, plain English:** An owner opens a vomit record on a weak connection and the screen keeps saying it is working with nothing set to stop it. Give each watch its own channel name and set the timers before opening it.

**Yours to rule before work starts** (stakes: clinical surface (by name); stakes: server code over health data (supabase/)).

- A second watcher on one photo read crashes and leaves no fallback: `lib/analysis.ts:344-361` and 6 more (REL2-3)
- A failed cleanup can leave Home showing the older, calmer Signal: `supabase/functions/generate-signal/index.ts:1004` and 3 more (HOT5-3)
- A failed lookup is read as 'no earlier vomits', so no escalation: `supabase/functions/analyze-vomit/index.ts:889` and 4 more (DAT1-1-1)
- The 'when to call the vet' sheet can list not eating as unmet after a failed read: `lib/emergencyDoorRead.ts:26` and 3 more (RELF2-1)
- A photo removed offline can stay on the server and in the vet report: `lib/attachments.ts:56-74` and 3 more (REL2-1)
- A corrected photo read can leave old chips on Home and History: `lib/analysis.ts:566` and 1 more (REL2-7)
- One failed storage read can erase the trial warning ledger: `lib/trialContaminant.ts:1243` and 3 more (REL3-4)
- When Ask breaks, its 'can't answer' reply drops the live safety warning: `supabase/functions/ask/index.ts:1203` and 4 more (TSTF4-7)
- A forced sign-out wipes unsent entries without saying so: `lib/recoveryDeepLink.ts:456-464` and 3 more (REL2-6)
- A failed read of care answers makes every answered concern ask again all day: `supabase/functions/generate-signal/index.ts:1335` and 3 more (HOTF1-5)
- A failed lookup makes the app re-analyse a photo already read: `components/event/VomitAnalysisSection.tsx:375` and 3 more (PRF2-2-03)
- A saved trial choice can later be announced as not saved: `lib/visitDaySave.ts:158` and 2 more (REL3-2)
- A failed permission check cancels reminders the owner turned on: `lib/notifications.ts:363` and 3 more (REL3-3)
- A failed read leaves today's look as a grey bar with no Undo: `components/surfaces/home/LookHeader.tsx:478` and 2 more (RELF2-4)

### 7. Screens that wait on the network needlessly

Priority High · state Todo · 7 places · class `network-gated-screen`

**TL;DR, plain English:** On a weak connection an owner logs a third vomit and the phone's own 'call your vet' line does not appear until the request gives up. Show the preview after the first answer or 1.5 seconds, whichever comes first.

**Yours to rule before work starts** (stakes: clinical surface (by name); stakes: privacy, Storage, deletion, export or share links (by name)).

- The phone's own 'call your vet' line waits on a hung request: `components/event/VomitAnalysisSection.tsx:309` and 2 more (PRF2-2-02)
- Switching pets blanks the Signal until the network answers: `hooks/useSignal.ts:210` and 2 more (PRF2-2-04)
- The other pet's safety banner vanishes when a read fails: `lib/signal.ts:1141-1157` and 3 more (REL2-2)
- A saved visit's page spins while it waits on the network: `app/vet-visits/[id].tsx:346` and 4 more (PRF2-2-01)
- Saving a weigh-in waits on the network before the form closes: `app/log.tsx:863` and 3 more (RELF3-1)
- Done on the call screen waits on a network read: `app/vet-visits/after.tsx:1318` and 1 more (PRF2-2-05)
- Home has no pet name until the network answers on every cold start: `hooks/usePet.ts:71` and 4 more (PRF1-02)

### 8. Server work whose result is thrown away

Priority High · state Todo · 2 places · class `wasted-server-work`

**TL;DR, plain English:**  Skip the read while the switch is off.

**Yours to rule before work starts** (stakes: server code over health data (supabase/); stakes: clinical surface (by name)).

- The Signal reads every dose and throws the rows away: `supabase/functions/generate-signal/index.ts:785` and 2 more (DAT1-1-6)
- A long lab PDF can fail to summarise and still use up a daily summary: `supabase/functions/summarize-visit/model.ts:35` and 4 more (DAT2-2-3)

### 9. AI answers that can reassure when they must not

Priority High · state Todo · 1 place · class `ai-reassurance-gap`

**TL;DR, plain English:** An owner on the Ask allowlist asks why her cat is leaving food, and Ask can answer 'She may just be choosy about that food' because no word in it is on the banned list. First add the missed phrase families to the list and pin all 21 sentences as rejected. Then the PM rules whether Ask's eating and 'nothing found' statements must be written by code, as ruled for the Signal.

**Yours to rule before work starts** (stakes: server code over health data (supabase/); stakes: clinical surface (by name)).

- Ask's safety screen passes 'she may just be choosy': `supabase/functions/ask/answer.ts:948` and 4 more (TSTF4-2)

### 10. One account's data left behind after sign-out

Priority High · state Todo · 1 place · class `sign-out-residue`

**TL;DR, plain English:** Someone signs out on a shared phone, the app is killed mid-wipe, and their remaining rows stay when the next person signs in. Set a 'wipe owed' flag before wiping and finish the wipe on the next launch; needs the privacy review.

**Yours to rule before work starts** (stakes: privacy, Storage, deletion, export or share links (by name); stakes: privacy, RLS, Storage, deletion, export or share links).

- An interrupted sign-out wipe is never finished: `lib/session.ts:217-223` and 4 more (REL2-5)

### 11. Checks that are slow or fail before they start

Priority Medium · state Backlog · 3 places · class `slow-feedback`

**TL;DR, plain English:** A cloud session changes one line in a screen, pushes, and waits about three minutes on a test of the merge script it never touched. Skip that one test in the hook unless the push touches the merge scripts or the CI file.

**Yours to rule before work starts** (stakes: the production gate; stakes: server code over health data (supabase/)).

- Most cloud pushes wait about three minutes on an unrelated test: `.githooks/pre-push:142` and 2 more (AXP1-01)
- The documented server-code check fails at once in a fresh session: `CLAUDE.md:119` and 5 more (AXP1-03)
- A slow gate test runs four times on every PR, three for nothing: `guards/mergeCheck.test.ts:145` and 8 more (TST1-3)

### 12. Two sides agree by spelling, nothing checks

Priority Medium · state Backlog · 9 places · class `unpinned-contract`

**TL;DR, plain English:** A new safety card added on the server passes every check and never shows on the phone. One test file that fails the type check until each server type has a client row or a written reason.

**Yours to rule before work starts** (stakes: server code over health data (supabase/); stakes: clinical surface (by name)).

- The app's list of card types is a hand copy that has already drifted: `supabase/functions/generate-signal/detection.ts:854` and 3 more (HOT4-1)
- The cat 24 hour eating rule is computed twice and never compared: `supabase/functions/generate-signal/detection.ts:4482` and 2 more (HOT4-2)
- Phone copies of server safety words and thresholds are mostly unchecked: `lib/signalCopy.ts:2020` and 8 more (HOT8-4)
- The new report rewrites old sentences by exact wording, unchecked: `supabase/functions/generate-report/backSheetsV2.ts:590` and 8 more (HOT1-02)
- A new trial stop reason would print as a raw code: `lib/dietTrialCard.ts:3008` and 5 more (HOT7-4)
- The two-pet banner's safety order is checked against typed numbers: `lib/signalCopy.ts:2718` and 4 more (HOT4-8)
- The engine version is one 1,574 character line nobody enforces: `supabase/functions/generate-signal/index.ts:143` and 2 more (HOT5-5)
- The link from the add sheet to the call screen is untested: `app/vet-visits/index.tsx:340` and 3 more (HOT11-5)
- Phone and server each spell the Signal request's fields: `supabase/functions/generate-signal/index.ts:616` and 4 more (HOT5-7)

### 13. Tests that would not catch a break

Priority Medium · state Backlog · 9 places · class `test-gap`

**TL;DR, plain English:** If this ever broke, a new phone would be missing months of meals and nothing would say so; today's code is correct. One test that feeds 1,001 rows and expects 1,001.

**Yours to rule before work starts** (stakes: privacy, Storage, deletion, export or share links (by name); stakes: clinical surface (by name)).

- No test covers pulling more than 1,000 rows to a new phone: `lib/sync.ts:960-987` and 4 more (TST1-1)
- No test would notice Ask showing an answer its safety gate rejected: `supabase/functions/ask/index.ts:498` and 5 more (TSTF4-1)
- No test covers the vet report's AI lead when its checker call fails: `supabase/functions/generate-report/aiLead/leadPipeline.ts:356` and 1 more (TSTF4-3)
- Three visit summary safety checks are tested only alongside a neighbour: `supabase/functions/summarize-visit/validate.ts:1161` and 3 more (TSTF4-5)
- Dropping a column from a Signal read would fail no test: `supabase/functions/generate-signal/index.ts:817` and 5 more (HOT5-4)
- Only one of nineteen pull routines is checked for missing columns: `lib/dietTrialMirror.test.ts:735-738` and 4 more (HOT6-2)
- No check controls the time of day tests run at: `jest.clockSkew.js:21-26` and 4 more (TST1-4)
- Thirty banned reassurance words in Ask can be deleted with tests green: `supabase/functions/ask/answer.ts:948` and 1 more (TSTF4-6)
- Two Patterns test suites replace the eating rule with 'always true': `app/insights/index.test.tsx:44` and 1 more (RELF2-6)

### 14. Huge files every session must wade through

Priority Medium · state Backlog · 8 places · class `giant-hot-file`

**TL;DR, plain English:** The PM changes one sentence of trial copy and the merge redeploys the detection engine. Move that one block into a small file and point the engine at it.

**Yours to rule before work starts** (stakes: clinical surface (by name); stakes: server code over health data (supabase/)).

- Trial copy edits redeploy the detection engine for nothing: `lib/dietTrial.ts:275-532` and 5 more (HOT9-1)
- The report's trial block is two jobs in one 1,100 line function: `supabase/functions/generate-report/render.ts:4003` and 4 more (HOT1-01)
- The nine biggest files are the nine most changed: `supabase/functions/generate-report/render.ts:117` and 9 more (HOT1-03)
- The report assembler is one 2,913 line function: `supabase/functions/generate-report/report.ts:4843-7755` and 4 more (HOT2-4)
- The detection engine is one 535 KB file every lane must edit: `supabase/functions/generate-signal/detection.ts:115` and 4 more (HOT4-6)
- The vet visits file is four jobs in 3,497 lines: `lib/vetVisits.ts:94` and 6 more (HOT7-2)
- One new eating warning means edits in thirteen functions: `lib/signalCopy.ts:681` and 7 more (HOT8-3)
- The copy file also holds chart geometry and safety ranking: `lib/signalCopy.ts:1437` and 5 more (HOT8-6)

### 15. Comments that no longer match the code

Priority Medium · state Backlog · 4 places · class `stale-comment`

**TL;DR, plain English:** A session reads a history of review rounds before finding its forty lines, and one comment sends it to the wrong place. Correct or delete the four false comments first, then trim the narratives as files are touched.

**Yours to rule before work starts** (stakes: clinical surface (by name); stakes: server code over health data (supabase/)).

- The trial file is 60% comment and four comments are wrong: `lib/dietTrial.ts:9` and 6 more (HOT9-8)
- Engine comments still call live features switched off: `supabase/functions/generate-signal/detection.ts:868` and 4 more (HOT4-7)
- The report's security note says it never writes storage; it does: `supabase/functions/generate-report/index.ts:11` and 3 more (HOT3-5)
- Ask never retries a rejected answer, though the spec says it does once: `supabase/functions/ask/index.ts:431` and 5 more (TSTF4-9)

### 16. Instructions and reports that no longer match reality

Priority Medium · state Backlog · 6 places · class `stale-instructions`

**TL;DR, plain English:** A session skims the card and is told a finished project is running while four running ones are missing. Cut each row to a name and one clause, correct it against Linear, add a size limit.

**Yours to rule before work starts** (stakes: a script outside the tooling folders (uncertain counts as kept); stakes: privacy, RLS, Storage, deletion, export or share links).

- The status card has tripled in size and lists the wrong live tracks: `STATUS.md:56` and 3 more (AXP1-05)
- The rulebook is at its size limit while repeating rules: `CLAUDE.md:157` and 6 more (AXP1-06)
- Files say CI must pass to merge; GitHub enforces nothing: `.githooks/pre-push:11` and 3 more (AXP1-09)
- The audit's '1,529 unused exports' figure is mostly noise: `scripts/audit/collect.sh:32` (DED1-10)
- Session instructions describe arrangements that were retired: `.claude/skills/steward/SKILL.md:70` and 4 more (AXP1-07)
- The size limit's error suggests fixes that no longer exist: `guards/claudeMdBudget.test.ts:158` and 3 more (AXP1-10)

### 17. A file code search cannot see

Priority Medium · state Backlog · 1 place · class `search-blind-file`

**TL;DR, plain English:** A session searches for every use of a name, gets a clean list that silently leaves out the food detail screen, and ships the change with that screen untouched. Write the separator as an escape code and add a guard against such bytes in any source file.

**Yours to rule before work starts** (taste: a screen or component outside a named mock round (uncertain counts as kept)).

- Two stray bytes hide the food detail screen from every code search: `app/food/[id].tsx:338` (DED1-05)

### 18. Server work repeated or done one step at a time

Priority Medium · state Backlog · 6 places · class `serial-server-work`

**TL;DR, plain English:** An owner in the waiting room makes a report for a pet with dozens of photos and watches a spinner. Fetch four at a time, keeping the order, the cap and the placeholder.

**Yours to rule before work starts** (stakes: server code over health data (supabase/); stakes: clinical surface (by name)).

- The vet report fetches up to 40 photos one at a time: `supabase/functions/generate-report/index.ts:1136` and 2 more (DAT1-1-2)
- Opening the report composer reads the whole record two or three times: `supabase/functions/generate-report/index.ts:2049` and 4 more (HOT3-2)
- Opening a visit re-downloads every file its summary read: `supabase/functions/summarize-visit/index.ts:516` and 3 more (DAT2-2-1)
- Summarising a visit does all its file work in single file: `supabase/functions/summarize-visit/index.ts:260` and 6 more (DAT2-2-2)
- The Signal makes its setup reads one after another: `supabase/functions/generate-signal/index.ts:652` and 3 more (DAT1-1-7)
- The daily storage sweep checks accounts one at a time: `supabase/functions/sweep-orphaned-storage/plan.ts:324` and 5 more (DAT2-2-4)

### 19. Screens that flash or re-read for no reason

Priority Medium · state Backlog · 4 places · class `screen-flicker`

**TL;DR, plain English:** Jordan opens a medication and comes back: the card blinks to grey bars, cards below jump, and on a stalled connection Log a dose stays hidden. Keep showing the held rows while the same pet's list refreshes.

**Yours to rule before work starts** (stakes: privacy, Storage, deletion, export or share links (by name); stakes: clinical surface (by name)).

- The medication card blinks to grey bars on every return to the Pet tab: `app/(tabs)/profile.tsx:664` and 3 more (PRF1-01)
- Returning to a record blanks its food and medication sections: `app/event/[id].tsx:300` and 3 more (PRF3-3-02)
- A photographed incident first flashes 'Add photo': `app/event/[id].tsx:341` and 4 more (PRF3-3-01)
- The record screen asks the database again for what it already has: `app/event/[id].tsx:380` and 6 more (PRF3-3-03)

### 20. Review history stored in code comments

Priority Low · state Backlog · 1 place · class `history-in-comments`

**TL;DR, plain English:** Every session opening the report renderer pays for half a megabyte of review narrative before reaching the code. Comment-only PRs, one hot function at a time: keep the rule sentence and ticket, move the story to the lessons doc.

**Yours to rule before work starts** (stakes: server code over health data (supabase/); stakes: clinical surface (by name)).

- Over half the report renderer is review history in comments: `supabase/functions/generate-report/render.ts:588` and 3 more (HOT1-04)

### 21. The same logic hand-copied in several places

Priority Low · state Backlog · 3 places · class `duplicate-code`

**TL;DR, plain English:** The vet report could count two bloody vomits and Home three if one window is retuned. Import the shared constant in the engine.

**Yours to rule before work starts** (stakes: server code over health data (supabase/); stakes: clinical surface (by name)).

- The one minute duplicate window has an unlinked private copy: `supabase/functions/generate-signal/detection.ts:8024` and 3 more (HOT4-4)
- The booking column list is typed in nine places: `lib/sync.ts:2857-2859` and 8 more (HOT6-6)
- The timeline query is typed three times: `lib/db.ts:1168-1198` and 2 more (HOT9-2)

### 22. Code no screen or caller reaches

Priority Low · state Backlog · 3 places · class `dead-code`

**TL;DR, plain English:** Every session in this file reads and keeps green a chart no screen draws. Delete it with its tests; the PM rules on whether the planned second half is still wanted.

**Yours to rule before work starts** (stakes: clinical surface (by name); stakes: privacy, Storage, deletion, export or share links (by name)).

- A 124 line chart model has had no screen since August: `lib/signalCopy.ts:1576` and 4 more (HOT8-5)
- The old Home insight card is still in the code ten weeks after retirement: `components/home/InsightCard.tsx:618` and 6 more (DED1-01)
- A check against printing a false zero is attached to nothing: `lib/lookTwins.ts:87` and 3 more (DED1-03)

### 23. Small things missing from a screen

Priority Low · state Backlog · 5 places · class `display-miss`

**TL;DR, plain English:** A cat's food is called Élevage and the Foods tab never shows how well she eats it. Build both keys with the same function and add a test.

**Yours to rule before work starts** (stakes: privacy, Storage, deletion, export or share links (by name); stakes: product code the list cannot place (uncertain counts as kept)).

- A food with an accented capital shows no eating note: `lib/db.ts:1690-1691` and 4 more (HOT9-3)
- A meal logged at exactly midnight can drop from the day summary: `lib/db.ts:1159-1163` and 4 more (HOT9-7)
- Switching pets can leave the Vet card blank: `app/(tabs)/profile.tsx:619` and 2 more (HOT11-8)
- A meal logged from a food photo lacks its wet or dry tag at first: `app/food-capture.tsx:786` and 4 more (HOT10-10-1)
- Paperwork photographed at a visit can end up unfiled: `lib/visitDaySave.ts:163` and 2 more (REL3-1)

### 24. Request handlers no test can run

Priority Low · state Backlog · 3 places · class `untestable-handler`

**TL;DR, plain English:** Renaming a local turns tests red on spelling alone, while a change that breaks behaviour but keeps the spelling stays green. Lift the reads, then the handler body, into exported functions and test them with the fake client that already exists.

**Yours to rule before work starts** (stakes: server code over health data (supabase/); stakes: clinical surface (by name)).

- No test can run the Signal's request handler: `supabase/functions/generate-signal/index.ts:601` and 5 more (HOT5-2)
- Tests find sync code by searching its text: `lib/hydrateConfidenceBackfill.test.ts:154-155` and 5 more (HOT6-3)
- No test can run the report's request handler: `supabase/functions/generate-report/index.ts:2087` and 9 more (HOT3-7)

### 25. Work done at launch that could wait

Priority Low · state Backlog · 2 places · class `launch-path-work`

**TL;DR, plain English:** On every cold start the splash waits while sync and log-sheet code the first screen does not draw is set up. Turn on the bundler's lazy loading option and time ten cold starts before and after.

**Yours to rule before work starts** (stakes: a path the list does not know (uncertain counts as kept); stakes: privacy, Storage, deletion, export or share links (by name)).

- The app loads all its code before showing the first screen: `metro.config.js:16` and 2 more (PRF1-04)
- The first screen does not wait for the local database to be ready: `app/_layout.tsx:159` and 2 more (PRF2-2-08)

## Appendix

**Tidiness nobody would feel** (10 shown, 48 more cut):
- Table names in the report are matched by spelling `supabase/functions/generate-report/report.ts:3694` (HOT1-05)
- The report keeps a private, different copy of a medication end-date rule `supabase/functions/generate-report/report.ts:4547-4553` (HOT2-5)
- Two eating baseline helpers exist as identical phone and server copies `supabase/functions/generate-signal/detection.ts:4294` (HOT4-3)
- The trial card re-types a feeding list a helper already provides `supabase/functions/generate-signal/detection.ts:7246` (HOT4-5)
- The phone matches two database error sentences by wording `lib/sync.ts:2854-2855` (HOT6-7)
- Four upload routines skip the signed-in check the others make `lib/sync.ts:2220` (HOT6-8)
- An old question-tick writer is still on offer beside its replacement `lib/vetVisits.ts:1771` (HOT7-3)
- One of two ways to move a visit's date skips a care-answer cleanup `lib/vetVisits.ts:2627` (HOT7-6)
- The visit-link repair matches a database sentence by wording `lib/vetVisits.ts:2457` (HOT7-7)
- The 'longer stretch' rule is typed three times `lib/dietTrialCard.ts:3278` (HOT7-5)
**Raised before:**
- The Signal still calls the AI model for a sentence it always discards: filed as CUL-1426 on 2026-12-15.
- Past medications needs signal though the list is on the phone: filed as CUL-938 on 2026-12-15.
- Two saves at the same instant can undo one of them: filed as CUL-2955 on 2026-12-15.
- Current medications reads the server but saves to the phone: filed as CUL-938 on 2026-12-15.
- About 215 unreachable lines remain in the call screen: filed as CUL-2959 on 2026-12-15.

