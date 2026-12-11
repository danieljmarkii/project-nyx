# Siri logging discovery: the free rail that was never there, and a shape that is

**Date:** 2026-12-11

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

## Outcome

Shipped via the session's PR. The decision round is on [CUL-3115](https://linear.app/projectnyx/issue/CUL-3115).
