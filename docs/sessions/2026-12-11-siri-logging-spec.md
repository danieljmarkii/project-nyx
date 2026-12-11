# Siri logging: requirements deep dive, spec v1.0 and mock round 2

**Date:** 2026-12-11
**One thing:** S3 L2 — A config flag changes what the code does, never what the app binary declares; Siri reads its phrases from the binary, so the toggle needed a build switch too · check: pending

Shipped via #1739. Mode DISCOVERY on [CUL-3130](https://linear.app/projectnyx/issue/CUL-3130), building on the research brief in #1731 (`docs/research/2026-12-siri-voice-logging.md`, still open, waiting on the PM's `merge`).

## What shipped

- `docs/nyx-siri-logging-requirements.md` v1.0: six App Shortcuts (any food by name, food for everyone, a dose, vomit, loose stool, the usual meal by slot), the one resolution rule (silent when one answer, one closed question when several, a spoken failure when none), failures F1 to F8, undo, the safety invariants, the architecture (Swift writes the App Group inbox only, fed by a `siri-index.json` snapshot), the toggle and the build switch, the in app surfaces, the measurement and kill criterion, the rows, the spike gates G1 to G8 and the acceptance criteria.
- `docs/culprit-siri-logging-mockups.html`, round 2 (ruled), published at https://claude.ai/artifact/KStPHiUviAye1kED1fybzn. Exploratory, not build ready: PR-04's in app surfaces need a build ready round first.
- The correction the spec's §12 asked for: `docs/nyx-widget-requirements.md` v2.1 (the W4 intents are not discoverable by Siri, so the widget never was a voice rail) and a §V row in the frozen `docs/logging-capture-discovery.md`.
- Linear: project P-CUL-47 renamed "Siri logging: hands-free food, doses and symptoms", its decisions table ruled, rows [CUL-3129](https://linear.app/projectnyx/issue/CUL-3129) (spike), [CUL-3134](https://linear.app/projectnyx/issue/CUL-3134) (flag seed, new), [CUL-3132](https://linear.app/projectnyx/issue/CUL-3132) (phrase set, rescoped to every food type and the build switch) and [CUL-3133](https://linear.app/projectnyx/issue/CUL-3133) (in app) brought in line.

## What was decided

PM rulings: spec now, run it likely before the App Store 1.2.0 submission but not decided; behind an experimental per account toggle; every food type, not only treats; doses ask which course by drug name; D2 to D8 all (a); §12 approved; project renamed.

Two discoveries shaped the rulings. There are no structured dose times (only free text `schedule_notes`), so "the evening dose" could not resolve, and the PM ruled ask by name. And no runtime toggle can hide App Shortcuts: iOS reads them from the binary at install, and TestFlight is the submission build. So D6 (a) adds a build switch: `CULPRIT_SIRI_INTENTS=1` compiles the intents in through a `testflight-siri` profile, and a guard test keeps it off `production` and `testflight` until a dated ruling flips it.

Widening to every food type raised mixed bowls (D8 (a): Siri logs one food; a bowl is built in the app) and long product names (spike gate G8: spoken synonyms).

Team calls logged in §0.3: Siri never mentions a diet trial; a voice vomit or stool carries no photo and no AI read; the spoken time is phone local; voice logging is free; a food's kind comes from its food type.

## What broke

The PM's "PR-1731" was first read as Linear CUL-1731 (an unrelated Ask duplicate); it was GitHub #1731. The mock's first assembly closed the SVG sprite early and every phone showed the same clock; both fixed before the first publish.

## Residuals

- Everything Siri does on device is unproven until the spike ([CUL-3129](https://linear.app/projectnyx/issue/CUL-3129)) runs G1 to G8, which waits on the PM's go.
- Free speech through the iOS 27.3 Siri tool intents is parked: adopting them disables App Shortcuts.
- #1731 (the brief this spec cites) is still open.
