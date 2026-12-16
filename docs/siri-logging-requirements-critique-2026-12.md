# Siri logging: the requirements review before the build

**Issue:** [CUL-3214](https://linear.app/projectnyx/issue/CUL-3214) (project *Siri logging: hands-free food, doses and symptoms*) · **Date:** 2026-12-15 · **Mode:** DISCOVERY, a review; nothing built, the spec not yet edited
**Under review:** `docs/nyx-siri-logging-requirements.md` v1.1, the rail only (PR-01 and PR-03a to PR-03e). PR-04's in-app surfaces (§8.2 to §8.5) wait for their own build ready mock round.
**Status:** 🧊 a dated review. Correct it additively (a dated section at the foot), never in place. The spec's v1.2 is written from this file plus the PM's rulings on S-1 to S-7.

---

## TL;DR, plain English

The idea holds. Eight readers who were not in the room when the spec was written each read it cold, and all eight returned the same verdict: build, with conditions. Nobody wants to undo its shape: fixed phrases, one closed question when Siri can't tell, never a guess, never a comment on the pet's health, the write going through the same inbox the widget uses. The spike (one treat phrase on a real phone) is clear to start once two small things are fixed in it.

What does not hold up is one assumption that runs through the whole spec: **that a log arriving from Siri gets everything a log made in the app gets.** It does not. The app's follow ups (how much did they eat, the repeat dose note, the call your vet line after three vomits) all appear on the card the app shows right after a log. A voice log has no card. Five readers found a different face of this on their own.

The second finding is good news. **You asked for one TestFlight build per cut, and you can have it.** The two build plan rested on a wrong premise: your TestFlight build is not the binary Apple reviews. Those have been separate builds since 2026-11-22.

**Seven things need your ruling (S-1 to S-7). Twenty two more are fixes the team makes without you (T-1 to T-22); each is listed so you can veto it.** Nothing in shipped code is broken, so no bug issues are filed.

## Verdict by lens

Every lens returned **build with conditions**; none returned *don't build*.

| Lens | Why, in its words |
|---|---|
| Jordan (diet trial dog) | One dog paths are one turn, 7 to 9 seconds. A treat for one dog in a three dog home is two turns and about 15 seconds, slower than the app. Natural phrasings are missing, and "Log a Greenie for Biscuit" is not a phrase. |
| Sam (grazing cat) | No Siri line reassures or softens, and a voice meal never claims the cat ate. But the usual meal phrase breaks for a grazer, and the spec promises an intake question that nothing asks. |
| Dr. Alex Chen | Siri's silence on the trial is right and no answer weighs a symptom. The dose write does not match the in-app one tap, and the three vomits floor goes quiet on the path where a bout is most likely to be logged. |
| Sr. Data Scientist | The ingest boundary is sound. The new record kinds are routed through writers that cannot honour their ids, "a running course" is a new predicate that disagrees with the shipped one, and the kill criterion passes by chance half the time. |
| Dir. of Engineering and platform | The platform claims mostly verify. The two build premise is contradicted by the repo, the build switch toggles the wrong thing, and the last Swift row is too big for one PR. |
| Trust & Safety / Privacy | Nine attacks held: no cross account write, no forged record. Undo has no scope written down, the sign out clear names a field the records do not carry, and iOS keeps its own copy of the names. |
| Sr. QA | Nearly all of §3 and §4 can only be verified on a phone because the logic and the copy live in Swift. Thirteen internal contradictions, most small. |
| Sr. Product Designer | The words are close. iOS shows shortcut tiles to every user and the spec designs none of them, and nothing on the rail teaches a phrase. |

---

## What needs your ruling

Rule by number, for example "S-1 a, S-2 a, S-5 b".

### S-1 · One TestFlight build per cut (re-rules the mechanism of D6)

*Deciding:* how the Siri phrases reach your phone without reaching App Review early, with one TestFlight build.
*Options:* **(a) The switch lives on the `testflight` profile only: your TestFlight build carries the phrases every cut, the `production` build (the App Store binary) carries none until you rule the flip (recommended:** it is one build, and a reviewer never meets a phrase that answers "not available"**)**; (b) always compile in, gated at runtime; (c) hold the Swift off `main` until the first public release ships; (d) ship the rail to everyone in the first public release.
*Consequence:* (a) deletes the `testflight-siri` profile and folds PR-03b into the spike. (b) deletes PR-03b but puts dead phrases in front of App Review. (c) is a long lived branch and a second build by another name. (d) unseats the Toggle ruling. **This unseats:** D6 (a)'s two build mechanism (2026-12-11), §7.1's second profile. D6's rule, ready or out, stands.
*Evidence:* D6 said "the PM's TestFlight build is the submission build". `docs/dev-handoff-runbook.md` lines 12, 31 and 84 say the App Store binary is a separate `--profile production` build, cut only for a release. Runtime hiding of App Shortcuts is verified impossible, so the flip stays a release decision.

### S-2 · How many questions Siri may ask (the spec contradicts itself)

*Deciding:* what happens when both the food and the pet are unknown. §3 says "Siri never asks twice". "Log a treat in Culprit" in a three pet home needs "Which treat?" and "For which pet?". Three lenses found it independently.
*Options:* **(a) At most two questions, food first, then pet; a one pet home never hears the second (recommended:** it is the honest minimum, and both questions are closed lists**)**; (b) keep one question: in a home with several pets "Log a treat" with no name answers "Say the treat's name" and writes nothing; (c) one combined list of treat and pet pairs.
*Consequence:* (a) rewrites §3's opening rule and four cells; an unnamed multi pet treat takes about 15 seconds, slower than the app, so the how-to teaches the named phrase. (b) keeps the rule and removes the phrase you would most naturally say. (c) is nine spoken options with three pets.

### S-3 · Three vomits in thirty minutes, logged by voice (clinical)

*Deciding:* what happens when a voice vomit is the log that meets the app's call your vet now floor. In the app the third vomit says so on its card. By voice she hears "You can add a photo in Culprit" three times and the floor's one announcement has nowhere to land.
*Options:* **(a) Ingest treats it as an arrival: it writes the same recheck marker an in-app vomit writes, and on the next open the app goes to that record with the floor line, as it does for a photoless call now in the app; Siri's answer stays a confirmation (recommended:** nothing clinical is spoken into a room, and the rule keeps one copy**)**; (b) Siri speaks the floor words itself, which needs recent vomit times in the index and a second copy of the rule in Swift; (c) as written, a timestamp, and Home's safety band picks it up after sync.
*Consequence:* (a) adds one arrival to PR-03c and corrects §5.1, which reads as if no floor exists without a photo. (b) reopens D4 ("nothing reads history back"). (c) must be written down as accepted. Under every option the call waits until the app opens.

### S-4 · A voice dose the morning after a refused one (clinical)

*Deciding:* whether "Log Pepper's dose" records a clean *given* when Home has withdrawn its own one tap for that course. The med strip removes its button after a refused, missed or doubtful dose, so the cheap tap cannot paper over it. Voice skips that gate, and has no "some of it".
*Options:* **(a) The index marks each course as voice loggable or not, false while the strip is withholding; Siri answers "Log this one in Culprit." and writes nothing (recommended:** one predicate, already shipped**)**; (b) as written, with §3.3 corrected to say voice matches the Pet tab's button and not Home's strip; (c) voice writes the dose unconfirmed and the app asks on the next open.
*Consequence:* (a) adds one boolean to the index and one failure line. (b) costs nothing and accepts a *given* beside a refusal. (c) needs a next open surface that does not exist (S-5).

### S-5 · What the app does after a voice log (the promises with nothing behind them)

*Deciding:* the spec promises three things "on the next open": the intake question for a voice meal (§3.4, acceptance criterion 11), the repeat dose prompt (§3.3) and a photo prompt for a voice vomit (§0.3, §8.5). None exists for a record that arrives through the inbox. Criterion 11 cannot pass as written.
*Options:* **(a) Take the promises out: a voice meal stays unrated, exactly as a widget meal does today; the repeat dose note stays on the dose's own screen; no photo prompt; criterion 11 is rewritten (recommended for this project:** it matches what ships, and adds no row**)**; (b) build a catch up on the next open that asks intake for the day's voice meals and shows the repeat dose note: one new row and a mock.
*Dissent:* Sam and Dr. Chen lean (b) for cats. A grazer who moves nearly every meal to voice leaves the appetite watch with fewer than its four rated meals, and it goes dormant. The verifier narrowed this: it bites only when almost every meal is by voice.
*Consequence:* (a) holds the forecast. (b) is Forecast +1 row and a design gate. Under (a) the team files (b) as a parked finding with that trip wire.

### S-6 · The kill criterion (it cannot kill)

*Deciding:* what number, read four weeks in, stops the project. Today's two arms: voice is 25% of treats, which is three or four logs, fewer than the device pass writes on day one; or treat days rise above 41 of 142, which passes by chance 49% of the time on your household's numbers (recomputed by the verifier).
*Options:* **(a) Adoption and persistence, every voice eligible log pooled: in days 15 to 28 after the device pass, voice made at least 20% of the household's eligible logs (single food meals, given doses, vomits, loose stools) and was used on at least 7 of the 14 days (recommended:** the only arm with a denominator near 90 actions**)**; (b) a separate bar per kind, where treats and symptoms are too few to read; (c) keep §9 and add meals, which keeps the coin flip.
*Consequence:* (a) answers "did you keep using it", which is the question one household can answer. Whether voice created logs that would not otherwise exist cannot be measured at this size, and the spec should say so. The per kind numbers are still reported, as description.

### S-7 · The run order, re-cut (Forecast: 9 rows, was 8)

*Deciding:* whether the build is re-cut as Engineering and QA ask. The forecast rule returns it to you at forecast + 1.
*Options:* **(a) Nine rows: PR-03b folds into the spike (it switches a plugin that does not exist until the spike installs it); PR-03e splits in three, food first (S1, S2, S6, the entities, the card), then dose and symptoms (S3 to S5, where the clinical reviewers read), then undo (recommended:** food lands and gets dogfooded first, and each review reads its own diff**)**; (b) keep eight rows, PR-03e as one PR under four reviewers in Swift no CI job runs; (c) two waves: food now, doses and symptoms only after food passes its device check.
*Consequence:* (a) gets most of (c)'s safety without re-ruling D3's six shortcuts. Every hard finding in this review sits in doses, symptoms or the usual meal; the food path is the clean one. Forecast: 9 rows (01, 03a, 03c, 03d, 03e-food, 03e-dose-and-symptoms, 03e-undo, 04, plus the done 02).

---

## What the team fixes without a ruling

Each is a spec edit for v1.2, written after you rule. Veto by number.

**The write path (PR-03c)**

- **T-1 · The new kinds follow the meal apply, not the app's writers.** §6.3 routes doses through `insertMedicationDose` and symptoms through the app's event insert. Both mint their own ids and stamp no source, so a repeated inbox pass writes a second dose, undo misses its target, and every voice log reads as an in-app log (confirmed, `lib/medicationDose.ts:154`, `lib/simpleEvent.ts:108`). The meal apply already does it right: the record's ids, insert or ignore, the source stamped (`lib/captureInbox.ts:547`). The spec named the wrong function; the design is sound.
- **T-2 · Undo is scoped.** An undo applies only to rows of the account's pets, with `logged_via = 'intent'`, unchanged since ingest (no photo added, no rating, no edit), through the one shared reversal (`reverseLoggedEvent`, C-20). Otherwise it is not applied. Undo always writes the undo record; deleting the inbox file is only a shortcut.
- **T-3 · A dose's course must belong to the record's pet,** not only to the account. No server guard ties the two today.
- **T-4 · "A running course" is `status = 'active'`,** the med strip's predicate, judged by the app when it publishes. Swift never judges a date. §3.3's "no end date reached" would refuse a course on day 16 of a 14 day target that the strip still offers.
- **T-5 · Swift writes lower case ids, and ingest lowers them again.** Swift's ids are upper case; an upper case id duplicates the row after the first sync. Every Swift write is atomic (a temporary name, then a rename), because a half written file is read as malformed and deleted.
- **T-6 · A group is all or nothing.** "All of them" for three pets is three files; if the third fails, the first two are removed before Siri says it didn't save. `groupId` is dropped unless something reads it; a group's records carry the same `occurredAt` (S-6 needs that).
- **T-7 · A voice vomit writes `witnessed`,** and the symptom apply writes the floor recheck marker the app's own vomit write does. Neither is named in the spec, and no lens caught the marker; the verifier did.
- **T-8 · `doseUnit` leaves the index.** No such column exists; `dose_amount` is one text field.

**The index and the toggle (PR-03d)**

- **T-9 · The index carries answers, not raw lists.** The app precomputes each shortcut's choice lists and resolved meal slots; Swift only counts and looks up. The spoken lines live in a TypeScript constant the copy guard reads. This moves §3, §4 and criterion 9 from "a phone verifies it" to "a test verifies it" (QA-2).
- **T-10 · The lists are empty unless the toggle is live.** Today's spec publishes every pet, food and medicine name even with the toggle off, and iOS can list entity values outside the intent's own gate.
- **T-11 · Sign out is written against what the records carry.** Inbox records have no `userId`, so §6.2's mismatch rule has nothing to compare; the real check is the pet's ownership. The publisher gets the same sign out fence the widget publish has, and the index sits under the folder the wipe already deletes.
- **T-12 · The publisher asks the binary whether the intents exist,** not `Constants.expoConfig.extra`, which follows the over the air update and would be wrong on one of the two channels after the first update.
- **T-13 · The usual meal uses the shipped slot rule:** within 90 minutes of a learned slot's centre, else Siri asks. §3.4's "nearest slot" has no bound; a grazing cat's nine meals chain into one all day "Lunch" (reproduced by the verifier on a copy of the resolver). A slot whose usual bowl is a mix fails out loud; it does not ask "Which food?" and write half a bowl.
- **T-14 · The trial food rule is gated on a trial that is running** (`isTrialRunning`), or dropped. §3.4 cites a rule no shipped surface writes through any more, for the stale trial hazard.
- **T-15 · The `BETA_REGISTRY` row gains its required fields** (`owner`, `addedDate`, `reviewBy`), and the beta card's blurb names one phrase, because on the rail nothing else teaches one.

**The phrases and the words (PR-03e)**

- **T-16 · A §2.1 table for what iOS shows:** each shortcut's short title, symbol, description and parameter line, the tile colour (Culprit night), and how a pet and a food appear in pickers. iOS shows these to every user and the spec has none. `TreatEntity` becomes `FoodEntity`. The Designer picks them; you can veto any.
- **T-17 · Spoken lists are capped and ordered:** at most three choices plus "All of them", newest use first; with more pets or foods than that, Siri says "or say the name". One word for one thing ("everyone" in both places). A missed food name offers treats when the phrase said treat, never three unrelated foods.
- **T-18 · The copy fixes that are structural:** an article rule (the mock already draws "Log a chicken jerky"); F1 says "in Culprit's settings", not "in Settings"; F2 stops telling a signed in owner to sign in, and F1 and F2 get a stated order; F7 says "Unlock to log this". Natural phrasings are added within the six shortcuts ("pill", "medicine", "threw up", "Log dinner"). The rest is the `nyx-voice` pass at build.
- **T-19 · D8's example is corrected.** "Kibble plus a topper" is not a mixed bowl: a topper is already its own log in the app, so voice handles it. D8 (a) stands for a true mix and is narrower than it reads. The shipped bowl top up kind for free fed bowls is named as out of scope.

**The spike and the device pass (PR-01, criterion 10)**

- **T-20 · The spike answers six more questions.** Does a voice record reach the server, end to end (the inbox has never carried a record there from outside the app)? Does the app's JavaScript start on a cold locked launch, and how long from phrase to answer? Which iOS does the rail need (the APIs are iOS 26; the pods build for 16.4)? Do names survive sign out in Shortcuts, Spotlight and Siri Suggestions, and does a dose ever surface a medicine name on the Lock Screen unasked? Does "Log a Greenie for Biscuit in Culprit" match the "for everyone" shortcut and log every dog (Apple documents flexible matching and a negative phrases API)? Do the shortcuts exist on the iPad, which runs the app in iPhone compatibility mode? G5 closes today from the package source. G6 is re-scoped: `UndoableIntent` is iOS 26 and does not give undo by voice. The version pair is pinned: `expo-app-intents` 0.5.22 needs a newer `@expo/ui` than the installed widget package allows.
- **T-21 · The device pass claims only what your hardware can run.** iPhone unlocked, iPhone locked, AirPods with the phone locked in a pocket (the true hands busy path, and a named line of criterion 10), the iPad, and a second allowlisted account for the one pet and empty cases. HomePod and NFC are marked untested, which is not the same as no; the how-to and the TL;DR drop the NFC sticker until someone has run it. An NFC tag is the only gap a few dollars closes: your call, not a blocker.
- **T-22 · The small contradictions:** "1.2.0" throughout becomes "the first public release" (`app.json` is at 1.3.0); §5 item 5 still says "D4 decides"; criterion 4 gains F7's condition; twelve requirements in §2 to §7 get a criterion, F6 among them; the project summary's list of startable rows is brought in line.

## Sequencing

1. You rule S-1 to S-7.
2. The spec goes to v1.2 from the rulings and T-1 to T-22, and the project's run order and issues are brought in line (one session, no code).
3. The spike starts ([CUL-3129](https://linear.app/projectnyx/issue/CUL-3129), with the build switch folded in under S-1 a and S-7 a). PR-03a can run beside it. PR-03c and PR-03d start once v1.2 is merged.

[CUL-3214](https://linear.app/projectnyx/issue/CUL-3214) blocks the five rows that could otherwise start, and releases them when v1.2 merges.

## What only a phone can settle

Named so the spike and the device pass carry them: whether iOS keeps names after sign out (TNS-5); the iPad in compatibility mode (ENG-7); JavaScript on a cold locked launch (ENG-8); the near miss phrase match (JOR-2); the tile fan out per food in Spotlight (DES-3); list length in a spoken question (DES-2).

## Method

Eight isolated lenses, each given the same brief (the artifact, the settled rulings, three open items) and a focus of its own; none saw another's work or the session that wrote the spec. Two verifiers then tried to refute every finding against the cited file, section or platform source: 84 rows, 68 confirmed, 13 narrowed, 3 unverifiable without a phone, none refuted. The lead re-read the two load bearing claims in the code (the dose writer, the build profiles). Platform claims were checked against Apple's documentation and the published `expo-app-intents` 0.5.22 package fetched that day; the package is not installed in the repo. Nothing was run on a device. The mock (round 1, exploratory) was rendered once for every lens; 0 page errors. Lighter than a full `/design-critique` run on purpose: no completeness critic and no follow up reads.

The PM's inputs taken before the read (2026-12-15): food by voice stays, every type; a voice log is stamped now; the vet report stays independent of how an event was logged; hardware is an iPhone, an iPad and AirPods; one TestFlight build per cut.

One figure was not re-derived: "0 of 2,795 events" came through the inbox is quoted from the frozen brief, which gives no query. The gap it points at (T-20's first question) holds either way.

---

## The full record

Every finding as its lens filed it, with the verifier's verdict. QA-5 is one row here and thirteen rows in the verification, which is why this table is shorter than the 84 rows the method counts.

### Every finding

| id | category | Finding | Verifier | Gates |
|---|---|---|---|---|
| JOR-1 | broken | "Log a treat in Culprit" in a multi-pet home asks "Which treat?" and "For which pet?", breaking §3's "never asks twice" rule, so AC 2 cannot pass. | CONFIRMED | yes (PR-03e, not the spike) |
| JOR-2 | design_gap | The near-miss "Log a Greenie for Biscuit in Culprit" may fire S2 and write for every pet unasked, and §11 has no spike gate for it. | CONFIRMED (the missing gate); outcome UNVERIFIABLE_HERE: say the phrase ten times on the spike build, or type it into Xcode's App Shortcuts Preview | yes (a spike check, added to PR-01) |
| JOR-3 | design_gap | Two same-brand foods share the §3.2 "first two words" spoken form, the spec gives no rule for a shared form, and the answer may not tell them apart. | CONFIRMED | yes (extends G8; index shape in PR-03d) |
| JOR-4 | works_but_confusing | The §2 phrase set misses owner words: no pill, meds or medicine phrase, no pet-led S5 form, no pet-less slot phrase and no short vomit form. | CONFIRMED | no (nyx-voice pass of PR-03e) |
| JOR-5 | design_gap | A phrase without the app name, or one Siri does not route, never reaches F1 to F8, so §4.2's "never silent" does not cover it. | CONFIRMED | no (the how-to and device pass must cover it) |
| JOR-6 | design_gap | Inbox-only writes lag until the app opens: other devices miss a voice dose, the widget still shows the meal unlogged, and the index misses foods added elsewhere (§0.3, §6.2). | CONFIRMED | no for the spike; a condition on PR-03e for the dose |
| JOR-7 | works_but_confusing | F2 tells a signed-in owner with no index to sign in, F1 and F2 cannot be ordered without an index, and the §3.2 not-found list has no exit. | CONFIRMED | no |
| JOR-8 | backlog | The fixed photo sentence in §4.1 repeats on every voice vomit and costs about 2.5 seconds of the 10 second budget. | CONFIRMED (taste, backlog) | no |
| SAM-1 | broken | No next-open intake question exists for an inbox meal (`lib/captureInbox.ts:548-566`), though §3.4, AC 11 and the mock promise one. | CONFIRMED | yes (PR-03e; AC 11 cannot pass as written) |
| SAM-2 | design_gap | A grazer's day chains into one learned slot, §3.4's "nearest slot" has no maximum distance, and §6.2 publishes `startMinute`/`endMinute` the resolver lacks (`lib/widgetResolution.ts:119-127`). | CONFIRMED | yes (S6's behaviour for a grazer) |
| SAM-3 | broken | D8's example "kibble plus a topper" is not a mix in the app, which logs toppers separately (`docs/nyx-mixed-meals-requirements.md:16`), so the §8.3 how-to line misdirects. | CONFIRMED | no (fix before PR-03e and the how-to) |
| SAM-4 | design_gap | For a slot whose usual bowl is a mix, S6 asks "Which food?" and every answer writes a single-food meal for a two-food bowl (§3.4). | CONFIRMED | no |
| SAM-5 | design_gap | The spec never mentions the shipped `bowl_topup` kind (`lib/captureRecord.ts:23`), so refilling a free-choice bowl by voice writes a meal row. | CONFIRMED | no |
| SAM-6 | missing_follow_up | Moving meals to voice lowers rated-meal counts until the appetite watch goes dormant and `rate_meals` copy appears (`detection.ts:7619-7645`), a cost §9 does not measure. | PARTLY: the floor is 4 rated meals, so the watch goes dormant only when nearly every meal moves to voice | no |
| SAM-7 | design_gap | No S4 phrase carries "hairball" though the app treats a hairball as a vomit, and the spec gives no line for a vomit nobody saw. | CONFIRMED | no |
| SAM-8 | pm_decision | A kill criterion counted as a share of all food logs judges voice against the mixed-bowl meals D8 (a) rules it out of (§9). | CONFIRMED (input to O2) | no (input to O2) |
| VET-1 | broken | A voice dose gets no double-dose prompt at ingest and `insertMedicationDose` mints its own ids (`lib/medicationDose.ts:147-190`, `:295-311`), contrary to §3.3 and §6.3. | CONFIRMED | yes (PR-03c) |
| VET-2 | pm_decision (clinical, kept) | A voice vomit can be the log that meets a "Call your vet now" count rung (`lib/incidentFloor.ts:17-20`), yet Siri only confirms and the floor has no surface at ingest. | PARTLY: any confidence except `'window'` counts as an onset, and a durable re-check marker at ingest would surface the floor | yes (PR-03c ingest; PR-03e answers) |
| VET-3 | design_gap | §3.3 defines a running course as "no end date reached" while the shipped lifecycle authority is `status = 'active'` (`lib/medStrip.ts:356`), and the two readings write different drugs. | CONFIRMED | yes (PR-03d, the index) |
| VET-4 | pm_decision (clinical, kept) | Voice `given` skips the strip's withholding gate (`lib/medStrip.ts:408-414`) and cannot say "some of it", so §3.3's "the same as the one-tap" is false. | CONFIRMED | yes (PR-03d index, PR-03e) |
| VET-5 | broken | §3.4 logs the trial food as "the widget's D2 rule unchanged", but stale-active trials are the steady state (`lib/widgetSnapshot.ts:275-285`) and the widget stopped writing. | PARTLY: the trial override still stands in the resolver; only the widget writing with it retired; the challenge-week case is unevidenced | yes (PR-03d, the meal slots) |
| VET-6 | design_gap | No mechanism asks intake for an ingested meal (`lib/captureInbox.ts:519-566`), and a run of unrated voice meals blinds the cat-not-eating floor (`analyze-vomit/context.ts:381-386`). | CONFIRMED | yes for the claim (PR-03c); no for the wider question |
| VET-7 | broken (small) | §0.3 and §8.5 promise a next-open photo prompt for a photoless vomit that the app does not have (`docs/nyx-incident-screen-requirements.md` D2). | CONFIRMED | no (PR-04's surface; fix the sentence now) |
| VET-8 | broken (small) | §6.2 and §6.3 carry `doseUnit`, which exists nowhere in the repo; `dose_amount` is one free-text string (`lib/medStrip.ts:414`). | CONFIRMED | no (fix in PR-03c's types) |
| DATA-1 | broken | The `dose` and `symptom` kinds cannot be applied through the shipped writers idempotently: both mint ids and plain-INSERT without `logged_via` (`lib/medicationDose.ts:153-154`, `lib/simpleEvent.ts:108`). | CONFIRMED | yes (PR-03c) |
| DATA-2 | broken | The double-dose note, intake question and vomit floor announcement are completion-card effects, and ingest has no card, so the "next open" promises in §3.3, §3.4 and AC 11 fail. | CONFIRMED | yes (PR-03c; clinical) |
| DATA-3 | design_gap | Undo has two mechanisms, a race with a pass already reading the file (`captureInbox.ts:650-656`), an unread `groupId`, and no rule for a changed target or partial group. | CONFIRMED | yes (PR-03c/03e) |
| DATA-4 | broken | §3.3's "no end date reached" disagrees with the shipped `status = 'active'` predicate (`lib/medStripFacts.ts:44-53`), and §6.2 `courses` carries neither status nor date. | CONFIRMED | yes (PR-03d/03e) |
| DATA-5 | design_gap | The index is as stale as the app is unopened (§6.2); ingest runs before the pull (`hooks/useSync.ts:95-100`), and an uncached food is dropped later with only a console line. | CONFIRMED | no (state it in PR-03d; one line gates the spike, see DATA-9) |
| DATA-6 | design_gap | §3.4's "nearest slot" has no definition, while the resolver holds only `centerMinutes` with a 90 minute bound and no midnight wrap (`widgetResolution.ts:119-127`). | CONFIRMED | yes (PR-03e, small) |
| DATA-7 | design_gap | §6.2's sign-out sentence relies on a `userId` the record does not carry; the real mechanism is the pet check and the wipe (`session.ts:125`, `:306`). | CONFIRMED | no (a spike exit gate; see DATA-9) |
| DATA-8 | pm_decision | The §9 kill criterion cannot kill: its treat-days arm passes by chance about half the time and its 25% arm is three or four events. | CONFIRMED | no (gates the kill read; rule before PR-01 reaches the phone; open item O2) |
| DATA-9 | missing_follow_up | No §11 spike gate checks that an inbox record reaches the server, and the brief reports 0 of 2,795 events with a `logged_via` other than `app`. | PARTLY: the gap holds; the 0 of 2,795 figure is quoted from the brief and was not re-derived | yes (add to PR-01's exit) |
| DATA-10 | backlog | An unrated voice meal enters no intake denominator but grows the report's unrated gap line and can silence rated-meal detectors (`detection.ts:4499`, `v2Predicates.ts:516-524`). | CONFIRMED | no |
| ENG-1 | pm_decision | D6's premise is contradicted by the repo: the `testflight` build and the App Store `production` binary are already different builds (`eas.json:36-40`), so no `testflight-siri` profile is needed. | CONFIRMED | yes (O1) |
| ENG-2 | broken | The §7.1 switch toggles a plugin that compiles nothing, since Swift enters via `experiments.inlineModules.watchedDirectories`, and `expo-app-intents` 0.5.22 conflicts with the installed `@expo/ui` pin. | CONFIRMED | yes (PR-03b, PR-01) |
| ENG-3 | broken | `Constants.expoConfig.extra.siriIntents` (§7.1 line 269) takes the OTA update's value on both builds, so the publisher cannot trust it. | CONFIRMED | no (gates PR-03d) |
| ENG-4 | design_gap | The §6.3 field guard checks names, not values: Swift's upper-case UUIDs pass `UUID_RE` (`lib/captureInbox.ts:195`) and duplicate on hydration, and non-atomic writes can be deleted as malformed. | CONFIRMED | no (gates PR-03c and PR-03e) |
| ENG-5 | broken | `UndoableIntent` is iOS 26 and does not let Siri call undo, the Undo button needs a `SnippetIntent`, and the before-ingest file delete races (§4.3, G6). | CONFIRMED | no (gates PR-03e; re-scope G6 now) |
| ENG-6 | design_gap | The §10 run order needs a re-cut: PR-03b precedes the PR-01 that installs its plugin, PR-03e is too big, and the spike omits three device questions. | PARTLY: the facts hold; "cannot be proven" and "too big for one PR" are sequencing judgement, not a spec contradiction | yes (run order) |
| ENG-7 | design_gap | The app is iPhone-only (`app.json` `supportsTablet: false`) and the spec does not say whether the iPad is a supported second device; F7 says "iPhone". | UNVERIFIABLE_HERE: check on the PM's iPad whether App Shortcuts register for the iPhone-only app in compatibility mode | no |
| ENG-8 | design_gap | Whether the app's JS bundle boots on a cold, locked background launch is unknown, which decides whether ingest runs during the intent (§6.1 line 208). | UNVERIFIABLE_HERE: a device trace of a cold, locked launch, recording whether JS starts and how long `perform()` takes | no (a spike gate) |
| ENG-9 | missing_follow_up | G4's HomePod half and G7's NFC half cannot run on the PM's hardware, so §11 should mark them untested and §8.3 drop the NFC steps. | CONFIRMED | no (O3) |
| TNS-1 | broken | Both writers mint their own ids and omit `logged_via` (`lib/medicationDose.ts:154-155`, `lib/simpleEvent.ts:108`), so re-ingest duplicates a dose, undo misses and provenance reads `'app'`. | PARTLY: core holds; the double-dose settle would not fire on the duplicate, and the meal apply already shows the fix | yes (PR-03c) |
| TNS-2 | design_gap | §6.3's `undo` apply has no scope check, so a well-formed undo can soft-delete an in-app symptom or a row the owner restored. | CONFIRMED | yes (PR-03c) |
| TNS-3 | design_gap | §6.3 checks the course belongs to the account, not the record's pet, so a stale index can write one pet's dose onto another (`medicationDose.ts:147-188`). | CONFIRMED | yes (PR-03c) |
| TNS-4 | design_gap | The Siri index has no sign-out fence or named clear path (`lib/session.ts:248-253`, `lib/appGroup.ts:36-38`), and records carry no `userId` for §6.2's mismatch rule. | CONFIRMED | yes (PR-03d) |
| TNS-5 | design_gap | After sign-out or deletion, iOS may keep pet, food and drug names in Shortcuts, Spotlight and Siri Suggestions, and donations may show a drug name on the Lock Screen. | UNVERIFIABLE_HERE: on a phone, check whether names survive sign-out in Shortcuts and Spotlight and whether a dose donation shows a drug | yes (spike gate to add; PR-03e) |
| TNS-6 | design_gap | §6.2 publishes full pet, food and drug lists whatever `gate.live` is, and entity queries run outside `perform`, exposing them to pickers and generated Find actions. | CONFIRMED | yes (PR-03d / PR-03e) |
| TNS-7 | works_but_confusing | §0.3's claim that REST "would put the session token in Swift's reach" is wrong, since the token already sits in the shared keychain group (`secureStoreTiers.ts:33,47-48`). | CONFIRMED | no |
| TNS-8 | backlog | Platform compliance needs nothing new except one line that Swift reads `publishedAt` from the JSON, never file timestamps (§6.4/§6.1). | CONFIRMED | no |
| QA-1 | broken | The dose kind cannot be applied through `insertMedicationDose` as it exists (`lib/medicationDose.ts:147-200`), and §3.3's double-dose claim is false against the code. | CONFIRMED | yes (PR-03c) |
| QA-2 | design_gap | Resolution and copy live only in Swift, outside CI and the copy guard's `SCAN_DIRS` (`guards/ownerFacingCopy.test.ts:106`), so §3, §4 and criterion 9 have only a phone as verifier. | CONFIRMED | yes (PR-03e's shape) |
| QA-3 | design_gap | The §3 resolution matrix has cells undefined or defined twice, and four cells break "Siri never asks twice". | PARTLY: the two-question and undefined cells hold; the rules-disagree cell does not, leaving only a one-item "Which one?" list | yes (spec text, before 03e) |
| QA-4 | design_gap | Undo (§4.3) covers the happy case only: a race loses the undo, and the target after a second log, an edited group member and the record's `petId` are undefined. | PARTLY: cases 2 to 5 are confirmed silences; the race is reasoned, not shown, a device or code-read question for PR-03c | yes (03c and 03e) |
| QA-5 | broken | Thirteen internal contradictions remain after the spec was widened and re-ruled, such as `TreatEntity` against `foods[]` and 1.2.0 against `app.json:5`. | 10 of 13 sub-items CONFIRMED, 3 PARTLY (5.5, 5.9, 5.11) | no for the spike; yes for 03b/03d/03e text |
| QA-6 | design_gap | The index refreshes only when the app opens and `courses[]` has no end date (§6.2), so a voice dose can log against a course that has ended. | CONFIRMED | no (fix in 03d's spec text) |
| QA-7 | design_gap | Twelve requirements in §2 to §7 have no acceptance criterion or no owning row, including F6, which nothing can provoke. | CONFIRMED | no |
| QA-8 | works_but_confusing | The spoken confirmation is the only catch for a mishear, two foods can share a synonym (§3.2), and criterion 10 gives it no test. | PARTLY: the synonym collision holds; "Siri picks the nearest entity" is unsupported and needs a device test with a near-homophone pair | no |
| QA-9 | pm_decision | Each one-TestFlight-build option changes testability; always compiling in with a runtime gate deletes 03b and keeps every criterion runnable by the PM (§7.1, criterion 6). | CONFIRMED | yes (O1; rewrites 03b and criterion 6) |
| QA-10 | design_gap | The device pass cannot cover HomePod or NFC, and iPad and Action Button are unknown, so G4, G7, criterion 10 and §8.3 must say so. | CONFIRMED | no (O3) |
| QA-11 | pm_decision | The §9 kill criterion cannot be evaluated as written: one day moves the rate 3.6 points, and no start date, pet set or margin is named. | CONFIRMED | no (O2) |
| DES-1 | broken | "Log a treat in Culprit" in a three-dog home needs two questions, breaking §3's "Siri never asks twice" and AC 2. | CONFIRMED | yes (PR-03e) |
| DES-2 | design_gap | Spoken lists are underspecified: no pet cap or order (§3.1), no rule for an answer outside the three, a miss path offering wrong foods, and "All of them" versus "everyone". | CONFIRMED, point 4 UNVERIFIABLE_HERE: run the pet question through AirPods with 3 and 6 pets to hear who speaks the options | yes (PR-03e) |
| DES-3 | design_gap | The spec names none of what iOS shows for each shortcut (short title, symbol, tile colour, entity display), and §6.1 still calls the food entity `TreatEntity`. | CONFIRMED | yes (PR-03e; the spike should set the first one) |
| DES-4 | design_gap | The §7 beta blurb names no phrase, §8.2 sits in two rows, and the registry row lacks the required `owner`, `addedDate` and `reviewBy` (`lib/betaFeatures.ts`). | CONFIRMED, point 4 UNVERIFIABLE_HERE: device test of what Siri says for a named food with an empty index | yes for PR-03d's registry row; the rest does not gate |
| DES-5 | works_but_confusing | §4 copy has structural gaps: no article rule, F1 names the wrong Settings, F2 is false for a signed-in owner lacking an index, and one string serves voice and card. | CONFIRMED | yes (three structural copy rules PR-03e cannot fix by rewording) |
| DES-6 | works_but_confusing | Several drafted lines read poorly aloud, such as "Logged a vomit", "Which one?", "medicine running" and "Treat everyone" (§4.1, §3.3, F4, §2). | PARTLY: mostly taste, unrefuted; the claim that "running" never ships in owner copy is wrong (trials use it) | no (wording; the nyx-voice pass) |
| DES-7 | design_gap | The §8.1 snippet card has no design gate and leaves the glyph source, dark variant, Undo hit area and long-name, group and large-text states unspecified. | CONFIRMED | yes (PR-03e) |
| DES-8 | works_but_confusing | The §2 grid invites "Log a Greenie for Biscuit in Culprit", which cannot exist, and S5 lacks loose-stool and everyday pet-led forms. | CONFIRMED (the observation to add); outcome UNVERIFIABLE_HERE: say the phrase on the spike build or in Xcode's App Shortcuts Preview | no (add one spike observation) |
| DES-9 | pm_decision | With phrases compiled into the one TestFlight build, every App Store owner outside the cohort meets six tiles answering "isn't available yet" (§7, F1). | CONFIRMED | yes (O1) |
| DES-10 | works_but_confusing | The TL;DR and §8.3 promise Siri, Action Button and NFC triggers, but the device pass can prove only voice fully and NFC not at all. | CONFIRMED | no (O3) |

### What held

- JOR: Tried a wrong pet in a one-dog home; it held because the pet is never asked or guessed and the answer names the dog.
- JOR, SAM, VET: Tried to get a guessed, made-up or unnamed food onto the record; it held because D2 (a) asks from a short list, never picks by frequency, and a name not in the library never creates a food.
- JOR, VET: Tried "All of them" landing on the trial dog unheard; it held because the answer speaks every pet's name, the record is a true exposure, and the group undoes as one.
- JOR, DES: Tried reading the vomit line's "You can add a photo in Culprit" as reassurance, alarm, a rule break or a nag; it held because the sentence weighs nothing and is the one step that turns a timestamp into a read.
- JOR, SAM, VET: Tried Siri staying silent about an off-diet food on a trial; it held because nothing direct is lost, the off-diet count still reaches the trial surfaces, and a spoken correction in a room cannot be taken back.
- JOR, SAM, QA: Tried to make a voice meal claim the pet ate; it held because the apply writes `quantity 'unknown'` with no rating and an unrated meal reads as unknown everywhere.
- JOR: Tried two pills logged by accident; it held on one phone because Siri does not judge and the app's own double-dose prompt handles it (two devices are JOR-6).
- JOR: Tried the wrong minute; it held because the spoken time lets the owner catch it and "now" only suits every moment walked.
- JOR: Tried a locked phone on the counter; it held because D4 (a) is what makes the one-turn paths one turn.
- JOR: Tried failure lines F3, F4 and F6; they held because each says what happened and the one thing to do in plain words.
- SAM, VET, DES: Tried to find any §4 line that reassures, softens, grades or weighs a symptom; it held because every line confirms the write, uses no exclamation marks and says nothing else.
- SAM: Tried nine unrated meals piling up as nine questions on next open; it held because no such question exists (held for the wrong reason, see SAM-1).
- SAM: Tried a voice vomit starting a per-incident AI read with no photo; it held because §0.3 and §5.1 require a photo added in the app.
- SAM: Tried to find a gap that makes the owner feel like a bad owner; it held because nothing in the rail nags and the only guilt path is the app's existing `rate_meals` copy.
- SAM: Tried "All of them" on one shared bowl for two cats; it held because one unrated row per cat says food was offered to both and nothing about who ate, and "All of them" is absent for a vomit.
- SAM: Tried S6 silently picking the wrong cat; it held because the answer names the pet and carries Undo.
- VET: Tried "Loose stool" written as `diarrhea`; it held because it is one leaf with one label and "Logged loose stool" is the app's own word.
- VET: Tried PRN drugs; it held because `doses_per_day` NULL is a normal active regimen and repeat dosing is expected.
- VET: Tried two drugs given together; it held because one phrase said twice is slower but never writes a drug the owner did not pick, given VET-3's fix.
- VET, DATA: Tried `given` as the dose default; it held because the phrase is the owner's affirmative, the same standing as the one-tap, and no other path defaults to `given`.
- VET: Tried half dose and taper amounts; it held because the app's one-tap writes the same regimen amount, so voice adds no new error to the amount.
- VET: Tried a vomit with blood logged by voice against a photoless log in the app; it held because the app says nothing more than Siri does without a photo.
- DATA: Tried the idempotency of meal and treat records; it held because id as filename plus `INSERT OR IGNORE` on both rows converges a retry, a crash and a double pass on one row.
- DATA, ENG, TNS, QA: Tried an older app JS meeting the new kinds; it held because `classifyInboxPayload` defers an unknown kind and never ages it out, so the record survives until the JS catches up.
- DATA, QA: Tried a wrong `kind` or stale `foodType` misfiling a treat as a meal or the reverse; it held because the apply writes `event_type='meal'` and reads the type from the food row.
- DATA: Tried "All of them" with a pet archived between publish and ingest; it held because the record applies to the archived pet and the heard sentence named that pet.
- DATA, TNS, QA: Tried a voice record crossing accounts after a sign-out swap; it held because the pre-sign-out ingest and wipe clear the inbox and a foreign-pet record defers and never applies.
- DATA: Tried UTC against the spoken time; it held because `occurredAt` is normalised to Z-form at the trust boundary and the spoken time is the phone's zone, the app's rule everywhere.
- DATA: Tried DST; it held because slot minutes come from `getHours()` per meal date, and with a 90 minute cap a zone change degrades to "Which food?", never a wrong food.
- DATA: Tried undo ordering inside one pass; it held because files sort oldest first by `createdAt`, so a target applies before its undo.
- DATA, TNS, QA: Tried forging provenance; it held because `isInboxLoggedVia` admits only inbox values, a record claiming `'app'` is dropped at classify, and sync carries `logged_via` end to end.
- ENG: Tried a locked write being barred by file protection; it held on paper because the default class is complete-until-first-unlock and no entitlement raises it.
- ENG: Tried Swift writing a timestamp spelling ingest mishandles; it held because ingest re-serialises both timestamps to the canonical form at the trust boundary.
- ENG: Tried the inbox being gated on the widget; it held because ingest runs from `hooks/useSync.ts:95` and `lib/session.ts:125` regardless of the widget.
- ENG: Tried the no-REST team call losing data; it held because the inbox is the record and a Swift REST leg would only add a token to Swift's reach.
- ENG: Tried runtime hiding of phrases making D6 unnecessary; it held because hiding is verified impossible, the builder accepting only OS-availability conditions.
- ENG: Tried `testflight` being unable to override `production`'s env; it held because `mergeProfiles` merges `env` key by key.
- ENG: Tried the index needing the App Group; it held with no change needed because placing it under `widget/` gets the sign-out clear for free.
- ENG, QA: Tried "no schema" hiding a migration; it held because `logged_via` already exists locally and `'intent'` is already an allowed inbox provenance.
- TNS: Tried another account's `foodItemId`; it held because `food_items_cache` is per-account, wiped on sign-out, and ingest defers and ages out a food it does not hold.
- TNS: Tried third-party forgery of an inbox file; it held because only team-signed targets with the App Group entitlement can write the container.
- TNS: Tried a server cross-tenant write; it held because ingested rows push under the owner's JWT and RLS pins them to the owner's pets.
- TNS: Tried account deletion skipping the device wipe; it held, conditional on TNS-4, because `DeleteAccountSheet.tsx:121` calls `wipeLocalSession`.
- TNS: Tried needing a usage string or consent prompt; it held because App Shortcuts need none and consent is the per-phone opt-in plus §8.3's note.
- TNS: Tried the Swift writer and TS ingest disagreeing; it held because the §6.3 fixtures and field guard are the right shape, provided the fixture asserts the stored id and provenance.
- QA: Tried an unnamed food through the inbox; it held because it is dropped at classification (`captureInbox.ts:271`).
- QA: Tried the dose question asking twice in a multi-pet home; it held because §3.3 folds pet and drug into one choice.
- QA: Tried S2 asking for a pet; it held because it never asks and with one pet degrades to S1's silent path.
- QA: Tried S4/S5 writing for several pets; it held because no "All of them" is offered, so one vomit goes to one pet.
- QA: Tried the mock contradicting the spec's copy; it held because `page.txt` lines 56, 68, 108 and 142 match §3 and F1.
- DES: Tried to break D7's "ask once on every multi-pet treat" with a default pet or a pet parameter; it held because a default pet is a silent wrong record and a closed list is confirmation, not entry.
- DES: Tried cutting the spoken time as dead air; it held because on a vomit found later it is the only signal that the stamp is the moment of speaking.
- DES: Tried F3, the first-run empty state; it held because it names what is missing, what to do and what comes next.
- DES: Tried one food in the library; it held because "Log a treat" with exactly one treat logs it silently and the answer names it.
- DES: Tried F6 and F8; they held because each is calm, plain and gives an action.
- DES: Tried the meal answer naming the resolved food; it held because a wrong slot food is heard at once.
- DES: Tried the lack of a row mark; it held because "Logged with Siri" in the meta line (§8.5) is enough.
- DES: Tried arguing for fewer than six shortcuts; it held because six with one seed phrase is learnable.

### Duplicates

- Id-preserving, idempotent apply for `dose` and `symptom`: TNS-1 = DATA-1 = VET-1 (second half).
- "On the next open" effects have no surface: DATA-2 is the parent; VET-1 (first half) is its double-dose arm, VET-6 its intake arm, VET-2 its floor arm, VET-7 the photo-prompt sibling.
- Running course is `status = 'active'`: VET-3 = DATA-4.
- Course must belong to the record's pet: TNS-3 = VET-3 (last bullet) = DATA-4 (last line).
- Sign-out sentence and the missing `userId`: TNS-4 contains DATA-7; ENG-4 repeats it in one sentence.
- Undo race, before-ingest delete: DATA-3 (case 1) = ENG-5 (item 3).
- Undo scope and `reverseLoggedEvent`: TNS-2 = DATA-3 (cases 3, 5).
- Atomic Swift writes: DATA-3 (last line) = ENG-4.
- End-to-end-to-server spike gate: DATA-9 = ENG-6 (a); three different proposals are all called "G9" (TNS-5, DATA-9, ENG-6).
- `doseUnit` does not exist: VET-8 = TNS residual 2.
- Unrated voice meals and coverage: VET-6 overlaps DATA-10.
- "Never asks twice": JOR-1 = DES-1 = QA-3 (the two-question cells).
- Near-miss "Log a Greenie for Biscuit in Culprit": JOR-2 = DES-8 point 1.
- Shared spoken form of two foods: JOR-3 = QA-8.
- Phrase gaps (S5 pet-led, "a vomit", vomiting): JOR-4 = DES-8 points 2 and 3 = DES-6 vomit row.
- F2 wrong for a signed-in owner with no index, F1 against F2: JOR-7 = DES-5 point 3 = QA-5.3 (one boolean).
- A phrase Siri does not route writes nothing and says nothing of ours: JOR-5 = QA-8 second half = DES-4 point 4 = SAM-7 half 1.
- Not-found list pushes a wrong food: JOR-7 point 3 = DES-2 point 3.
- Uncapped pet list: DES-2 point 1 = QA-3 ("unbounded").
- `TreatEntity`: DES-3 = QA-5.1.
- Stale index: JOR-6 face 3 = QA-6.
- Intake question on next open: SAM-1; QA's criterion table row 11 calls it "existing completion-card behaviour", which SAM-1's evidence contradicts, and SAM-1 is right.
- Double dose across devices (JOR-6 face 1) sits beside QA-1 (the settle does not run at ingest at all).
- O1: ENG-1 = DES-9 = QA-9.
- O2: DATA-8 = SAM-8 = QA-11.
- O3: ENG-9 = DES-10 = QA-10 = QA-5.13.

---

## §R · Rulings, added 2026-12-16

Added at the foot; nothing above is edited. The header's "the spec not yet edited" was true on 2026-12-15. Spec v1.2 (2026-12-16) now carries what follows.

| Brief | PM ruling (2026-12-16) | Where it landed |
|---|---|---|
| S-1 | One TestFlight build. The PM QAs it when it is live | Spec §7.1: the switch sits on the `testflight` profile only; `production` carries no phrases until the PM flips it. Unseats the mechanism of D6 (a) |
| S-2 | Siri may ask as many questions as it needs to get it right | Spec §3: one closed question per unknown. Unseats "asks once" in D2 and D7 |
| S-3 | (c) No voice warnings | Spec §5.1: the vomit answer is a confirmation only; the record is written like an in-app vomit so Home's safety band carries it |
| S-4 | (b) Voice records the dose whatever the strip withholds | Spec §3.3. Dr. Chen's dissent above stays on record |
| S-5 | (a) The team's recommendation: no follow ups on next open | Spec §0.1. Catch up parked as CUL-3219 |
| S-6 | Not ruled; the brief did not read. Re-asked in plain words | Spec §9 holds the team's proposal as open |
| S-7 | The team's order | Spec §10: nine rows. PR-03b folded into the spike; PR-03f (CUL-3217) and PR-03g (CUL-3218) added |

Team fixes T-1 to T-22 are applied in spec v1.2. The PM read S-3 and S-4 as over-optimization for a beta; the team takes that as the bar for later briefs on this track.

**S-6, added later on 2026-12-16:** the row above records the first pass. Restated in plain words, the PM ruled **(a)**, the team's proposal: keep going if, in weeks three and four, voice was used on at least 7 of the 14 days and made at least one in five of the logs it could have made; otherwise stop. Spec §9.
