# Siri logging: from a rival gap to a buildable feature shape

**Date:** 2026-12-11 · **Issue:** [CUL-3115](https://linear.app/projectnyx/issue/CUL-3115) · **Trigger:** the December competitive pass ([CUL-3105](https://linear.app/projectnyx/issue/CUL-3105), PR #1727) lists "Siri or Watch logging" among the table stakes small rivals ship.
**Method:** two isolated research lanes (Apple platform; market and owner demand, 3,161 store reviews mined with `scripts/competitive/`), a read of our own code and specs, and a read-only aggregate pull of the production record. No app installed, no device test, no rival used hands-on.
**Tags:** `[E]` read in a primary source or measured; `[S]` secondary or press; `[I]` inference.
*Carries evidence and decision briefs, not rulings (the CUL-1765 precedent for this folder). Frozen once merged.*

---

## 0. One screen

1. **The plan we were relying on does not exist.** July's capture discovery said Siri phrases, NFC, Back Tap and the Action Button come "for free" once the widget's intents exist. They do not: our `LogMeal` / `LogTreat` / `TopUpBowl` are JavaScript functions run inside `expo-widgets`' generic widget intent, which is hard-coded `isDiscoverable = false` (`node_modules/expo-widgets/ios/Widgets/AppIntent.swift:7,29,107`). Siri cannot see them. `docs/nyx-widget-requirements.md` V2-1 and §4 restate the wrong claim. `[E]`
2. **It is buildable now, without ejecting.** Expo's first-party `expo-app-intents` (alpha; 0.5.21 is `latest` for SDK 58) compiles Swift intents into the app target through a config plugin. The write can reuse the App Group capture inbox the widget already built. Forecast: **3 rows** after a ruling. `[E]`
3. **Fixed phrases now; free speech later.** Today's App Store Siri runs App Shortcuts: up to 10, the app name in the phrase, one closed-list parameter. Free speech ("Biscuit just threw up after dinner") needs iOS 27.3's Siri AI tool intents, which only work in Xcode and internal TestFlight builds until a rollout reported for spring. Adding a tool intent **switches off** an app's App Shortcuts in Siri, so the two cannot be mixed early. `[E]`
4. **Demand is real, small, and not who we guessed.** Voice is mentioned in 1.5% of baby-tracker reviews and 0.8% of pet-tracker reviews; Watch and widget run two to three times higher. The askers are not automation hobbyists; they are people with their hands busy, which is our treat moment exactly. `[E]`
5. **The case for us is the treat, not the feature list.** Our own record holds 55 treats against 579 meals in 120 days, on 41 of 142 pet-days. Treats are the top diet-trial contaminant and the event the July doc said needs an ambient surface. Siri plus the Action Button plus an NFC sticker on the jar is that surface. `[E]` / `[I]`
6. **We have never measured an out-of-app surface.** Of 2,795 events and 2,244 meals since 2026-05-17, every one is `logged_via = 'app'`. The v1 capture widget wrote nothing that reached the server, so B-291's kill criterion (20% of spontaneous events) was never run. This feature needs a measurement plan from day one. `[E]`

**Recommendation:** build a free, fixed-phrase Siri rail after the 1.2.0 submission, led by the treat, gated by a one-row spike on a real phone. Do not build free-speech parsing until Siri AI leaves preview; set it as a trip-wire. Decision briefs are in §7.

---

## 1. What we already have, and what we do not

| Piece | State | Reusable for Siri? |
|---|---|---|
| App Group capture inbox (`lib/captureInbox.ts`, B-290) | Shipped. Id-keyed JSON records, ingested on foreground into SQLite and the sync queue, idempotent | **Yes.** The intent writes the same record; ingest, dedupe and sync are done |
| `logged_via` provenance (migration 038) | Shipped. `'intent'` is reserved and allowed through the inbox (`lib/loggedVia.ts`) | **Yes.** Every Siri write is countable from day one |
| Meal / treat record builders (`lib/widgetCapture.ts`, W4) | Shipped, unit tested, JS only | **The shape, not the code.** Swift must write the same JSON; a contract test keeps the two equal (C-34) |
| Treat shortlist and slot resolution (W4 resolution lib) | Shipped | **Yes,** as the data that feeds the treat list Siri offers |
| Discoverable App Intents, App Shortcuts, Siri phrases | **None** | Must be built |
| Control Center / Lock Screen control | None; `expo-widgets` has no ControlWidget | A separate later row |
| Apple Watch app | None | A separate bet (B-295) |

The PM already ruled where Siri belongs: when widget v2 retired Home Screen capture ("which meal would it even log?"), the spec kept the intents for Siri, NFC and the Action Button, "surfaces where voice or hardware makes the event unambiguous" (`docs/nyx-widget-requirements.md` V2-1). This brief builds on that ruling.

## 2. The platform, December 2026

**App Shortcuts (what ships to the App Store today).** `[E]` HIG App Shortcuts (changelog 2026-06-08); Expo SDK 58 docs.
- At most 10 per app; each phrase must contain the app name; at most one parameter per phrase, and it must be an `AppEnum` or `AppEntity` (a closed list), never free text.
- Zero setup: phrases work the moment the app is installed, and appear in Spotlight and as an Action Button choice.
- `IntentAuthenticationPolicy.alwaysAllowed` lets an intent run on a locked phone; `requiresLocalDeviceAuthentication` makes the owner unlock first.
- iOS 27 adds `UndoableIntent`, `CancellableIntent`, and `AppIntentError(description:)`. Spoken responses reach AirPods and HomePod, so the whole answer must live in the dialog text.
- Consequence: "Log a treat for Biscuit" cannot carry both a treat and a pet. One of them is the parameter; the other defaults. `[I]`

**Siri AI (iOS 27.3, beta).** `[E]` developer.apple.com "Siri AI developer preview" and "Bringing custom actions and content to Siri" (read 2026-12-11); `[S]` 9to5Mac 2026-11-03 and 2026-12-08.
- `@AppIntent(.tool)` plus `@AppEntity(.generable)` let Siri fill an intent from free speech. App skills (`SKILL.md`) guide it and are "not deterministic".
- Works only in Xcode-signed and internal TestFlight builds. External TestFlight and the App Store ignore it. The API is allowed in submissions. Rollout reported for spring 2027.
- **Adding any tool intent makes the app's App Shortcuts unavailable to Siri** (they stay in Spotlight and on the Action Button).
- No health, fitness or pet schema domain exists. Journaling is Shortcuts-only.

**Execution.** `[E]` Apple forums thread 833681; `supportedModes`; `IntentExecutionTargets`.
- Intents run in the app's process (background or foreground per `supportedModes`); iOS 27 adds an App Intents extension target. About 30 seconds to finish.
- React Native's JS is not running on a background launch. `expo-app-intents` 0.5.x queues each call in UserDefaults and hands it to JS on the next launch (at most 100, at least once). Version 0.6.0 (SDK 59) can run a JS task from the intent.
- So on SDK 58 the honest write is **Swift writing the inbox record directly** into the App Group, then speaking a factual line. The app's existing ingest does the rest. `[I]`

**Shipping it from Expo.** `expo-app-intents` (Expo blog 2026-10-19): Swift files in `app-intents/`, compiled into the main target, no ejection, no Expo Go. Alpha, with breaking changes expected. `@bacons/apple-targets` is the unofficial alternative. `[E]`

**Android.** Google's AppFunctions (the Gemini path) is an experimental preview on Android 16+. Do not plan Android voice logging now. `[E]`

**Review and privacy.** Guideline 2.5.11 asks intents to do what users expect, by the most direct route. Siri AI requests run on device or Private Cloud Compute. Apple may use anonymised phrase text. Any intent that reads history back needs `requiresAuthentication`. `[E]`

## 3. The market

**Pet rivals** (listings fetched 2026-12-11; ratings counts in brackets). `[E]`

| App | Voice or quick capture | Notes |
|---|---|---|
| DogNote (937) | Shortcuts, Watch, widgets | No phrases listed. Reviews report Shortcut "internal error" (3★, 2023) |
| Pawsitive (3) | Siri "Log with Pawsitive", in-app free speech that turns one sentence into several logs "with a quick check before anything is saved", NFC sticker, Watch, Control Center | Closest to our July plan. "Logging is always free" |
| WagWatch (13) | Watch, widgets | No Siri. Watch praised in reviews |
| WagLog (0, released 2026-12-04) | Siri, Control Center ("log a pee without opening the app") | |
| Pets Food (1); Pet Health & Vaccine Tracker (8) | Siri | The latter puts Siri logging in Pro |
| Everkin (8) | **None in today's listing** | The October pass's "+ Siri" could not be re-verified (correction below) |
| DogLog, 11pets, DogCat | None | DogLog reviews ask: "a widget option pls for quick logging and or Siri logging (hey siri log that Spot peed)" (5★, 2026-03-14) |

No pet rival names a treat phrase. None ties voice capture to a diet trial.

**The closest analogue is the baby tracker**: a carer with hands full, logging small frequent events for a clinician. Huckleberry (80K ratings), Baby Tracker by Nighp (231K), Sprout, Nara and Baby Daybook all ship Siri and Watch logging; Baby Connect and Talli ship Alexa. Nighp now offers "describe an activity to Siri in your own words" on iOS 26 with Apple Intelligence. Apple Health logs medications by schedule slot ("Log my 6AM medications as taken"), not by drug name. `[E]`

**How many people use it.** No tracker publishes usage. Review share is the best proxy we have. `[E]`

| Corpus | Reviews | Voice | Widget | Watch |
|---|---|---|---|---|
| Six baby trackers | 2,651 | 1.5% (40) | 3.9% (104) | 3.6% (96) |
| Eight pet trackers | 510 | 0.8% (4) | not split out | not split out |

Keyword matches on text cut at about 400 characters, so these are floors. Old voice-app retention data (VoiceLabs, 2017) and a 2026 informal poll (about 17% of US iPhone users use Siri daily) are weak and are not leaned on. `[S]`

**Who asks.** Not power users in the automation sense: parents mid-diaper, mid-feed, washing hands. "By the time I've washed my hands, sometimes I forget to go back to the app." That is our treat. The PM's "power user" read is half right: it is a minority, but a hands-busy minority, and in a diet trial that minority's missing treats are the clinically expensive ones. `[E]` / `[I]`

**What breaks, from reviews** (these shape §5): `[E]`
- Shortcuts that stop working after an update (Huckleberry 2★ 2026-11-11; Nara 1★ 2026-11-19; Sprout 2★ 2025-07-16).
- Half-built flows (Nara: Siri starts a sleep timer but cannot stop it).
- A sticky default the owner cannot see ("Siri keeps thinking I had a wet diaper").
- Language models misreading amounts and times ("if I ask you to log 120 mL … it will log 60. Sometimes it will get the time completely wrong", Huckleberry 1★ 2026-07-02).
- A follow-up question failing (Mango Baby errors "when confirming which side").
- Setup cost ("you'll have to set up exact commands").
- Paywalls: 24 of 40 Huckleberry reviews that mention widget, Watch or Siri complain about the paywall.

**Several children, several pets.** Baby Connect: say "for <name>", and Alexa asks "for which child?" only when unclear, with a nickname field for misheard names. Nighp binds the child when the Watch complication is set up. `[E]`

## 4. Our own record

Read-only aggregates from production, 2026-12-11 (dogfood: three pets). `[E]`

| Measure | Value |
|---|---|
| Events, last 120 days | meal 643 · medication 84 · vomit 37 · cough 29 · sneeze 27 · check-in 18 · five other types 12 |
| Meals by food type | meal 579 · **treat 55** · unknown 9 |
| Pet-days with any meal / with a treat | 142 / **41** |
| Logged more than 30 minutes after the event | meals 9% · **medication 23%** · vomit 16% |
| Rows with `logged_via` other than `app`, all time | **0** of 2,795 events and 2,244 meals |

Read with care: three pets, one household, and the PM's dogs may not get a treat every day. The 41-of-142 figure is a baseline, not proof of under-logging. What it does give us is the before number a Siri rail would be measured against. The late-dose figure (23%) says medication is the second candidate: a dose logged by voice at the bowl is logged on time.

## 5. The shape, through our rules

**Principle 1, zero decisions at the moment of the event.** One phrase per event, no setup, no question on a routine log. The pet defaults to the active pet and the answer names it, so a wrong default is audible and undoable at once.

**Principle 2, confirmation over entry; the no-garbage rule (widget D2).** A treat must carry a named food: the diet-trial engine needs its protein. So the treat parameter is the owner's own treat list (an `AppEntity` fed from the food library), and the phrase names it: "Log a Greenie in Culprit". The generic "Log a treat in Culprit" asks once, from a short list. It never records an unnamed or guessed treat.

**Intake is not preference.** A meal logged by voice has no intake answer, because Siri cannot reliably ask the follow-up. It stays unrated and is picked up in the app later, the same as any unanswered completion card. A voice log never records "ate it all".

**n=1 never reassures.** A vomit logged by voice is a timestamp with no photo. The spoken answer confirms the write and nothing else ("Logged a vomit for Biscuit at 7:12 pm."). It never comments on the event, and the app later offers to add a photo for the per-incident read.

**Medication.** Log by schedule slot, as Apple Health does ("Log Biscuit's morning dose in Culprit"), never by drug name, so no drug name passes through Siri and the dose matches a known course. A slot with no running course is an error the owner hears, not a guessed record.

**Honest provenance.** Every write carries `logged_via = 'intent'`. The vet report and engines need no change to read it; the funnel can count it.

**Locked phone.** Writes run locked (`alwaysAllowed`) because the hands-busy moment is the whole point. Nothing reads history back over Siri in this slice. Anyone holding the phone could add a log; undo and provenance cover it. This is a privacy call for the PM (§7, D4).

**Pets > $.** Free. Capture is care, and rivals that charge for it are punished in reviews.

**Free riders, once real intents exist.** The Action Button can be set to "Log a treat" (one press, even locked). An NFC sticker on the treat jar runs a Shortcut. Both cost an in-app how-to, not code. A Control Center control needs Swift in the widget extension and is a later row.

**Sample transcripts (draft copy; `nyx-voice` pass at build).**

> **Owner:** Log a Greenie in Culprit.
> **Siri:** Logged a Greenie for Biscuit at 7:12 pm.

> **Owner:** Log a treat in Culprit.
> **Siri:** Which treat? Greenie, chicken jerky, or peanut butter.
> **Owner:** Peanut butter.
> **Siri:** Logged peanut butter for Biscuit at 7:13 pm.

> **Owner:** Log Biscuit's morning dose in Culprit.
> **Siri:** Logged Biscuit's morning dose at 7:15 am.

## 6. Risks

| Risk | Mitigation |
|---|---|
| `expo-app-intents` is alpha and breaks between versions | Pin the version; the spike row proves an EAS build with `expo-widgets` beside it |
| Swift and TypeScript disagree on the inbox record | One fixture file both sides are tested against (C-34) |
| A background launch cannot write while the phone is locked (file protection) | The spike measures it on a device before anything else is built |
| Siri mishears the treat or the pet | The answer names both; undo; a nickname field later if needed |
| Siri AI arrives in spring and our phrases are switched off by tool intents | Do not add tool intents until the rollout; then rebuild as one tool intent with a generable log entity, behind a check before save (Pawsitive's shape) |
| The rail ships and nobody uses it, like the v1 widget | A measurement plan from day one (§7, D1 consequence) |
| A household shares one login; Siri logs on the spouse's phone under the shared account | Works today; attribution waits on household sharing (CUL-194) |

## 7. Decision briefs

**D1. Build a Siri logging rail?**
*Deciding:* whether hands-free capture enters a track after 1.2.0.
*Options:* **(a) Build the fixed-phrase rail after the 1.2.0 submission, spike first (recommended:** it serves the treat, the event that costs a diet trial most, on surfaces Apple keeps investing in, and reuses the inbox we already built**)**; (b) wait for Siri AI free speech in spring; (c) do not build; put the effort into a Watch app, which reviews ask for more often.
*Consequence:* (a) opens a project with three rows and a kill criterion: four weeks after it reaches the PM's phones, `intent` writes are at least 25% of treats, or treat-days rise above the 41-of-142 baseline; otherwise stop and spend on the Watch. (b) leaves the treat gap open for six months and bets on a preview API.
*Forecast:* 3 rows.

**D2. How Siri names a treat** (clinical and taste; kept).
*Deciding:* what a voice treat log records when the owner says no food name.
*Options:* **(a) Phrases name the treat from the owner's list; the generic phrase asks once from a short list; never record an unnamed treat (recommended:** the trial engine needs the protein, and one closed-list question is the confirmation-over-entry shape**)**; (b) log the owner's most frequent treat by default and say its name; (c) record an unnamed treat and ask in the app later.
*Consequence:* (b) is faster but guesses a protein during a trial, which is the wrong direction to err. (c) adds a record the engine must treat as unknown exposure.

**D3. Which events get phrases first** (scope; kept).
*Deciding:* the first set out of Apple's 10.
*Options:* **(a) Treat, dose by slot, vomit, diarrhea, meal by slot: five (recommended:** the hands-busy events, with room left**)**; (b) treat only, to measure cleanly; (c) every event type in the picker.
*Consequence:* (a) is one intent family; (c) hits the cap and dilutes discovery.

**D4. Logging from a locked phone** (privacy; kept).
*Deciding:* whether a voice write needs Face ID.
*Options:* **(a) Writes run locked, reads never do (recommended:** unlocking defeats the hands-busy moment, and a stray log is undoable and tagged**)**; (b) every Siri log asks to unlock.
*Consequence:* (a) means anyone holding the phone can add a log to the pet. The `rls-privacy-reviewer` runs on the spike.

**D5. Free-speech logging** (scope).
*Deciding:* whether to build Pawsitive's "say what happened" now.
*Options:* **(a) Not now; a trip-wire fires when Siri AI tool intents reach App Store builds (recommended:** today it would switch off our fixed phrases and reach only internal builds**)**; (b) build it in the app with our own model, outside Siri.
*Consequence:* (b) is a separate feature with its own clinical review (amounts and times misread in reviews), not a Siri feature.

## 8. Corrections to earlier documents (proposed, not written)

1. **`docs/nyx-widget-requirements.md` V2-1, §4 "W4 App Intents", and the out-of-scope table** call the W4 intents the Siri / NFC / Action Button / Back Tap rail. They are not discoverable and cannot be. Proposed Tier-2 edit: "The W4 intents are widget-internal (`isDiscoverable = false` in `expo-widgets`); a Siri rail needs discoverable Swift App Intents (`docs/research/2026-12-siri-voice-logging.md`). The App Group inbox and the record builders are what carry over."
2. **`docs/logging-capture-discovery.md` §Tier 2** says Siri phrases come "for free" from the same intents. Same correction; the doc is a frozen discovery record, so it gets a dated note, not an edit.
3. **`docs/culprit-competitive-landscape-2026-10.md`** lists Everkin with Siri; today's listing (v1.15.1, 2026-11-23) claims none. Pawsitive and WagLog are new to the voice column.

## 9. Open unknowns only a phone settles

1. Does a background launch on SDK 58 write the App Group inbox while the phone is locked?
2. Does `expo-app-intents` build on EAS beside `expo-widgets`?
3. Does Siri on 27.x match looser wording to a fixed phrase?
4. Does a one-question follow-up ("Which treat?") work from AirPods and HomePod?
5. Can an iPhone App Shortcut be spoken on Apple Watch without a watch app?
6. Does an NFC automation with "Ask Before Running" off run a third-party intent silently on iOS 27?
7. Does the Action Button run the intent without unlocking?

## Sources

Apple: developer.apple.com/documentation/appintents (siri-ai-developer-preview, bringing-custom-actions-and-content-to-siri, orchestrating-complex-actions-with-app-skills, app-schema-domains, app-schema-domain-journaling, intentauthenticationpolicy, appintent/supportedmodes, intentexecutiontargets, appintentspackage, updates/appintents), HIG App Shortcuts, App Review Guidelines, forums threads 833681 / 764501 / 795383 / 840647, support.apple.com/105064. Expo: docs.expo.dev/versions/v58.0.0/sdk/app-intents, expo.dev/blog/introducing-expo-app-intents, npm `expo-app-intents` dist-tags (0.5.21 latest, 0.6.0 next). Android: developer.android.com/ai/appfunctions. Press: 9to5Mac 2026-11-03 and 2026-12-08, MacStories iOS 27 review, EFF 2026-09. Store: listings and review feeds for the ids named in §3, fetched 2026-12-11 with `scripts/competitive/snapshot-cli.ts`. Repo: the files cited inline. Database: read-only aggregates, project `aigchluqluzuhtbfllgh`, 2026-12-11.
