# Culprit Siri Logging — Requirements

**Version:** 1.2 — **BUILD-READY for PR-01 and PR-03a to PR-03g** (v1.2, 2026-12-16: rewritten from the team's requirements review, `docs/siri-logging-requirements-critique-2026-12.md`, and the PM's rulings S-1 to S-7 on [CUL-3214](https://linear.app/projectnyx/issue/CUL-3214); v1.1, 2026-12-11: PR-03 split into four rows). PR-04's in-app surfaces (§8.2 to §8.5) need a build-ready mock round first (its `Gate: design`); round 1 is exploratory | **Last Updated:** 2026-12-16 | **Project:** Siri logging: hands-free food, doses and symptoms (P-CUL-47)

**Read with:** `docs/siri-logging-requirements-critique-2026-12.md` (the review this version answers; finding ids like T-1 and VET-4 point into it) · `docs/research/2026-12-siri-voice-logging.md` (the brief: platform, market, our record; frozen) · `docs/nyx-widget-requirements.md` (the App Group inbox, D2's no-garbage rule, V2-1) · `docs/nyx-beta-features-requirements.md` (the toggle: two gates, D5) · `docs/nyx-diet-trial-requirements.md` (a food's protein) · `docs/nyx-mixed-meals-requirements.md` (mixed bowls) · `docs/nyx-incident-screen-requirements.md` (the vomit floor) · `docs/nyx-med-strip-requirements.md` (a running course) · mock: `docs/culprit-siri-logging-mockups.html` (round 1, https://claude.ai/artifact/KStPHiUviAye1kED1fybzn)

---

## TL;DR — plain English

An owner says "Log a Greenie in Culprit" or "Log salmon kibble in Culprit," Siri answers "Logged a Greenie for Biscuit at 7:12 pm," and the food is on the record without the app ever opening. Any food in the owner's library works by name: meals, treats and everything else. The same works for a dose, a vomit and loose stool, and "Log Biscuit's dinner" logs the usual dinner. It runs from Siri and the Action Button. Siri never comments on what was logged; it confirms the write and stops. When Siri cannot tell which food, which pet or which medicine, it asks from a short list, as many times as it needs to get it right, and it never guesses.

It ships behind an experimental toggle on the Beta features page, on for the PM's account first. Nothing changes in the database. The PM's TestFlight build carries the phrases on every cut. The App Store build carries none until the PM rules they are ready, because iOS shows an app's Siri phrases to every user whatever a toggle says.

A voice log is a plain record. The app's follow ups (how much did they eat, the repeat dose note, the call your vet line) belong to the card the app shows after a log made by hand; a voice log has no card and gets none of them by voice (§5.1).

---

## 0. Decision record

### 0.1 Ruled

| Ruling | Date · source | What it means here |
|---|---|---|
| **D1** Build a fixed-phrase Siri rail, spike first | 2026-12-11 PM (the project ask) | This spec. Free speech is parked ([CUL-3131](https://linear.app/projectnyx/issue/CUL-3131)). |
| **Toggle** Behind an experimental per-account feature toggle | 2026-12-11 PM | §7. The existing Beta features program: server allowlist plus local opt-in. |
| **Every food type** Siri logs any food in the owner's library by name: `meal`, `treat` and `other` | 2026-12-11 PM, confirmed 2026-12-15 | §2 S1, §3.2. |
| **D2 = (a)** A food log names a food from the library; never an unnamed food | 2026-12-11 PM | §3.2, §3.4. |
| **D3 = (a)** Six shortcuts: any food, food for everyone, dose, vomit, loose stool, the usual meal | 2026-12-11 PM | §2. Four of Apple's ten stay free. |
| **D4 = (a)** Writes and their questions run on a locked phone, medicine names included; nothing reads history back | 2026-12-11 PM | §6.1, §6.4. |
| **D6 = (a), mechanism re-ruled (S-1)** Ready or out. **One TestFlight build per cut:** the `testflight` build carries the phrases; the `production` build (the App Store binary) carries none until the PM rules the flip | 2026-12-11 PM; mechanism 2026-12-16 PM | §7.1. Unseats the two build plan and the `testflight-siri` profile. D6's first premise was wrong: the TestFlight build is not the submission build (`docs/dev-handoff-runbook.md`). |
| **D7 = (a)** "All of them" first for a food; plus a "for everyone" phrase | 2026-12-11 PM | §3.1. |
| **D8 = (a)** One food per voice log; a true mixed bowl is logged in the app | 2026-12-11 PM | §3.2, §3.4. A topper is not a mixed bowl (§3.2). |
| **Doses** "Log a dose" logs the only running course; with several, Siri asks which, by drug name | 2026-12-11 PM | §3.3. |
| **S-2** Siri may ask as many questions as it needs to get it right | 2026-12-16 PM | §3. Unseats v1.1's "Siri never asks twice". Each question is still a closed list. |
| **S-3 = (c)** No spoken warning. A voice vomit is a plain record; Siri never speaks the vomit floor and the app adds no warning of its own for a voice log | 2026-12-16 PM ("Over optimization. Leave voice warnings out.") | §5.1. Home's safety band treats the record as it treats any vomit. |
| **S-4 = (b)** A voice dose records *given*, whatever the med strip is withholding | 2026-12-16 PM ("over optimization too", held loosely) | §3.3. Voice matches the Pet tab's dose button, not Home's strip. Dr. Chen's dissent is on record (review VET-4); the PM can reverse it. |
| **S-5 = (a)** No next-open follow ups for a voice log: no intake question, no repeat dose prompt, no photo prompt | 2026-12-16 PM (the team's recommendation) | §5.1, §8.5. The catch up is parked ([CUL-3219](https://linear.app/projectnyx/issue/CUL-3219)). |
| **S-7 = (a)** The run order is the team's to cut | 2026-12-16 PM ("Reorder how you see fit") | §10. Forecast: 9 rows. |
| **Now only** Every voice log is stamped with the moment it is spoken | 2026-12-15 PM | No backdating and no "found it later" by voice. |
| **Vet report** Independent of how an event was logged | 2026-12-15 PM | §5 item 4. |
| **Hardware** The PM's device pass runs on an iPhone, an iPad and AirPods | 2026-12-15 PM | §11, §13 item 10. HomePod and NFC are untested. |
| **§12** The widget spec correction wording | 2026-12-11 PM | Written. |
| **Widget precedent** Capture belongs where the trigger names the event | 2026-08 PM, widget V2-1 | Voice names the event, so voice may write. |

### 0.2 Open

**S-6 · The kill criterion.** Not yet ruled; the PM asked for it in plainer words (2026-12-16). The team's proposal is written into §9 and marked as a proposal. It gates nothing until four weeks after the device pass.

The 2026-12-11 briefs (D2 to D8) are in this file's history at v1.1; the 2026-12-15 briefs (S-1 to S-7) are in the review.

### 0.3 Team calls (logged; the PM can reverse any)

| Call | Lens | Option not taken |
|---|---|---|
| Siri says nothing about a diet trial. A treat off the trial diet is logged and confirmed like any other; the app's own off-diet mark shows on the next open. | Dr. Chen, Data | Saying "That isn't on Biscuit's trial diet." It is a clinical statement spoken into a room. |
| The Swift intents write the inbox only. They never read the session and never make a network call; a guard test reads the Swift source for both. | Engineer, Privacy | A direct REST write. The session token is already in the shared keychain where an extension can read it, so this is a rule the code keeps, not a wall. The log is on the phone either way and syncs on the next open. |
| A voice vomit or stool carries no photo and starts no AI read. A photo is added in the app like on any record. | Dr. Chen | Opening the camera from Siri. It needs an unlocked phone. |
| The time Siri speaks is the log's time, in the phone's time zone; the record stores UTC. | Engineer | Omitting the time. Hearing it is how an owner catches a log that went to the wrong moment. |
| Free, for every account the toggle reaches (Pets > $). | Designer | — |
| A food logged by voice takes its kind from the food itself: a `treat` food writes a treat, a `meal` or `other` food writes a meal. | Data | A separate phrase per food type. |
| The app decides, Swift reads out. The app precomputes every choice list and every spoken line into the Siri index; Swift counts, looks up and speaks (§6.2). | QA, Engineer | Resolution and copy as Swift literals, which no test or copy guard on Linux can read. |
| The new record kinds are applied the way the meal record is: the record's own ids, insert or ignore, the source stamped (§6.3). | Data, Privacy | Routing them through `insertMedicationDose` and the app's event insert, which mint their own ids and stamp no source. |
| HomePod and NFC are untested and the rail claims neither. | QA | Publishing steps nobody has run. An NFC tag is a few dollars; buying one reopens it. |

---

## 1. What this is

The brief is the evidence. This spec is the build contract. It names each phrase, what it writes, what Siri says for success and for every failure, how undo works, how the toggle gates it, and what the app shows afterwards.

**Not this project:** a mixed bowl in one phrase (D8 (a)); a free-fed bowl's top up; free speech ("Biscuit just threw up after dinner"); backdating; reading anything back over Siri; any spoken warning or advice; a Watch app; a Control Center control; CarPlay; Android.

## 2. The phrase set

Apple's limits: at most 10 App Shortcuts; every phrase names the app; at most one parameter per phrase, from a closed list. Each shortcut may carry several phrases, and Siri matches near variants on its own.

| # | Shortcut | Phrases (draft; `nyx-voice` pass at build) | Parameter | Writes |
|---|---|---|---|---|
| S1 | Log a food | "Log `${food}` in Culprit" · "Log a treat in Culprit" · "Culprit treat" | `food` (the owner's library: meals, treats, other) | One meal row per chosen pet, its kind from the food |
| S2 | Log a food for everyone | "Log `${food}` for everyone in Culprit" · "Treat everyone in Culprit" | `food` | One meal row for every active pet |
| S3 | Log a dose | "Log a dose in Culprit" · "Log `${pet}`'s dose in Culprit" · "Log `${pet}`'s medicine in Culprit" · "Log a pill in Culprit" · "Culprit dose" | `pet` | One `medication` event with its administration, `given` |
| S4 | Log a vomit | "Log vomit in Culprit" · "Log vomit for `${pet}` in Culprit" · "`${pet}` threw up, log it in Culprit" · "Culprit vomit" | `pet` | One `vomit` event |
| S5 | Log loose stool | "Log loose stool in Culprit" · "Log diarrhea in Culprit" · "Log diarrhea for `${pet}` in Culprit" | `pet` | One `diarrhea` event (owner label "Loose stool") |
| S6 | Log the usual meal | "Log a meal in Culprit" · "Log dinner in Culprit" · "Log `${pet}`'s breakfast in Culprit" (also lunch, dinner) | `pet` | One meal row, food resolved from the slot, unrated |

Four shortcuts stay free for later rows.

**No article in a food phrase.** The phrase is "Log `${food}` in Culprit"; the owner may say "a" and Siri's matching carries it. Siri's answers use the food's name as stored, with no article added ("Logged chicken jerky for Biscuit"), so no line ever says "a chicken jerky".

**"Log a Greenie for Biscuit in Culprit" is not a phrase** (one parameter per phrase). Its nearest match is S2, which would log every pet. S2 carries negative phrases for "for `${pet}`" so that it cannot match, and the spike proves it (G13). Until proven, S2 ships with only its two exact phrases.

**Never:** a phrase that records free text; a phrase that reads history; an answer that comments on the pet's health.

### 2.1 What iOS shows (owner-facing, in the `nyx-voice` pass)

iOS lists these shortcuts for every user of a build that carries them: in Spotlight, the Shortcuts app and the Action Button picker. The tile colour is Culprit night.

| # | Short title | Symbol | Description (Shortcuts app) | Parameter line |
|---|---|---|---|---|
| S1 | Log food | `fork.knife` | Logs a food from your library for your pet. | Log `Food` |
| S2 | Food for everyone | `person.3` | Logs one food for every pet. | Log `Food` for everyone |
| S3 | Log dose | `pills` | Logs a dose of a medicine that's running. | Log `Pet`'s dose |
| S4 | Log vomit | `drop` | Logs a vomit at this moment. | Log vomit for `Pet` |
| S5 | Log loose stool | `drop.fill` | Logs loose stool at this moment. | Log loose stool for `Pet` |
| S6 | Log usual meal | `clock` | Logs the meal your pet usually has at this time. | Log `Pet`'s meal |

A pet shows as its name. A food shows as its name with its type beneath ("Treat", "Meal"). A course shows as "Biscuit's Apoquel". The Designer owns these; the symbols are drafts for the build's design read.

## 3. Resolution: what Siri asks, and when

One rule governs all of it (S-2): **resolve silently when exactly one answer exists; ask from a closed list when more than one does, once for each thing still unknown; fail out loud when none does. Never guess.** The order is the item first (food, or course), then the pet. A one-pet home never hears a pet question.

**Every spoken list is capped:** at most three choices, newest use first, with "All of them" ahead of them where it applies. When more exist than are spoken, the question ends "or say the name", and any name in the library is accepted. An answer that matches nothing repeats the question once, then Siri's own cancel (F8).

### 3.1 The pet

- One active pet: never asked.
- A phrase that names the pet: never asked.
- Several pets, no pet named:
  - **A food (S1), D7 (a):** "For which pet? All of them, Biscuit, Juno or Pepper." "All of them" writes one record per active pet.
  - **A food for everyone (S2):** never asked.
  - **Vomit, stool (S4, S5):** "For which pet? Biscuit, Juno or Pepper." No "all of them".
  - **Dose (S3):** folded into the course question (§3.3).
  - **Meal (S6):** asked when more than one pet has a slot at this time (§3.4).
- The pet is the record's own, never the app's active pet (C-9). Archived pets are never offered.

### 3.2 The food (D2 (a), every food type)

- The list is the owner's food library, every `food_type`, newest use first. The index carries up to 100; the newest feed Siri's phrase matching (the count is G3).
- The record's kind comes from the food: `treat` writes a treat; `meal`, `other` and untyped write a meal.
- Named in the phrase and found: no food question.
- "Log a treat" with no name: "Which treat? Greenie, chicken jerky or peanut butter." The three newest treats. In a home with several pets the pet question follows (S-2).
- A spoken name not in the library: "I didn't find that. Which one?" with the three newest foods of the kind the phrase named (treats for "treat"; otherwise any). Never a new food created by voice.
- **Spoken names.** Each food carries its full name plus shorter forms (the name without the brand, the first two words). A shorter form shared by two foods is dropped from both, so "Royal Canin" never resolves silently between the old diet and the trial food; the owner is asked. Whether Siri matches a long product name at all is G8.
- One food per log. A true mixed bowl (one bowl stored with several components) is logged in the app (D8 (a)). A topper is not a mixed bowl: the app stores it as its own log, so "Log pumpkin in Culprit" after the kibble is right.
- No foods yet: fail (F3).

### 3.3 The dose

- Candidates: every course with `status = 'active'` across the household's active pets, the med strip's own predicate, judged by the app when it publishes the index. Swift never judges a date. A course past its target stays offered until the owner ends it, as on the strip.
- Exactly one candidate (or one for the named pet): log it, no question.
- Several: "Which one? Biscuit's Apoquel or Juno's Galliprant." With a pet named, only that pet's courses, and the pet's name drops from the choices.
- None: fail (F4).
- The record carries the course's `medication_id`, its item if it has one, the regimen's `dose_amount` as written, and adherence `given`: saying "log a dose" is the owner's affirmative.
- **Voice matches the Pet tab's dose button, not Home's strip (S-4 (b)).** It does not stand down when the strip is withholding its own one tap after a refused or missed dose, and it has no "some of it". A partial dose is corrected in the app.
- **A second dose minutes later is not judged.** The repeat dose note lives on the dose's own screen in the app, which recomputes it on every view; nothing prompts for it (S-5 (a)).

### 3.4 The meal (S6)

- A slot is a learned slot (the shipped rule in `lib/widgetResolution.ts`: recurring times over 14 days) whose centre is within 90 minutes of the log, or the one the phrase names ("breakfast"). The app resolves slots when it publishes; Swift looks up.
- The food is that slot's named usual food. During a diet trial that is running (`isTrialRunning`, never the stored status alone) it is the trial food.
- No slot within 90 minutes, or a slot without a stable usual food: Siri asks "Which food?" from the three newest meal foods. Only an empty library fails (F3). Never a guessed food. A grazing cat whose meals have no slots hears the question every time; S1 by name is the better phrase for that home, and the how-to says so.
- A slot whose usual bowl is a true mix: fail out loud (F9). Siri does not ask "Which food?" and write half the bowl.
- Intake is never recorded. The meal is unrated, exactly as a widget meal is today, and nothing asks for a rating later (S-5 (a)). **A voice meal never says "ate it all".**

## 4. What Siri says

All answers are draft copy for the `nyx-voice` pass. They live in one TypeScript constant (`constants/siriCopy.ts`), which the copy guard reads and the index carries to Swift (§6.2). Rules: no exclamation marks; the pet by name; past tense for a write; the time in the phone's zone; **an answer confirms the write and says nothing else** (`clinical-guardrails`). Every answer must stand alone when heard through AirPods with no screen.

### 4.1 Success

| Case | Siri says | Screen card (§8.1) |
|---|---|---|
| Treat, one pet | "Logged Greenie for Biscuit at 7:12 pm." | Greenie · Biscuit · 7:12 pm · Undo |
| A meal food by name | "Logged salmon kibble for Biscuit at 7:05 am." | Salmon kibble · Biscuit · 7:05 am · Undo |
| Treat, all of them | "Logged Greenie for Biscuit, Juno and Pepper at 7:12 pm." | Greenie · 3 pets · 7:12 pm · Undo |
| Dose | "Logged Biscuit's Apoquel at 7:15 am." | Apoquel · Biscuit · 7:15 am · Undo |
| Vomit | "Logged vomit for Biscuit at 3:40 pm." | Vomit · Biscuit · 3:40 pm · Undo |
| Loose stool | "Logged loose stool for Biscuit at 3:40 pm." | Loose stool · Biscuit · 3:40 pm · Undo |
| Meal | "Logged Biscuit's dinner, salmon kibble, at 6:02 pm." | Dinner · salmon kibble · Biscuit · 6:02 pm · Undo |

A vomit or stool answer is the confirmation and nothing more (S-3 (c)). It never weighs the event and never invites anything.

### 4.2 Failures (never silent)

Checked in this order; the first that applies is spoken.

| # | When | Siri says |
|---|---|---|
| F2 | No Siri index on this phone (never signed in, or signed out) | "Open Culprit and sign in first. Then you can log by voice." |
| F1 | Signed in, toggle off for this account or this phone | "Logging with Siri isn't on. You can turn it on in Culprit's settings, under Beta features." (Not eligible: "Logging with Siri isn't available in Culprit yet.") |
| F2b | No pets | "Add a pet in Culprit first." |
| F3 | No foods in the library (or no treats, for "Log a treat") | "You haven't logged a treat in Culprit yet. Log one in the app, and next time you can say its name." ("…logged any food…" when the library is empty.) |
| F4 | No running course (or none for the named pet) | "Biscuit has no medicine running in Culprit. You can add one in the app." (Household-wide: "No medicine is running in Culprit.") |
| F6 | The inbox write failed | "That didn't save. Try again, or log it in Culprit." |
| F7 | The device is locked and file protection bars the write (only before the first unlock after a restart; G1) | "Unlock to log this." Then it continues. |
| F8 | The owner cancels or doesn't answer | Siri's own cancel. Nothing is written. |
| F9 | S6 on a slot whose usual bowl is a mix | "Biscuit's dinner has more than one food. Log that one in Culprit." |

A failure never writes a partial record. A group (S2, or "All of them") is all or nothing: if one pet's record fails, the ones already written are removed before F6 is spoken.

### 4.3 Undo

- The success card carries **Undo**. Undo lives on the card and in the app. Apple's `UndoableIntent` does not give undo by voice; G6 records what a phone does.
- Undo always writes an `undo` inbox record naming the target ids. If the target file is still in the inbox it is also deleted, as a shortcut.
- Ingest applies an undo only to a row that belongs to one of the account's pets, carries `logged_via = 'intent'`, and has not changed since it was applied (no photo, no rating, no edit). It goes through the one shared reversal (`reverseLoggedEvent`, C-20), a soft delete, and is a no-op on a row already deleted. A row the owner has since changed stays: the owner's later edit wins.
- A treat for all of them undoes as one: the undo names every id of the group.
- Siri confirms: "Removed Greenie for Biscuit." After the card is gone, the log is undone in the app like any other.

## 5. Safety and clinical invariants

1. **n=1 never reassures, and voice never speaks a read (S-3 (c)).** No Siri answer weighs a symptom, and none warns. A vomit by voice is a timestamp.
   **What that leaves out, accepted by the PM:** the app's vomit floor (three vomits in thirty minutes is a call your vet now) is announced once, on the card of the log that raised it. A voice log has no card, so that one announcement does not happen for a bout logged by voice. The record itself is written exactly as an in-app vomit is (§6.3), so the server rechecks the floor after sync and Home's safety band carries the call as it does for any vomit.
   **No follow ups (S-5 (a)):** nothing asks intake for a voice meal, prompts on a repeat dose, or asks for a photo on the next open.
2. **Intake is not preference.** A voice meal is unrated; nothing in this rail writes an intake rating.
3. **No-garbage rule.** Every food log names a food from the owner's library; every dose names a course. There is no unnamed form of any intent.
4. **Honest provenance.** Every record carries `logged_via = 'intent'`. Nothing in the vet report or the engines reads it (PM, 2026-12-15).
5. **No reads.** No phrase answers a question about the record. The only data Siri speaks is the closed list it must offer to resolve a log: pet names, food names, and for a dose, drug names (D4 (a)). A dose never donates its course to Siri Suggestions if G12 shows a drug name surfacing unasked.
6. **Soft deletes only.** Undo after ingest is the shared reversal.
7. **Never silent.** A write either succeeds out loud or fails out loud (F1 to F9). One accepted exception: a record whose food or course was removed in the app after the index was published is dropped at ingest with no word to the owner; the index is republished on every foreground to keep that window small.

## 6. Architecture

### 6.1 The intents

- Swift App Intents in the main app target, through Expo's `expo-app-intents` (no ejection; Swift files under `app-intents/`). **The version pair is pinned by the spike (G2):** `expo-app-intents` 0.5.22 needs `@expo/ui` 58.1.2 or later, and the installed `expo-widgets` pins 58.0.x. Start from 0.5.14, which matches. A bump of `expo-widgets` changes the shipped widget's native code and is said out loud in the PR that makes it.
- The Swift enters the build because `experiments.inlineModules.watchedDirectories` names `app-intents/`; the plugin only validates. Both are switched together (§7.1).
- **iOS 26 or later.** `supportedModes`, the snippet card and the undo protocol are iOS 26 APIs; the app's own floor is lower. On an older iOS the phrases do not exist (G11 confirms the build).
- `supportedModes`: background. Swift does the whole write: read the Siri index, look up, write the inbox record, answer. Whether the app's JavaScript also starts on a cold locked launch, and what that does to timing, is G10.
- `isDiscoverable = true`, unlike the widget's intents.
- `authenticationPolicy`: `alwaysAllowed` on every intent (D4 (a)).
- Parameters are `AppEntity` types (`PetEntity`, `FoodEntity`, `CourseEntity`) whose queries read the Siri index.
- The app refreshes the shortcut parameters after each index publish, and after the sign-out clear, so Siri learns new names and forgets old ones (G5 closes from the package source; G12 checks the forgetting on a phone).

### 6.2 The Siri index (new App Group file)

The app publishes `siri-index.json` under the App Group's `widget/` folder, the folder the sign-out wipe already deletes. Swift reads it; Swift never opens the app's SQLite. **The index carries answers, not raw material:** the app applies every rule in §3 and Swift only counts and looks up.

```
schemaVersion, publishedAt,
gate: { live: boolean },                       // eligible && opted in on this phone (§7)
pets:    [{ id, name }],                       // active pets only
foods:   [{ foodItemId, name, spokenNames[], foodType, lastUsedAt }],  // up to 100; shared short forms already dropped (§3.2)
choices: { treats: [foodItemId x3], mealFoods: [foodItemId x3], anyFoods: [foodItemId x3] },
courses: [{ medicationId, medicationItemId|null, petId, drugName, doseAmount|null }],  // status = 'active' only
mealSlots: [{ petId, label, centerMinute, foodItemId|null, foodName|null, mixed: boolean }],
copy:    { ... }                               // every line of §4, from constants/siriCopy.ts
```

- **When `gate.live` is false, every list is empty.** Only the gate and the copy for F1 are published, so no pet, food or medicine name sits in the file or reaches iOS for an account that has the toggle off.
- Published on app foreground, after any write that changes a list, and when the toggle changes. The publisher is fenced against sign-out the way the widget publish is (`lib/session.ts`), so a publish in flight cannot land after the wipe.
- **Cleared on sign-out and on account deletion,** before the local wipe; then the shortcut parameters are refreshed and the app's intent donations deleted where iOS allows (G12).
- **The publisher asks the binary whether the intents exist** (a native constant from the intents module; absent means none) and publishes nothing when they do not. It never reads `Constants.expoConfig.extra`, which follows the over-the-air update and not the binary.
- Not gated on the widget.
- [CUL-593](https://linear.app/projectnyx/issue/CUL-593) (App Group posture) gains this file, and the privacy reviewer reads it on the spike.

### 6.3 Inbox records

The inbox (`lib/captureRecord.ts`) gains kinds; adding a kind is not a schema-version bump (an older app defers an unknown kind).

| Kind | New? | Fields beyond the common ones | Applied |
|---|---|---|---|
| `meal`, `treat` | existing | `mealId`, `foodItemId`. Swift sets `kind` from the food's `foodType` | The existing meal apply |
| `symptom` | new | `eventType: 'vomit' \| 'diarrhea'` (a closed list; anything else is dropped as invalid) | A new apply: the record's id, insert or ignore, `logged_via`, `occurred_at_confidence = 'witnessed'`, and the floor recheck marker the app's own vomit write queues (`lib/incidentFloorQueue.ts`) |
| `dose` | new | `administrationId`, `medicationId`, `medicationItemId \| null`, `doseAmount \| null`, `adherence: 'given'` | A new apply: both rows in one transaction with the record's ids, insert or ignore, `logged_via`; then the same sync push and Signal regen the app's dose write fires |
| `undo` | new | `targetIds: string[]` | §4.3 |

Common fields stay as today: `schemaVersion`, `id` (the events row id, the idempotency key and the filename), `petId`, `occurredAt` (ISO UTC), `loggedVia: 'intent'`, `createdAt`.

**The new kinds follow the meal apply** (`lib/captureInbox.ts`): the record's own ids, insert or ignore, the source stamped. They do not go through `insertMedicationDose` or the app's event insert, which mint their own ids and stamp no source; through those, a repeated inbox pass would write a second dose, an undo would miss its target, and every voice log would read as an in-app log.

**Ingest is the trust boundary.** It checks that the pet belongs to the signed-in account (which is also how a record from a signed-out account is refused: records carry no `userId`); that the food is the account's; **that a dose's course belongs to the record's pet,** not only to the account; and the undo scope of §4.3.

**Values, not only names.** Swift writes ids in lower case and ingest lowers them again (Swift's ids are upper case, and an upper-case id duplicates its row after the first sync). Every Swift write is atomic: a temporary name without `.json`, then a rename, because ingest reads a half-written file as malformed and deletes it. A group's records carry the identical `occurredAt`.

**The Swift and TypeScript writers must agree (C-34).** CI runs on Linux and cannot build the intents, so: (1) one fixture per kind under `lib/__fixtures__/captureRecords/`, captured from a device during the spike, that ingest's jest suite applies; (2) a guard test that reads the Swift source and fails if a field name in `captureRecord.ts` is missing from it, if a Swift field is not in the type, or if a closed literal (`'intent'`, `'given'`, `'vomit'`, `'diarrhea'`, the kind strings) is spelled differently. A writer that emits `"loggedVia": "siri"` would otherwise say "Logged" and have its record deleted on the next open.

### 6.4 Writing while locked

The inbox and index files are readable and writable after the first unlock since a restart (the default protection class, and the class the session keychain item already uses). Before that first unlock the write is barred and F7 is spoken. The spike measures it (G1).

### 6.5 Schema

**None.** `logged_via = 'intent'` exists (migration 038). `vomit`, `diarrhea`, `meal` and `medication` events exist. The flag row is a seed migration of one `app_config` row, in its own PR (§10).

## 7. The toggle

The Beta features program, unchanged (`docs/nyx-beta-features-requirements.md` §2):

- **Gate 1, eligibility:** `app_config` key `siri_logging_enabled`, `{"enabled": false, "allowlist": []}`, seeded dark; the PM's uid is added by a recorded config update.
- **Gate 2, opt-in:** local to the device, default off, on the Beta features page.
- `BETA_REGISTRY` row: `key: 'siri_logging_enabled'`, title "Log with Siri", blurb "Say 'Log a treat in Culprit' to log without opening the app. Works for any food, a dose, a vomit or loose stool.", `serverCost: false`, `careSurface: true`, and the registry's required `owner`, `addedDate` and `reviewBy`. The blurb names a phrase because on the rail nothing else teaches one until PR-04.
- The app writes `gate.live = eligible && optedIn` into the Siri index. Swift checks the index, then the gate, before anything else (F2, then F1).
- **What the toggle cannot do:** hide the phrases. They are compiled into the binary and listed by iOS for every user of that binary. Only a build without them removes them (§7.1).

### 7.1 The build switch (D6 (a), one build per cut)

- **Two builds already exist and nothing is added.** The PM's TestFlight build is `--profile testflight`. The App Store binary is `--profile production`, cut only for a release.
- The switch is one environment variable, `CULPRIT_SIRI_INTENTS=1`, set in the `testflight` profile's `env` and nowhere else (EAS merges `env` key by key, so `testflight` adds it to what it inherits from `production`). There is no `testflight-siri` profile.
- A dynamic config (`app.config.ts`, reading `app.json`) adds the `expo-app-intents` plugin **and** the `app-intents/` watched directory together when the variable is set, and neither when it is not. Dropping only the plugin would still compile the phrases in.
- The JS side (the index publisher, ingest of the new kinds, the beta card) ships in every build and is inert without the intents (§6.2).
- **The flip is the PM's ruling:** `production` sets the variable too, and the phrases reach App Review and every owner. A guard test fails if `production` sets `CULPRIT_SIRI_INTENTS` without a dated ruling line in this section. (Flipped: not yet.) The release's artifact check confirms the App Store binary carries no intent metadata until then.
- Kill: `enabled: false` with an empty allowlist. On the next foreground every phone publishes `live: false` with empty lists.

## 8. In-app surfaces

### 8.1 The Siri card

When the device is in hand, Siri shows a small card under its answer (a SwiftUI snippet). It is the only on-screen surface the intent owns: the event glyph, what was logged, the pet, the time, and **Undo**. System light or dark; Culprit's event ink for the glyph (an SF Symbol tinted from the category ink, both appearances); a long food name truncates on one line; Undo is a full-width 44pt target. No Signal, no advice, no brand flourish. The Designer reads it on the device pass.

### 8.2 Beta features card

One card on the existing shelf (§7). Below the switch, a line that opens the how-to (§8.3) once PR-04 lands.

### 8.3 Say it to Siri (PR-04)

A page under Settings, reached from the beta card and from Settings → Logging:

- The phrases, written with the owner's own foods, from the same index. The named phrase leads, because an unnamed treat in a home with several pets takes two questions.
- One line on mixed bowls (D8 (a)): "A bowl with two foods is logged in the app."
- The Action Button: one sentence and a link to iPhone Settings, if the device pass ran it.
- A plain note: "Siri hears your pets' names, your foods and, for a dose, the medicine's name."
- "We haven't tested this on a HomePod or with an NFC tag yet." No NFC steps until someone has run them.

### 8.4 A one-time tip

After the owner's third food logged by hand in the app, the completion beat carries one quiet line naming that food: "Next time, say 'Log Greenie in Culprit'." Shown once per phone, only while the toggle is live. It is the completion surface's own line (C-17), never a modal, a badge or a push.

### 8.5 What the record shows afterwards

- A voice log is an ordinary row in Today and History. Undo, edit and delete work as for any row. Nothing prompts about it (S-5 (a)).
- A voice log made on one device reaches the others only after the app is opened on the device that heard it, because the write is the inbox on that device.
- **Provenance in the UI is a team call, provisional:** the event detail's meta line reads "Logged with Siri"; the row itself carries no mark.

## 9. Measurement

- Count: meals and events with `logged_via = 'intent'`, by kind and by food type, per week, read-only aggregates. No new analytics pipeline.
- **Kill criterion: open (S-6).** v1.1's two tests cannot stop the project: "voice is 25% of treats" is three or four logs in four weeks, fewer than the device pass writes on its first day; and "treat days rise above 41 of 142" comes out true about half the time even if nothing changes.
- **The team's proposal, not yet ruled:** look at the third and fourth weeks after the device pass. Keep going if the PM logged by voice on at least 7 of those 14 days and voice made at least one in five of the logs it could have made (single-food meals, doses, vomits, loose stools). Otherwise stop and spend on a Watch app. This asks whether the owner kept using it once the novelty wore off. Whether voice caused logs that would not otherwise exist cannot be measured in one household, and this spec does not claim it.

## 10. Rows (the project's run order)

| Row | Issue | What it delivers | Gates |
|---|---|---|---|
| PR-01 | [CUL-3129](https://linear.app/projectnyx/issue/CUL-3129) | Spike: S1 alone in Swift, the index file and a `treat` inbox record, **with the build switch of §7.1**, built on EAS beside `expo-widgets`; answers G1 to G14 | `Gate: device`, `Gate: privacy` |
| PR-02 | [CUL-3130](https://linear.app/projectnyx/issue/CUL-3130) | The spec (v1.0). Done | — |
| PR-03a | [CUL-3134](https://linear.app/projectnyx/issue/CUL-3134) | `siri_logging_enabled` seed migration | Migration pre-flight; the PM's `apply` |
| PR-03 | [CUL-3132](https://linear.app/projectnyx/issue/CUL-3132) | The parent of PR-03c to PR-03g; holds no work and no PR names it | — |
| ~~PR-03b~~ | [CUL-3136](https://linear.app/projectnyx/issue/CUL-3136) | Folded into PR-01 (S-7): it switched a plugin that does not exist until the spike installs it | — |
| PR-03c | [CUL-3137](https://linear.app/projectnyx/issue/CUL-3137) | The `symptom`, `dose` and `undo` kinds and their ingest (§6.3, §4.3) | `adversarial-reviewer`, `rls-privacy-reviewer` |
| PR-03d | [CUL-3138](https://linear.app/projectnyx/issue/CUL-3138) | The Siri index publisher with its choice lists and copy, the sign-out clear, the toggle and the beta card (§6.2, §7, §4's constant) | `rls-privacy-reviewer`, `nyx-voice` |
| PR-03e | [CUL-3139](https://linear.app/projectnyx/issue/CUL-3139) | Food in Swift: S1, S2, S6, the three entities, the questions and answers, the card without Undo, the field and literal guard (§2, §3.1, §3.2, §3.4, §8.1) | `Gate: device` |
| PR-03f | [CUL-3217](https://linear.app/projectnyx/issue/CUL-3217) | Dose and symptoms in Swift: S3, S4, S5 (§3.3, §4) | `Gate: device`, `adversarial-reviewer`, `clinical-guardrails` |
| PR-03g | [CUL-3218](https://linear.app/projectnyx/issue/CUL-3218) | Undo: the card's button and the `undo` record from Swift (§4.3) | `Gate: device`, `rls-privacy-reviewer` |
| PR-04 | [CUL-3133](https://linear.app/projectnyx/issue/CUL-3133) | Say it to Siri page, the one-time tip, the "Logged with Siri" meta line, the measurement read | `Gate: design` |

**Forecast: 9 rows** (PM, 2026-12-16, S-7; was 8). PR-03a, PR-03c and PR-03d run beside the spike. PR-03e waits for the spike, PR-03c and PR-03d; PR-03f and PR-03g follow PR-03e and can run side by side. All three Swift rows can ride one TestFlight cut. Food lands first on purpose: every hard finding of the review sat in doses, symptoms or the usual meal.

## 11. Spike gates (only a phone answers these)

| # | Question | If no |
|---|---|---|
| G1 | Does a background launch write the App Group inbox and read the index while the phone is locked? | The file attribute; else D4 collapses to an unlock |
| G2 | Does `expo-app-intents` build on EAS beside `expo-widgets`, and at which version pair? | `@bacons/apple-targets`, or wait for SDK 59 |
| G3 | Does a parameterized phrase ("Log Greenie in Culprit") resolve for a name learned after install? | Drop to "Log a treat" plus the question |
| G4a | Do the follow-up questions work from AirPods, phone locked in a pocket? | AirPods get the named phrases only |
| G4b | HomePod | **Untested: no hardware.** Claimed nowhere |
| G5 | Can the app refresh the shortcut parameters through `expo-app-intents`? | Answered from the package source in PR-01, before a phone |
| G6 | What does undo do after the card is dismissed, and is there any undo by voice? | Undo lives on the card and in the app only (the expected answer) |
| G7a | Does the Action Button run the intent without unlocking? (Only if the PM's iPhone has one.) | The how-to says what is true |
| G7b | NFC automation | **Untested: no hardware.** Not in the how-to |
| G8 | Does Siri match a long product name through its shorter spoken forms? Tested against the PM's real library. | A "what you call it" field on foods, as a later schema row |
| G9 | Does the spike's record ingest, sync and land in Postgres with `logged_via = 'intent'`? The first end-to-end run of the inbox from outside the app. | Stop: the rail has no write path |
| G10 | On a cold, locked launch, does the app's JavaScript start, and how long from phrase to answer? | Record it; if ingest runs during the intent, "undo before ingest" is the rare case |
| G11 | Does the build hold with the intents marked iOS 26 and the app's lower floor? | Raise the floor, or wait |
| G12 | After sign-out, do any names survive in Shortcuts, Spotlight or Siri Suggestions? Does a dose ever show a drug name on the Lock Screen unasked? | Delete donations; a dose stops donating its course |
| G13 | Does "Log Greenie for Biscuit in Culprit" stay off S2 with the negative phrases set? | S2 keeps only its two exact phrases |
| G14 | Do the shortcuts exist and write on the iPad (the app runs there in iPhone compatibility mode)? | The how-to says "iPhone only" |

## 12. Correction to the widget spec (approved 2026-12-11, written)

To `docs/nyx-widget-requirements.md` V2-1, §4 "W4 App Intents" and the out-of-scope row:

> The W4 intents are widget-internal: `expo-widgets` registers them with `isDiscoverable = false`, so Siri, Shortcuts and the Action Button cannot see them. The Siri rail is a separate set of discoverable Swift App Intents (`docs/nyx-siri-logging-requirements.md`). What carries over is the App Group inbox, the record shapes and the resolution rules.

## 13. Acceptance criteria

1. Each of S1 to S6 writes exactly the record in §2 and §6.3, with `logged_via = 'intent'`, the right pet, lower-case ids and `occurredAt` in UTC. (Jest on the fixtures; the device pass.)
2. Every case in §3 resolves as written: no question when one answer exists; a closed question for each thing unknown; a spoken failure when none does. (Jest on the publisher's choice lists over pets 1 and 3, library empty, one and many, courses none, one and many; the device pass for the turn-taking.)
3. No intent can write an unnamed food, a guessed meal food, half of a mixed bowl, an intake rating, or a dose without a course of that pet.
4. Every §4.2 failure is spoken in its order; nothing fails silently beyond §5 item 7's named exception; nothing partial is written, a group included. F7 is checked once, after a restart and before the first unlock.
5. Undo removes every record of the log through the shared reversal, never touches a row that is not an unchanged voice log of this account, and is a no-op when repeated.
6. With the toggle off, every phrase answers F1 and writes nothing, and the index carries no names. A `production` build carries no Siri phrases at all (§7.1; the guard and the artifact check).
7. Sign-out and account deletion clear the index and the system's shortcut list; a record from the old account never reaches the new one.
8. The Swift writer and the TS ingest agree on every kind: fixtures, field names and closed literals.
9. Every line Siri can speak, and every string in §2.1, lives in `constants/siriCopy.ts` and passes the copy guard, `nyx-voice` and `clinical-guardrails`; no answer weighs a symptom, warns, or mentions the trial.
10. The PM's device pass on a TestFlight cut covers S1 to S6 by voice on: the iPhone unlocked; the iPhone locked; AirPods with the iPhone locked in a pocket; the iPad (G14). With three pets on the PM's account, and with one pet and the empty cases (F2b, F3, F4) on a second allowlisted account. S1 with a meal food, a treat, an `other` food and one long product name from the PM's real library.
11. A food logged by voice carries the kind its food type implies, and a voice meal is unrated.
12. Repeating an inbox pass (a crash between the insert and the file delete) writes nothing twice, for every kind.
