---
paths:
  - "app/**"
  - "components/**"
  - "constants/**"
  - "hooks/**"
  - "lib/**"
  - "store/**"
  - "supabase/**"
  - "widgets/**"
  - "docs/*-requirements.md"
---

# Specs by surface

Read your surface's row before writing code. 🌱 living · 🧊 frozen.

| Document | Read when |
|---|---|
| `supabase/migrations/` | The canonical schema (or the Supabase MCP `list_tables`). `docs/nyx-schema-v1_0.sql` 🧊 is a frozen snapshot; only its reference queries are useful |
| `docs/food-library-redesign-requirements.md` | Food entry, the meal log, the food picker, AI food extraction |
| `docs/nyx-onboarding-requirements.md` | Onboarding, sign-up, auth, pet setup |
| `docs/culprit-rename-requirements.md` | A user-facing brand string (pairs with `docs/culprit-icon-brand-direction.md`) |
| `docs/culprit-in-app-brand-requirements.md` | Night grounds, `CulpritMark`, the Landing hero, the Whorl, the Signal ground, calendar v3 |
| `docs/nyx-per-account-food-library-requirements.md` | `food_items` / `medication_items` RLS, the food cache, dedup, catalog legal language |
| `docs/monetization-and-throttling-requirements.md` | Any gate, cap, entitlement, `app_config` flag, `ai_usage` throttle or paywall (the *why* is `docs/monetization-and-ai-gating-strategy.md`) |
| `docs/nyx-filter-ux-requirements.md` | Any filter, scope, lens or range control |
| `docs/nyx-chart-standard.md` 🌱 | Any chart, app or vet report: its row lands before it ships |
| `docs/nyx-widget-requirements.md` 🌱 v2.0 | The widget, the App Group snapshot, `widgets/`, any App Intent; informational only, never writes (§R-1) |
| `docs/nyx-beta-features-requirements.md` 🌱 | A per-account feature toggle, the widget publish gate, the beta opt-in (§R-2) |
| `docs/nyx-ask-requirements.md` | Ask, its caps, the allowlist flag convention, any LLM-boundary question (mock `docs/ask-mockups.html`) |
| `docs/nyx-vet-files-requirements.md` 🌱 | `vet_visit_attachments`, the vet document buckets, any vet-document surface (§R-3) |
| `docs/nyx-food-library-trial-awareness-requirements.md` | The Foods tab, `FoodPicker`, food detail, any `diet_trial_foods` membership mark (§R-4) |
| `docs/nyx-diet-trial-requirements.md` | `diet_trials`, coverage, adherence, any trial-aware surface; read `docs/diet-trial-preship-review-2026-07.md` first. Never render "No off-diet foods logged"; one off-diet predicate, `lib/dietTrial.ts` (§R-5) |
| `docs/nyx-trial-screen-requirements.md` | The trial's own screen |
| `docs/nyx-trial-protein-requirements.md` 🌱 | `lib/trialProtein.ts`, any surface naming a trial's protein; the stored protein never permits |
| `docs/nyx-med-strip-requirements.md` 🌱 | Any surface summarising a course, or any one-tap write to Home (§R-6) |
| `docs/nyx-medication-dose-duration-requirements.md` 🌱 | `medications.target_duration_*`, regimen entry, "Dose X of Y"; reaching the target never says completion |
| `docs/nyx-notification-foundation-requirements.md` 🌱 | Any notification, permission ask, scheduled trigger, `app/settings/notifications.tsx` (§R-7) |
| `docs/nyx-med-history-requirements.md` 🌱 | Any surface summarising an ended course (§R-8) |
| `docs/nyx-signal-home-requirements.md` 🌱 | `SignalZone`, `InsightCard`, any insight-card renderer, the Signal's empty and building states (§R-9) |
| `docs/nyx-signal-fold-requirements.md` 🌱 retired | `lib/signalFold.ts`, `LiveStack`, anything that compresses or re-opens a finding |
| `docs/nyx-more-events-picker-requirements.md` 🌱 | `app/log.tsx`'s type step, `EventTypePicker`, the glyphs, the Saw it / Found it confirm (§R-10) |
| `docs/nyx-event-taxonomy-requirements.md` 🌱 | Adding or renaming an `event_type`, `constants/eventTypes.ts`, any symptom membership list; W2a and W2b are not buildable (§R-11) |
| `docs/nyx-app-polish-requirements.md` 🌱 | The tab bar, `HomeHeader`, a completion beat, `lib/haptics.ts`, app-wide type (§R-12) |
| `docs/nyx-incident-screen-requirements.md` 🌱 | What follows a vomit or stool log, `app/event/[id].tsx`, the per-incident read's placement |
| `docs/nyx-daily-look-requirements.md` 🌱 GA | Noticed, `constants/lookWords.ts`, the `looks` child, any coverage line over looks (§R-13) |
| `docs/nyx-vet-visits-requirements.md` 🌱 · `nyx-vet-contacts-requirements.md` | `vet_visits`, `vet_appointments`, `/rundown`, `AddMedicationModal` writes |
| `docs/nyx-record-requirements.md` · `nyx-weight-log-requirements.md` | `components/record/`, Record, a weight log |
| `docs/nyx-history-v2-requirements.md` 🌱 GA | `app/(tabs)/history.tsx`, `components/historyV2/`, the shared row, `lib/dayNodes.ts`, any link into History |
| `docs/nyx-care-state-requirements.md` 🌱 | `care_acknowledgements`, `vet_calls`, a finding's `careState`, any "I've called" surface |
