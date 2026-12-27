# Project Nyx — Design Principles
**Version:** 2.5 | **Status:** Stable | **Last Updated:** 2026-12-27

---

## About This Document

This document is the design constitution for Project Nyx. It answers two questions: what does Nyx feel like, and how do we make every product decision consistent with that feeling?

It is not a component library. It is not a style guide. It is the set of principles that makes both of those things coherent.

**Read this before:** designing any screen, writing any copy, specifying any interaction, or making any decision about what the app shows or hides.

**Update this document when** a core design assumption is invalidated by user research, a new surface (vet portal, widget, notification) requires principles not covered here, or the product team agrees a principle needs revision.

---

## The Design Philosophy

### Invisible Complexity. Visible Calm.

Nyx holds a tremendous amount of complexity — longitudinal health data, food libraries, AI correlation engines, clinical export formats — and Jordan should feel none of it. Every interaction should feel like the app already knew what Jordan needed. The complexity lives in the system. The surface is always calm.

This is not simplicity for its own sake. It is restraint in service of trust. A pet owner in the middle of a health scare does not need a feature-rich dashboard. They need one clear signal: *is my pet getting better?*

Calm is not quiet. Where the pet is, the app is alive.

### The App Earns Its Place

Nyx lives on Jordan's home screen only if it earns that position daily. It earns it by being faster to open than a notes app, smarter than a spreadsheet, and more useful every week than it was the week before. Every design decision must be tested against this question: does this make Nyx more worth opening, or less?

### Data Is Not the Product. Understanding Is.

We are not building a logging tool that happens to have charts. We are building an understanding tool that happens to require logging. The distinction matters at every level of design. A log feed is an archive. An insight is a reason to act. Nyx shows Jordan what the data means, not what the data is.

---

## Core Design Principles

### 1. Zero Decisions at Moment of Event

The most important logging moments happen when Jordan is least equipped to make decisions: half asleep at 2am, mid-walk, mid-worry. Every decision we require at the moment of logging is a log that doesn't happen.

**What this means in practice:**
- Pet is pre-selected (single pet at MVP; most recently active pet in multi-pet)
- Time is auto-stamped — Jordan never types a time
- Food library is pre-populated from onboarding — Jordan confirms, not enters
- Event type is a single tap, not a menu
- Severity is a simple scale visible in one glance, not a dropdown

**The test:** Could Jordan complete this log with one hand, in the dark, in under 10 seconds? If no, redesign.

---

### 2. Confirmation Over Entry

The food library is the foundation of this principle. Jordan sets up their pet's diet once — during onboarding or on first encounter with a new food — and every subsequent meal log is a confirmation of something already known, not a new entry.

**What this means in practice:**
- Morning feeding: one tap on the pre-set food confirms it happened
- New food: one-time add to the library, then it becomes a tap forever
- Deviations (treats, snacks, new variety) surface as quick-adds that become library items
- The library grows passively — Jordan never feels like they're building a database

**The test:** After the first week of use, should any meal log require typing? No. Ever.

---

### 3. The Home Screen Is an Intelligence Surface

Jordan opens the app to understand, not to scroll. The home screen answers the question Jordan is actually asking — *is Luna okay, is it getting better?* — before Jordan has to ask it.

_Revised 2026-05-30 (PM-approved): the Signal evolves from a single daily sentence into a **curated, prioritized set of insight cards**. The home is open-ended in the *types* of insight it can surface (symptom correlations, food/treat preferences, and future weight / activity / over-feeding, …) and in their *presentation* (a card may be a sentence, a stat, or a small graph — whichever suits the data). The discipline is unchanged: informative, never busy. See `docs/nyx-ai-signal-requirements.md` for the full spec._

**Home has two jobs, not a list of zones.** Home answers *is she okay* and *what happened today*, in that order, and carries nothing that answers neither. Safety leads and is never dropped for a layout. What appears is decided by the record and the wedge, never by the principle: a running trial earns a place, a quiet record earns a question. Home carries no form; its writes are the look and a one-tap confirmation of something the app already described, and nothing else.

**The test:** cover the Signal card. Does the rest of Home still tell you what happened today? Cover Today. Does the Signal still tell you whether she is okay? Anything left over is not Home's.

_Revised 2026-10-05 (v2.0, Design v2 GA; PM-approved on CUL-1071, round 4 §07). This replaces the three mandated zones of 2026-05 (the Signal, Today, the Trend). As shipped: the Signal leads, each card a door to its own screen; a running trial's card and the appointment strip follow as context; Today is the day's spine with the daily look as its header; the coverage door closes the feed. The Trend card is retired._

**What is not on the home screen:** a log feed, a settings shortcut, a feature menu, an upsell.

_Added 2026-08-07 (Signal/Home uplift B-721, spine rule S1; PM-approved). Within the Signal, richer evidence treatments live on the insight lane only — safety findings keep deliberately plain, text-first cards, so that plainness itself signals severity._

---

### 4. The Nudge Is Warm, Not Nagging

Nyx has one shot at the notification channel. If Jordan feels nagged, they turn off notifications and the feedback loop dies. Every push notification and in-app nudge must meet a single standard: would Jordan be glad this appeared?

**What this means in practice:**
- The today nudge appears once per day maximum, only if nothing has been logged
- Post-log notifications surface only when there's something genuinely worth saying — a contextual link between a recent event and recent food, or a pattern threshold crossed
- Notification copy is specific, never generic. "Luna vomited at 2am — she had a snack 20 minutes earlier. Want to note what it was?" Not: "Don't forget to log today!"
- Frequency caps: no more than one proactive insight notification per day; no more than one nudge per day

**The test:** Read the notification copy out loud. Does it sound like something a thoughtful friend would say, or like a product manager trying to hit a DAU metric? If the latter, rewrite.

---

### 5. Empty States Are Features, Not Gaps

Every empty state — first open, no logs today, no data for this time range — is a moment of trust-building. Jordan is most uncertain about the product when there's nothing to show yet. Empty states should be warm, honest, and forward-looking.

**What this means in practice:**
- First open: "We're getting to know Luna. Keep logging and patterns start appearing in about a week." Not: "No data yet."
- No logs today: Today's quiet-day line, not a blank space
- Insufficient data for a trend: "A few more days of logs and we'll be able to show you Luna's pattern." Not: a broken chart or a hidden zone

_Added 2026-08-07 (Signal/Home uplift B-721, spine rule S6; PM-approved). A surface that renders cards only when they carry information must label its quiet — one explicit line — never shorten silently._

**The test:** Show the empty state to someone who just downloaded the app. Do they feel excited or deflated?

---

### 6. The Vet Report Is Clinical Grade, Drawn in the House Language

**The patient leads, the maker signs.** When Jordan sends a report before a visit, Dr. Alex Chen should read it as a clinical document about Cooper, made with the same care as the app: the record answers the clinical question first, and Culprit appears only in the colophon. Clinical grade, not marketing, but it must be beautiful.

**What this means in practice:**
- **The patient leads.** The pet's name is the largest type on the sheet. Safety findings come first, in a plain, code-written band; then one summary sentence and one lead chart; then the record lines, each with its count, its denominator and its window. Scannable in under 60 seconds.
- **The maker signs.** No wordmark, mascot or brand colour above the patient. The maker's mark sits in the colophon with the report's short id and a tokenless QR.
- **Beautiful means the house language, used with restraint.** The app's type, ink and marks (Principle 8): tabular numerals, one mark meaning per mark, hatch for nothing logged and nothing else, every count printed on its mark. Decoration that carries no datum is out.
- **The report is paper.** Nothing on it moves in any view: preview, as printed, the exam-room mode or a saved copy. The flow around it carries the motion (Principle 9).
- **Absence prints on paper.** Every absence rule a v1 page carried prints on paper in v2; no flag is never an all-clear, and a record too short for a check says so in words.
- **One artifact, two layouts.** The printed sheet and the phone reflow carry the same words in the same order; print sizes are absolute, and the phone follows the owner's text size.
- **Frequency over severity.** Counts and rates lead; severity is owner-reported, per event, and never averaged.
- **Delivery:** a PDF named for the patient, printable in mono, readable by a clinic's AI; a phone view for the exam room.

**The test:** Hand sheet 1 to a GP who has never met the patient. In 60 seconds can they say what the owner is worried about, what the record shows, and how complete it is? And would a designer at Calm or Linear be proud of the page? If either answer is no, redesign.

_Rewritten 2026-10-31 (v2.3, CUL-2275 R-1; PM, 2026-10-30: "Clinical grade. Not marketing. But it must be beautiful."). It replaces "The Vet Report Is Clinical-Grade, Not Pretty" (May 2026), which protected the report from reading as marketing; that protection holds through "the maker signs". It also removes "severity averages", which contradicted the vet report spec's rule 5. Requirements: `docs/nyx-vet-report-v2-requirements.md`._

---

### 7. Premium Wraps Convenience, Never Care

Every design decision about what is free and what is paid must pass a single test: does gating this feature reduce the quality of care this pet receives?

**What is always free:** logging, health alerts, trend visibility, vet report export, AI insights.

**What may be premium:** multi-pet support, extended history, advanced correlation views, customisation.

**The test:** If Jordan couldn't afford a subscription, would their pet receive meaningfully worse care through Nyx? If yes, the feature should be free.

---

### 8. The Data Is the Delight

The app reads an ingredient list off a photo and a verdict off a vomit. The display has to be as magical as the capture, or the magic is wasted. So every number owns a shape, every shape reads in three seconds without a legend, and a shape draws itself the first time you see it. The most beautiful object in Culprit is the pet's own record, drawn well.

What it forbids, so it stays inside the clinical spine: a shape never says more than its number. No smoothing a count into a curve, no colour below the established floor, and coverage always drawn beside occurrence, so a quiet day and an unlogged day never look alike.

**A chart is evidence the reader can check without a legend.** Five things are in view on every chart: a mark per fact; a count on every mark; the denominator; the uncounted, disclosed; the window, named. The shipped timing lane is the reference, and the Design v2 chart table (round 4 §05) is the table a new chart is added to before it ships. A cell that is not a yes is a defect.

**The tests:** Would Jordan screenshot this and send it to their partner? Hand the chart to Dr. Chen with the caption covered: can she say what was counted, over what, and what was left out?

---

### 9. Motion Is the Record Moving

One physics for the whole app: the rail is the continuous thread, the line leads, the box follows with one settle, the sentence lands a beat later. Motion happens when the record changes state and nowhere else. The gestures, as shipped:

- **Draw in:** a chart draws itself the first time it is seen.
- **Open in place:** a day or a run opens where it is, with the fold's physics.
- **Arrive:** a read or a first Signal grows out of the mark that was already standing there.
- **The wait is the shape of what is coming:** a full-screen wait is the screen's own silhouette, and the record fills it.
- **The flight:** the Signal's opening. A card whose evidence is the weekly bars flies its chart to the top of its own screen, and Back flies it home.
- **The tick:** the one loop (below).

**Chrome never moves on its own, except the one tick, while the app is working on the pet's behalf.** The breathing tick is the app's only looping motion: 3pt wide, a 1.4s breath, only while a request is in flight, and it becomes the rail of the thing it was waiting for. Reduced motion renders it still at full opacity. If a loop is on screen, name the request it is waiting on; if you cannot, it is chrome.

**A tap may answer once (2026-10-28, CUL-2251).** A tab answers the tap that chose it with one gesture drawn from its own glyph's meaning. It plays once, only when the tab changes, lands with the house's one settle, and is silent. It never loops, never plays on its own, and is still under Reduce Motion. A generic bounce is chrome. The gestures, as ruled: `docs/culprit-tab-bar-motion-mockups.html` round 2.

**One exception: the app may open.** Once per fresh start, it never loops, a tap ends it, and its last frame is the screen it opens.

Never as a reward for a symptom. Touch is the same vocabulary felt: every commit reaches the hand, a symptom is acknowledged and never congratulated, and safety is silent. A motion or a haptic is verified on a phone, never in a test.

**Reduce Motion.** Turn motion off: can you still tell what changed? The three-way rule: a still frame for content already on screen; a crossfade for content entering in place; instant for a viewport move beyond one screen.

**The test:** cover the words. Can you tell from the motion alone that something in the record just changed, and roughly what kind of thing? If the motion could be any app's, it is chrome.

---

## Visual Language

### Tone

Calm. Considered. Quietly confident. Nyx does not shout. It does not celebrate aggressively. It does not use exclamation marks to manufacture enthusiasm. It communicates the way a good vet communicates: clearly, warmly, without unnecessary drama.

This is especially important in moments of concern. If Luna's vomiting frequency has increased, Nyx surfaces that clearly — without alarm language that would spike Jordan's anxiety before the data justifies it.

### Typography

Two weights of one typeface for body and UI. One display typeface for the Signal insight on the home screen — slightly larger, slightly more considered, to signal that this sentence is worth reading. The display face should feel warm, not clinical. Medical apps use sans-serif everything. Nyx is not a medical app.

### Color

One dominant neutral. One action colour, indigo, used only for what the owner can tap or change. Never decorative. Never used to fill space.

Each hue has one meaning, and a screen picks a colour by its job and its ground, never by its hue: the roles in `constants/theme.ts` (action, positive, selected, concern, attention, medication, destructive, text), each on light and on night, every one pinned to its ground by a contrast test.

| Hue | Means | Never |
|---|---|---|
| Indigo | You can act: a link, a control, a selection. The brand night is its ground form. | A fact or a state |
| Teal | A good fact: a meal eaten, a dose given, a clean day. | A control |
| Rose | A symptom or a concern, and every safety surface. | Decoration. A rose role may keep or raise its contrast, never lower it |
| Red | Destructive: delete, remove, end. | A symptom |
| Amber | A heads up, as strong as the record knows. Not danger. | A warning of harm |
| Gold | The completion moment, while it happens. | A lasting state |
| Slate blue | Medication. | Any other category |
| Neutral ink | Text and structure. Chart text always. | — |

The trend chart line color should carry emotional weight: green is not required, but the direction of the line should be immediately readable without a legend.

Chart text wears ink, never the series colour: teal at full strength is 2.2:1 on white, and the three category hues fail colourblind separation as neighbours. So a chart is never colour-alone: a shape, a label or a gap carries every distinction.

### Motion

Motion is the record moving (Principle 9). Restrained and purposeful: a commit lands with a small, fast beat that names what was written; a chart draws in once; a read arrives out of its tick; a full-screen wait is the shape of the screen to come. No looping animation in app chrome: content announces, chrome doesn't. The one loop is the tick, while a request is in flight. No spinner on an action that should be instant.

> _The Signal's opening (recorded 2026-10-05, CUL-1071; PM ruling (a) on CUL-1077, 2026-10-04): tapping a Signal card whose evidence is the weekly bars FLIES its chart from Home to the top of the Signal's own screen, and Back flies it home (`components/motion/flightMotion.ts`, D2-6 / CUL-1069). It ships as built: one settle, no snap at either end, the push's slide suppressed for a crossfade under the flight. Under Reduce Motion there is no flight and no slide; a flight cut short jumps to its end state._

_Rewritten 2026-10-05 (v2.0). It replaces "No looping animations… the only moment that warrants a more considered animation is the first time the AI Signal appears", and absorbs the 2026-08-22 D4 ruling CUL-635 carried ("no looping animation in app chrome; content announces, chrome doesn't")._

### Iconography

Simple, consistent, slightly rounded. The event type icons — meal, vomit, lethargy, stool, custom — must be immediately legible at small sizes in the widget. No metaphor that requires explanation.

---

## Copy Principles

### Specific Over Generic

"Vomiting is down 60% since Tuesday" is better than "things are improving." Specificity is what makes Jordan trust the app. Generic copy reads as filler.

### Warm Without Being Cute

Nyx is not a pet brand. It is a health tool. Copy should feel like it was written by someone who understands both the emotional reality of owning a sick pet and the clinical reality of what vets actually need. Not playful. Not sterile. Somewhere in between — the register of a smart, caring friend who happens to know about veterinary medicine.

### First Person for the Pet, Second Person for the Owner

"Luna hasn't been logged today" not "Your pet hasn't been logged today." Using the pet's name creates the emotional stakes that make the nudge land. Jordan did not download an app for "their pet." They downloaded it for Luna.

### The Owner Decides

Nyx gives the data and a nudge; the owner, who is closest to the pet, decides. "Worth a call today", not "Call your vet today": soften the verb, keep the clock and the reason. A short floor keeps direct words: blood, something swallowed, a cat whose rated meals show no full or mostly full one in a day, collapse or a breathing sign, and any call-now read. Softer never means reassuring.

---

## Interaction Principles

### The Quick-Log Screen

The single most important screen in the product. Principles:

- Opens directly from the home screen nudge, the widget, or the + button — never buried in navigation
- Pet pre-selected, time auto-stamped — no input required to get to the event type selection
- Event types visible as large tap targets, not a list: Meal · Vomit · Lethargy · Stool · Custom
- Selecting "Meal" immediately shows the food library — most recent or most frequent first
- Severity (for symptom events) is a 1–5 visual scale, not a number input
- Notes field is optional, below the fold, never required
- Confirmation is instant and satisfying — a brief completion state, then back to home

### Navigation

Flat, and disciplined by **kind of surface, not by count**. A navigation tab is reserved for a **top-level destination** — a place you return to and *act within* (browse, manage, review). At launch that is **Home · History · Foods · Pet**. A **pull-view of computed insight** is *not* a tab — it opens as a **doorway** from wherever it is relevant (the analytics "Patterns" dashboard and Nyx Ask both follow this rule). The quick-log is likewise not a tab — it is always accessible via the persistent **+** action regardless of which tab is active.

> _Revised June 2026 (PM-approved, 2026-06-16). The original rule was "three tabs maximum at MVP: Home · Log History · Pet Profile." As the app grows past MVP, the arbitrary numeric cap is retired in favor of the categorical destination-vs-doorway rule above — it keeps navigation flat and honest without freezing the count. This is what lets the **Foods library** (B-004) become a fourth tab: it is a genuine destination you browse and manage, and because the food catalog is globally scoped (not pet-scoped) it would be misrepresented if nested under the Pet tab. Insight surfaces (analytics, Ask) stay doorways._

### Filters & Scopes — the lens shapes

A filter is a *lens over content* — it changes what a list, chart, or report shows without being the content itself. Every lens in Nyx uses one of three shapes, chosen by the size and stability of its option set, never by taste:

| Shape | Use when | Example |
|---|---|---|
| **Visible lens chips** (`ChipGroup`, filter usage) | ≤5 short options that always fit on screen without scrolling, on a hot path where the one-tap switch matters | FoodPicker scope (All/Meals/Treats/Wet/Dry) |
| **Segmented control** | Exactly 2–3 fixed, equal-weight windows over the same data | Metric detail Week/Month/3-Month |
| **ScopeMenu** (pill + bottom sheet) | A long (≳5), growable, or long-labelled set — or a scarce header | History event type + date scope |

(Capture-form option pickers — Form, Route, Format — are not lenses; they wrap via `ChipGroup` per the B-146 rule and are covered under the quick-log principles.)

Five invariants bind every shape:

1. **No option ever hides.** Wrap, segment, or sheet — never a hidden horizontal overflow. A sheet's options scroll *visibly inside it*. This rule has no carve-outs: the one exception ever granted (History's edge-fade rail) failed a real owner and was revoked (#421).
2. **Filtering is always legible at the control.** Any non-default scope shows a visible active cue — a tinted pill, a filled chip, a raised segment. "Why is my list short?" must be answerable without opening anything.
3. **Defaults are explicit options** ("All types", "All time") — never an implicit nothing-selected state.
4. **An option that expands dependent inline UI stays visible** — a sheet would sever the control from its own dependent controls (the report range's "Custom…" date fields).
5. **Scope resets on a pet switch, and no scope re-anchors across pets.** A pet-anchored scope (since the trial, since the last visit, a drug) carried to another pet states a false window. History keeps its scope across a remount (`nyx-filter-ux-requirements.md` §2 rule 6). _Added 2026-10-05 (v2.0); the lens-shapes lift had dropped rule 6._

> _Added 2026-07-24 (PM-approved, F3 of `nyx-filter-ux-requirements.md`). Why not bottom sheets for every filter: a sheet costs a tap, and earns it only by making a long set un-hideable. For a small set that already fits, the sheet removes at-a-glance visibility on a hot path — a regression dressed as consistency. Shape follows set size. The full pattern language, per-surface inventory, and conversion criteria live in `docs/nyx-filter-ux-requirements.md`._

### Onboarding

Minimum viable onboarding. Required: pet name, species. Optional but prompted: primary food (seeds the food library). Everything else is deferred. First log should be possible within 60 seconds of download. Onboarding is not complete when Jordan finishes setup — it is complete when Jordan logs their first event. Design toward that moment.

---

## Design Standard Reference

The benchmark for Nyx's design quality is top-tier consumer health and productivity apps: Calm (emotional calm, considered typography), Linear (invisible complexity, fast interactions), Oura (data made human, insight over dashboard). Not the benchmark: generic health apps, medical record tools, or anything that looks like it was designed to be functional rather than to be used.

When in doubt, ask: would a designer at one of these companies be proud of this? If the answer is uncertain, it needs more work.

---

## Open Design Questions

These are intentionally deferred — answers belong in a future design sprint informed by real user behavior.

- **Multi-pet home screen:** when Jordan has two pets, does the home screen show both Signals, or does Jordan toggle between pets? The data model supports both; the UX has not been decided.
- **Onboarding iteration:** the current approach is minimum viable. The optimal onboarding flow will be determined by observing where first-week drop-off occurs in the MVP.
- **Android widget:** iOS widget is the first implementation. Android widget follows in a later sprint; principles should apply to both but implementation details differ.
- **Vet portal visual language:** the vet-facing surface has different users, different context, and different needs. It will inherit some but not all of these principles and will require its own design pass when scoped.

---

## Version History

| Version | Date | Summary |
|---------|------|---------|
| v2.5 | 2026-12-27 | Principle 9 gains one line, *the app may open* (CUL-3360). |
| v2.4 | 2026-11-08 | Copy Principles gain *The Owner Decides*: the data and a nudge, the owner decides, except a short floor that keeps direct words (CUL-2666, PM-approved; rulings in `docs/clinical-voice-inventory-2026-11.md` §R). |
| v2.3 | 2026-10-31 | Principle 6 rewritten: "Clinical grade, drawn in the house language: the patient leads, the maker signs" (CUL-2275 R-1, PM 2026-10-30). Adds: the report is paper, nothing on it moves; every absence rule prints on paper; one artifact, two layouts. Drops "severity averages" (contradicted spec rule 5). |
| v2.2 | 2026-10-30 | Principle 9 gains *A tap may answer once*: a tab answers the tap that chose it with one gesture from its own glyph, never a loop, never on its own, still under Reduce Motion (CUL-2251; PM ruled option 3 on 2026-10-28, wording approved 2026-10-30). The tick stays the only loop. |
| v2.1 | 2026-10-23 | Color: one accent becomes one action colour, indigo, and the hue table gives each hue one meaning (CUL-2145, D4 of CUL-1898; wording PM-approved 2026-10-23, building on G4 (C) of 2026-10-03). The trend line and chart paragraphs unchanged. |
| v2.0 | 2026-10-05 | Design v2 GA (CUL-1071; PM-approved 1a). Principle 3 revised: Home has two jobs, not a list of zones. Two principles added: 8, the data is the delight (with the five things every chart shows), and 9, motion is the record moving (the gestures as shipped, the tick's carve-out, Reduce Motion's three-way rule). The Motion section rewritten in that vocabulary (absorbing CUL-635's D4 line, and recording the Signal's flight, CUL-1077 (a)). Philosophy gains *Calm is not quiet*; Color gains the never-colour-alone chart rule; the lens shapes gain a fifth invariant (scope resets on a pet switch). Principles 1, 2 and 4 to 7 unchanged. |
| v1.1 | 2026-08-08 | Two Tier-2 additions from the Signal/Home design uplift (B-721, spec §10 — PM-approved). Principle 3 gains the S1 register-drop rule (richer evidence lives on the insight lane only; safety cards stay deliberately plain so plainness signals severity). Principle 5 gains the S6 quiet-is-labeled rule (a presence-gated surface labels its quiet in one explicit line, never shortens silently). No principle revised; both are additions. |
| v1.0 | May 2026 | Initial document. Core philosophy, seven design principles, visual language, copy principles, interaction principles. Based on product trio design session May 2026. |
