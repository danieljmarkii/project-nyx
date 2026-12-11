# Home, next: what leads a Today screen, how health AI talks, and how care is surfaced (December 2026)

**Date:** 2026-12-04 · **Status:** 🧊 Frozen point-in-time brief (append-only; corrections land in a dated §V at the foot with an inline ⚠ pointer at each corrected claim, per `.claude/rules/docs.md`) · **Commissioned by:** the divergent redesign of Home and the app's information architecture (no issue number was given in the commissioning prompt) · **Method:** one isolated web-research agent, about 110 search and page-fetch calls on 2026-12-04; vendor pages, store records and help centres first, press and reviews second · **Lane:** competitive and adjacent evidence. Each product names a *transferable pattern* and an *anti-pattern*: these are evidence for the redesign, not rulings. Rulings belong in the specs and in Linear.

**The question.** The PM finds the Signal repetitive and alarmist (for months it has mostly told them to take their cat to the vet, which they are already doing), thinks Noticed is underdeveloped, and sees vet visits and documents buried in the pet profile. An all-in AI direction is on the table, and so is a less Signal-centric one. This brief asks six things of direct and adjacent products: what their Home or Today screen leads with; how they phrase and throttle insights and alerts; how they surface records, appointments and documents; how their AI talks and when it stays quiet; how they handle a user who already knows, or is already under care; and how they run qualitative check-ins.

**Culprit context, from the repo.** The care state that would stop the repeated vet ask exists as a build-ready spec, `docs/nyx-care-state-requirements.md` ([CUL-1139](https://linear.app/projectnyx/issue/CUL-1139)); its header (v1.6, 2026-11-08) records that everything an owner sees from it ships dark behind the Engines v3 flag `[repo]`. Noticed is the header of Home's Today card, on for every cat and dog, with no streak, nag or wellness verdict (`docs/nyx-daily-look-requirements.md` v1.5, R1) `[repo]`.

**Read with, not repeated here.**
- `2026-08-home-screen-competitive-teardown.md`: pet-category homes as of 2026-08-31 (Tractive, Fi, PETKIT, Sure Petcare, the AI-forward entrants, PetDesk, Chewy) and the Oura, Whoop and Apple design bar.
- `2026-08-notification-ux-landscape.md` and `2026-08-notification-type-portfolios.md`: alert grammar, Symptom Radar's register, Owlet's FDA letter, "no software-only logger asserts a missed event".
- `2026-09-home-insight-fold-and-freshness-patterns.md`: dismiss, snooze and latching patterns, Dexcom G7 acknowledgement, AFib History's weekly cadence.
- `2026-09-home-v2-inspirational-apps.md` and `2026-09-how-we-feel-teardown.md`: first screens outside health; a qualitative check-in teardown.
- `2026-07-ask-ai-ux-landscape.md` and `2026-11-pet-memory-competitive.md`: Oura Advisor and WHOOP as chat products; memory pages (WHOOP My Memory, ChatGPT, Oura memories).
- `docs/culprit-competitive-landscape-2026-10.md`: positioning, the wedge entrants (PawTrial, ThePawcess, Tend & Mend), the frontier-LLM substitute.

**What is new in this pass.** Baby trackers (never covered before); Oura's Health Radar (help page updated 2026-10-29); Apple's iOS 27 Health app (announced 2026-09-09) and Apple's diagnosis gates on its heart features; the Google Health app and Health Guardian (2026); WHOOP's Proactive Check-Ins (May 2026) and a design critique of its coach (2026-11-19); ChatGPT Health opening to every US adult on every plan (2026-07-23); Fi Intelligence (2026-03-17); Petivity's feeder alerts and AI assistant; PETKIT's announced vomit detection; Tractive's weekly AI summaries (2026-04-08); Huckleberry's Berry (2026-02-05); Visible's Today redesign (2026-02-19); the condition-first pet apps (CKDKitty, TendTail, GoodDays, Hospet).

**Evidence tags.**
- `[E]` the cited page was fetched and read this session.
- `[E†]` known only through a search-index excerpt of the cited page (the page blocked a fetch, or was not fetched). Wording is the index's rendering and may be trimmed.
- `[lead]` a press, aggregator or third-party page used as a pointer only.
- `[inferred]` a reading across sources, or an absence in this sample. An absence here means "not found in this scan", never "does not exist".
- `[repo]` read in this repository.

**What could not be verified. Read this first.**
- **Fetched pages reached this pass through a summarising reader.** Quotations are the ones that reader marked as verbatim, and each was re-checked against this session's fetch records before the file was written; wording tagged `[E†]` is a search index's rendering.
- **No app was installed and no screen was seen.** Every layout claim rests on store text, help pages, press and reviews. Where a store listing does not describe a home screen, this brief says so instead of guessing.
- **Blocked pages (HTTP 403):** whoop.com (help, press, blog), Tractive's help centre, Owlet's support site, Huckleberry's help centre, Wareable, BusinessWire, Fierce Healthcare and petfoodindustry.com. Claims from those are `[E†]`. One review site (strengthinsight.app) was outside this session's allowed network and was not read.
- **Store dates show no year** on App Store version entries; they are read as 2026 when the copyright line or the context says so `[inferred]`.
- **Apple's redesigned Health app** was in the iOS 27.2 beta in September 2026 and was due "later this year" in US English; this pass found no report that it has shipped `[inferred]`.
- **PETKIT's vomit detection** was announced for July 2026 by over-the-air update; no source confirmed that it shipped.
- **Tably/Sylvester.ai and TTcare** coverage found is from 2021–2024; their 2026 status is not verified.
- **Complaints about nagging alerts** were thinner than wanted: App Store web pages show only a handful of reviews per app, and no Reddit thread surfaced. The strongest evidence on alert harm is a clinical study (Rosman et al., §5), not reviews.

---

## 1. Bottom line

1. **The strongest Today screens lead with a state the user can act on at a glance, not with a new insight.** Visible moved its PacePoints arc to the top of Today, citing a member: *"On bad brain fog days, I don't have the energy to interpret lots of information"* `[E]`. Apple's iOS 27 Readiness is one 0–10 number with one of four verbs, *Recover, Pace Yourself, Ready, Go For It* `[E]`. Google Health's Today holds four owner-chosen focus metrics `[E†]`. Oura's Today puts the scores at the top and surfaces a daily highlight that shifts through the day `[E]`.
2. **Caregiver apps for a non-verbal dependent lead with "time since" and "since you last looked", and none of that is AI.** Huckleberry's home shows the elapsed time since the last logged activity of each tracked kind other than sleep `[E†]`; its lock screen and a widget show the next predicted sleep window `[E]`. Nara and RelayBaby show what happened since the last caregiver handoff, *"with who and when"* `[E]`.
3. **The best products match cadence to the time-scale of the signal.** Acute signals interrupt, behind a gate; trend signals arrive as a weekly or monthly read. Oura's Health Radar runs three cadences in one dashboard: Symptom Radar each morning, Nighttime Breathing at the end of each 30-day window, Blood Pressure Signals only when a pattern is found `[E]`. Apple's hypertension feature evaluates 30-day windows `[E]`; Google's Health Guardian sends a monthly summary of "noteworthy shifts" `[E]`; Tractive's AI health summaries are weekly `[E]`; Guava puts Monthly Summaries on Today `[E]`.
4. **Speaking is gated by persistence, convergence and enough data.** Apple's Vitals app notifies only when at least two overnight metrics are outside the typical range, and names possible causes such as medications or illness `[E†]`. Dexcom can delay the first high alert until a reading has stayed high for a chosen time `[E†]`. Tractive alerts on "persistent abnormalities over several days" `[E†]`. The FDA review of Owlet's sock notes that it notifies only when there is enough data to analyse `[E†]`.
5. **When the user is already diagnosed, the best precedent changes the mode rather than muting the alarm.** Apple's irregular-rhythm notifications are *"not designed for people who have been diagnosed with AFib"* `[E]`; setting up AFib History turns them off automatically `[E†]` and replaces them with a weekly burden estimate. Apple's hypertension notifications exclude diagnosed users `[E]`. Oura switches Blood Pressure Signals off for members using Pregnancy Insights and states that *"a result that differs from your doctor's assessment is expected"* `[E]`.
6. **Alerts to people already under care carry a measured cost.** In 172 patients with atrial fibrillation, wearable users showed more symptom preoccupation and more treatment concern, about one in five reported intense anxiety after an irregular-rhythm notification, and their AF-specific care use and portal messages were higher (Rosman et al., *JAHA* 2024; associational) `[E†]`.
7. **Elsewhere an escalation ends in a bounded task, not a repeated "see your doctor".** After a hypertension notification, Apple prompts a Blood Pressure Log with a cuff for 7 days, to bring to the next appointment `[E]`.
8. **The common failure of AI health companions is a voice that restates metrics and never varies.** A March 2025 review found Oura Advisor *"tends to repeat the same kinds of advice"* `[E]`. A November 2026 critique of WHOOP: *"The grade has three colors, but the voice has one"*, with sales offers placed beside the results (*"Sales sit in the reassurance slot"*) `[E]`. The emerging fix is context the user can see and edit (WHOOP My Memory, Oura memories and a "Style" setting, Huckleberry's Berry "remembers… recent challenges") `[E]/[E†]`.
9. **Users ask health questions in the flow, not in a dedicated AI room.** OpenAI found that 70% of health queries happened outside ChatGPT's Health hub, and in July 2026 let connected health data be used in any chat, for every US adult on every plan, Free included `[E]`. In products, cards open into conversation: VetGPT shows *"Open concerns… on Home with one tap back into the conversation"* `[E]`.
10. **Records are turning into something you ask, while what is due sits on Today.** Fi Intelligence (March 2026) takes uploaded vet records and answers questions like *"when is my dog's next vaccine due?"* `[E]`. VetGPT transcribes a visit into diagnoses, warnings, medications and follow-ups `[E]`. PetCents' Today view *"shows what's due across all your pets"* `[E]`. Condition apps anchor on the last visit: GoodDays promises *"a clear summary of everything that's happened since the last one"* `[E]`.
11. **Good qualitative check-ins are once a day, tiny, and visibly used the next day.** Visible asks about symptoms once a day *"to minimize the mental load"* (more often *"can sometimes lead to unnecessary stress or worry"*), on a None (0) to Awful (3) scale, and the answer sets the next morning's score `[E]`. Pet quality-of-life apps count good days against bad days, the unit vets use for chronic and senior pets (Hospet, built by a vet; GoodDays; Ralph uses the HHHHHMM scale) `[E]/[E†]`.
12. **No pet product found has a known-condition or recovery mode.** A PitPat owner lowered their dog's activity goal by hand *"in line with my vet's recommendation"* `[E†]`; Petivity, Whisker, Tractive, Fi and PETKIT alert as if no vet were involved `[inferred]`.

---

## 2. Product by product

Each entry: what Home or Today leads with · how insights and alerts are phrased and throttled · records and appointments · transferable pattern · anti-pattern.

### 2.1 Pet health and records apps

**PetDesk** (clinic-linked owner app). Store record v10.3 (Nov 17), 4.9 from about 515K ratings; the latest notes add *"A refreshed Messages screen that's faster and easier to read"*. The listing does not describe a home screen; reminders, appointment requests and records are the product. Reviews: reminders that continue after the clinic removed the item (2018) and dates that do not update after a missed dose (2024). No AI claim in the owner app; *PetDesk Scribe* is a separate AI transcription app for vets `[E]` ([store](https://apps.apple.com/us/app/petdesk/id631377773)).
- *Transferable:* the clinic's own reminders arrive without owner setup.
- *Anti-pattern:* reminders the owner cannot correct or retire.

**Petcube** (camera maker turned care app). Store record v8.9.0 (Nov 18), 3.6 from about 1K ratings; v8.0.0 introduced *"a new pet-centered home screen"*. Reviews say the new launch screen is mostly ads, that the free tier *"funnels people into the paid version"*, and that care alerts allow one time window per weekday `[E]` ([store](https://apps.apple.com/us/app/petcube/id720151500)). The AI is on-demand: opened by tapping *Ask Anything* on the pet profile, it uses *"your pet's profile, Health Check, and history"*; it *"cannot diagnose illnesses"*, and a *Vet* switch at the top of the chat reaches a licensed vet. The *Health Check* is a guided questionnaire that *"sets a baseline and summarizes what looks good and what to watch"*. Records, medications, vet visits and a Pet Medical ID sit alongside. AI and unlimited vet chat cost $9.99/month or $99.99/year `[E]` ([news](https://petcube.com/news/petcube-launches-all-in-one-intelligent-pet-care-app-2/), [support](https://petcube.com/support/article/online-vet-ai-chat/)).
- *Transferable:* one chat with a visible switch from AI to a human vet, carrying the AI history across.
- *Anti-pattern:* the home screen as an ad slot; a guided check that tells the owner "what looks good" (read against Culprit's n=1 invariant, reassurance from one sitting `[inferred]`; the page does not say how often it runs).

**Chewy** (retail plus Vet Care clinics). The Vet Care pet portal offers *"24/7 access to their medical records, care plan, prescriptions, and online scheduling"*, wellness-visit reminders and a medicine cabinet tied to the pharmacy; the app's Symptom Tracker says *"Share your pet's symptoms and get quick advice on what to do next"* `[E†]` ([portal](https://www.chewy.com/vet-care/pet-portal)).
- *Transferable:* refills and wellness dates as reminders tied to an action.
- *Anti-pattern:* care surfaces that end in a store.

**Digitail Pet Parent, 11pets, GreatPetCare (formerly Pawprint).** Records-and-reminders apps. Digitail's App Store screenshot captions mention a chat with an AI assistant for appointment check-in `[E†]` ([store](https://apps.apple.com/app/id1473042508)). 11pets announces *"The new 11pets mobile app is finally here!"* with medication reminders, appointment scheduling and record sharing `[E†]` ([store](https://apps.apple.com/us/app/11pets-pet-care/id1232470530)). GreatPetCare (developer *Pawprint Acquisition, LLC*, 2.1K ratings) has a review saying reminders cannot be altered or deleted `[E†]` ([store](https://apps.apple.com/us/app/greatpetcare/id934948619)). Not re-verified beyond store excerpts.

**Vetster, Airvet, Pawp** (telehealth). Pawp sells an annual membership with unlimited virtual visits built around triage; Airvet added a pharmacy and pet insurance `[lead]` ([NerdWallet](https://nerdwallet.com/p/reviews/insurance/pawp-pet-insurance)). Low relevance to Home design; their home is a "talk to a vet now" button `[inferred]`.

**The 2026 AI copilots** (all small; none has more than a few dozen ratings):
- **VetGPT** (v1.7.24, Nov 16; 4.8 from 30). *"Open concerns now show on Home with one tap back into the conversation"*; it *"offers to check back in a few days when something needs watching"*; *"Hit record at the vet"* and it *"transcribes everything and extracts diagnoses, warnings, medications, and follow-ups in plain English"*; a *"real-time health score based on your pet's full history"* `[E]` ([store](https://apps.apple.com/app/id6757766151)).
  - *Transferable:* the open concern as an object on Home, with a promised check-back.
  - *Anti-pattern:* one health score computed from logs. Under Culprit's invariants an aggregate score reassures from the absence of logged trouble `[inferred]`.
- **PetNexa.** Its *Care Score* measures *"how complete your records are and suggests the next step"*; a widget shows *"the next vaccine or appointment without opening the app"* `[E]` ([store](https://apps.apple.com/app/id6756158864)). *Transferable:* a score of the record, not of the pet.
- **PetCents** (v1.0.1, Sep 25). *"Today view shows what's due across all your pets at a glance"*; a monthly check-in form is *"synthesized into a one-paragraph journal entry on your pet's timeline"*; a *Vet Visit Prep Sheet* to print or hand over; records stay on the device (*"No accounts. No cloud sync."*), and only typed symptoms and attached photos go to Google's Gemini through Firebase `[E]` ([store](https://apps.apple.com/us/app/-/id6766375081)).
- **Petivity Assistant**, *"our AI chat powered by Purina"*, answers questions about the cat's health and litter-box activity inside the Petivity app `[E]` ([page](https://petivity.com/pages/petivity-app)).
- **Fi Intelligence**: see §2.2.
- **Animedic** pairs a free owner app with a clinic platform so that vaccines, prescriptions, weigh-ins and visit notes live in one record; iOS launch announced for 2026-12-18 `[E†]` ([site](https://animedic.app/)).

**Condition-first pet apps** (the closest analogue to an owner already under care):
- **CKDKitty** (first released May 2026; *"This app is free forever."*): *"Quick daily logging takes just seconds"*; a calendar with *"color-coded severity"*; *AI Alerts*, *"Pattern detection warns you about concerning trends before they escalate"*, with no word on when or how often they fire `[E]` ([store](https://apps.apple.com/app/id6758018530)).
- **TendTail** (v1.0.6, Oct 7): weight, water, sub-Q fluids, meds and renal bloodwork; *"Reminders you can miss without breaking anything"*; *"daily logging stays free"*, and a $4.99 one-off unlock buys vet PDFs `[E]` ([store](https://apps.apple.com/app/id6776025573)).
- **GoodDays** (v1.2, Jun 2; $4.99/month): *"Log good days and bad days"*; *"Walk into your next vet visit with a clear summary of everything that's happened since the last one"* `[E]` ([store](https://apps.apple.com/us/app/id6761143846)).
- **Hospet** (*"Developed by a veterinarian"*; free): *"a simple rating system to track good vs bad days"*; notes on graphs mark a new food or a vet visit `[E]` ([store](https://apps.apple.com/app/id6742848196)). **Ralph** offers HHHHHMM-scale assessments with daily comfort monitoring `[E†]` ([store](https://apps.apple.com/app/id6753349694)).
- *Transferable:* reminders that forgive a miss; "since the last visit" as the unit of a summary; the good-day/bad-day count.
- *Anti-pattern:* an unbounded promise to warn "before they escalate", with no stated design.

### 2.2 Pet hardware apps that measure passively

**Purina Petivity** (litter monitor, and now a feeder). The monitor *"alerts you to key changes that could indicate a health issue requiring a vet diagnosis"*; data, health alerts and insights are *"always free"*, with no subscription. For multi-cat homes, *"After confirming at least eight events per cat, the frequency of these prompts will decrease"* `[E]` ([product](https://petivity.com/products/smart-litter-box-monitor)). App v3.3.0, 4.6 from 810 ratings; v3.2.0 added *"alerts if your cat is eating less than usual"*, and the feeder brings *Eating Charts* and *Today's Schedule*. Reviews: false *"hasn't used the litter box in days"* alerts after the app fell back into learning mode (2024-08-14); a multi-cat owner spends *"20-30 minutes every few days fixing all the events"* (2025-03-08) `[E]` ([store](https://apps.apple.com/us/app/petivity/id1500596230)). Petivity's help page warns that kittens' fast-changing weight can cause false alerts `[E†]`.
- *Transferable:* safety alerts free by policy; the system asks less once it has confirmed enough events.
- *Anti-pattern:* an alert built on a misattributed event (the wrong cat), which teaches the owner to distrust every alert.

**Whisker (Litter-Robot).** The app's home is device status (*"Status at a glance"*: drawer level, activity); its alerts are device states (drawer full, cycle complete, needs attention), not health. Health interpretation sits behind **Whisker+** ($7.99/month or $79.90/year, launched October 2025): multi-cat detection, a daily activity summary per cat, bathroom-habit tracking and *Patterns*, which *"show when routines look normal and when they don't"* `[E]` ([app page](https://www.whisker.com/whisker-app), [9to5Toys](https://9to5toys.com/2025/10/21/whisker-launches-litter-robots-pettag-and-membership/)).
- *Anti-pattern:* the health reading paywalled while the device chores stay free, the reverse of Petivity and Owlet.

**Sure Petcare** (SureFeed Connect, Felaqua Connect, flaps). The feeder and doors notify on every use; Felaqua's daily reports let *"the owner… start to learn patterns of behaviour"*. Sure's own worked example (eating less, drinking more, using the door less) ends in *"further investigation is needed"*, not an alarm `[E]` ([article, 2024-05-17](https://www.surepetcare.com/en-ie/advice-news/pet-tech/how-multiple-connected-pet-products-can-provide-greater-health-insights)).
- *Anti-pattern:* a push for every meal, which makes the channel noise.

**Tractive** (collars). The 2026-04-08 launch (DOG 6 XL, CAT 6 Mini) brought *"AI-Powered Health Summaries: Weekly, plain-language insights"* and a Health screen with *"each pet's health at a glance"*; a subscription is required `[E]` ([press](https://tractive.com/blog/?p=190392)). The help centre (blocked) is quoted as: vital-sign alerts start after a week's baseline; sleep alerts need six weeks of overnight wear; an alert follows *"persistent abnormalities over several days"* `[E†]` ([help](https://help.tractive.com/hc/en-us/articles/13362814092562-Health-Alerts-How-To-Guide)).
- *Transferable:* a baseline period stated up front, persistence before an alert, interpretation in a weekly summary rather than daily pushes.

**Fi** (collars). **Fi Intelligence** (2026-03-17): *"an AI-powered health companion built directly into the Fi app"*; it *"analyzes that data against each dog's individual baseline"*; members *"can upload vet records, invoices, vaccine history, and other health documents"* and ask questions like *"when is my dog's next vaccine due?"* and *"how much did I spend at the vet this year?"*. Fi's executive: *"owners aren't using this to replace their vet, they're using it to show up better prepared"* `[E]` ([PR](https://finance.yahoo.com/news/fi-launches-fi-intelligence-first-130000794.html)). The press release does not say where it sits in the app or whether it speaks first.
- *Transferable:* documents as an input the owner drops in once, then queries.

**Furbo and Petcube cameras.** Furbo's Nanny subscription carries AI alerts including a Vomit Alert (*"Detects signs of vomiting"*); its help centre warns of false alerts from a dog *"bowing their heads on a patterned carpet"*; its *Daily Diary* is a 5-second-to-1-minute time-lapse of 7 AM–7 PM clips, ready after 7 PM `[E†]` ([help](https://help.furbo.com/hc/en-sg/articles/17464255877273-Watch-Your-Daily-Diary)). An *AI Vet Report Translator* summarises uploaded lab reports (2024-10-04) `[E]` ([blog](https://furbo.com/blog/en/article/ai-powered-furbo-nanny-updates)). Nanny costs $6.99–$12.49/month by plan `[E]` ([features](https://furbo.com/pages/furbo-nanny-features)). Petcube Care alerts are sound and motion; no vomit alert found `[E†]`.
- *Transferable:* one end-of-day recap at a fixed hour.
- *Anti-pattern:* a vomit detector behind a subscription.

**PETKIT** (feeders, fountains, litter). Vomiting detection was announced for July 2026 by over-the-air update to two feeders and a fountain, for cats only. A push names *"which cat was involved"*; in the app the event *"appears as a flagged alert in that cat's activity timeline, timestamped and shown alongside feeding and drinking history for that day"*, linked to the video clip `[E]` ([blog, 2026-07-02](https://www.petkit.com/blogs/blog/petkit-ai-vomiting-detection-is-coming-in-july-2026)). PETKIT says its AI *"is not designed to alarm you"* until *"something… genuinely warrants your attention"* `[E]` ([blog, 2026-06-09](https://www.petkit.com/blogs/blog/how-petkit-ai-transforms-everyday-pet-behavior-into-preventive-health-insights)). Release not confirmed.
- *Transferable:* the symptom event placed in the same day row as intake.

**Tably / Sylvester.ai and TTcare** (photo reads). Tably scores the Feline Grimace Scale from a face photo; coverage is 2021–2022 `[lead]` ([PetaPixel](https://petapixel.com/2021/08/02/tably-is-an-ai-camera-app-that-reveals-your-cats-mood/)). TTcare scans eyes, skin, joints and teeth; its store page was last updated in 2024 `[lead]` ([store](https://apps.apple.com/us/app/id1614192528)). Not re-verified.

### 2.3 Baby trackers (a caregiver of a non-verbal dependent)

**Huckleberry** (4.9 from about 80K ratings; v0.9.318). For activities other than sleep, home shows the elapsed time since the last logged activity, *"the same information we show on the home screen in the app"* (widget FAQ) `[E†]` ([FAQ](https://huckleberry.zendesk.com/hc/en-us/articles/15265962112787-iOS-Widgets-Frequently-Asked-Questions-FAQ)); parents choose which trackers appear for each stage `[E]` ([tracking](https://huckleberrycare.com/product/tracking)), and a November 2025 release removed a legacy mode *"for a cleaner, more intuitive home screen"* `[E†]`. **SweetSpot** (paid) *"predicts your baby's optimal sleep times"*, starting from age-based wake windows and adjusting to the child's logs; it *"recalculates the rest of the day, so one off-script morning doesn't throw you"*; it shows on the lock screen `[E]` ([SweetSpot](https://huckleberrycare.com/product/sweetspot)), and a home-screen widget carries it (store release note, v0.9.317) `[E]`. Reviews split: one finds the sweet spots *"very generic and not well adjusted for the baby's age"*; another found them uncannily right, the baby sleeping on the app's cue without seeming tired `[E†]`. A 2023 reviewer wrote *"I've found myself obsessing over when I forget to log something immediately"*, and put it down to their own stress rather than the app `[E]` ([store](https://apps.apple.com/us/app/huckleberry-baby-child/id1169136078)). **Berry** (2026-02-05, Premium, $14.99/month or $9.99/month billed yearly `[E†]`) integrates *"each child's logged data with deep pediatric expertise"*; a tester: *"you didn't have to give Berry any context"* `[E]` ([PR](https://www.prnewswire.com/news-releases/huckleberry-launches-berry-specialized-ai-that-brings-family-context-front-and-center-302679848.html)). It reads *"your past 7 days (or 20 entries)"* of logs plus 12 months of reports and *"remembers key details, like dietary needs and recent challenges"*; it opens on *"How can Berry help me today?"* with example asks `[E]` ([blog](https://huckleberrycare.com/blog/berry)). **AI logging** (Plus) takes text, voice or a photo, including a photo of a handwritten daycare note, and can log a batch at once `[E†]`.
- *Transferable:* time-since as the home's first line; a prediction framed as a window that recalculates; AI as a capture method as much as a chat.
- *Anti-pattern:* a prediction tuned to age rather than to this child; a log the parent comes to fear missing.

**Nara Baby** (free with in-app purchases; 4.8 from 25K; v2.9.0, Nov 5). Live Activities run feed and sleep timers on the lock screen and Dynamic Island, shared with caregivers; widgets show time since the last feed; *"recent activity when caregivers switch"*; the Trends tab holds what is *"often requested at appointments"*; no AI claims `[E]` ([store](https://apps.apple.com/us/app/id1444639029)).

**RelayBaby** (v1.0, Nov 15). Built around the handoff: *"you see what happened since the last takeover"*, *"the last feed and the last sleep with who and when"* `[E]` ([store](https://apps.apple.com/app/id6773463230)).
- *Transferable (Nara, RelayBaby):* a "since you last looked" summary that names who logged what.

**Glow Baby** (4.7 from 23K). A new homepage with a *Baby Timeline* of all logs in one place; AI *"personalized insights"*; comparisons in Premium `[E]` ([store](https://apps.apple.com/us/app/-/id1077177456)). Reviews: *"the app automatically triggers 'Insights' pop-ups that overlay the screen"* after each log (2026-03-08); *"full screen ads for hardware even after you pay"*; *"bombarded with pop ups and notifications about purchasing their breast pumps"* `[E]` ([aggregator](https://worldsapps.com/reviews-glow-track-shop-growth)).
- *Anti-pattern:* an insight that interrupts the log.

**Owlet** (Dream Sock). The FDA De Novo review notes that the sock notifies only when sufficient data are available `[E†]`; Owlet writes that *"brief or minor events may not always trigger a notification"* and names *"alarm fatigue which is an issue all too common in both hospitals and homes"* `[E]` ([blog, 2025-06-18](https://owletcare.com/blogs/all/fewer-false-alarms-more-peace-of-mind-dream-sock-s-clinical-validation)). Live vitals and real-time alerts stay free; Owlet360 (paid) adds the Morning Report and trends `[E]` ([blog, 2025-09-29](https://owletcare.com/blogs/all/how-owlet360-delivers-personalized-insights-for-your-baby-s-best-start)); each night is labelled *"Dreamy"* or *"Restless"* `[E]` ([blog, 2025-10-02](https://owletcare.com/blogs/all/look-back-learn-more-sleep-better-with-owlet360-historical-morning-report)). The **AI Morning Report** arrives within an hour of the night window's end; *"Parents can hide the AI sections"*, and the standard summary remains `[E†]` ([support](https://support.owletcare.com/hc/en-us/articles/47568396896781-AI-Morning-Report)). Retail reviews put most false alarms down to a poorly seated sock and connectivity `[E†]`.
- *Transferable:* the AI layer as a removable lens over a deterministic summary; safety free, interpretation paid.

### 2.4 Human chronic-illness and symptom trackers

**Visible** (pacing for Long Covid, ME/CFS, POTS). The Today page (2026-02-19) leads with the PacePoints arc, then heart rate in zones, then breathing `[E]` ([blog](https://www.makevisible.com/blog/introducing-updated-today-page)). The Stability Score (1–5) *"measures your body's stability. It's not a direct measure of how you feel, or a 'wellness' score"*; a low score means *"lower stability than usual, not that you're doing badly"*; the middle reads *"No clear signal… Keep pacing today"*; it is a tool for pacing, *"not to give advice about your condition"* `[E]` ([help](https://help.makevisible.com/en/articles/10125371-morning-stability-score)). The Evening Check-in asks about a crash, each tracked symptom at its worst (None 0 to Awful 3), exertion, period, infection and medication; it sets the next morning's score; days reset at 4 AM `[E]` ([help](https://help.makevisible.com/en/articles/10156905-evening-check-in)). Once a day, because it *"minimize[s] the mental load"* and more often *"can sometimes lead to unnecessary stress or worry"* `[E]` ([help](https://help.makevisible.com/en/articles/10125165-why-do-we-only-ask-you-to-record-your-symptoms-once-a-day)).
- *Transferable:* a score built for the diagnosed, which says what it is not; a check-in whose answer visibly matters tomorrow.

**Guava Health** (records plus symptoms; 4.8 from 984; v1.5.0, Nov 19). *"Monthly Summaries show on the Today tab"*; an earlier release added *"Guava Guardian (beta): Stay on top of your health goals with proactive AI check-ins"* and let the Assistant *"reference visit notes and events"*; visit prep builds a history summary and the user's questions; records come from portals at 50,000+ US providers or as uploads `[E]` ([store](https://apps.apple.com/us/app/guava-health-tracker/id1622255863)). On the clinic side, providers set custom alert thresholds and schedule daily patient check-ins `[E†]`.
- *Transferable:* a monthly summary as a Today object; the assistant reading visit notes.

**Bearable.** Correlations appear only after at least 3 days with a factor and 3 without; its Factor Effect reports sit in the Insights tab, for trial or premium users `[E†]` ([support](https://bearable.app/support/)). Covered in earlier briefs; not re-read.

**Cara Care, CareClinic, Flaredown.** Cara Care (US: 4.8 from 4.5K) runs a 12-week low-FODMAP programme; its prescribed therapy is German `[E†]`. CareClinic sends medication, symptom-check and appointment reminders `[lead]`. Flaredown's 2026 status could not be confirmed `[lead]`.

**mySugr.** The app continues; its Pump Control feature was retired on 2026-06-29 with the Accu-Chek Insight pump `[E†]` ([support](https://www.mysugr.com/support/en/information-about-discontinuation-mysugr-pump-control-june-29th-2026)).

**Dexcom** (G7; Stelo). Quiet modes (Vibrate; Silence All for up to 6 hours) still show alerts on the lock screen; Urgent Low and technical alerts add sound if unacknowledged; an Alert Profile holds a second set of settings that can switch on a schedule (day and night); *Delay 1st Alert for High* waits until a reading has stayed high for a chosen time; Dexcom says acknowledging alerts helps reduce alert fatigue `[E†]` ([quiet modes](https://www.dexcom.com/en-us/all-access/dexcom-cgm-explained/making-the-most-of-quiet-modes)). Stelo's generative-AI *weekly* insights (December 2024, on Gemini) did not need a premarket submission `[E†]` ([Dexcom](https://investors.dexcom.com/news/news-details/2024/Dexcom-Launches-the-First-Generative-AI-Platform-in-Glucose-Biosensing/default.aspx)).
- *Transferable:* every alert tunable by the person living with the condition, except the one that can kill.

**FreeStyle Libre.** *"The Urgent Low Glucose Alarm cannot be adjusted and will always be turned to the ON position"*; low and high alarms have defaults (70 and 250 mg/dL) and ranges the user sets; Silent Mode lasts up to 6 hours `[E†]` ([Abbott](https://www.freestyle.abbott/en-us/support/faq/alarms/managing-glucose-alarm-settings-in-the-libre-app.html)).

### 2.5 AI health companions, 2025–2026

**Oura.**
- *Today.* Today, one of three tabs (Today, Vitals, My Health), keeps the scores *"at the top of the Today Tab"*; *"Oura will surface a health insight relevant to your activities, habits, and how your biometrics have changed"*, and key insights shift through the day `[E]` ([Oura](https://ouraring.com/blog/new-oura-app-experience/)). The October 2025 redesign added *Cumulative Stress*, built on a month of data and updated weekly `[E]` ([TechCrunch](https://techcrunch.com/2025/10/20/oura-launches-redesigned-app-and-cumulative-stress-feature)).
- *Advisor* (help page updated 2026-12-03): a *"Style: Choose your preferred interaction style"* setting; check-in notifications the user schedules; plans appear as a card on Today, and stopping one means *"Check-ins and reminders stop right away"*; what you share is stored as memories you can view or delete; plans are *"not medical programs"* `[E]` ([support](https://support.ouraring.com/hc/en-us/articles/39512345699219/)). During testing, 60% of members used Advisor at least weekly `[E†]`. A review: Advisor *"tends to repeat the same kinds of advice"* and mostly restates *"metrics from the app in a more conversational tone"* (2025-03-31) `[E]` ([Lifehacker via Pipedot](https://pipedot.org/6WA4M)).
- *Health Radar* (help page updated 2026-10-29) gathers three signals in one dashboard, each on its own cadence: Symptom Radar (*No signs / Minor signs / Major signs*) each morning, needing 7 nights in the last 14; Nighttime Breathing at the end of each 30-day period, and only if breathing has varied on several nights; Blood Pressure Signals only when a pattern is detected, otherwise a neutral *"Monitoring for signals"* with no result. Symptom Radar *"may not work optimally with pre-existing medical conditions"*; guidance from a healthcare professional *"always comes first"*; *"A result that differs from your doctor's assessment is expected"*; Blood Pressure Signals is auto-disabled for members using Pregnancy Insights. Each feature can be turned off. Rest Mode pauses the Activity Score and goals while Symptom Radar keeps watching `[E]` ([support](https://support.ouraring.com/en-us/articles/52627030482707-Health-Radar)). Oura's illness advice (2026-11-25) tells members to *"treat it as a prompt to check in with yourself"* `[E]` ([blog](https://ouraring.com/blog/rest-and-recovery-when-sick/)). One reviewer, unwell at the time, opened the app to *"a big Major signs card at the top"*, the first they had seen `[E†]`.
- *Transferable:* cadence per signal; a neutral "monitoring" state that is not a verdict; condition-aware switch-offs; the stated expectation that the device may disagree with the doctor.
- *Anti-pattern:* an assistant that rephrases the dashboard.

**WHOOP.**
- *Today.* A design critique (Eidos Design, 2026-11-19): Home leads with the Sleep and Recovery dials, Strain and *My Day*, which turns the grade into a plan; on day one, before any data, it shows empty dials and *a card selling an iron blood test*. The coach's morning note is uniformly upbeat (*"Nice work, Alex…"*, with an applause emoji, on an 86% green Recovery): *"The grade has three colors, but the voice has one"*; emoji stickers sit beside clinical numbers such as HRV, which the critic says makes bad news impossible to deliver seriously; offers for a ferritin test, a cancer screening and Advanced Labs sit near the grade (*"Sales sit in the reassurance slot"*); forum reports say the Daily Outlook ignores preferences My Memory shows; the critic's prescription: *"Design the red-day copy first"* `[E]` ([Eidos](https://eidosdesign.substack.com/p/whoop-app-review-morning-grade-ai-coach)).
- *AI.* May 2026: Proactive Check-Ins *"combines personal context and biometric data to provide user-specific health recommendations"* `[E]` ([TechTarget, 2026-05-12](https://www.techtarget.com/virtualhealthcare/news/366643016/Whoop-adds-telehealth-AI-features-to-wearable-fitness-tracker)); quoted examples are prioritising sleep before an event and adjusting training after travel, delivered by push *"based on what you share about your life"*; My Memory lets members add, edit or delete context; clinician visits and an EHR sync through HealthEx were announced the same day `[E†]` ([BusinessWire](https://www.businesswire.com/news/home/20260508464188/en)).
- *Transferable:* proactive messages triggered by what the user said about their life, not by a metric alone.
- *Anti-pattern:* one cheerful voice for good and bad days; emoji beside clinical numbers; sales beside a result.

**Apple.**
- *Coach.* Bloomberg (2026-02-05): the Mulberry AI coach was scaled back, and its features are to arrive one by one in the Health app `[E†]` ([Bloomberg](https://bloomberg.com/news/articles/2026-02-05/apple-is-scaling-back-plans-for-new-ai-based-health-coach-service)).
- *iOS 27 Health* (newsroom, 2026-09-09): an Insights tab whose summary *"updates throughout the day"*; *Readiness*, *"a single 0-10 score each day with a clear, actionable recommendation: Recover, Pace Yourself, Ready, or Go For It"*; a *For You* section with suggestions such as *"a suggestion to improve a wind-down routine after a stretch of late nights"*; two proactive notifications, both ending at a clinician: cycle patterns that may suggest perimenopause for users 40 and older (*"so they can discuss it with their doctor"*), and bleeding logged after menopause (speak with a doctor). The release mentions no chat. *"Available later this year"*, US English first `[E]` ([newsroom](https://apple.com/newsroom/2026/09/apple-advances-health-and-fitness-capabilities-using-apple-intelligence/)). In the 27.2 beta, personalised guidance was not yet present `[E]` ([MacRumors](https://www.macrumors.com/2026/09/16/ios-27-2-health-app-beta/)); a search summary of the same reporting says the redesign would not ship with the first public iOS 27.2 `[E†]`.
- *Heart features.* Irregular-rhythm notifications *"are not designed for people who have been diagnosed with AFib"*; they require that AFib History is *not* enabled (page published 2026-09-28) `[E]` ([support](https://support.apple.com/en-us/120276)); setting up AFib History turns them off, and AFib History estimates the share of last week with signs of AFib instead of notifying `[E†]` ([Apple](https://apple.com/healthcare/apple-watch)). Hypertension notifications require *"have not been diagnosed with hypertension"*, evaluate 30-day periods, and after a notification prompt a Blood Pressure Log with a third-party cuff *for 7 days*, to discuss with a clinician `[E]` ([support](https://support.apple.com/en-us/117296)).
- *Vitals.* *"By default, you receive notifications when at least two of your overnight metrics are outside of your typical range"*, with context on factors such as medications, elevation or illness; a week of sleep data sets the range `[E†]` ([guide](https://support.apple.com/guide/watch/apd15aa7ed96)).
- *Transferable:* a diagnosis switch that turns an alarm into a burden measure; an escalation that becomes a 7-day measurement; convergence before speaking.

**Google.** The Fitbit app became the Google Health app on 2026-05-19, with Today, Fitness, Sleep and Health tabs; the Gemini-built Google Health Coach (Premium) delivers *"proactive, personal, and adaptive guidance"* `[E]` ([help](https://support.google.com/googlehealth/answer/17068213?hl=en)). The preview's Today kept four customisable focus metrics at the top, and the coach's plan appeared on Today `[E†]` ([TechCrunch](https://techcrunch.com/2025/10/27/fitbits-revamped-app-with-gemini-powered-health-coach-rolls-out-to-premium-users/)). **Health Guardian** (2026-08-12): insulin-resistance and blood-pressure trends from multi-week data, sleep-breathing quality *"rolled into a monthly assessment"*, a monthly summary that *"highlights noteworthy shifts"*, and timely notifications when something *"requires your attention"*; not for pregnant users; not diagnostic, not a prescreener, and not to be used to manage diabetes or adjust medication; the trend features roll out from September 2026 `[E]` ([Google](https://blog.google/products-and-platforms/products/google-health/pixel-watch-health-guardian/)). The coach runs as a conversational agent coordinating a data-science agent and domain-expert agents, evaluated with over a million human annotations `[E]` ([Google Research](https://research.google/blog/how-we-are-building-the-personal-health-coach/)).

**ChatGPT Health, Claude, Copilot Health.**
- *ChatGPT Health* launched 2026-01-07 as a separate space `[E†]`; on 2026-07-23 it opened to *"all U.S.-based users over 18 across all plans"*, Free included. During testing *"70% of health-related queries took place outside the dedicated hub"*, so connected data can now inform any chat `[E]` ([TechCrunch](https://techcrunch.com/2026/07/23/openai-makes-chatgpt-health-available-to-all-u-s.-users/)).
- *Claude* (January 2026, Pro and Max in the US) can *"summarize users' medical history, explain test results in plain language, detect patterns across fitness and health metrics, and prepare questions for appointments"* `[E†]` ([Anthropic](https://www.anthropic.com/news/healthcare-life-sciences)).
- *Microsoft Copilot Health* (2026-03-12, waitlist): reads records, labs and wearables, prepares questions for appointments, finds providers by insurance; *"Copilot Health doesn't replace your doctor"* `[E†]` ([Microsoft](https://microsoft.ai/news/introducing-copilot-health/)).
- *Transferable:* the appointment-prep question list, now a commodity feature.

**Bevel, Function Health, Superpower.** Bevel 3.0 (April 2026) added proactive AI check-ins `[lead]` ([Lifestack](https://lifestack.ai/blog/bevel-app-review)). Function added supplement recommendations and specialist referrals (November 2026) `[lead]`; Superpower's *Kin* builds a protocol from labs and wearables `[lead]`. Lab-membership products; little bearing on a pet Home.

---

## 3. What leads a Today screen

| Pattern | Who | What it answers |
|---|---|---|
| **One actionable state** | Visible (PacePoints arc), Apple (Readiness 0–10 with a verb), WHOOP (dials then *My Day*) | "What should I do today?" `[E]` |
| **Owner-chosen metrics** | Google Health (four focus metrics), Huckleberry (trackers per stage) | "The things I follow" `[E]/[E†]` |
| **Time since, per kind** | Huckleberry, Nara, BabyTime, BabyTrack | "When did she last eat, sleep, go?" `[E]/[E†]` |
| **Since you last looked** | RelayBaby, Nara (handoff) | "What happened while I was away, and who saw it?" `[E]` |
| **One highlight** | Oura (a daily insight that shifts through the day) | "Anything new?" `[E]` |
| **Open concerns** | VetGPT (*"Open concerns now show on Home"*) | "What am I still watching?" `[E]` |
| **What's due** | PetCents (Today across pets), PetNexa (next vaccine or appointment widget) | "What do I owe her this week?" `[E]` |
| **Cadenced digest on Today** | Guava (Monthly Summaries), Tractive (weekly), Owlet (Morning Report) | "How has it gone lately?" `[E]` |

What breaks a Today screen: sales and ads in it (Petcube's launch screen, WHOOP's day-one iron-test card, Glow's hardware ads after payment) `[E]`; a pop-up insight after every log (Glow) `[E]`; one cheerful voice, with emoji, beside a bad number (WHOOP) `[E]`.

---

## 4. How the AI talks, and when it stays quiet

**Voice.** Three failures recur: restating the dashboard (Oura Advisor, per Lifehacker) `[E]`; one tone for every state (WHOOP's upbeat note on a red day) `[E]`; ignoring stated context (WHOOP forum reports on the Daily Outlook) `[E]`. The counter-moves on offer: a user-set style (Oura) `[E]`; memory the user can see and edit (WHOOP, Oura, Huckleberry) `[E]/[E†]`; proactive messages keyed to what the user said about their life (WHOOP) `[E†]`; plain words for what the number is not (Visible: *"not a 'wellness' score"*; Oura Health Radar: *"does not diagnose or monitor any conditions"*) `[E]`.

**Card or conversation.** No product in this scan made chat its Home. AI lives as (a) a card on Today that opens into conversation (Oura plans; VetGPT's open concerns; WHOOP's morning note, with the coach one tap away in an *"Ask WHOOP anything"* field) `[E]`; (b) a capture method (Huckleberry's text, voice and photo logging; VetGPT's visit recording) `[E]/[E†]`; (c) a removable lens over a deterministic summary (Owlet's hideable AI sections) `[E†]`. OpenAI's 70% figure says people ask where they already are `[E]`.

**Gates before speaking.**

| Gate | Example |
|---|---|
| Enough data | Owlet: notify only with sufficient data `[E†]`; Oura Symptom Radar: 7 of the last 14 nights `[E]`; Apple Vitals: a week `[E†]`; Tractive: a week for vitals, six weeks for sleep `[E†]`; Bearable: 3 days with and 3 without `[E†]` |
| Persistence | Dexcom's delayed first high alert `[E†]`; Tractive's "several days" `[E†]`; Apple's rhythm check *"confirmed it with multiple readings"* `[E]` |
| Convergence | Apple Vitals: two or more metrics out of range `[E†]` |
| Cadence by time-scale | Daily for acute (Symptom Radar); 30-day for trends (Nighttime Breathing, hypertension, Health Guardian); weekly digests (Tractive, Stelo, Oura Cumulative Stress) `[E]/[E†]` |
| Neutral state, no verdict | Oura's *"Monitoring for signals"*; Visible's middle tier *"No clear signal"* `[E]` |
| Learned confidence | Petivity asks less after eight confirmed events per cat `[E]` |

---

## 5. Alarm fatigue, and the user who is already under care

**The measured cost.** Rosman et al., *Journal of the American Heart Association*, 2024 (doi 10.1161/JAHA.123.033750): of 172 patients with atrial fibrillation, the 83 wearable users had more symptom monitoring and preoccupation (P=0.03) and more treatment concerns (P=0.02); about one in five reported intense anxiety after an irregular-rhythm notification; AF-specific care use was higher (P=0.04: more ECGs, echocardiograms and ablations), and so was contact through informal channels, a difference driven by patient-portal messages (P=0.03). Retrospective and associational `[E†]` ([PubMed](https://pubmed.ncbi.nlm.nih.gov/39011944/)).

**The precedents, ranked by how directly they answer "I already know."**
1. *A mode switch on diagnosis.* Apple: AFib History replaces irregular-rhythm notifications for the diagnosed, and reports a weekly burden instead `[E]/[E†]`. Hypertension notifications are not offered to the diagnosed `[E]`.
2. *A condition-aware switch-off.* Oura disables Blood Pressure Signals during Pregnancy Insights and says a result that differs from the doctor's is expected `[E]`. Google's trend features exclude pregnancy and must not be used to manage diabetes or adjust medication `[E]`.
3. *A product built for the diagnosed.* Visible's score is a pacing tool, *"not to give advice about your condition"* `[E]`. Condition-first pet apps (CKDKitty, TendTail, GoodDays, Hospet) are records and trends around a known diagnosis; only CKDKitty's listing describes an alert, and it does not say what the alert asks of the owner `[E]`.
4. *Alerts the patient tunes.* Dexcom (profiles, schedules, delay, quiet modes) and Libre (thresholds, silent mode): everything is the user's except the urgent low `[E†]`.
5. *A declared state.* Oura's Rest Mode pauses goals; Symptom Radar keeps watching `[E]`.
6. *An escalation that becomes a task.* Apple's 7-day cuff log after a hypertension notification `[E]`.

**In pets.** No pet product in this scan has a known-condition mode, a recovery mode, or a "the vet knows" state that changes its alerts `[inferred]`. PitPat's case study shows the workaround: the owner lowered the goal themselves, *"in line with my vet's recommendation"* `[E†]` ([PitPat](https://www.pitpat.com/the-pack/case-study-recovering-from-an-injury/)). The prior briefs found the same gap from the dismiss side (`2026-09-home-insight-fold-and-freshness-patterns.md` §4).

---

## 6. Records, appointments and documents

- **What is due goes on Today; the archive goes behind ask or search.** PetCents and PetNexa put due items on Today or a widget `[E]`; Fi and the general assistants answer questions over the uploaded record `[E]/[E†]`.
- **Documents come in once, by photo or upload, and become fields.** Fi (records, invoices, vaccine history) `[E]`; PawPrint AI (a new app) reads vendor, date, medications, weight and the follow-up appointment from a photographed vet receipt `[E†]` ([store](https://apps.apple.com/us/app/-/id6762988041)); Furbo's lab-report translator `[E]`; Guava's AI digitising of uploads `[E]`.
- **The visit itself becomes an input.** VetGPT records and extracts follow-ups `[E]`; Guava's Assistant reads visit notes `[E]`.
- **The visit is the anchor of the summary.** GoodDays (*"since the last one"*), Nara's Trends for appointments, PetCents' prep sheet, the human assistants' question lists `[E]/[E†]`.
- **Shared with the clinic.** AlphaTrak 3's app lets a practice request an owner's glucose data into the medical record `[E†]` ([Zoetis](https://cloud.mc.zoetis.com/alphatrak3-USA)); Animedic's shared owner–clinic record launches 2026-12-18 `[E†]`; PetDesk and Chewy's portals bring the clinic's record to the owner `[E]/[E†]`.

---

## 7. Qualitative check-ins

| Product | Ask | Scale | Cadence | What the answer does |
|---|---|---|---|---|
| Visible | Crash today? Each symptom at its worst; exertion; period, infection, meds | None (0) to Awful (3) | Once, evening | Sets tomorrow's score; Trends `[E]` |
| Hospet, GoodDays, Ralph | How was the day? | Good or bad day; HHHHHMM (Ralph) | Daily | Trend and vet summary `[E]/[E†]` |
| Owlet | (passive) | *Dreamy* or *Restless* night | Daily | Morning Report `[E]` |
| Oura Advisor plans | Did you do it? | Yes or no on a Today card | Daily, for up to 7 days | Plan progress `[E]/[E†]` |
| PetCents | Monthly form | Free form | Monthly | One-paragraph journal entry `[E]` |
| Petcube | Health Check | Guided | Not stated | Baseline, "what looks good and what to watch" `[E]` |

Observed rules: once a day at most (Visible's stated reason is the mental load) `[E]`; a missed check-in breaks nothing (Visible computes without it; TendTail's reminders *"you can miss without breaking anything"*) `[E]`; the answer is used where the user can see it the next day (Visible) `[E]`. Observed failure: interruption after logging (Glow) `[E]`; a parent's *"obsessing over when I forget to log"* (Huckleberry review) `[E]`.

---

## 8. Money: where safety sits against the paywall

| Free | Paid |
|---|---|
| Petivity: data, health alerts and insights *"always free"* `[E]` | Whisker+: Patterns, daily summaries, multi-cat detection ($7.99/month) `[E]` |
| Owlet: live vitals and real-time alerts `[E]` | Owlet360: Morning Report and trends `[E]` |
| ChatGPT Health on the Free plan `[E]` | Furbo Nanny: the vomit alert `[E]/[E†]` |
| TendTail and Hospet: daily logging `[E]` | Huckleberry: SweetSpot (Plus), Berry (Premium) `[E]` |
| Apple's heart and hypertension notifications (with a supported watch) `[E]` | Petcube: AI chat plus vet chat ($99.99/year) `[E]` |

---

## 9. Gaps nobody in this scan fills (observations, not proposals)

All `[inferred]` from absence in this sample.
1. No pet product changes its alerts when the owner says the vet is involved.
2. Tractive is the only pet product found that pairs a weekly summary with persistence-gated alerts; none states a cadence per signal the way Oura's Health Radar does (each morning, each 30 days, only on a pattern). The other hardware apps push per event or per anomaly, and the AI apps answer when asked.
3. No pet product turns an escalation into a bounded measurement task with an end date and a vet-ready output; the nearest is VetGPT, which *"offers to check back in a few days when something needs watching"* `[E]`.
4. No pet product leads Home with "since the vet saw her" or with a caregiver handoff; GoodDays frames its vet report as *"everything that's happened since the last one"*, but its listing does not describe a home screen `[E]`.
5. No pet product offers its AI as a removable lens over a deterministic record.
6. No pet product's listing or help page found shows its bad-day wording; the critique that names this gap in a human product (WHOOP) dates from 2026-11-19.
7. No pet product found turns the owner's own spoken or photographed note about the pet's day into structured log entries, as Huckleberry's AI logging does for a daycare note; the voice features found transcribe into a journal (PetMemo+, Fetch) `[E†]`, and the extraction found works on a vet visit (VetGPT) or a receipt (PawPrint AI) `[E]/[E†]`.

---

## 10. Research debt

- Install and walk the homes of Huckleberry, Nara, Oura, WHOOP, Petivity and PETKIT; every layout claim here is text-grade.
- Read Tractive's and Owlet's help centres from a network that is not blocked; confirm alert wording and the Owlet AI Morning Report's hide control.
- Confirm whether PETKIT's vomit detection shipped, and its false-alert rate.
- Confirm whether Apple's redesigned Health app shipped before the end of 2026, and its final Insights copy.
- Find App Store reviews that complain about repetitive health warnings, ideally from Petivity, Tractive and Oura; this pass found few.
- Read the full Rosman et al. paper rather than the abstract and press summaries.

---

## 11. Sources

All accessed 2026-12-04. Tags as defined above.

| # | Source | Tag |
|---|---|---|
| 1 | Huckleberry, App Store — https://apps.apple.com/us/app/huckleberry-baby-child/id1169136078 | E |
| 2 | Huckleberry, SweetSpot — https://huckleberrycare.com/product/sweetspot | E |
| 3 | Huckleberry, Berry press release (2026-02-05) — https://www.prnewswire.com/news-releases/huckleberry-launches-berry-specialized-ai-that-brings-family-context-front-and-center-302679848.html | E |
| 4 | Huckleberry, Berry blog (updated 2026-01-13) — https://huckleberrycare.com/blog/berry | E |
| 5 | Huckleberry, iOS widgets FAQ — https://huckleberry.zendesk.com/hc/en-us/articles/15265962112787-iOS-Widgets-Frequently-Asked-Questions-FAQ | E† |
| 6 | Huckleberry, tracking — https://huckleberrycare.com/product/tracking | E |
| 7 | Huckleberry, AI logging help section — https://huckleberry.zendesk.com/hc/en-us/sections/38422211696531-AI-logging | E† |
| 8 | Huckleberry reviews (aggregator) — https://justuseapp.com/en/app/1169136078/huckleberry-baby-child/reviews | E† |
| 9 | Nara Baby, App Store — https://apps.apple.com/us/app/id1444639029 | E |
| 10 | RelayBaby, App Store — https://apps.apple.com/app/id6773463230 | E |
| 11 | Glow Baby, App Store — https://apps.apple.com/us/app/-/id1077177456 | E |
| 12 | Glow Baby reviews (aggregator) — https://worldsapps.com/reviews-glow-track-shop-growth | E |
| 13 | BabyTime, BabyTrack, App Store — https://apps.apple.com/app/id1052459780 · https://apps.apple.com/us/app/id6451158784 | E† |
| 14 | Owlet, false alarms (2025-06-18) — https://owletcare.com/blogs/all/fewer-false-alarms-more-peace-of-mind-dream-sock-s-clinical-validation | E |
| 15 | Owlet360 insights (2025-09-29) — https://owletcare.com/blogs/all/how-owlet360-delivers-personalized-insights-for-your-baby-s-best-start | E |
| 16 | Owlet360 Morning Report (2025-10-02) — https://owletcare.com/blogs/all/look-back-learn-more-sleep-better-with-owlet360-historical-morning-report | E |
| 17 | Owlet, AI Morning Report — https://support.owletcare.com/hc/en-us/articles/47568396896781-AI-Morning-Report | E† |
| 18 | FDA De Novo review, Dream Sock — https://www.accessdata.fda.gov/cdrh_docs/reviews/DEN220091.pdf | E† |
| 19 | Petivity monitor — https://petivity.com/products/smart-litter-box-monitor | E |
| 20 | Petivity, App Store — https://apps.apple.com/us/app/petivity/id1500596230 | E |
| 21 | Petivity app page — https://petivity.com/pages/petivity-app | E |
| 22 | Petivity help — https://www.petivity.com/pages/smart-litter-box-monitor-help | E† |
| 23 | Whisker app — https://www.whisker.com/whisker-app | E |
| 24 | 9to5Toys, Whisker+ (2025-10-21) — https://9to5toys.com/2025/10/21/whisker-launches-litter-robots-pettag-and-membership/ | E |
| 25 | Sure Petcare (2024-05-17) — https://www.surepetcare.com/en-ie/advice-news/pet-tech/how-multiple-connected-pet-products-can-provide-greater-health-insights | E |
| 26 | Tractive press release (2026-04-08) — https://tractive.com/blog/?p=190392 | E |
| 27 | Tractive help: Health Alerts; Wellness tab — https://help.tractive.com/hc/en-us/articles/13362814092562-Health-Alerts-How-To-Guide · https://help.tractive.com/hc/en-us/articles/24444218683154-Wellness-Tab-Update-for-Dogs | E† |
| 28 | Fi Intelligence press release (2026-03-17) — https://finance.yahoo.com/news/fi-launches-fi-intelligence-first-130000794.html | E |
| 29 | Furbo help: Daily Diary; missed and false detection — https://help.furbo.com/hc/en-sg/articles/17464255877273-Watch-Your-Daily-Diary · https://help.furbo.com/hc/en-gb/articles/17464620047001-Miss-Detection-Issue | E† |
| 30 | Furbo Nanny features; AI blog (2024-10-04) — https://furbo.com/pages/furbo-nanny-features · https://furbo.com/blog/en/article/ai-powered-furbo-nanny-updates | E |
| 31 | PETKIT vomiting detection (2026-07-02) — https://www.petkit.com/blogs/blog/petkit-ai-vomiting-detection-is-coming-in-july-2026 | E |
| 32 | PETKIT AI insights (2026-06-09) — https://www.petkit.com/blogs/blog/how-petkit-ai-transforms-everyday-pet-behavior-into-preventive-health-insights | E |
| 33 | Tably (PetaPixel, 2021) — https://petapixel.com/2021/08/02/tably-is-an-ai-camera-app-that-reveals-your-cats-mood/ | lead |
| 34 | TTcare, App Store — https://apps.apple.com/us/app/id1614192528 | lead |
| 35 | PitPat case study — https://www.pitpat.com/the-pack/case-study-recovering-from-an-injury/ | E† |
| 36 | PetDesk, App Store — https://apps.apple.com/us/app/petdesk/id631377773 | E |
| 37 | Petcube, App Store — https://apps.apple.com/us/app/petcube/id720151500 | E |
| 38 | Petcube app announcement — https://petcube.com/news/petcube-launches-all-in-one-intelligent-pet-care-app-2/ | E |
| 39 | Petcube AI chat support — https://petcube.com/support/article/online-vet-ai-chat/ | E |
| 40 | Chewy Vet Care pet portal — https://www.chewy.com/vet-care/pet-portal | E† |
| 41 | Digitail, App Store — https://apps.apple.com/app/id1473042508 | E† |
| 42 | 11pets, App Store — https://apps.apple.com/us/app/11pets-pet-care/id1232470530 | E† |
| 43 | GreatPetCare (ex-Pawprint), App Store — https://apps.apple.com/us/app/greatpetcare/id934948619 | E† |
| 44 | PawPrint AI, App Store — https://apps.apple.com/us/app/-/id6762988041 | E† |
| 45 | VetGPT, App Store — https://apps.apple.com/app/id6757766151 | E |
| 46 | PetNexa, App Store — https://apps.apple.com/app/id6756158864 | E |
| 47 | PetCents, App Store — https://apps.apple.com/us/app/-/id6766375081 | E |
| 48 | CKDKitty, App Store — https://apps.apple.com/app/id6758018530 | E |
| 49 | TendTail, App Store — https://apps.apple.com/app/id6776025573 | E |
| 50 | GoodDays, App Store — https://apps.apple.com/us/app/id6761143846 | E |
| 51 | Hospet, App Store — https://apps.apple.com/app/id6742848196 | E |
| 52 | Ralph, App Store — https://apps.apple.com/app/id6753349694 | E† |
| 53 | Animedic — https://animedic.app/ | E† |
| 54 | AlphaTrak 3 (Zoetis) — https://cloud.mc.zoetis.com/alphatrak3-USA | E† |
| 55 | Pawp (NerdWallet, 2026) — https://nerdwallet.com/p/reviews/insurance/pawp-pet-insurance | lead |
| 56 | Visible, Today page (2026-02-19) — https://www.makevisible.com/blog/introducing-updated-today-page | E |
| 57 | Visible, Stability Score — https://help.makevisible.com/en/articles/10125371-morning-stability-score | E |
| 58 | Visible, once a day — https://help.makevisible.com/en/articles/10125165-why-do-we-only-ask-you-to-record-your-symptoms-once-a-day | E |
| 59 | Visible, Evening Check-in — https://help.makevisible.com/en/articles/10156905-evening-check-in | E |
| 60 | Guava, App Store — https://apps.apple.com/us/app/guava-health-tracker/id1622255863 | E |
| 61 | Guava, provider dashboard — https://guavahealth.com/provider-dashboard | E† |
| 62 | Bearable support — https://bearable.app/support/ | E† |
| 63 | Cara Care, App Store — https://apps.apple.com/us/app/cara-care-ibs-fodmap-tracker/id1133687886 | E† |
| 64 | mySugr Pump Control discontinuation — https://www.mysugr.com/support/en/information-about-discontinuation-mysugr-pump-control-june-29th-2026 | E† |
| 65 | Dexcom, quiet modes; G7 alerts FAQ — https://www.dexcom.com/en-us/all-access/dexcom-cgm-explained/making-the-most-of-quiet-modes · https://dexcom.com/en-us/faqs/are-there-any-changes-to-alerts-for-dexcom-g7-compared-to-dexcom-g6 | E† |
| 66 | Dexcom, Stelo generative AI (2024-12-17) — https://investors.dexcom.com/news/news-details/2024/Dexcom-Launches-the-First-Generative-AI-Platform-in-Glucose-Biosensing/default.aspx | E† |
| 67 | Abbott, Libre alarm settings — https://www.freestyle.abbott/en-us/support/faq/alarms/managing-glucose-alarm-settings-in-the-libre-app.html | E† |
| 68 | Rosman et al., JAHA 2024 — https://pubmed.ncbi.nlm.nih.gov/39011944/ | E† |
| 69 | Oura Advisor help (updated 2026-12-03) — https://support.ouraring.com/hc/en-us/articles/39512345699219/ | E |
| 70 | Oura Health Radar help (updated 2026-10-29) — https://support.ouraring.com/en-us/articles/52627030482707-Health-Radar | E |
| 71 | Oura, rest and recovery (2026-11-25) — https://ouraring.com/blog/rest-and-recovery-when-sick/ | E |
| 72 | Oura, new app design — https://ouraring.com/blog/new-oura-app-experience/ | E |
| 73 | TechCrunch, Oura redesign (2025-10-20) — https://techcrunch.com/2025/10/20/oura-launches-redesigned-app-and-cumulative-stress-feature | E |
| 74 | Lifehacker via Pipedot, Oura Advisor (2025-03-31) — https://pipedot.org/6WA4M | E |
| 75 | Oura Advisor launch (BusinessWire, 2025-03-31) — https://www.businesswire.com/news/home/20250331565896/en/ | E† |
| 76 | Android Authority, Symptom Radar — https://www.androidauthority.com/sick-pixel-watch-3-vs-oura-ring-4-3548117 | E† |
| 77 | Eidos Design, WHOOP review (2026-11-19) — https://eidosdesign.substack.com/p/whoop-app-review-morning-grade-ai-coach | E |
| 78 | TechTarget, WHOOP (2026-05-12) — https://www.techtarget.com/virtualhealthcare/news/366643016/Whoop-adds-telehealth-AI-features-to-wearable-fitness-tracker | E |
| 79 | WHOOP press release (2026-05-08) — https://www.businesswire.com/news/home/20260508464188/en | E† |
| 80 | Apple newsroom (2026-09-09) — https://apple.com/newsroom/2026/09/apple-advances-health-and-fitness-capabilities-using-apple-intelligence/ | E |
| 81 | MacRumors, iOS 27.2 beta Health (2026-09-16) — https://www.macrumors.com/2026/09/16/ios-27-2-health-app-beta/ | E |
| 82 | Bloomberg, Mulberry (2026-02-05) — https://bloomberg.com/news/articles/2026-02-05/apple-is-scaling-back-plans-for-new-ai-based-health-coach-service | E† |
| 83 | Apple, heart health notifications (2026-09-28) — https://support.apple.com/en-us/120276 | E |
| 84 | Apple, Health on Apple Watch (AFib History) — https://apple.com/healthcare/apple-watch | E† |
| 85 | Apple, hypertension notifications — https://support.apple.com/en-us/117296 | E |
| 86 | Apple, Vitals app — https://support.apple.com/guide/watch/apd15aa7ed96 | E† |
| 87 | Google Health app changes — https://support.google.com/googlehealth/answer/17068213?hl=en | E |
| 88 | TechCrunch, Fitbit coach preview (2025-10-27) — https://techcrunch.com/2025/10/27/fitbits-revamped-app-with-gemini-powered-health-coach-rolls-out-to-premium-users/ | E† |
| 89 | Google, Health Guardian (2026-08-12) — https://blog.google/products-and-platforms/products/google-health/pixel-watch-health-guardian/ | E |
| 90 | Google Research, the health coach (2025-10-27) — https://research.google/blog/how-we-are-building-the-personal-health-coach/ | E |
| 91 | TechCrunch, ChatGPT Health for all US users (2026-07-23) — https://techcrunch.com/2026/07/23/openai-makes-chatgpt-health-available-to-all-u-s.-users/ | E |
| 92 | Fortune, ChatGPT Health launch (2026-01-07) — https://fortune.com/2026/01/07/openai-launches-chatgpt-health-in-a-push-to-become-a-hub-for-personal-health-data/ | E† |
| 93 | Anthropic, healthcare and life sciences (January 2026) — https://www.anthropic.com/news/healthcare-life-sciences | E† |
| 94 | Microsoft, Copilot Health (2026-03-12) — https://microsoft.ai/news/introducing-copilot-health/ | E† |
| 95 | Lifestack, Bevel review — https://lifestack.ai/blog/bevel-app-review | lead |
| 96 | NutraIngredients, Function (2026-11-19) — https://nutraingredients.com/Article/2026/11/19/function-expands-membership-with-supplement-recommendations-specialist-referrals/ | lead |
| 97 | PetMemo+ and Fetch voice journaling (store search excerpts) — https://apps.apple.com/app/id6757367776 | E† |

---

## §V Verification passes

None yet. Corrections land here, dated, with an inline ⚠ pointer at the corrected claim.
