# Home, next: design inspiration from outside the pet category (2026-12)

**Date:** 2026-12-04 · **Status:** 🧊 Frozen point-in-time evidence capture. Corrections land additively in a dated §V addendum with inline ⚠ pointers (the CUL-671 convention). **Re-verify every product and platform claim at use.**

**Commissioned by:** the Home-next design discovery (parent session, 2026-12-04). The ask as relayed: the PM uses Culprit daily for their cat. They find the Signal cards repetitive and alarmist (the cards mostly tell them to take the cat to the vet, which they already do). They like Noticed but find it underdeveloped. They value seeing what the cat ate today on Home. Vet visits, documents and medicines sit under the pet profile. The floating + stays. They want to win on design and are open either to an all-in AI Home or to de-emphasising the Signal. The commission asked for products mostly outside the pet category, read through seven lenses, each with the one pattern, why it works, concrete details, what it could become in Culprit, and a link to visuals.

**Companion briefs (this is the delta; it does not repeat them):** `2026-08-home-screen-competitive-teardown.md` (22 pet and adjacent homes), `2026-08-home-screen-design-leadership.md` (curation-not-generation; parity as a launch gate; the Liquid Glass deadline), `2026-09-home-insight-fold-and-freshness-patterns.md` (collapse, dismiss, latching acknowledge; habituation), `2026-09-home-v2-inspirational-apps.md` (Things, Linear, Flighty's phase machine, Day One, Apple Journal, the condition-ordered module home, Copilot, Retro, Rise, Tide Guide's scrubbable curve, Moonlitt's sliders, Oura's "+"), `2026-09-how-we-feel-teardown.md` (why owners cannot place a pet on a pleasantness axis), `2026-10-empty-states-first-value.md`, `2026-09-engines-step-change.md` (the 110-evening vet ask), `2026-11-pet-memory-design-patterns.md`. Where one of those already carries a finding, this brief cites it `[prior brief]` and adds only what is new.

**Method:** one isolated research pass (the Sr. Product Designer lens), about 70 web calls on 2026-12-03 and 2026-12-04: searches, then fetches of primary pages where reachable (Apple Newsroom, Apple Developer "Behind the Design" and WWDC pages, App Store listing text and release notes, vendor blogs and help pages). About 35 products read. **No app was installed and no screenshot was opened.** Every layout claim is listing, help-page, vendor-blog or press grade and no stronger. Products are 2025–2026 unless marked older.

**Lane:** design evidence. The "In Culprit" lines are the transfer reads the commission asked for. They are **options for a mock round to draw, not rulings** (this folder's rule: evidence, not decisions). Each one names the standing rule it would touch, so that any conflict can go to the PM as a better-than-the-rule brief instead of being settled here. The ranking in §9 is an evidence-fit reading, also not a ruling.

**Evidence tags:** `[fetched]` the page body was read this pass and the quote comes from it (source table: verified **y**) · `[snippet]` rests on search-result excerpts because the page was blocked, JavaScript-rendered or not fetched (verified **n**, one notch weaker) · `[prior brief]` carried from a companion brief, not re-checked · `[repo]` read from this repository on 2026-12-04 · `[own]` a reading across sources, or an absence. **No universal negatives:** an absence reads "none of the N checked", with the method limit stated. Vendor claims are vendor claims.

**Fetch failures (retried or substituted once):** TechRadar's Tiimo review (no body returned), Huckleberry's Day View feature page (empty), WHOOP's press centre (403), Yahoo's hands-on with Apple's redesigned Health app (403), Finch's help centre (403), Rise's help centre (403), Android Authority's critique of Gemini's Daily Brief (403), Healthcare IT News on MyChart (403), Epic's MyChart post (no body), the FamilySleep listing (404), MacStories' Airbnb interview page (intro only).

**Naming note:** Culprit's brand rules ban one family of metaphor words in docs as well as code (`docs/culprit-in-app-brand-requirements.md` §1.4). Where a product below uses that vocabulary (one release note does), this brief describes the behaviour mechanically instead of quoting the word.

**Culprit today, for a reader who arrives cold** `[repo]`: Home runs, top to bottom, header date → cross-pet safety banner → Signal zone → appointment strip → trial strip or card → Today card (Noticed as its header, a day-count line, the day spine) → coverage door (`app/(tabs)/index.tsx`). Four tabs: Home, History, Foods and the pet's own tab (titled with the pet's name), plus the floating + (`app/(tabs)/_layout.tsx`, `FAB`). Vet visits, documents and medicines are reached through the pet tab. The app is light-only ([CUL-2228](https://linear.app/projectnyx/issue/CUL-2228)). Night grounds are reserved for surfaces where the app works on the pet's behalf: the Landing, the night moment and the 9pm Daily Recap (`docs/culprit-in-app-brand-requirements.md` §1.2). The Signal's own night ground closed light on 2026-08-08 (D8, same doc §7.5). Home may write only the Noticed answer and the appointment strip's resolution (`guards/homeWrites.test.ts`). A care-state spec that ends the repeating vet ask is build-ready (`docs/nyx-care-state-requirements.md`, v1.6, 2026-11-08) and `supabase/functions/generate-signal/careState.ts` exists; whether the PM's phone runs it was not checked.

---

## 0. The short version

1. **The interrupt is earned twice, and the first ask is a measurement, not a visit.** Apple's Vitals app learns a typical range over seven nights and notifies "the next morning" only when "multiple metrics are outside" it, naming ordinary causes first: "medications, elevation, alcohol intake, or even illness" `[fetched]`. Apple's hypertension notification reviews 30-day windows passively and, on "consistent signs", hands the wearer a bounded task: cuff readings twice a day for seven days, with reminders, then a conversation with a doctor `[snippet]`. Culprit's own replay counted the opposite shape: a vomiting card asking for a vet on 110 consecutive evenings, still asking after the visit `[prior brief; read with its ⚠ note on the replay ledger]`.
2. **A declared state changes the whole surface.** Gentler Streak's On a Break, Sick and Injured statuses swap in a wellbeing Path that "fully replaces the Activity Path" `[fetched]`. Apple lets a wearer pause rings for up to 90 days without breaking a streak `[snippet]`. Culprit already specs "with your vet"; the outside evidence is about how far such a state reaches.
3. **The best "today" surfaces are time rails, not checklists.** Tiimo, the App Store's iPhone App of the Year 2025 `[snippet]`, greys the past so "you can focus on what comes next" and moves "slowly and subtly, designed to guide attention rather than demand it" `[fetched]`. Ate 6.0 (2026-11-15) added a Day view of meal photos and says it has no "'good' and 'bad' foods" `[fetched]`. MacroFactor calls itself "adherence neutral" `[fetched]`. Cubby draws a baby's day as a 24-hour clock, "dark by default for the 3am nursery" `[fetched]`.
4. **Trusted AI is typographically marked and bounded.** Granola sets AI text in gray against the user's black `[snippet]`. Apple italicised its notification summaries and labelled them beta after false headlines `[snippet]`. Bevel's 2026-11-26 release promised "clearer next steps" and made AI messages archivable `[fetched]`. Gemini's Daily Brief (I/O, May 2026) is a bounded morning object from which any item can open a chat `[snippet]`. WHOOP members complain that nearly every data point becomes a verdict on their day `[snippet]`.
5. **2026's award taste.** At the 2026 Apple Design Awards, grug won Delight and Fun for a hand-drawn engine across the whole app ("make the useful thing feel small enough to start"), Moonlitt won Interaction for "best-in-class Liquid Glass integration", and Tide Guide won Visuals and Graphics for "full-screen charts ... filled with custom animations" and a "sky-matching palette" `[fetched]`. The 2026 App Store Award finalists (2026-11-18) include Raylie, (Not Boring) Camera, Bevel, Moonlitt and Things 3 `[snippet]`.
6. **Delight that cheapens is well documented.** Finch's bird that "missed me" pushed a 2026 reviewer away `[fetched]`. Cal AI sells a $0.99 Streak Restore `[fetched]`. Robinhood dropped its confetti under a regulator's complaint `[snippet]`. Delight that holds is tactile and bounded: (Not Boring) Habits' press-and-hold `[fetched]`, Airbnb's house icon whose door opens and porch light turns on `[snippet]`, Pokémon Sleep's morning reveal designed not to reward schedules `[snippet]`.
7. **IA consolidates around a front page.** Oura cut five tabs to three and modelled Today on a news app's "Top Stories" page `[fetched]`. Apple's Health redesign adds Insights (a "summary that updates throughout the day") and Longevity tabs `[fetched]`, still in beta in the last source read `[snippet]`. Clue's relaunch shipped without pill reminders `[snippet]`: parity is the price of consolidation.
8. **Night grounds are instruments read in the dark** (Cubby, Endel, Tide Guide, Moonlitt). Culprit has ruled on this twice (light-only; the Signal's night ground closed on persona and clinical evidence), so a night Home is a better-than-the-rule question, not a free choice (§8.4).

---

## 1. Roster at a glance

| Product (grade) | Lens | The one pattern | When | See it |
|---|---|---|---|---|
| **Apple Vitals** (support, y) | 3, 4 | Learn a personal range, interrupt only when several measures leave it, list ordinary causes first | watchOS 11 (2024); page 2026-09-14 | support.apple.com/120142 |
| **Apple hypertension notifications** (support + newsroom, n) | 3 | Passive 30-day review → a bounded 7-day measuring task → talk to a doctor | 2025 | support.apple.com/guide/watch/apd7c37bb802 |
| **Apple Health redesign** (newsroom, y; beta status, n) | 3, 5 | Insights tab with a summary that updates through the day; Readiness in four plain labels | 2026-09 (iOS 27.2 beta) | apple.com/newsroom 2026-09 |
| **Apple Activity** (newsroom + support, n) | 1, 4 | Pause rings without losing the streak; five Training Load bands against your own baseline | watchOS 11 | apple.com/newsroom 2024-06 |
| **Oura** (blog, y; 2025 coverage, n) | 5, 3 | Today as "Top Stories"; five tabs to three; one big thing a day | 2024-10; refreshed 2025-10 | ouraring.com/blog/new-oura-app-experience |
| **WHOOP** (n throughout) | 3 | Proactive check-ins before events; the "verdict on my day" complaint | 2025-10; 2026-05 | androidheadlines.com 2026-05 |
| **Bevel** (listing, y) | 3, 7 | AI messages with "clearer next steps", archivable; a ground tied to a live outdoor condition | v3.3.2, 2026-11-26 | apps.apple.com id6456176249 |
| **Gemini Daily Brief** (n) | 3 | A bounded morning digest; tick items off; open a chat from an item | 2026-05; free in US by 2026-09 | gemini.google/overview/daily-brief |
| **Granola** (n) | 3 | AI text in gray, the user's text in black | 2024 | granola.ai/blog/announcement |
| **Apple notification summaries** (n; cautionary) | 3 | Italics and a beta label after false summaries | 2025-01 | macrumors.com 2025-01-16 |
| **Stoic, Rosebud** (n) | 2, 3 | Prompts from recent entries (on-device); a Sunday round-up | 2025–2026 | apple.com/newsroom 2025-09 |
| **Tiimo** (listing + maker article, y; award, n) | 1, 6 | The day as a colour timeline; the past greys; slow motion | App of the Year 2025 | apps.apple.com id1480220328 |
| **Structured** (n; ADA finalist, y) | 1 | A timeline with Replan for missed tasks | 2026 | apps.apple.com id1499198946 |
| **Ate** (listing + Apple story, y) | 1, 4 | A Day view of meal photos; no good or bad foods | v6.0, 2026-11-15 | apps.apple.com id1164976477 |
| **MacroFactor** (maker page, y) | 1 | "Adherence neutral": meets you where you are | 2024–2026 | macrofactor.com/dashboard-revamp |
| **Cal AI** (listing, y; foil) | 1 | A paid Streak Restore | 2026 | apps.apple.com id6480417616 |
| **Huckleberry** (listing, y) | 1 | A prediction on the home; quick timer, then optional detail; caregiver sync | 2026 | apps.apple.com id1169136078 |
| **Cubby** (listing, y) | 4, 7 | The day as a 24-hour clock; dark by default | 2026 | apps.apple.com id6784482213 |
| **Gentler Streak** (listing + Sketch interview, y) | 1, 2, 6 | Declared statuses replace the path; a daily status as "a love letter from your heart" | 2024–2026 | apps.apple.com id1576857102 |
| **grug** (Apple Behind the Design + ADA, y) | 2, 6 | A hand-drawn engine as the identity; "small enough to start" | ADA 2026 | developer.apple.com/news/?id=ux44ymcr |
| **Tide Guide** (ADA, y) | 4, 7 | Full-screen charts with custom animation; a sky-matched palette | ADA 2026 | apps.apple.com story id1896567319 |
| **Moonlitt** (ADA, y) | 7 | Best-in-class Liquid Glass; date and time sliders `[prior brief]` | ADA 2026 | ADA 2026 newsroom |
| **Flighty; Citymapper; Wakeout** (Apple developer pages, y) | 3, 6 | One line per flight; quiet until things go wrong; phases | 2022 (Flighty updated since) | developer.apple.com/news/?id=970ncww4 |
| **Raylie** (listing, y) | 4, 6 | A boarding pass becomes a timeline of moments; every trip a page | 2026 finalist | apps.apple.com id6793443320 |
| **(Not Boring) Habits, Camera** (Apple developer page, y; Camera, n) | 6 | Game-grade feedback on a checkbox; press-and-hold | Habits older; Camera 2026 finalist | developer.apple.com/news/?id=9ab1g4r3 |
| **Airbnb 2025** (n) | 6 | Icons that act out their meaning once | 2025-05 | itsnicethat.com 2025-05 |
| **Pokémon Sleep** (n) | 2, 6 | A morning reveal shaped by the night; schedules not rewarded | 2023– | corporate.pokemon.co.jp |
| **Finch** (Slate review, y; limit) | 2, 6 | A pet that misses you | review 2026-09-06 | slate.com 2026-09 |
| **Robinhood** (n; limit) | 6 | Confetti removed under regulatory complaint | 2021 (older) | cnbc.com 2021-03-31 |
| **Co–Star, Endel** (n) | 7 | The editorial void voice; generative thin lines on black | ongoing | listings |
| **Clue; MyChart** (n) | 5 | Relaunch without parity; a feed home of to-dos | relaunch undated here; MyChart 2020– | helloclue.com |
| **iOS 26 / 27 platform** (WWDC26 pages, y; tab bar, n) | 5, 3 | Tab bar accessory and search tab; widgets via App Intents; Siri entity schemas; Live Activities "prioritize the key things over time" | 2025–2026 | developer.apple.com/wwdc26/guides/ios |

---

## 2. Lens 1: a today surface that shows what was logged and what was not, without guilt

### 2.1 Tiimo: the day as a colour timeline, the past greyed

- **The pattern.** The day is a vertical flow of colour blocks. What is past goes grey, what is next stays in focus, and two zoom levels sit a pinch apart.
- **Why it works.** It turns "what have I failed to do" into "where am I in the day". Grey is a position, not a judgement.
- **Details.** The maker's sensory-design article: the timeline "presents your day as a clear flow where past tasks become greyed out so you can focus on what comes next"; the greying gives "gentle visual hierarchy without harsh contrasts"; "Animations move slowly and subtly, designed to guide attention rather than demand it"; users can "control all sounds and haptic feedback" and "toggle dyslexia-friendly fonts" `[fetched]`. The app assigns each item a colour and an emoji, and a pinch moves between a glance view (morning, day, evening) and an hourly timeline `[snippet]`. Listing: "Gentle reminders, a focus timer and routines that help you start, and finish"; Live Activity timers with task icons (v3.67.0); 4.6 from 22K ratings `[fetched]`. Apple's editors describe "a timeline of soothing colours"; iPhone App of the Year at the 2025 App Store Awards (2025-12-04) `[snippet]`.
- **In Culprit (option).** The Today card becomes the pet's day rail: overnight, morning, afternoon and evening bands at glance size, each logged event a mark in its band (a meal photo or `MealMark`, a vomit pip, a dose tick), the elapsed part dimmed, the next due thing (tonight's dose, the trial's evening meal) in focus. A band with nothing in it says "nothing logged" in plain ink. A tap opens the hourly spine History already draws.
- **Touches.** C-3 (a coverage fact renders the un-logged span only); the notification brief's NV-G9 (no software-only logger asserts a missed event from a missing log) `[prior brief]`; `components/dayRow/` is Home's and History's only day row (`guards/dayRowOneWay.test.ts`), so a rail is built from `lib/dayNodes.ts` or is a spec change.
- **See it.** https://apps.apple.com/us/app/tiimo-to-do-list-planner/id1480220328 (screenshots).

### 2.2 Ate: what you ate, as photos, with no verdict

- **The pattern.** Food appears as the food itself, in the order it was eaten, with no score.
- **Why it works.** A photo strip answers "what did I eat today" at a glance and carries no moral load. The app's own language removes the verdict before the user can feel one.
- **Details.** v6.0 (2026-11-15): "a completely new Day view show your photos, with each pillar in its own color"; the journal "becomes a visual timeline"; "Calories and macros are there if you want to learn from them, never to set rules"; "Patterns over perfection. Awareness over restriction."; AI can be switched off under Smart Features and the journal still works; 4.8 from 10K ratings `[fetched]`. Apple's editorial story: "There's no calorie counting or 'good' and 'bad' foods here" `[fetched]`.
- **In Culprit (option).** A meal strip inside Today: each meal as its photo or `MealMark`, its time and its finished, partial or refused state, in log order. Tapping a past meal offers the same food again (Principle 2, confirmation over entry). This is the PM's "what she ate today", drawn.
- **Touches.** Intake is not preference: a refused meal is shown as a fact and is never softened ("picky"). Home's write classes: a one-tap re-log written on Home would be a third class (a Tier-2 amendment, `guards/homeWrites.test.ts`); a tap that opens the existing log flow prefilled is not.
- **See it.** https://apps.apple.com/us/app/id1164976477 · https://apps.apple.com/story/id1517485916

### 2.3 Huckleberry and Cubby: loggers built for one hand at 3am

- **The pattern.** Capture is two steps at most, the second optional, and the home carries one forward-looking line.
- **Why it works.** A tired caregiver with one free hand is Culprit's Jordan at the moment of event. The prediction gives a reason to open the app that is not guilt.
- **Details.** Huckleberry: SweetSpot "predicts your baby's ideal nap and sleep times"; "Sync with multiple caregivers across devices"; the SweetSpot widget "now refreshes without opening the app" and the timer's Lock Screen card "no longer flickers" (v0.9.317, 2026-11-18); "Sleep summaries, history, and averages"; 4.9 from 80K ratings `[fetched]`. A screen-by-screen showcase: logging "starts with a quick timer", followed by an "optional, detailed follow-up screen" `[fetched, secondary]`. Cubby: "Two taps log a bottle, a nursing session or a diaper"; "Each baby gets their own log; switch with a tap"; a Lock Screen Live Activity; "Dark by default for the 3am nursery" `[fetched]`.
- **In Culprit (option).** The + already follows the two-step shape (Principle 1). The transferable part is the forward line: "next meal around 6", or "dose 4 of 10 tonight", as a schedule echo of what the owner set up.
- **Touches.** A schedule echo is safe; a predicted symptom is not (n=1 never reassures, and nothing in the engine predicts). The medication dose spec: reaching the target dose never says completion.
- **See it.** https://apps.apple.com/us/app/huckleberry-baby-child/id1169136078 · https://apps.apple.com/app/id6784482213

### 2.4 MacroFactor and Structured: missing becomes fillable, never failed (Cal AI as the foil)

- **The pattern.** A gap is a slot you can still fill. Nothing turns red, nothing is lost.
- **Why it works.** Logging decays when every gap reads as failure. Repair keeps the record honest because the owner is not punished for backfilling.
- **Details.** MacroFactor: "MacroFactor is adherence neutral, and that means that it will meet you where you are"; the dashboard "communicates personalized insights in a colorful yet adherence-neutral way"; "When a user meets their target, the target line is highlighted"; insight clusters over 3, 7, 14, 30 and 90 days; the team avoids "shaming, judgment" `[fetched]`. Structured: Pro's Replan "automatically reschedules missed or forgotten tasks" `[snippet]`; an Inclusivity finalist at ADA 2026 `[fetched]`. The foil: Cal AI's listing sells "Streak Restore" at $0.99 among its in-app purchases (378K ratings) `[fetched]`.
- **In Culprit (option).** An unlogged breakfast is a quiet slot that opens the log flow with the usual food prefilled and the time set to "found later" semantics. No red, no streak, no "missed".
- **Touches.** Medicines are the exception: a late-logged dose needs the who-gave stamp and must never prompt a second dose (the medication brief's double-dose finding `[prior brief]`).
- **See it.** https://macrofactor.com/dashboard-revamp/ · https://apps.apple.com/us/app/cal-ai-calorie-tracker/id6480417616

### 2.5 Apple Activity: pause, and goals that differ by day

- **The pattern.** The user can declare that the normal expectation does not apply for a while, and the record keeps its continuity.
- **Details.** Pause rings for up to 90 days without breaking the award streak; set a goal per day of the week, or "Change for Today" `[snippet]`.
- **In Culprit (option).** An "away" state (boarding, a sitter) so days without logs read as away, not as gaps. The same move supports "with your vet" (§3.2, §4.1).
- **Touches.** A declared state may silence an ask, never a safety finding: the fold brief's finding that "the condition governs the state; the policy is not the user's to set" `[prior brief]`.
- **See it.** https://support.apple.com/en-us/guide/watch/apd29b30023c/watchos

---

## 3. Lens 2: a daily qualitative check-in worth doing (for Noticed)

### 3.1 grug: the engine is the identity

- **The pattern.** One small daily object, drawn entirely in the app's own hand, so the ritual feels like a place rather than a form.
- **Why it works.** The team's own account: "If we had compromised on the handwritten engine early, grug would probably feel like a quote app with a cute font. Instead, it feels like its own little world." `[fetched]`
- **Details.** "We built a font-drawing canvas directly inside grug, then built a rendering engine that could use those drawings as a custom type system." "The imperfection is intentional. The roughness sets the stage for grug's character and for the idea behind the app: make the useful thing feel small enough to start." The character "wasn't just decoration": people "started speaking back to us in grug's voice". The most meaningful feedback: that grug "makes the morning feel a little lighter" `[fetched]`. Apple's citation: "a playful way to discover and embrace daily wisdom" (Delight and Fun winner, ADA 2026) `[fetched]`.
- **In Culprit (option).** Noticed drawn in Culprit's own hand: the species words set in the brand's display face, the pet's photo or the moon mark as the frame, the Whorl stroke as texture. One object, not a row of chips on a card.
- **Touches.** Brand and taste are the PM's (the kept list). Legibility at the largest text size. Noticed's definition holds: a closed, species-keyed set of observed words, not mood, no streak, "Nothing unusual" as an observed answer, none for species "other" (`docs/nyx-daily-look-requirements.md`).
- **See it.** https://developer.apple.com/news/?id=ux44ymcr

### 3.2 Gentler Streak: a daily status written as care, and statuses the user declares

- **The pattern.** The top of the main tab is a daily status from the body's side, and the user can declare a state (On a Break, Sick, Injured) that changes what the app expects.
- **Why it works.** The app stops measuring the user against a goal that no longer applies, and says so in its own voice.
- **Details.** Listing: switching to On a Break, Sick or Injured makes the wellbeing line a Path that "fully replaces the Activity Path"; the Path shows "the steady stretches, the pauses, the returns" over daily, 10-day and 30-day views; "Rest days keep your streak alive"; "No scores to chase, no rings to close"; a Morning Check-In described as "a gentle, data-driven heads-up"; "weekly, monthly and yearly recaps"; 4.7 from 8.9K ratings; ADA 2024 Social Impact `[fetched]`. The team's interview: the illustration and daily status at the top of the Streak tab are "essentially a love letter from your heart"; copy aims to be "supportive but not cheesy, motivating but not fake-hyped" `[fetched]`.
- **In Culprit (option).** Noticed's answer and the care state become the top of Today: a declared "with your vet" or "on a diet trial" swaps the Signal's asking register for the plan's keeping register (§4.1).
- **Touches.** The care-state spec's return rule is the safety exception the outside pattern lacks: a concern comes back only on a tested change in the record (`docs/nyx-care-state-requirements.md`). Gentler still keeps a streak; Culprit's no-streak stance stands `[prior brief]`.
- **See it.** https://apps.apple.com/us/app/gentler-streak-workout-tracker/id1576857102

### 3.3 Pokémon Sleep: a morning reveal shaped by the night

- **The pattern.** The first open of the day shows what the night produced, once.
- **Details.** The morning reveal depends on sleep quality; the developers report they avoided rewarding schedules (helping users sleep well rather than catching different creatures by sleep time); a sleep researcher advised; the publisher's own survey says 83% of long-term Japanese players looked forward to waking up (self-reported) `[snippet]`.
- **In Culprit (option).** The first open after the 9pm Recap shows the overnight record as one composed line or object ("Overnight: nothing logged" or "Overnight: 1 vomit, found 6:40"), not a feed.
- **Touches.** A reveal must never feel like a reward when the night held a symptom: never reward a symptom, and safety stays silent (no haptic, no flourish; `guards/haptics.test.ts`).
- **See it.** https://corporate.pokemon.co.jp/en/topics/detail/110.html

### 3.4 Stoic and Rosebud: prompts from recent entries, and a weekly read-back

- **Details.** Apple's Foundation Models showcase: Stoic generates "hyperpersonal" prompts from recent entries, on device; after a low mood or poor sleep it shows "an encouraging, compassionate message" `[snippet]`. Rosebud: a Sunday "weekly round-up" with three top insights and three "weekly wins"; long-term memory sits in a paid tier `[snippet]`.
- **In Culprit (option).** A Sunday read-back of the week's Noticed words with their counts, inside the Recap.
- **Touches.** The How We Feel teardown's transfer rules: no state colour, no causal review sentence `[prior brief]`. A compassionate line about the owner's week is fine; a reassuring line about the pet's health is not (n=1). Paid memory collides with Pets > $.

### 3.5 Finch: the check-in that wants you back (the limit)

- **Details.** Slate (2026-09-06): Finch "adopts a helpful no-punishment philosophy", yet its reactions include "a notification from the bird telling me it missed me"; the reviewer found that the more the bird wanted her back, the less she wanted to return; the daily check-in is an either/or quiz `[fetched]`.
- **Read.** A companion whose needs the user must meet turns a ritual into an obligation. For Culprit the real pet already has needs; the app should never add its own.

### 3.6 What the lens says for Noticed `[own]`

Across grug, Gentler Streak, Pokémon Sleep and the How We Feel teardown, the check-ins that last share four traits: one object rather than a form; an answer that takes one touch; something comes back to the user later (a week strip, a recap, a reveal); and the object is drawn in the product's own hand. Today's Noticed has the first two and lacks the last two. Options for a mock round: the week's words as a quiet strip under the object; the answer written into Today's rail at its time; a hold-to-confirm "I looked" with a completion beat; and the Sunday read-back in the Recap.

---

## 4. Lens 3: AI that earns the right to interrupt

### 4.1 Apple Vitals and hypertension notifications: earn it twice, then ask for a measurement

- **The pattern.** Silence until the person's own baseline is broken on more than one measure; then a next-morning notice that lists ordinary causes first; for the serious case, a bounded measuring task before any clinical step.
- **Why it works.** The interrupt is rare, explained and actionable. The user does something concrete instead of absorbing an open-ended worry.
- **Details.** Vitals: "Wear your Apple Watch to sleep for 7 days to establish your typical range." "If multiple metrics are outside of your typical range, you get a notification the next morning." "Factors such as your medications, elevation, alcohol intake, or even illness can impact your metrics." A States view counts days in a "High, Typical, or Low range" (page dated 2026-09-14) `[fetched]`. Hypertension: the algorithm reviews 30-day periods in the background and notifies on "consistent signs"; the wearer is then asked to log blood pressure twice a day for 7 days, with reminders after waking and before bed; Apple says the feature does not replace talking with a doctor and is not for people already diagnosed `[snippet]`.
- **In Culprit (option).** The Signal's trend lane speaks when two streams leave the pet's own band (vomits up and meals finished down, say), at most once a morning, with logged causes first (a food change, a new medicine). Its first ask is a measurement the owner can do: weigh her this week, photograph the next vomit, rate the next three meals. The vet ask, when it comes, arrives with those measurements attached (the Rundown). Once the owner declares "with your vet", the ask retires (§3.2).
- **Touches.** Clinical thresholds are persona-ratified. A single red flag still escalates on its own; the agreement gate applies only to trend findings (§9.1, counterexample 1). Principle 3: safety and concern findings lead and are never dropped.
- **See it.** https://support.apple.com/120142 · https://support.apple.com/guide/watch/apd7c37bb802

### 4.2 Apple Health's Insights tab and Readiness: a summary that moves, labels that advise

- **Details.** Apple Newsroom (2026-09-09): "The new Insights tab surfaces timely health information with a summary that updates throughout the day." "A new For You section delivers personalized recommendations and relevant articles based on a user's data." Readiness is a 0–10 score with four labels, "Recover", "Pace Yourself", "Ready" and "Go For It", updated through the day with its drivers shown. Example insight titles: "Cardio Fitness Trending Up", "A Good Night's Sleep". A Longevity tab adds Health Age `[fetched]`. The redesign was in the iOS 27.2 developer beta in September; one report says it will not ship with the first public 27.2 release, and it needs an Apple Intelligence iPhone set to US English `[snippet]`.
- **In Culprit (option).** A Today summary that changes as the day's record changes (not a fixed card that waits for 9pm). The labels are the transferable craft: advice in two words, not a verdict.
- **Touches.** A single Readiness-style score for a pet would be a verdict (the HWF teardown: no state colour `[prior brief]`; n=1). Titles like "A Good Night's Sleep" are reassurance headlines; Culprit's absence-is-not-wellness rule forbids their pet equivalent.
- **See it.** https://www.apple.com/newsroom/2026/09/apple-advances-health-and-fitness-capabilities-using-apple-intelligence/

### 4.3 Oura: one thing a day, chosen by the time of day

- **Details.** Oura's own account (2024-10-03): the designers wanted Today to work like the "Top Stories" page of a news app; "Depending on the time of day (or night) you open the Oura App", it surfaces an insight; five tabs became three (Today, Vitals, My Health) `[fetched]`. The October 2025 refresh is described as built around "One Big Thing" each day, with the main score, a readiness snapshot and any unusual metrics; Advisor gained access to meals and trends `[snippet]`.
- **In Culprit (option).** Home as a front page with one lead story chosen by the hour: overnight in the morning, the meals and the dose in the day, the Recap at night.
- **See it.** https://ouraring.com/blog/new-oura-app-experience/

### 4.4 WHOOP: check-ins before events, and the verdict complaint

- **Details.** A press release of 2026-05-08 announced "upcoming" Proactive Check-Ins (nudges before a big event or after long travel) alongside My Memory and paid clinician video; rollout dates are unclear `[snippet]`. An October 2025 review describes a denser Home with Coach moved to the bottom-right of the bar `[snippet]`. Community threads: the Daily Outlook reads as rule-based; Memory preferences are ignored the next day; nearly every data point is turned into a judgement about the day; members ask to control when the coach may contact them `[snippet]`.
- **Read.** An event-anchored check-in has a clear reason to exist (a vet visit tomorrow: what to bring, what to weigh). A verdict on every datum is the failure the PM describes.

### 4.5 Bevel Intelligence: next steps, and a place to put them

- **Details.** v3.3.2 (2026-11-26): "Improved Bevel Intelligence messages to be more insightful and actionable, with clearer next steps for your day"; the same release lists "Bevel Intelligence message archiving" and a refreshed Home with dynamic backgrounds tied to the user's current outdoor conditions; 4.8 from 18K ratings; a 2026 Apple Watch App of the Year finalist `[fetched; finalist, snippet]`. A reviewer cancelled the paid AI tier over "vague, unhelpful guidance" `[snippet]`.
- **In Culprit (option).** Every AI line can be put away into a named home (the finding's page in the record), never into nothing. This matches the fold brief's finding that every reversible hide checked keeps a named home `[prior brief]`.
- **Touches.** Pets > $: a paid AI tier for care would collide.

### 4.6 Gemini Daily Brief and Linear Pulse: bounded briefings, chat anchored to an item

- **Details.** Gemini's Daily Brief (I/O, May 2026) is described as a personalised digest meant to be the first stop each morning, pulling from mail, calendar and tasks, prioritising items and suggesting next steps; items can be ticked off, flagged as helpful, or opened as a chat; Gemini Live can read it aloud; it lost its subscription requirement in the US by September 2026; Android Authority was sceptical, recalling a dropped "Daily Hub" `[snippet]`. Linear's Pulse delivers a personal AI summary daily or weekly, with an audio version `[snippet; prior brief]`.
- **In Culprit (option).** A morning brief with an end ("that's everything since last night"), in which any line offers "Ask about this", opening Ask already scoped to that line. Chat is entered from an item, never as a blank box on Home (in none of the 19 homes the September brief checked is a chat box the hero `[prior brief]`).
- **Touches.** Ask's caps and consent (`docs/nyx-ask-requirements.md`); the server enforces each owner's AI consent answer.
- **See it.** https://gemini.google/overview/daily-brief

### 4.7 Granola and Apple's summaries: the AI register

- **Details.** Granola's AI notes are written in gray "to differentiate them from your own notes, in black" (TechCrunch, 2024-05-22) `[snippet]`. After false news summaries in January 2025, iOS 18.3 paused news summaries, set the remaining summaries in italics and added a warning that the feature is in beta and may contain errors; Reporters Without Borders said the change "doesn't fix the problem at all" `[snippet]`.
- **In Culprit (option).** The record's facts in ink; any model-written sentence in a second register (a muted ink or the display face's italic) with its sources one tap away.
- **Touches.** A register marks provenance; it does not make text safe. The vet-report AI brief's rule stands: facts, numbers, selection and must-say clauses stay in code `[prior brief]`.

### 4.8 The platform: iOS 27

- **Details.** WWDC26's iOS guide: "Refreshed materials, refined typography, and updated tab and navigation bars unify Apple platforms while letting your app keep its identity"; "widgets can now be customized through App Intents and dynamic styling"; "Entity schemas contribute your app's content to the Spotlight semantic index, so Siri can surface it with attribution back to your app"; "The new View Annotations API lets you map your views to entities so people can reference and act on what's on screen conversationally"; apps in the Small Business Program with under 2 million first-time downloads can use Apple's next-generation models on Private Cloud Compute "at no cloud API cost" `[fetched]`.
- **In Culprit (option).** Voice capture through Siri ("log her usual breakfast"); "ask about this" from any on-screen card through View Annotations.
- **Touches.** CLAUDE.md keeps the correlation engine and PDF generation server-side; an on-device or Apple-hosted model may phrase, but whether it may read the record is a consent and privacy question (the kept list).

### 4.9 What the evidence says about "all-in AI" against "de-emphasise the Signal" `[own]`

The two directions converge in the evidence. The products that interrupt well are quiet by default and loud on departure (Vitals, hypertension, Flighty's "we really have to shine when things go awry" §7.5); the AI products that are trusted are bounded (a brief with an end) and marked (a register); the ones criticised turn every datum into a verdict (WHOOP threads) or give vague advice behind a paywall (Bevel reviews). WHOOP replaced its chatbot hero with a briefing `[prior brief]`. On this evidence the choice is less "AI or not" than "a permanent card that must say something every evening, or a bounded brief that may say nothing new". Principle 3 still makes a real safety finding lead whatever the shape.

---

## 5. Lens 4: ambient visualisation of the day and the week

### 5.1 Cubby: the day as a 24-hour clock

- **Details.** "Cubby draws your baby's day as a 24-hour clock." "Sleep shows as arcs, feeds as spokes, changes as pips on the rim." Lock Screen and Home Screen widgets (4.27) `[fetched]`. A second baby tracker (FamilySleep) describes a "smart 24-hour day clock" `[snippet]`; its listing returned 404.
- **Why it works.** Spacing on a clock is a rhythm a parent reads without numbers: a long arc is a long sleep, crowded spokes are a cluster.
- **In Culprit (option).** A day mark: meals as spokes, vomits and stools as pips on the rim, doses as ticks, the Noticed answer as a dot at its time. Compact in daylight on Today; full size on the 9pm Recap's night ground, where night is already ruled.
- **Touches.** `docs/nyx-chart-standard.md` (a row before it ships); Principle 8 (hours labelled, readable without a legend); `components/charts/DayMark` exists, so this extends or replaces a shipped primitive; Principle 9 (a "now" marker updates on open; it never sweeps).

### 5.2 Tide Guide and Moonlitt: instruments with one form that re-lights

- **Details.** ADA 2026: Tide Guide's "full-screen charts are filled with custom animations"; the jury also credits its "Liquid Glass integration, aquatic theme, and sky-matching palette". Moonlitt "provides an elegant interface for tracking celestial events" with "best-in-class Liquid Glass integration" `[fetched]`. The scrubbable curve and the date sliders are in the September brief `[prior brief]`.
- **In Culprit (option).** One stable form per surface whose content moves with the record, instead of new sentences each evening (§9 rank 14).

### 5.3 Apple Training Load and Vitals states: bands against your own baseline

- **Details.** Training Load compares the last 7 days with the last 28 and names the result "well below, below, steady, above, or well above" (2024) `[snippet]`. Vitals counts days in a "High, Typical, or Low range" `[fetched]`.
- **In Culprit (option).** A "compared with her usual" band beside a symptom or intake count: more than her usual, about her usual, fewer than her usual.
- **Touches.** A usual can itself be abnormal (§9.1, counterexample 2): the band never sits alone on a symptom stream above a clinical floor.

### 5.4 Gentler Streak's Path and MacroFactor's windows: the long view as a line with pauses

- **Details.** Gentler's Path shows "the steady stretches, the pauses, the returns" at daily, 10-day and 30-day scales `[fetched]`; MacroFactor groups changes over 3, 7, 14, 30 and 90 days `[fetched]`.
- **In Culprit (option).** History's long view drawn as a line whose gaps are visible pauses, at two or three fixed windows (the filter rule: 2–3 fixed windows take a `SegmentedControl`).

### 5.5 Raylie: a timeline of moments, and every trip a page

- **Details.** "Raylie turns your boarding pass into a timeline of everything you will see out the window." "Every event says when it happens and which window to look out of." "Raylie draws the planet as it is right now." "Your route arcs across it, and you can spin the globe to any point on your flight." "Attach the photos you took, and every trip becomes a page worth coming back to." A Lock Screen Live Activity in the air. 4.5 from 6 ratings on the listing read `[fetched]`; a paid tier unlocks the full flight history `[snippet]`; a 2026 iPhone App of the Year finalist `[snippet]`.
- **In Culprit (option).** A closed diet trial, an ended course or a vet visit becomes a page: what was logged, what the vet said, the photos.
- **Touches.** Pets > $ (history stays free); the medication history spec (an ended course never says "complete").

### 5.6 Bevel's Energy Bank: the composite-score caution

- **Details.** "Bevel combines recovery, sleep, strain, and stress into a single metric to show how your energy builds and drains" `[fetched]`.
- **Read.** A single composite reads as a verdict. For a pet it would collide with n=1 and with the HWF finding against state colour `[prior brief]`. Leave it.

---

## 6. Lens 5: one app, not a home plus a profile with drawers

### 6.1 Oura: five tabs to three, Today as the front page

- **Details.** "five tabs (Home, Readiness, Sleep, Activity, and Resilience)" became "three new tabs: Today, Vitals, and My Health"; Vitals holds the core metrics and baselines; My Health holds long-term trends and shareable reports `[fetched]`.
- **In Culprit (option).** Today (the front page) · Record (History and Foods) · Care (vet visits, documents, medicines, the trial, appointments, the report and the Rundown) · the pet. The + stays the one capture.

### 6.2 Apple Health: Insights and Longevity as places

- **Details.** The redesign adds Insights (the daily summary, For You) and Longevity (long-term analysis, Health Age, lab results) `[fetched]`.
- **Read.** The split is by horizon: today's read in one place, the long record in another, and documents (labs) beside the long record.

### 6.3 MyChart and WHOOP: to-dos on the front page; the coach in the bar

- **Details.** MyChart's home was described by Epic in 2020 as news-feed-inspired, with actions to take; six shortcuts sit at the top by default and can be changed; the listing now mentions "a more personalised homepage experience" `[snippet]`. WHOOP moved Coach into the bottom bar `[snippet]`.
- **Touches.** A shortcut grid on Home is a navigation menu, which Principle 3 rules out. A to-do that exists because the record needs it (a dose due, an appointment to confirm) is not.

### 6.4 Clue: the price of consolidation

- **Details.** Clue's relaunch FAQ: pill reminders (the yellow dots in the Cycle View and their notifications), Analysis averages and Recurrent Symptoms were temporarily unavailable, and the relaunch did not carry every feature of the old app `[snippet]`.
- **Read.** Matches the design-leadership brief's Sonos finding: capability and accessibility parity are launch gates `[prior brief]`.

### 6.5 The platform's IA shapes (iOS 26 and 27)

- **Details.** iOS 26: a bottom accessory sits above the tab bar and moves inline with it when the bar minimises; search can be its own separated tab; the bar can minimise on scroll, an effect Apple asks developers to use with purpose; as of iOS 26.1 there was no supported way to hide the accessory programmatically `[snippet]`. iOS 27: "updated tab and navigation bars" `[fetched]`. The React Native native-tabs path was alpha at the last check `[prior brief]`.
- **In Culprit (option).** The + as the bottom accessory (present on every tab, inline when the bar minimises) or kept as the floating button the PM likes; Care as a tab rather than a section under the pet.
- **Touches.** Scope and IA are the PM's (the kept list); NativeTabs maturity; parity (§6.4).

### 6.6 What the IA evidence adds up to `[own]`

Every consolidated health app checked (Oura, Apple Health, MyChart, WHOOP) gives today's read one place and the long record another, and none of the four keeps clinical documents inside a profile screen. Culprit's pet tab holds identity, settings, visits, documents and medicines together. One evidence-fit option is a Care place built around the vet relationship (the next appointment, the last visit and what the vet said, the documents, the medicines and the trial), with the pet tab keeping identity and settings.

---

## 7. Lens 6: delight (motion, haptics, completion, characters) and where it cheapens

### 7.1 (Not Boring): game-grade feedback on a checkbox

- **Details.** Andy Allen: "How do we take principles and techniques from games — the haptics and sounds and particle animations — and apply them to something as basic as a checkbox?" On press-and-hold: "we needed feedback that told you you needed to keep holding." "We added maybe six or seven things in the checkbox, but most games probably have two or three times that for any one interaction." "Minimalism is a fun place to visit for me, but it's not somewhere I want to live." `[fetched]` The Camera plays one of about a dozen variants of each click `[snippet]` and is a 2026 iPhone App of the Year finalist and an ADA 2026 Visuals finalist `[snippet; fetched]`.
- **In Culprit (option).** Noticed's commit as a held press with layered feedback through `lib/haptics.ts`; the completion beat names what was written.
- **Touches.** A symptom commit is a soft impact, never a success; safety stays silent; a tap may answer once.

### 7.2 grug: see §3.1. The lesson for delight is that the drawn engine, not an added mascot, carries the warmth.

### 7.3 Airbnb (2025): icons that act out their meaning, once

- **Details.** A row of animated top buttons; tapping the house icon opens its small front door and turns on the porch light (Bloomberg, via search excerpt); illustration, 3D and interface work done in house `[snippet]`. A claimed "Lava" icon format could not be verified and is not cited.
- **In Culprit (option).** On commit, the event glyph acts its meaning once: the bowl fills for a finished meal, half-fills for a partial one.
- **Touches.** Motion only when the record moves (Principle 9); a refused meal's glyph does not animate as a loss.

### 7.4 Flighty: boringly obvious, and loud only when things go wrong

- **Details.** "We want Flighty to work so well that it feels almost boringly obvious." "Those airport boards have one line per flight, and that's a good guiding light — they've had 50 years of figuring out what's important." "There's something comforting about information always being there." `[fetched]` From Apple's Dynamic Island spotlight (2022): Flighty, "We really have to shine when things go awry"; Citymapper splits a trip into four phases with an icon and a countdown each, and "didn't want it to get in your way"; Wakeout's compact view shows a countdown with a small icon `[fetched]`. WWDC26's Live Activities session: "craft a design that prioritizes the key things people need to know over time"; minimal views carry "the most essential information that someone will glance at"; buttons run through `LiveActivityIntent`; layouts now cover landscape, StandBy, Apple Watch and CarPlay `[fetched]`. The HIG frames Live Activities for tasks with a defined beginning and end `[snippet]`.
- **In Culprit (option).** A Live Activity for an episode with an end: the morning of a vet visit (leave by, what to bring, the Rundown one tap away) or a fasting window before bloods. One line, the next thing. A 56-day trial belongs in a widget, not a Live Activity.

### 7.5 The limits, documented

- **Finch** (§3.5): a companion that needs you drives people off `[fetched]`.
- **Cal AI**: a paid Streak Restore puts a price on guilt `[fetched]`.
- **Robinhood**: the Massachusetts complaint cited the colourful confetti that fell across the screen after trades; Robinhood removed it in March 2021 and replaced it with floating shapes `[snippet]` (older, still the standard cautionary case).
- **Duolingo**: the streak engine every persona vetoed `[prior brief]`.

### 7.6 Where delight cheapens a health app `[own]`

Across the cases: delight cheapens when it rewards the act of opening rather than the record (confetti, streak restores), when a character has needs of its own (Finch), and when it appears near bad news. It holds when it is tactile and once (a press, a door), when it belongs to the product's own drawn world (grug), and when it is a recap the user can keep (Gentler's yearly story, Raylie's pages). In Culprit the real pet is already the character: its photo carries the day's state, and nothing in the app asks to be fed.

---

## 8. Lens 7: night and editorial grounds

### 8.1 Night as an instrument: Cubby, Endel, Tide Guide, Moonlitt

- **Details.** Cubby is "Dark by default for the 3am nursery", and its listing ties that choice to use in a dark room with one free hand (paraphrased) `[fetched]`. Endel's visuals are semi-generative, "thin white lines and sparkling dots" on a black screen, drawing on minimalist art and experimental music notation `[snippet]`. Tide Guide's sky-matched palette and Moonlitt's glass (§5.2) `[fetched]`.
- **Read.** Each of these is read in the dark or about the sky. Their darkness has a job.

### 8.2 Co–Star: the editorial void, and its cost

- **Details.** Tagline "Horoscopes from the Void"; stark minimalist design and a terse, "biting" voice; a design critique says it struggles to separate information by spacing, weight and size; the daily horoscopes have been criticised for promoting negativity `[snippet]`.
- **Read.** The editorial register is powerful and can tip into coldness. A pet-health product cannot afford the negativity half.

### 8.3 Bevel: a ground tied to a live condition (structure only)

- **Details.** v3.3.2's refreshed Home uses dynamic backgrounds tied to the user's current outdoor conditions `[fetched]`.
- **Read.** Cited for structure only (a ground that reflects a real condition). Culprit's brand rules bar that family of metaphor language anywhere.

### 8.4 Culprit's own rulings on night `[repo]`

- The app is light-only ([CUL-2228](https://linear.app/projectnyx/issue/CUL-2228); `guards/nativeConfig.test.ts`).
- Night grounds appear where the app is working on the pet's behalf: the Landing, loading beyond a beat, the night moment and the Daily Recap, which renders always-night. Capture and working record surfaces stay light (`docs/culprit-in-app-brand-requirements.md` §1.2).
- The Signal's night ground closed light on 2026-08-08: both owner-persona interviews rejected the dark card, an on-device night band was retracted, and the clinical lens vetoed decorative grounds near safety (same doc §7.5).
- So: night on Home is a better-than-the-rule question to put to the PM with those dates and what they protected. The evidence above supports night where it has a job (the Recap, a Live Activity at night) and does not, on its own, overturn the clinical veto.

---

## 9. The stealable patterns, ranked by likely impact on a pet-health Home

Ranked by how directly each answers the PM's four complaints, weighted by evidence grade. An evidence-fit reading for a mock round, **not a ruling**.

| # | Pattern | Exemplars (grade) | In Culprit, this could become | Touches |
|---|---|---|---|---|
| 1 | **The earned interrupt**: own baseline, two signals agree, then a bounded measuring task | Apple Vitals (y), hypertension (n) | The Signal speaks when two streams leave her band, once a morning, causes first; its first ask is "weigh her, photograph the next one, rate three meals"; the vet ask carries those measurements | Persona-ratified thresholds; a red flag bypasses the gate; Principle 3 |
| 2 | **A declared state re-registers the surface** | Gentler statuses (y), ring pause (n), Oura Rest Mode `[prior brief]` | "With your vet" turns Home from asking to keeping: "Vet knows since Nov 12 · 3 vomits logged since", and Today leans to what the vet asked to watch | The care-state spec's return rule; safety never silenced |
| 3 | **Today as a time rail**: past greyed, next in focus, gaps plain | Tiimo (y), Structured (n), Huckleberry (y) | The Today card as the pet's day in four bands, with "nothing logged" in plain ink | C-3; NV-G9; the one day row |
| 4 | **What she ate, as food** | Ate 6.0 (y) | A meal strip of photos or `MealMark`s with time and finished, partial or refused; "same again" opens the log | Intake is not preference; Home's write classes |
| 5 | **Bounded bookends**: a morning brief with an end, the 9pm Recap as the close | Gemini Daily Brief (n), Oura Today (y), Apple Insights (y), Linear Pulse (n) | One morning object ("since last night", what is due today); the Signal folds into it unless something departs | Principle 3; the Recap's night register |
| 6 | **AI in its own register, anchored to an item, with a home** | Granola (n), Apple italics (n), Bevel archive (y), Gemini item chat (n) | Model sentences in a second register with sources a tap away; "Ask about this" on any line; put-away lines live on the finding's page | Facts and must-say clauses in code; consent; Ask caps |
| 7 | **"Her usual" vocabulary, with a clinical floor** | Training Load bands (n), Vitals states (y), Readiness labels (y) | "More than her usual / about her usual" beside counts, with the floor line drawn | n=1; chronicity (§9.1, 2) |
| 8 | **Noticed as one tactile, drawn object** | grug (y), (Not Boring) (y), Gentler status (y) | The pet's photo framed by the species words; one touch answers, a hold confirms "I looked"; the week's words as a strip | No state colour, no streak, no mood axis |
| 9 | **A front page plus a Care place** | Oura 5→3 (y), Apple Health tabs (y), MyChart (n) | Today · Record · Care · the pet, with + kept | Scope is the PM's; parity gates; Principle 3 (no menu) |
| 10 | **Adherence-neutral repair** | MacroFactor (y), Structured Replan (n); Cal AI as foil (y) | An empty slot opens the log with the usual food and "found later" time; nothing red | Double-dose guard for medicines |
| 11 | **Live Activity for an episode with an end** | Flighty, Citymapper (y), WWDC26 (y), Huckleberry (y) | The vet-visit morning, a fasting window: one line, the next thing | One nudge a day; NV-G8; safety silent |
| 12 | **The pet is the character** (status, never need) | Gentler's daily status (y), grug (y); Finch as limit (y) | The pet's photo carries the day's state; the app never "misses" the owner | Principle 4; brand |
| 13 | **A 24-hour day mark** | Cubby (y), Oura timeline `[prior brief]` | Spokes for meals, pips for symptoms, ticks for doses; compact by day, full size on the Recap's night | Chart standard; Principle 8; `DayMark` |
| 14 | **Freshness by re-lighting a stable form** | Tide Guide (y), Moonlitt (y), the September brief's re-light finding `[prior brief]` | The rail fills and the day mark moves with the record instead of new Signal sentences each evening | Principle 9 (motion only when the record moves) |
| 15 | **Every episode becomes a page** | Raylie (y), Gentler recaps (y), Day One On This Day `[prior brief]` | A closed trial, an ended course, a visit as a page; a month of meal photos | Pets > $; "complete" never said of a course |

### 9.1 Where the top patterns break: a falsification pass `[own]`

The researcher's own counterexamples, not a persona sign-off. Each pattern above holds only in the scoped form stated.

1. **Agreement gate against a single red flag.** One vomit with blood, with nothing else departing. A two-signal gate would hold it back. Held only if the gate applies to trend findings and a red flag escalates on presence (the n=1 rule escalates on presence).
2. **"Her usual" against a chronic usual.** A cat vomiting every other day for six weeks has a usual of three or four a week; "about her usual" would reassure. Held only if the band never stands alone on a symptom stream above a clinical floor and chronicity remains a finding of its own.
3. **An empty slot against silence as an all-clear.** A blank dinner slot can read as "she skipped dinner" (an asserted absence) or, if hidden, as "all fine" (the empty-states brief: silence reads as an all-clear `[prior brief]`). Held if the slot says "not logged" and never "missed" or "skipped".
4. **A declared state against a new red flag.** The owner marks vomiting "with your vet"; a week later a vomit with blood is logged. Gentler's statuses carry no safety exception. Culprit's spec does (a concern returns on a tested change); the outside pattern must not be copied without it.
5. **A Live Activity against a long episode.** A 56-day trial on the Lock Screen becomes ambient pressure. Held only for episodes measured in hours; long episodes go to a widget.
6. **An AI register against trust.** A distinct register can read as "less true" or as a premium feature, and Apple's italics did not end the criticism. Held as provenance only; the rule that facts and must-say clauses stay in code still governs.

---

## 10. Three design-language moods the patterns cluster into

The three are distinct directions a mock round can draw side by side. Tokens named are Culprit's own (`constants/theme.ts`).

### A. Night instrument

- **Palette.** Brand night ground `#13112E`, elevated night `#251F57`, moonlight `#F2EEE4` for display, text on night `#ECEAF6`, hairlines at 16% violet; teal `#00C2A8` only as the good-fact dot; rose `#FB7185` for safety on night.
- **Type.** Newsreader display large in moonlight; Geist small, with tabular figures for times and counts.
- **Motion.** Slow and bound to the record: the day mark fills as events land; the tick is the only loop; no springs.
- **Reference apps.** Tide Guide, Moonlitt, Cubby, Endel, Flighty's boards; Oura and Rise `[prior brief]`.
- **Fits.** The Recap, the night moment, a Live Activity, the Landing.
- **Collides with.** Light-only (CUL-2228), the register rule and D8's clinical veto near safety (§8.4). As a whole-Home mood it is a better-than-the-rule question.

### B. Paper record

- **Palette.** White surface `#FFFFFF`, deep indigo ink for headlines, indigo `#3F35A0` for the one action colour, category tints only as glyph tints, hairline rules in place of card shadows, meal photos as plates.
- **Type.** Newsreader headlines with an editorial hierarchy (one lead, then sections in small labels); Geist body with tabular figures; model-written lines in a second register (muted ink or Newsreader italic) under their sources.
- **Motion.** Near-still. Content settles once on arrival; nothing ambient (Principle 9 at its strictest).
- **Reference apps.** Oura's Today as "Top Stories", Apple Health Insights, Granola, Things 3, Linear, Ate's Day view, MacroFactor, Gemini Daily Brief (structure); Co–Star as the warning.
- **Fits.** Home as a front page, Care, History; coherent with the vet report's clinical typography.
- **Risk.** Coldness: reviews call Gentler's sister app The Outsiders "more clinical" than Gentler Streak `[snippet]`. Warmth has to come from photos and from data shapes.

### C. Tactile companion

- **Palette.** Light ground with soft tinted wells from the category washes (teal wash `#E0FBF7`, medication `#EAF0F7`, symptom `#FFE4E6` used sparingly), rounded objects, the pet's photo as the hero object, the Whorl stroke as an occasional texture.
- **Type.** Geist medium and semibold for objects and labels; Newsreader for the pet's name and the day's one line.
- **Motion.** Brief, object-bound responses: a mark settles, a bowl fills, a door opens; press-and-hold commits with layered haptics through `lib/haptics.ts`; nothing loops.
- **Reference apps.** Tiimo, Gentler Streak, grug, (Not Boring) Habits and Camera, Airbnb 2025, Pokémon Sleep's reveal, Huckleberry; Finch as the limit.
- **Fits.** Noticed, capture, completion beats, recaps.
- **Risk.** Cheapening near safety; a reward that lands on a symptom; a mascot that wants something.

**A reading across the three `[own]`.** The evidence does not force one. The register rule already sorts them: B for the day's working surfaces, A where night has a job (the Recap, a Live Activity at night), C confined to moments of touch (Noticed, the completion beat). That combination is an option for the mock round, not a ruling.

---

## 11. Leave list (documented anti-patterns)

1. **A paid streak repair** (Cal AI, `[fetched]`): guilt with a price.
2. **A companion with needs** (Finch, Slate 2026 `[fetched]`).
3. **Celebration detached from the record** (Robinhood's confetti, `[snippet]`).
4. **A verdict on every datum** (WHOOP community threads, `[snippet]`).
5. **Vague advice behind a paywall** (a Bevel reviewer, `[snippet]`); for Culprit also a Pets > $ conflict.
6. **Unmarked machine text** (Apple's summary errors before the italics, `[snippet]`).
7. **The editorial void tipped into negativity** (Co–Star criticism, `[snippet]`).
8. **A composite health score** (Bevel Energy Bank as a shape, `[fetched]`; the HWF teardown on state colour `[prior brief]`).
9. **Consolidation without parity** (Clue, `[snippet]`; Sonos `[prior brief]`).
10. **A shortcut grid as Home** (MyChart's shortcuts, `[snippet]`): Principle 3 rules out a navigation menu.
11. **Paid history** (Raylie's full history, `[snippet]`; Rosebud's memory tier, `[snippet]`): care is never paywalled in Culprit.

---

## 12. Questions only the PM's own phone can answer

1. Has the care state reached your build: have you seen "with your vet" replace the vet ask?
2. Opening Home in the morning, what do you look for first? And at 9pm?
3. Which Home cards do you scroll past without reading?
4. When you check what she ate today, what do you want first: the food, the time, or how much she finished?
5. Noticed: which part feels unfinished, the words, the tap, what happens after, or that nothing comes back to you later?
6. Where do you go today to find the last vet visit's notes or a document, and how many taps does it take?

---

## 13. Research debt

1. **No installs and no screenshots.** Every layout claim is listing, help-page, maker-article or press grade. Highest-value checks: Tiimo's glance view and greyed past, Cubby's radial day, Ate's Day view, Bevel's refreshed Home, Huckleberry's home.
2. **Apple's Health redesign shipping status** is unconfirmed as of 2026-12-04; the last sources are from the beta period and one says it will not ship with the first public iOS 27.2.
3. **WHOOP**: the press centre returned 403; Proactive Check-Ins were "upcoming" in May 2026 and their rollout is unknown; the community complaints are search excerpts.
4. **Gemini Daily Brief**: no source describes the card layout; Android Authority's critique returned 403.
5. **Hypertension**: the 30-day window rests on a regional Apple Newsroom excerpt and the 7-day cuff task on excerpts of Apple's support page.
6. **Not verified, not cited**: Airbnb's "Lava" icon format; any shape animation in Apple's State of Mind logging (colours only were found); a morphing mood control in Bevel; Strava training-log bubbles sized by duration (Strava's support page describes weekly overviews with time, distance or elevation and coloured tags `[snippet]`).
7. **Huckleberry's Day View**: the feature page fetched empty; its totals view is unverified.
8. **2026 App Store Award winners** were not announced in the sources read; finalist lists vary slightly between outlets, and Raylie's ratings are thin (6 on the listing read, 1 in another report).
9. **Clue's relaunch date** was not confirmed on the page read.
10. **Not checked this pass**: Calm, Headspace, Flo, Natural Cycles, Function Health, Levels, Bearable beyond its Factor Effect report (paid; compares days with and without a factor `[snippet]`), Daylio beyond its five faces and Year in Pixels `[snippet]`, ZOE beyond its 2025 relaunch coverage (a chatbot called Ziggie `[snippet]`), StressWatch, Harvee, and any Android-only product.

---

## 14. Source table

All accessed 2026-12-04. **y** = page body read this pass · **n** = search excerpt, secondary or blocked.

| # | URL | Supports | Verified |
|---|---|---|---|
| 1 | https://www.apple.com/newsroom/2026/06/apple-reveals-winners-of-the-2026-apple-design-awards/ | ADA 2026 winners and finalists; grug, Moonlitt, Tide Guide citations | y |
| 2 | https://developer.apple.com/news/?id=ux44ymcr | grug Behind the Design quotes | y |
| 3 | https://www.macrumors.com/2026/11/18/2026-app-store-award-finalists/ | 2026 App Store Award finalists | n |
| 4 | https://9to5mac.com/2025/12/04/apple-announces-winners-of-the-2025-app-store-awards/ | Tiimo, iPhone App of the Year 2025 | n |
| 5 | https://apps.apple.com/us/app/tiimo-to-do-list-planner/id1480220328 | Tiimo listing: reminders, widgets, Live Activity timers, 22K ratings | y |
| 6 | https://www.tiimoapp.com/resource-hub/sensory-design-neurodivergent-accessibility | Greyed past, slow motion, sound and haptic control | y |
| 7 | https://apps.apple.com/bb/ipad/story/id1847760015 | Tiimo glance and hourly views; colour and emoji | n |
| 8 | https://apps.apple.com/us/app/bevel-all-in-one-health-app/id6456176249 | Bevel 3.3.2 notes: refreshed Home, next steps, message archiving, Energy Bank | y |
| 9 | https://screensdesign.com/showcase/bevel-health-performance | Bevel AI reviews | n |
| 10 | https://support.apple.com/120142 | Vitals: 7-night range, multi-metric next-morning notice, causes, States | y |
| 11 | https://www.apple.com/newsroom/2024/06/watchos-11-brings-powerful-health-and-fitness-insights/ | Training Load bands | n |
| 12 | https://support.apple.com/en-us/guide/watch/apd29b30023c/watchos | Ring pause up to 90 days; per-day goals | n |
| 13 | https://support.apple.com/guide/watch/apd7c37bb802 | Hypertension: 7-day twice-daily cuff task, reminders, limits | n |
| 14 | https://www.apple.com/newsroom/2026/09/apple-advances-health-and-fitness-capabilities-using-apple-intelligence/ | Health redesign: Insights, For You, Longevity, Readiness labels | y |
| 15 | https://www.macrumors.com/2026/09/16/ios-27-2-health-app-beta/ | Redesign in the 27.2 beta; release status | n |
| 16 | https://ouraring.com/blog/new-oura-app-experience/ | Oura: Top Stories model, five tabs to three | y |
| 17 | https://techcrunch.com/2025/10/20/oura-launches-redesigned-app-and-cumulative-stress-feature/ | Oura 2025 refresh | n |
| 18 | https://www.pocket-lint.com/new-oura-app-update-finally-redesigned/ | "One Big Thing" | n |
| 19 | https://the5krunner.com/2025/10/15/whoop-homescreen-gets-a-revamp/ | WHOOP home revamp; Coach in the bar | n |
| 20 | https://www.androidheadlines.com/2026/05/whoop-wearable-adds-on-demand-doctors-new-ai-tools-and-a-rugged-band.html | Proactive Check-Ins, My Memory, clinician video | n |
| 21 | https://www.whoop.com/us/en/press-center/whoop-expands-health-platform-with-on-demand-clinician-access-and-new-ai-features/ | The same, primary | n (403) |
| 22 | https://www.community.whoop.com/ | Member complaints (thread excerpts via search) | n |
| 23 | https://apps.apple.com/us/app/gentler-streak-workout-tracker/id1576857102 | Statuses replace the Path; recaps; Morning Check-In; ratings | y |
| 24 | https://www.sketch.com/blog/gentler-streak/ | "Love letter from your heart"; copy principles | y |
| 25 | https://apps.apple.com/us/app/huckleberry-baby-child/id1169136078 | SweetSpot, caregiver sync, Live Activity, ratings | y |
| 26 | https://screensdesign.com/showcase/huckleberry-baby-child | Quick timer, optional detail screen | y (secondary) |
| 27 | https://huckleberrycare.com/day-view-free-app-feature | Day View | n (empty) |
| 28 | https://apps.apple.com/app/id6784482213 | Cubby: 24-hour clock, two-tap logging, dark by default | y |
| 29 | https://apps.apple.com/us/app/id1499198946 | Structured: timeline, Replan | n |
| 30 | https://apps.apple.com/us/app/id1164976477 | Ate 6.0: Day view of photos; no rules | y |
| 31 | https://apps.apple.com/story/id1517485916 | Ate: no good or bad foods | y |
| 32 | https://macrofactor.com/dashboard-revamp/ | Adherence neutral; windows; target line | y |
| 33 | https://apps.apple.com/us/app/cal-ai-calorie-tracker/id6480417616 | Streak Restore $0.99; ratings | y |
| 34 | https://slate.com/technology/2026/09/finch-app-self-care-wellness-review.html | Finch review | y |
| 35 | https://techcrunch.com/2025/01/16/apple-pauses-ai-notification-summaries-for-news-after-generating-false-alerts/ | Summaries paused; italics; beta label | n |
| 36 | https://www.macrumors.com/2025/01/16/ios-18-3-news-notifications-removed/ | The same | n |
| 37 | https://techcrunch.com/2024/05/22/granola-debuts-an-ai-notepad-for-meetings/ | Gray AI, black human | n |
| 38 | https://gemini.google/overview/daily-brief | Daily Brief | n |
| 39 | https://www.androidcentral.com/apps-software/ai/geminis-daily-brief-drops-its-subscription-fee-heres-what-you-get | Free tier; tick off, chat from an item | n |
| 40 | https://techcrunch.com/2026/05/19/google-updates-its-gemini-app-to-take-on-chatgpt-and-claude-at-io-2026/ | I/O 2026 launch | n |
| 41 | https://linear.app/changelog/2025-04-16-pulse | Pulse summary and audio | n |
| 42 | https://www.apple.com/newsroom/2025/09/apples-foundation-models-framework-unlocks-new-intelligent-app-experiences/ | Stoic on-device prompts | n |
| 43 | https://apps.apple.com/app/id6451135127 | Rosebud weekly round-up; memory tier | n |
| 44 | https://developer.apple.com/news/?id=970ncww4 | Flighty Behind the Design | y |
| 45 | https://developer.apple.com/news/?id=mis6swzt | Dynamic Island spotlight: Flighty, Citymapper, Wakeout | y |
| 46 | https://developer.apple.com/videos/play/wwdc2026/223/ | Live Activities essentials | y |
| 47 | https://developer.apple.com/design/human-interface-guidelines/live-activities | Defined beginning and end | n |
| 48 | https://developer.apple.com/wwdc26/guides/ios/ | iOS 27 bars, widgets, Siri entity schemas, View Annotations, PCC terms | y |
| 49 | https://developer.apple.com/forums/thread/793249 | Search tab separation (iOS 26) | n |
| 50 | https://www.donnywals.com/exploring-tab-bars-on-ios-26-with-liquid-glass/ | Tab bar accessory, minimise on scroll | n |
| 51 | https://apps.apple.com/us/app/raylie-flight-view-guide/id6793443320 | Raylie: timeline of moments, globe, trip pages, ratings | y |
| 52 | https://developer.apple.com/news/?id=9ab1g4r3 | (Not Boring) Habits Behind the Design | y |
| 53 | RevenueCat write-up on (Not Boring) Camera (via search excerpt; URL not retained) | About a dozen click variants | n |
| 54 | https://www.itsnicethat.com/articles/airbnb-app-redesign-140525 | Airbnb 2025 redesign; in-house illustration | n |
| 55 | Bloomberg on Airbnb's icons (via search excerpt) | Door opens, porch light | n |
| 56 | https://www.cnbc.com/2021/03/31/robinhood-gets-rid-of-confetti-feature-amid-scrutiny-over-gamification.html | Confetti removal | n |
| 57 | https://corporate.pokemon.co.jp/en/topics/detail/110.html | Pokémon Sleep design intent; survey | n |
| 58 | https://blog.readymag.com/tune-in-drop-out-how-endel-helps-get-into-the-flow-via-immersive-soundscapes-5ab08d932687/ | Endel's visuals | n |
| 59 | Co–Star listing and critiques (via search excerpt) | Void tagline; negativity criticism | n |
| 60 | https://helloclue.com/articles/about-clue/your-clue-relaunch-questions-answered | Relaunch without parity | n |
| 61 | Epic's MyChart post (via search excerpt) | Feed-inspired home; shortcuts | n |
| 62 | https://apps.apple.com/us/iphone/story/id1896567319 | Tide Guide palette changes with the sky; widgets | n |
| 63 | https://support.strava.com/hc/en-us/articles/206535704-Training-Log | Negative check (no duration-sized bubbles found) | n |

---

## §V — verification passes (append-only; none yet)

---

## Proposed index row (for whoever updates `README.md`; not written there by this pass)

| 2026-12 | [Home, next: design inspiration from outside the pet category](./2026-12-home-next-design-inspiration.md) | Isolated Designer-lens sweep (about 70 web calls, 2026-12-04; about 35 products; **no app installed, no screenshot opened**) for the Home-next design ask, a delta over the August and September Home briefs, read through seven lenses. Headlines: the health products that interrupt well learn a personal baseline, wait for more than one signal and ask first for a bounded measurement (Apple Vitals, Apple's hypertension notification), the opposite of the 110-evening vet ask; declared states re-register a whole surface (Gentler Streak's Sick and Injured paths, Apple's ring pause); the best today surfaces are time rails with a greyed past and plain gaps (Tiimo, App of the Year 2025; Ate's new photo Day view; MacroFactor's "adherence neutral"); trusted AI is marked and bounded (Granola's gray, Apple's italics, Bevel's archive, Gemini's Daily Brief); 2026's award taste (grug, Moonlitt, Tide Guide); delight that cheapens (Finch, Cal AI's Streak Restore, Robinhood's confetti) against delight that holds; IA consolidating around a front page (Oura, Apple Health) at the price of parity (Clue); and night grounds as instruments, against Culprit's light-only and D8 rulings. Fifteen ranked patterns with a falsification pass, three design-language moods. *Carries evidence and options, not rulings.* | The Home-next mock round; the Signal's interrupt contract and how far the care state reaches; Noticed's next round; the IA question (a Care place for visits, documents and medicines); the design-language choice. |
