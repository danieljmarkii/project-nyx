# Culprit Siri Logging — Requirements

**Version:** 1.1 — **BUILD-READY for PR-01 and PR-03a to PR-03e** (v1.1, 2026-12-11: PR-03 split into four rows on the PM's ruling). Every decision ruled by the PM on 2026-12-11 ([CUL-3130](https://linear.app/projectnyx/issue/CUL-3130)). PR-04's in-app surfaces (§8.2 to §8.5) need a build-ready mock round first (its `Gate: design`); round 1 is exploratory | **Last Updated:** 2026-12-11 | **Project:** Siri logging: hands-free food, doses and symptoms (P-CUL-47)

**Read with:** `docs/research/2026-12-siri-voice-logging.md` (the brief: platform, market, our record; frozen) · `docs/nyx-widget-requirements.md` (the App Group inbox, D2's no-garbage rule, V2-1) · `docs/nyx-beta-features-requirements.md` (the toggle: two gates, D5) · `docs/nyx-diet-trial-requirements.md` (a food's protein) · `docs/nyx-mixed-meals-requirements.md` (mixed bowls) · `docs/nyx-incident-screen-requirements.md` (what follows a vomit or stool log) · mock: `docs/culprit-siri-logging-mockups.html` (round 1, https://claude.ai/artifact/KStPHiUviAye1kED1fybzn)

---

## TL;DR — plain English

An owner says "Log a Greenie in Culprit" or "Log salmon kibble in Culprit," Siri answers "Logged a Greenie for Biscuit at 7:12 pm," and the food is on the record without the app ever opening. Any food in the owner's library works by name: meals, treats and everything else. The same works for a dose, a vomit and loose stool, and "Log Biscuit's dinner" logs the usual dinner. It runs from Siri, the Action Button or an NFC sticker. Siri never comments on what was logged; it confirms the write and stops. When Siri cannot tell which food, which pet or which medicine, it asks once from a short list, and it never guesses.

It ships behind an experimental toggle on the Beta features page, on for the PM's account first. Nothing changes in the database. Every call is ruled (§0.1). The phrases go into the App Store 1.2.0 binary only if the rail has passed its device check by the cut; otherwise a build switch leaves them out (D6), because iOS shows an app's Siri phrases to every user whatever a toggle says.

---

## 0. Decision record

### 0.1 Ruled

| Ruling | Date · source | What it means here |
|---|---|---|
| **D1** Build a fixed-phrase Siri rail, spike first | 2026-12-11 PM (the project ask) | This spec. Free speech is parked ([CUL-3131](https://linear.app/projectnyx/issue/CUL-3131)). |
| **Sequencing** Spec now, ready to run; may run before the 1.2.0 submission (not decided) | 2026-12-11 PM, on CUL-3130 | The project's "not before 1.2.0" line is lifted. D6 decides what the submission binary carries. |
| **Toggle** Behind an experimental per-account feature toggle | 2026-12-11 PM | §7. The existing Beta features program: server allowlist plus local opt-in. |
| **Every food type** Siri logs any food in the owner's library by name: `meal`, `treat` and `other`, not only treats | 2026-12-11 PM | §2 S1, §3.2. D2 now governs every food; a mixed bowl is D8; spoken names are spike gate G8. |
| **D2 = (a)** A food log names a food from the library; "Log a treat" asks from the three newest treats; "Log a meal" uses the slot's usual food, else asks; never an unnamed food | 2026-12-11 PM | §3.2, §3.4. |
| **D3 = (a)** Six shortcuts: any food, food for everyone, dose, vomit, loose stool, the usual meal | 2026-12-11 PM | §2. Four of Apple's ten stay free. |
| **D4 = (a)** Writes and their one question run on a locked phone, medicine names included; nothing reads history back | 2026-12-11 PM | §6.1 (`alwaysAllowed` on every intent), §8.3's note. The privacy reviewer still runs on the spike. |
| **D6 = (a)** Ready or out: the phrases join the 1.2.0 submission binary only if the rail has passed its device check by the cut; otherwise a build switch omits them | 2026-12-11 PM | §7.1. |
| **D7 = (a)** Ask once, "All of them" first for a food; plus a "for everyone" phrase | 2026-12-11 PM | §3.1. |
| **D8 = (a)** One food per voice log; a mixed bowl is logged in the app | 2026-12-11 PM | §3.2, §3.4, §8.3. |
| **§12** The widget spec correction wording | 2026-12-11 PM | Written into `docs/nyx-widget-requirements.md` v2.1 and as §V in `docs/logging-capture-discovery.md`. |
| **Multi-pet** Treats are sometimes for one dog, sometimes for all | 2026-12-11 PM | §3.1. Both shapes are needed; D7 picks how. |
| **Doses** "Log a dose" logs the only running course; with several, Siri asks which, by drug name | 2026-12-11 PM | §3.3. Replaces the brief's dose-by-slot shape (medications store no structured dose times, only free-text `schedule_notes`) and its "no drug name through Siri" line. |
| **Widget precedent** Capture belongs where the trigger names the event | 2026-08 PM, widget V2-1 | Voice names the event, so voice may write. |

### 0.2 The briefs the PM ruled from (kept for the record; each ruled (a))

**D2. How Siri names a food** (clinical and taste, kept). Widened by the every-food ruling.
*Deciding:* what a voice food log records when the owner names no food.
*Options:* **(a) The phrase names a food from the owner's library; "Log a treat" asks once from the three newest treats; "Log a meal" logs the time slot's usual food, else asks from the three newest meal foods; never an unnamed food (recommended:** the diet trial needs the protein, and one closed question is confirmation over entry**)**; (b) log the most frequent food of that type and say its name; (c) record an unnamed food and ask in the app later.
*Consequence:* (b) guesses a protein mid-trial, the wrong way to err. (c) adds unknown exposure the trial engine must carry. Mock: D2 band.

**D3. The first phrase set** (scope, kept).
*Deciding:* which events get voice in this project, out of Apple's ten App Shortcuts.
*Options:* **(a) Any food by name, food for everyone, dose, vomit, loose stool, the usual meal: six shortcuts (recommended:** the hands-busy events, four slots left for later**)**; (b) food only, the cleanest measurement; (c) every event type in the picker.
*Consequence:* (a) is §2 as written. (b) cuts PR-03 to one intent family. (c) hits the cap and dilutes discovery.

**D4. Logging from a locked phone** (privacy, kept). Restated from the brief, because the dose ruling means a question can speak drug names.
*Deciding:* what Siri may do before Face ID.
*Options:* **(a) Writes and their one question run locked; nothing reads history back (recommended:** the hands-busy moment is the point; a pet's drug name tells a stranger little; a stray log is tagged and undoable**)**; (b) treat, vomit, stool and meal run locked, but a dose asks to unlock before it speaks a drug name; (c) every voice log asks to unlock.
*Consequence:* (a) means anyone holding the phone, or near a HomePod, can add a log and hear the pet's treat and medicine names. (b) costs the dose its hands-free path whenever two courses run. The `rls-privacy-reviewer` runs on the spike either way. Mock: D4 band.

**D6. What the 1.2.0 submission binary carries** (App Store and scope, kept). New in this spec.
*Deciding:* whether Siri phrases are compiled into the binary Apple reviews. iOS lists an app's App Shortcuts in Spotlight, the Shortcuts app and the Action Button picker for every user, at install, and no runtime flag hides them (the same constraint as the widget, beta D5). The `testflight` build profile extends `production`, so the PM's TestFlight build is the submission build.
*Options:* **(a) Ready or out: the phrases join the submission binary only if the rail has passed its device check by the cut; otherwise the cut omits them through a build switch (recommended:** a reviewer or a new owner never meets a phrase that answers "not available"**)**; (b) always compile in, gated at runtime: everyone outside the cohort hears "Logging with Siri isn't available in Culprit yet"; (c) keep the rail off `main` until 1.2.0 ships.
*Consequence:* (a) needs a second TestFlight build per cut while the rail is in beta (the PM dogfoods one, submits the other). (b) is one build, but App Review meets dead phrases, a Guideline 2.1 risk. (c) delays the PM's own dogfooding past the submission.

**D7. Which pet, in a household with several** (taste and clinical, kept). New in this spec.
*Deciding:* how a treat, vomit or stool picks its pet when the phrase names none.
*Options:* **(a) Ask once, "For which pet?", with "All of them" first for a treat; plus a "for everyone" phrase that skips the question (recommended:** the PM gives treats both ways, so any default is wrong part of the time, and a wrong pet poisons the trial record silently**)**; (b) default to the pets who got that treat last time, say their names, and rely on undo; (c) make the pet the phrase's parameter ("Log a treat for Biscuit") and ask which treat.
*Consequence:* (a) adds one spoken question to every multi-pet log, the minimum that is honest (Principle 1 holds: the question is a closed list, never entry). (b) is fastest but wrong whenever the pattern changes. (c) moves the question to the treat, so D2's named-treat phrase is lost. A one-pet household never hears a pet question under any option. Mock: D7 band.

**D8. A mixed bowl by voice** (scope and data, kept). New with the every-food ruling. **Ruled (a), PM 2026-12-11.**
*Deciding:* what happens when the bowl holds two foods (kibble plus a topper), since a phrase can name only one.
*Options:* **(a) One food per voice log; a mixed bowl is logged in the app, and the how-to says so (recommended:** two voice logs would write two meals where the app writes one mixed bowl, which bends intake and the trial's view of the bowl**)**; (b) the slot phrase ("Log Biscuit's dinner") logs the slot's usual bowl, mix included, which needs the learned-slot resolver to learn mixes; (c) a second voice food within a few minutes joins the first as one mixed bowl.
*Consequence:* (a) leaves owners who mix every meal with the app for meals, and voice for treats and single foods. (b) adds a resolver change to PR-03, about one row. (c) is merge logic at ingest, and a mistimed second log silently changes a bowl.

### 0.3 Team calls (logged; the PM can reverse any)

| Call | Lens | Option not taken |
|---|---|---|
| Siri says nothing about a diet trial. A treat off the trial diet is logged and confirmed like any other; the app's own off-diet mark shows on the next open. | Dr. Chen, Data | Saying "That isn't on Biscuit's trial diet." It is a clinical statement spoken into a room, it needs a read of the trial at the moment of the log, and it cannot be undone once heard. |
| The Swift intent writes the inbox only. No direct REST write. | Engineer | The widget's second, best-effort PostgREST leg. It would put the owner's session token in Swift's reach for no gain: the log is on the phone either way and syncs on the next open. |
| A voice vomit or stool carries no photo and starts no AI read. The incident screen's photo prompt appears on the next open. | Dr. Chen | Opening the camera from Siri. It needs an unlocked phone and breaks the hands-busy point. |
| The time Siri speaks is the log's time, in the phone's time zone; the record stores UTC. | Engineer | Omitting the time. Hearing it is how an owner catches a log that went to the wrong moment. |
| Free, for every account the toggle reaches (Pets > $). | Designer | — |
| A food logged by voice takes its kind from the food itself: a `treat` food writes a treat, a `meal` or `other` food writes a meal. The owner never says which. | Data | A separate phrase per food type, which spends shortcuts and makes the owner classify at the moment of the event. |

---

## 1. What this is

The brief is the evidence: the platform in December 2026, the market and 3,161 reviews, our own record (55 treats in 120 days, on 41 of 142 pet-days; zero writes outside the app, ever). This spec is the build contract. It names each phrase, what it writes, what Siri says for success and for every failure, how undo works, how the toggle gates it, and what the app shows afterwards.

**Not this project:** a mixed bowl in one phrase (D8 (a)); free speech ("Biscuit just threw up after dinner"); reading anything back over Siri ("When did Biscuit last eat?"); a Watch app; a Control Center control; Android.

## 2. The phrase set

Apple's limits: at most 10 App Shortcuts; every phrase names the app; at most one parameter per phrase, from a closed list. Each shortcut may carry several phrases. The parameter's values come from the Siri index (§6.2).

| # | Shortcut | Phrases (draft; `nyx-voice` pass at build) | Parameter | Writes |
|---|---|---|---|---|
| S1 | Log a food | "Log `${food}` in Culprit" · "Log a `${food}` in Culprit" · "Log a treat in Culprit" · "Culprit treat" | `food` (the owner's library: meals, treats, other) | One meal row per chosen pet, its kind from the food |
| S2 | Log a food for everyone | "Log `${food}` for everyone in Culprit" · "Treat everyone in Culprit" | `food` | One meal row for every active pet |
| S3 | Log a dose | "Log a dose in Culprit" · "Log `${pet}`'s dose in Culprit" · "Culprit dose" | `pet` | One `medication` event with its administration, `given` |
| S4 | Log a vomit | "Log a vomit in Culprit" · "Log a vomit for `${pet}` in Culprit" · "`${pet}` threw up, log it in Culprit" | `pet` | One `vomit` event |
| S5 | Log loose stool | "Log loose stool in Culprit" · "Log diarrhea in Culprit" · "Log diarrhea for `${pet}` in Culprit" | `pet` | One `diarrhea` event (owner label "Loose stool") |
| S6 | Log the usual meal | "Log a meal in Culprit" · "Log `${pet}`'s breakfast in Culprit" (also lunch, dinner) | `pet` | One meal row, food resolved from the slot, unrated |

Four shortcuts stay free for later rows (cough, a check-in, a Watch path, a Control).

S1 is the workhorse: "Log salmon kibble in Culprit", "Log a Greenie in Culprit" and "Log pumpkin in Culprit" are the same shortcut with different foods. "Log a treat in Culprit" is S1 with no food named, and asks from treats only (§3.2). S6 exists for the owner who says "dinner" rather than the food's name.

**Never:** a phrase that records free text; a phrase that reads history; a phrase whose answer comments on the pet's health.

## 3. Resolution: what Siri asks, and when

One rule governs all of it: **resolve silently when exactly one answer exists; ask once from a closed list when more than one does; fail out loud when none does.** Siri never asks twice in one log, so a question folds pet and item together where it can.

### 3.1 The pet

- One active pet: never asked.
- A phrase that names the pet: never asked.
- Several pets, no pet named:
  - **A food (S1), D7 (a):** "For which pet? All of them, Biscuit, Juno or Pepper." "All of them" writes one record per active pet.
  - **A food for everyone (S2):** never asked.
  - **Vomit, stool (S4, S5):** "For which pet? Biscuit, Juno or Pepper." No "all of them": one vomit belongs to one pet.
  - **Dose (S3):** folded into the course question (§3.3).
  - **Meal (S6):** "For which pet?" only when more than one pet has a learned slot at this time (§3.4).
- The pet is the record's own, never the app's active pet (C-9). Archived pets are never offered.

### 3.2 The food (D2 (a), every food type)

- The list is the owner's food library, every `food_type` (`meal`, `treat`, `other`, and foods with none), newest use first. Siri's phrase index carries the most recently used foods (§6.2; the count is spike gate G3); any other food in the library still matches by name.
- The record's kind comes from the food: `treat` writes a treat; `meal`, `other` and untyped write a meal. Ingest already takes the kind from the food row.
- Named in the phrase and found: no food question.
- "Log a treat" with no name: "Which treat? Greenie, chicken jerky or peanut butter." The three newest treats.
- A spoken name not in the library: Siri's own "I didn't find that", then "Which one?" with the three newest foods. Never a new food created by voice.
- A food name Siri can't match because it is a long product name ("Hydrolyzed Protein HA Chicken Flavor") is spike gate G8. Each food carries its full name plus shorter spoken forms (the name without the brand, the first two words) as synonyms. If that fails on a device, a "what you call it" field is a later schema row, not this project.
- One food per log. A mixed bowl is logged in the app (D8 (a)).
- No foods yet: fail (§4.2, F3).

### 3.3 The dose (PM ruling)

- Candidates: every running course across the household's active pets (a regimen with no end date reached), library-item and free-text regimens alike.
- Exactly one candidate (or one for the named pet): log it, no question.
- Several: "Which one? Biscuit's Apoquel or Juno's Galliprant." With a pet named in the phrase, only that pet's courses, and the pet's name drops from the choices.
- None: fail (§4.2, F4).
- The record carries the course's `medication_id`, its item if it has one, the regimen's dose amount as in-app one-tap does, and adherence `given`: saying "log a dose" is the owner's affirmative, the same as the one-tap. It never defaults a missing value to `given` anywhere else.
- A second dose of the same course minutes later is not judged by Siri. Ingest runs the same double-dose settle as the app, and the app shows its own prompt on the next open.

### 3.4 The meal (S6)

- The slot is the learned slot (W4 resolution: recurring times over 14 days) nearest the time of the log, or the one the phrase names ("breakfast").
- The food is that slot's named usual food; during an active diet trial, the trial food. This is the widget's D2 rule unchanged: only a named food is logged.
- No learned slot, or a slot without a stable usual food: Siri asks "Which food?" from the three newest meal foods (D2 (a)). Only an empty library fails (§4.2, F3). Never a guessed food.
- A slot whose usual bowl is a mix has no single usual food (D8 (a)), so Siri asks.
- Intake is never recorded. The meal is unrated, and the app's completion card picks it up on the next open. **A voice meal never says "ate it all".**

## 4. What Siri says

All answers are draft copy for the `nyx-voice` pass. Rules: no exclamation marks; the pet by name; past tense for a write; the time in the phone's zone; **an answer confirms the write and says nothing else** (`clinical-guardrails`). Every answer must stand alone when heard through AirPods or a HomePod, with no screen.

### 4.1 Success

| Case | Siri says | Screen card (§8.1) |
|---|---|---|
| Treat, one pet | "Logged a Greenie for Biscuit at 7:12 pm." | Greenie · Biscuit · 7:12 pm · Undo |
| A meal food by name | "Logged salmon kibble for Biscuit at 7:05 am." | Salmon kibble · Biscuit · 7:05 am · Undo |
| Treat, all of them | "Logged a Greenie for Biscuit, Juno and Pepper at 7:12 pm." | Greenie · 3 pets · 7:12 pm · Undo |
| Dose | "Logged Biscuit's Apoquel at 7:15 am." | Apoquel · Biscuit · 7:15 am · Undo |
| Vomit | "Logged a vomit for Biscuit at 3:40 pm. You can add a photo in Culprit." | Vomit · Biscuit · 3:40 pm · Undo |
| Loose stool | "Logged loose stool for Biscuit at 3:40 pm. You can add a photo in Culprit." | Loose stool · Biscuit · 3:40 pm · Undo |
| Meal | "Logged Biscuit's dinner, salmon kibble, at 6:02 pm." | Dinner · salmon kibble · Biscuit · 6:02 pm · Undo |

The vomit and stool line's second sentence is an invitation to add evidence, not a read. It never says "it's probably fine", "keep an eye on it" or anything that weighs the event.

### 4.2 Failures (never silent)

| # | When | Siri says |
|---|---|---|
| F1 | Toggle off for this account or this phone, in a build that carries the phrases | "Logging with Siri isn't on in Culprit. You can turn it on in Settings, under Beta features." (Not eligible: "Logging with Siri isn't available in Culprit yet.") Under D6 (a), a binary that carries the phrases is one where the rail is ready, so this is heard by the cohort's phones and by owners before a GA flip, never by App Review meeting a half-built rail. |
| F2 | Signed out, or no Siri index yet | "Open Culprit and sign in first. Then you can log by voice." |
| F2b | Signed in, no pets | "Add a pet in Culprit first." |
| F3 | No foods in the library (or no treats, for "Log a treat") | "You haven't logged a treat in Culprit yet. Log one in the app, and next time you can say its name." ("…logged any food…" when the library is empty.) |
| F4 | No running course (or none for the named pet) | "Biscuit has no medicine running in Culprit. You can add one in the app." (Household-wide: "No medicine is running in Culprit.") |
| F5 | Retired in v0.2 | A slot without a usual food now asks "Which food?" (§3.4). |
| F6 | The inbox write failed | "That didn't save. Try again, or log it in Culprit." |
| F7 | Phone locked and file protection bars the write (§6.4, only if G1 fails) | "Unlock your iPhone to log this." Then it continues after Face ID. |
| F8 | The owner cancels or doesn't answer the question | Siri's own cancel. Nothing is written. |

A failure never writes a partial record.

### 4.3 Undo

- The success card carries **Undo**; saying "Undo" right after works where iOS 27's `UndoableIntent` supports it (spike gate G6).
- Undo before ingest deletes the record's inbox file. Undo after ingest writes an `undo` inbox record naming the target ids; ingest applies it as a soft delete (`deleted_at`, never `DELETE`).
- A treat for all of them undoes as one: every record shares a `groupId`.
- Siri confirms: "Removed the Greenie for Biscuit." After the moment passes, the log is undone in the app like any other.

## 5. Safety and clinical invariants

1. **n=1 never reassures.** No Siri answer weighs a symptom. A vomit by voice is a timestamp; the per-incident read needs a photo, added in the app under the usual consent rules.
2. **Intake is not preference.** A voice meal is unrated; nothing in this rail writes an intake rating.
3. **No-garbage rule.** Every food log names a food from the owner's library; every dose names a course. There is no unnamed form of any intent.
4. **Honest provenance.** Every record carries `logged_via = 'intent'`. Nothing in the vet report or the engines changes to read it.
5. **No reads.** No phrase answers a question about the record. The only data Siri speaks is the closed list it must offer to resolve a log: pet names, treat names, and for a dose, drug names (the PM's ruling; D4 decides whether that needs an unlock).
6. **Soft deletes only.** Undo after ingest is `deleted_at`.
7. **Never silent.** A write either succeeds out loud or fails out loud (F1 to F8).

## 6. Architecture

### 6.1 The intents

- Swift App Intents in the main app target, through Expo's `expo-app-intents` config plugin (no ejection; Swift files under `app-intents/`). Pinned version; the spike proves it builds on EAS beside `expo-widgets`.
- `supportedModes`: background. React Native is not running on a background launch, and SDK 58's `expo-app-intents` cannot run a JS task, so **Swift does the whole write**: read the Siri index, resolve, write the inbox record, answer.
- `isDiscoverable = true`, unlike the widget's intents.
- `authenticationPolicy`: `alwaysAllowed` on every intent (D4 (a)). G1 decides whether the files allow it (§6.4).
- Parameters are `AppEntity` types (`PetEntity`, `TreatEntity`, `CourseEntity`) whose queries read the Siri index. A `CourseEntity`'s display name is "Biscuit's Apoquel".
- The app calls `updateAppShortcutParameters()` after each index publish, so Siri learns new treat and pet names (whether `expo-app-intents` exposes this is spike gate G5).

### 6.2 The Siri index (new App Group file)

The app publishes `siri-index.json` into the App Group, the same way the widget publishes its snapshot. Swift reads it; Swift never opens the app's SQLite.

```
schemaVersion, publishedAt, userId,
gate: { live: boolean },                       // eligible && opted in on this phone (§7)
pets:    [{ id, name }],                       // active pets only
foods:   [{ foodItemId, name, spokenNames[], foodType, lastUsedAt }],  // up to 100, newest use first; the newest feed phrases (G3)
courses: [{ medicationId, medicationItemId|null, petId, drugName, doseAmount|null, doseUnit|null }],
mealSlots: [{ petId, label, startMinute, endMinute, foodItemId, foodName }]   // only slots with a named food
```

- Published on app foreground, after any write that changes a list (a new food, a course started or ended, a pet added or archived), and when the toggle changes.
- **Cleared on sign-out**, before the local wipe, with the inbox claim rules CUL-1968 fixed. A record written under an index whose `userId` no longer matches the session is deferred, then aged out, never applied to another account.
- Not gated on the widget. The widget's publish has its own gate; the two files are independent.
- Food names, pet names and drug names now sit in the App Group container. The widget already stores per-pet data there; [CUL-593](https://linear.app/projectnyx/issue/CUL-593) (App Group posture) gains this file, and the privacy reviewer reads it on the spike.

### 6.3 Inbox records

The inbox (`lib/captureRecord.ts`) gains kinds; adding a kind is not a schema-version bump (an older app defers an unknown kind).

| Kind | New? | Fields beyond the common ones | Applied through |
|---|---|---|---|
| `meal`, `treat` | existing | `mealId`, `foodItemId`, optional `groupId` (new, optional). Swift sets `kind` from the food's `foodType` (§3.2) | The existing meal apply; the meal row takes its type from the food |
| `symptom` | new | `eventType: 'vomit' \| 'diarrhea'` (a closed list; anything else is dropped as invalid) | The app's own event insert, so the incident screen's follow-ups behave as for an in-app log |
| `dose` | new | `administrationId`, `medicationId`, `medicationItemId \| null`, `doseAmount \| null`, `doseUnit \| null`, `adherence: 'given'` | `insertMedicationDose`, the single owner, so double-dose settle and the Signal regen fire as in the app |
| `undo` | new | `targetIds: string[]` | Delete the target files if still in the inbox; soft-delete the rows if applied |

Common fields stay as today: `schemaVersion`, `id` (the events row id, the idempotency key and the filename), `petId`, `occurredAt` (ISO UTC), `loggedVia: 'intent'`, `createdAt`. Ingest stays the trust boundary: it checks the pet, the food and the course belong to the signed-in account, as it does now.

**The Swift and TypeScript writers must agree (C-34).** CI runs on Linux and cannot compile Swift, so: (1) one fixture per kind under `lib/__fixtures__/captureRecords/`, captured from a device during the spike, that ingest's jest suite applies; (2) a guard test that reads the Swift source and fails if any field name in `captureRecord.ts` is missing from it, or a Swift field is not in the type.

### 6.4 Writing while locked

The inbox and index files must be writable and readable after the first unlock since boot (`completeUntilFirstUserAuthentication`), or locked writes fail whatever D4 says. The spike measures it (G1). If the files carry complete protection, the fix is a file attribute, and its privacy cost goes to the reviewer.

### 6.5 Schema

**None.** `logged_via = 'intent'` exists (migration 038). `vomit`, `diarrhea`, `meal` and `medication` events exist. The `groupId` lives only in the inbox record, never in a table. The flag row is a seed migration of one `app_config` row, in its own PR (§10).

## 7. The toggle

The Beta features program, unchanged (`docs/nyx-beta-features-requirements.md` §2):

- **Gate 1, eligibility:** `app_config` key `siri_logging_enabled`, `{"enabled": false, "allowlist": []}`, seeded dark; the PM's uid is added by a recorded config update.
- **Gate 2, opt-in:** local to the phone, default off, on the Beta features page. Siri is per phone, so a per-phone opt-in is the right grain (beta D4).
- `BETA_REGISTRY` row: `key: 'siri_logging_enabled'`, title "Log with Siri", blurb "Log any food, a dose, a vomit or loose stool by voice, without opening Culprit.", `serverCost: false` (nothing on the server is spent), `careSurface: true` (logging is care; free forever).
- The app writes `gate.live = eligible && optedIn` into the Siri index. Swift checks it first, before anything else, and answers F1 when it is false.
- **What the toggle cannot do:** hide the phrases. They are compiled into the binary and listed by iOS for every user. Turning it off makes the phrases answer F1; only a build without them removes them (§7.1).

### 7.1 The build switch (D6 (a))

- The `expo-app-intents` config plugin and the Swift sources under `app-intents/` are included only when the build's environment sets `CULPRIT_SIRI_INTENTS=1`. This needs a dynamic config: `app.config.ts` reads `app.json` and appends the plugin when the variable is set. Without it, the binary carries no App Intents beyond the widget's undiscoverable ones.
- A new EAS profile, `testflight-siri`, extends `testflight` and sets the variable. While the rail is in beta, each cut builds twice: `testflight-siri` for the PM's phones, `testflight` for submission.
- The JS side (the index publisher, ingest of the new kinds, the beta card) ships in every build. It is inert without the intents: no Swift writes the new kinds, and the index file is harmless. The publisher checks a build constant (`Constants.expoConfig.extra.siriIntents`) and skips publishing when the intents are absent.
- When the rail passes its device check, the PM rules the flip: `testflight` sets the variable too, and the second build stops. That is the moment the phrases reach App Review.
- A guard test fails if `production` or `testflight` sets `CULPRIT_SIRI_INTENTS` without a dated ruling line in this section. (Flipped: not yet.)
- Kill: `enabled: false` with an empty allowlist. On the next foreground every phone publishes `live: false`. A phone that never opens again keeps its last gate; accepted, the same as the widget's cache.

## 8. In-app surfaces

### 8.1 The Siri card

When the phone is in hand, Siri shows a small card under its answer (a SwiftUI snippet). It is the only on-screen surface the intent owns: the event glyph, what was logged, the pet, the time, and **Undo**. System light or dark; Culprit's event ink for the glyph; no Signal, no advice, no brand flourish. Mock: flow band.

### 8.2 Beta features card

One card on the existing shelf (§7). Below the switch, a line that opens the how-to (§8.3).

### 8.3 Say it to Siri (PR-04)

A page under Settings, reached from the beta card and from Settings → Logging:

- The phrases, written with the owner's own foods ("Log salmon kibble in Culprit", "Log a Greenie in Culprit"), from the same index.
- One line on mixed bowls (D8 (a)): "A bowl with two foods is logged in the app."
- The Action Button: one sentence and a link to iPhone Settings.
- An NFC sticker on the treat jar: three steps in the Shortcuts app, with "Ask Before Running" off.
- A plain note: "Siri hears your pets' names, your foods and, for a dose, the medicine's name." (D4 (a): the question runs on a locked phone.)

### 8.4 A one-time tip

After the owner's third food logged by hand in the app, the completion beat carries one quiet line naming that food: "Next time, say 'Log a Greenie in Culprit'." Shown once per phone, only while the toggle is live. It is the completion surface's own line (C-17), never a modal, a badge or a push.

### 8.5 What the record shows afterwards

- A voice log is an ordinary row in Today and History. Undo, edit and delete work as for any row.
- A voice vomit or stool shows the incident screen's usual photo prompt on the next open; nothing new is built for it.
- **Provenance in the UI is a team call, provisional:** the event detail's meta line reads "Logged with Siri"; the row itself carries no mark. A mark on every row tells the owner nothing they act on. Drawn side by side in the mock.

## 9. Measurement

- Count: meals and events with `logged_via = 'intent'`, by kind and by food type, per week, read-only aggregates.
- Kill criterion (project): four weeks after the rail reaches the PM's phones, `intent` writes are at least 25% of treats, or treat-days rise above the 41-of-142 baseline. Otherwise stop and spend on a Watch app.
- No new analytics pipeline, consistent with the beta program's D8.

## 10. Rows (the project's run order, revised)

| Row | Issue | What it delivers | Gates |
|---|---|---|---|
| PR-01 | [CUL-3129](https://linear.app/projectnyx/issue/CUL-3129) | Spike: S1 alone, Swift intent, the index file and a `treat` inbox record, built on EAS beside `expo-widgets`; answers G1 to G7 | `Gate: device`, `Gate: privacy` |
| PR-02 | [CUL-3130](https://linear.app/projectnyx/issue/CUL-3130) | This spec; the widget spec correction (§12); the PM's rulings | — |
| PR-03a | [CUL-3134](https://linear.app/projectnyx/issue/CUL-3134) | `siri_logging_enabled` seed migration (one `app_config` row; schema stays its own PR) | Migration pre-flight; the PM's `apply` |
| PR-03 | [CUL-3132](https://linear.app/projectnyx/issue/CUL-3132) | The parent of PR-03b to PR-03e; holds no work and no PR names it | — |
| PR-03b | [CUL-3136](https://linear.app/projectnyx/issue/CUL-3136) | The build switch and the `testflight-siri` profile, with its guard (§7.1). Lands before PR-01 merges | — |
| PR-03c | [CUL-3137](https://linear.app/projectnyx/issue/CUL-3137) | The `symptom`, `dose` and `undo` inbox kinds, `groupId`, and their ingest (§6.3) | `adversarial-reviewer`, `clinical-guardrails` |
| PR-03d | [CUL-3138](https://linear.app/projectnyx/issue/CUL-3138) | The Siri index publisher and its sign-out clear, the toggle and the beta card (§6.2, §7) | `rls-privacy-reviewer` |
| PR-03e | [CUL-3139](https://linear.app/projectnyx/issue/CUL-3139) | S1 to S6 in Swift (every food type): the entities, the questions, the answers, the snippet card, undo and the field-name guard (§2 to §5, §6.1) | `Gate: device`, `adversarial-reviewer`, `rls-privacy-reviewer`, `clinical-guardrails` |
| PR-04 | [CUL-3133](https://linear.app/projectnyx/issue/CUL-3133) | Say it to Siri page, the one-time tip, the "Logged with Siri" meta line, the measurement read | `Gate: design` |

**Forecast: 8 rows** (PM, 2026-12-11). The project said 4. The seed migration takes a row because schema never rides with UI, and PR-03 splits four ways so that each review reads its own diff. PR-03a to PR-03d can run beside the spike; PR-03e waits for all of them.

## 11. Spike gates (only a phone answers these)

| # | Question | If no |
|---|---|---|
| G1 | Does a background launch write the App Group inbox and read the index while the phone is locked? | §6.4's file attribute; else D4 collapses to (c) |
| G2 | Does `expo-app-intents` build on EAS beside `expo-widgets`, on SDK 58? | `@bacons/apple-targets`, or wait for SDK 59 |
| G3 | Does a parameterized phrase ("Log a Greenie in Culprit") resolve for a name learned after install? | Drop to "Log a treat" plus the question |
| G4 | Does the one-question follow-up work from AirPods and a HomePod? | Those surfaces get the named phrases only |
| G5 | Can the app call `updateAppShortcutParameters()` through `expo-app-intents`? | A small Swift module of our own |
| G6 | Does iOS 27's undo work by voice after an `UndoableIntent`? | Undo lives on the card and in the app only |
| G7 | Does the Action Button run the intent without unlocking? Does an NFC automation run it silently? | The how-to says what is true |
| G8 | Does Siri match a long product name ("Hydrolyzed Protein HA") through its shorter spoken forms? Tested against the PM's real library. | A "what you call it" field on foods, as a later schema row |

## 12. Correction to the widget spec (approved 2026-12-11, written)

To `docs/nyx-widget-requirements.md` V2-1, §4 "W4 App Intents" and the out-of-scope row, replacing the claim that the W4 intents are the Siri, NFC and Action Button rail:

> The W4 intents are widget-internal: `expo-widgets` registers them with `isDiscoverable = false`, so Siri, Shortcuts and the Action Button cannot see them. The Siri rail is a separate set of discoverable Swift App Intents (`docs/nyx-siri-logging-requirements.md`). What carries over is the App Group inbox, the record shapes and the resolution rules.

And a dated note at the foot of `docs/logging-capture-discovery.md` (frozen): "2026-12-11: the Tier 2 claim that Siri phrases come free from the widget's intents was wrong; see `docs/research/2026-12-siri-voice-logging.md` §0."

## 13. Acceptance criteria

1. Each of S1 to S6 writes exactly the record in §2, with `logged_via = 'intent'`, the right pet, and `occurredAt` in UTC.
2. Every case in §3 resolves as written: no question when one answer exists; one closed question when several do; a spoken failure when none does.
3. No intent can write an unnamed food, a guessed meal food, a mixed bowl, an intake rating, or a dose without a course.
4. Every §4.2 failure is spoken; nothing fails silently; nothing partial is written.
5. Undo removes every record of the log, before and after ingest, by soft delete.
6. With the toggle off, every phrase answers F1 and writes nothing. A `testflight` or `production` build without the switch carries no Siri phrases at all (§7.1).
7. Sign-out clears the index; a record from the old account never reaches the new one.
8. The Swift writer and the TS ingest agree on every kind (fixtures plus the field guard).
9. Every answer passes `nyx-voice` and `clinical-guardrails`; no answer weighs a symptom or mentions the trial.
10. The PM's device pass on a TestFlight cut covers S1 to S6 by voice, locked and unlocked, with one pet and with three, and S1 with a meal food, a treat and an `other` food from the PM's real library.
11. A food logged by voice carries the kind its food type implies, and a meal food gets the app's usual intake question on the next open.
