# Siri logging discovery: the free rail that was never there, and a shape that is

**Date:** 2026-12-11
**One thing:** P4 L2 — A kill criterion only works if the measurement ships with the feature: the widget's 20% bar was never read because nothing it wrote said where it came from · check: pending

A DISCOVERY session on [CUL-3115](https://linear.app/projectnyx/issue/CUL-3115), filed this session from the December competitive pass's table-stakes finding ([CUL-3105](https://linear.app/projectnyx/issue/CUL-3105)). No app code, no schema, no deploy, no database write.

## What the PM asked for

Research the Siri logging gap with an eye to building it, use everything at our disposal, and test the guess that Siri logging is a power-user feature.

## What ran

- Two isolated research lanes: the Apple platform (Siri, App Intents, iOS 27.3's Siri AI, Expo paths, Android) and the market (pet rivals, baby and food trackers, 3,161 store reviews mined with `scripts/competitive/`).
- A read of our own capture stack (`lib/widgetCapture.ts`, `lib/captureInbox.ts`, `lib/loggedVia.ts`, the widget spec, the July capture discovery) and `expo-widgets`' Swift source.
- Read-only aggregates from production: event mix, treat share, lateness, and `logged_via` across all time.

## What it found

The brief is `docs/research/2026-12-siri-voice-logging.md`. In short:

- The July plan's "Siri, NFC and the Action Button come free once the intents exist" is wrong for our build: the W4 intents run inside `expo-widgets`' generic intent, which is `isDiscoverable = false`. Verified in `node_modules`.
- Expo's first-party `expo-app-intents` (alpha, 0.5.21 on SDK 58) makes discoverable Swift intents buildable without ejecting. The write should be Swift writing the existing App Group inbox record, so ingest, dedupe and sync are reused.
- App Store Siri is fixed phrases; free speech needs Siri AI tool intents, preview-only until a spring rollout, and adding one switches App Shortcuts off.
- Demand is small (1.5% of baby-tracker reviews, 0.8% of pet-tracker reviews mention voice) and comes from hands-busy carers, not automation hobbyists. Watch and widget are asked for two to three times as often.
- Our record: 55 treats against 579 meals, on 41 of 142 pet-days; and **zero** rows with any `logged_via` but `app` since May, so B-291's kill criterion was never run.
- Five decision briefs (build the rail, how Siri names a treat, the first phrase set, locked-phone writes, free speech later). Forecast 3 rows if D1 rules (a).

## Corrections proposed, not written

The widget spec's intents line (Tier 2), a dated note on the July capture discovery, and the October landscape's Everkin Siri claim. All in the brief's §8.

## Widened: what is next-gen here

The PM asked what AI changes about the core problem. The answer given in session: the next step is the record drafting itself and the owner confirming, ranked camera-roll drafting first, an in-app "say what happened" parser second, passive sensors third, general assistants last; treats stay a physical one-press problem. The PM asked for depth on camera-roll drafting, technical and owner-facing.

Second pass: two more isolated lanes (technical; UX precedents) and a read of our own photo record. The brief is `docs/research/2026-12-camera-roll-drafting.md`; the exploratory mock is `docs/culprit-camera-roll-drafts-mockups.html` (https://claude.ai/artifact/5JUvbnnmGyNTFPeW1aEYWc). Headlines: 98 of 109 logged vomits carry a photo, 16 of the 72 timed ones were logged an hour or more after it; Full Photos access and scan-on-open are the honest model; the on-device classifier is the risk, and the PM's own labelled photos make a one-row spike that measures it. Found along the way: `exifDateToISO` reads a naive EXIF time as phone-local, noted on [CUL-1149](https://linear.app/projectnyx/issue/CUL-1149).

## Into Linear, and the artifact branding

The PM asked for both ideas as projects, which rules D1 for each. 📸 *Camera-roll drafts: the photo is already taken* holds five rows ([CUL-3124](https://linear.app/projectnyx/issue/CUL-3124) to [CUL-3128](https://linear.app/projectnyx/issue/CUL-3128)); 🎙️ *Siri logging: hands-free treats and doses* holds four ([CUL-3129](https://linear.app/projectnyx/issue/CUL-3129), [CUL-3130](https://linear.app/projectnyx/issue/CUL-3130), [CUL-3132](https://linear.app/projectnyx/issue/CUL-3132), [CUL-3133](https://linear.app/projectnyx/issue/CUL-3133)) with the free-speech trip-wire parked as [CUL-3131](https://linear.app/projectnyx/issue/CUL-3131). Each starts with a spike on the PM's phone after the 1.2.0 submission. Forecasts moved one row each for a spec row (and the camera-roll migration); the remaining kept rulings sit on each project's PR-02.

The PM disliked the green artifacts. Cause: the house mock template sets a teal page accent, copied on top of the app's teal. The camera-roll mock now wears Culprit night chrome, and its phones use indigo for controls per the brand's action-colour rule; republished to the same URL. A rule in `.claude/rules/docs.md` makes night chrome the default, paid for by trimming two citations in the same file.

## Outcome

Shipped via #1731. The decision round is on [CUL-3115](https://linear.app/projectnyx/issue/CUL-3115); the work continues in the two new projects.
