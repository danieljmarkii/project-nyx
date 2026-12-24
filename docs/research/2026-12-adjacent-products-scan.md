# Adjacent products: what human-health, baby and chronic-illness apps ship that pets do not

**For:** [CUL-3346](https://linear.app/projectnyx/issue/CUL-3346). Evidence behind `docs/culprit-competitive-pilot-2026-12.md`, frozen 2026-12-23. Load-bearing rows were re-opened by the session that commissioned it; the four corrections that check made are already applied below.

**Date:** 2026-12-23. **Question:** what have the best human-health, baby and chronic-illness products shipped in 2025 to December 2026 that no pet app has, and that would work for a diet-trial dog or a chronically vomiting cat?

**Tags:** [E] I opened the page and it says this. [S] search snippet only. [A] my inference. [R] our own repo. Numbers in brackets point to the source table. Nothing was installed: product claims are what listings, help pages and newsrooms say.

## Bottom line

1. **The best ideas came from small single-problem apps and baby apps, not from the big wearables.** Almost everything Apple, Oura and WHOOP shipped this year needs a sensor on the body or a patient who can answer.
2. **The strongest idea is close to a quick win.** After a slip or a new food, tell the owner how long a reaction can take to show, and ask at the right moments. The day counts are already in our code and on the vet report. No owner screen uses them (I searched the app code).
3. **A pet rival the team has not logged is already borrowing from this shelf.** PawBeat (heart disease only, 3 ratings) (⚠ §V AD4) has shipped a vet's plan kept word for word, overnight cough capture and spreadsheet import since June 2026 [E 1].
4. **One of our own briefs had a wrong number.** See "Correction".

## The ranked 12

Score = value to an owner in a trial or with a chronically sick pet x novelty in pets x feasible with owner logs and an iPhone. Each is 1 to 5 and is my judgement [A].

| # | Idea | Borrowed from | State there | Mark | V x N x F |
|---|---|---|---|---|---|
| 1 | The watch window after a slip or new food | Baby allergen apps, Libre Assist | Shipped Nov 2026; shipped 2026 | NEW for owners; window already in our code | 5x4x5 = 100 |
| 2 | The vet's plan, checked against the log | Digital asthma action plans | Shipped; NICE guidance May 2026 | PARTLY STUDIED (`nyx-visit-summary-requirements.md`) | 5x4x4 = 80 |
| 3 | Photograph the fridge note | Huckleberry | Shipped (date not found) | GAP NOTED, no design (`2026-12-home-next-competitive-scan.md` §9) | 4x5x4 = 80 |
| 4 | Days since the shot | Shotsy | Shipped | NEW | 4x4x5 = 80 |
| 5 | Did it stay down? | Postdrome | Shipped May 2026 | NEW | 3x5x5 = 75 |
| 6 | Same spot, same angle | Skin Tracker, Apple Movement Evaluations | Shipped Apr 2026; Dec 14 2026 | NEW | 3x5x4 = 60 |
| 7 | Say the limits before day 1 | Baseline, WHOOP | Shipped | PARTLY STUDIED (`2026-08-signals-deep-dive.md`) | 4x3x4 = 48 |
| 8 | Monthly "what can she still do?" | Visible | Shipped Oct 2026 | NEW | 3x4x4 = 48 |
| 9 | The overnight listener | Sleep Cycle, PawBeat | Shipped | NEW | 4x5x2 = 40 |
| 10 | Holiday do-not-feed sheet | Baby food log | Shipped | PARTLY STUDIED (CUL-1293) | 4x2x4 = 32 |
| 11 | What is left in the bowl | VizWeight | Shipped Dec 2026 | NEW; conflicts with a current rule | 4x4x2 = 32 |
| 12 | A live vet link the owner can revoke | Visible Clinician Dashboard | Shipped Oct 16 2026 | ALREADY STUDIED (`2026-09-vet-report-distribution-channel.md`) | 4x2x3 = 24 |

The score favours what is easy. **The bold bet is #9**: the vomit nobody saw is a real hole in a cat's record. It needs a cheap sound test first.

## Correction, now applied

*(The May brief carries a dated note at its foot and a pointer beside each claim.)*

`docs/research/2026-05-feeding-windows-and-partial-eating.md` says dogs flare at a "median 12 hours; 98% within 7 days" and cites Olivry and Mueller 2020. The paper's abstract says something else: 9% of dogs and 27% of cats flared in the first day. Half of dogs had flared by day 5 and 90% by day 14. For cats it was 4 and 7 days [E 2]. It covers skin signs only, and first-day flares are probably under-reported. `lib/dietTrial.ts`, the vet report and later briefs already use the right figures (14 days for dogs, 7 for cats). Working from the May brief, a next-morning check would miss most dogs.

## Top six: where a designer could start

### 1. The watch window after a slip or new food

**What it is.** "Log: Baby Solid Food & Allergy" asks about a new food one hour after the meal and again the next morning. (⚠ §V AD6) Version 2.7.0 (2026-11-09) put the answer buttons in the notification itself: "All good or Log reaction without opening the app". "No reaction seen" is saved "marked as noted by you, not a diagnosis". An allergen starts a 14-day window [E 3]. Abbott's Libre Assist predicts a meal's effect, then "after three hours" checks what really happened [E 4].
**Why it works.** The question arrives when the answer exists, and it ends.

**Start here.** The dog stole a piece of chicken on day 23. The owner logs it. The screen says one useful thing: "Itch from a food can take up to two weeks to show in dogs. We'll keep this open until January 6." On the trial timeline a soft band runs from the slip to that date. Anything logged inside sits in the band, without being blamed on the chicken. One or two questions arrive in the band, never daily, and each has two answers: "Something changed" and "Nothing I noticed". When the band ends it says what was logged and on how many days. It never says the trial survived.

**In pets?** PawTrial and Pawbably log slips. ThePawcess's demo tells an owner after a crumb-sized slip that the trial "almost certainly survived", which is the reassurance we must not give [R]. No pet app I found keeps an open window for the owner. (⚠ §V AD1)
**Data:** the slip, which owners already log. **Trap:** "nothing noticed" read as "safe", or the band read as blame. In a pet that itches most days, almost any slip will have itch after it, so the band proves little; our vet report already says so. The day counts come from planned challenges and skin signs, not one stolen bite or vomiting, so a vet should check the wording. Skip the baby app's one-hour check: our code leaves out same-day pairs on purpose.

### 2. The vet's plan, checked against the log

**What it is.** An asthma action plan is a page the clinician fills in: what normal looks like, what worse looks like, what to do. NICE's guidance HTG778 (2026-05-05) recommends seven digital platforms for use while evidence is gathered, and "each technology includes a digital personalised asthma action plan" [E 5]. It stays within reach, unlike "paper versions that can be lost" [E 6]. Its backing is conditional.
**Why it works.** The threshold was set by a clinician on a calm day, so nobody has to judge at 2am.

**Start here.** Our visit summary spec already pulls every "when to call" line from the owner's notes, word for word, and stops there. The next step is to let one line stay awake. The owner confirms it once: "Call if she vomits more than twice in a day. Dr. Lee, December 3." When the third vomit is logged, that sentence comes back in the vet's own words with the clinic's number under it. Below the threshold the app adds no comment, so nothing reads as "fine". Lines the app cannot count ("if she seems flat") stay on the card as words.

**In pets?** For breathing only. PawBeat ("YOUR VET'S PLAN, NOT OURS") keeps the instructions word for word and compares counts with the vet's target [E 1]; BreathPet uses a vet's threshold [E 7]. I found none for vomiting, itch or a diet trial (one search). (⚠ §V AD2)
**Data:** one confirmed sentence plus normal logs. **Trap:** a misread number. The owner must confirm it against the original, and our own safety alerts still fire if they are stricter.

### 3. Photograph the fridge note

**What it is.** Huckleberry's paid AI logging accepts a daycare screenshot or a photo of another caregiver's handwritten note [S 8].
**Why it works.** It uses the record people already keep.

**Start here.** The team read 1,271 store reviews: what owners used before was a note, a post-it or a spreadsheet [R]. A new owner arrives with three weeks of "Tue: sick x2, ate half". They photograph the page. The photo stays on top and the draft entries appear under it, each tied to the line it came from. Unclear words show as blanks, not guesses. One tap saves the right ones. On day 1 the vet has a baseline from before the trial.

**In pets?** PawBeat imports breathing counts from a spreadsheet [E 1]. WagWatch scans pill bottles, vaccine records and receipts [E 9]. I found nobody reading an owner's own symptom notes.
**Data:** none new. **Trap:** invented entries. Imported rows need a visible "from your notes" mark on the vet report, and a day the page skips is unknown, not a good day.

### 4. Days since the shot

**What it is.** Shotsy (36,290 ratings) lines up side effects and weight against the injection schedule for GLP-1 drugs [E 10].
**Why it works.** It swaps the calendar for the drug's own clock.

**Start here.** Many itchy dogs get a Cytopoint injection, and the maker says relief lasts about 4 to 8 weeks [S 11]. Zoetis hands owners a paper chart for it: rate itch daily in week 1, then weekly to week 8, so the owner and vet "see the progress during treatment and how long the injection provided relief" [E 12]. That is this feature on paper. Draw each injection as day 0 and lay the last three cycles over each other. The owner sees scratching come back around week 5 each time. The same view fits monthly B12 for a cat with gut disease [A]. It also protects the diet trial: an itch that returns in week 5 may be the shot fading, not the food.

**In pets?** Close, not the same. PawBeat Pro charts joint injections "next to the scores" [E 1]. Nite shows before and after a treatment on one chart [E 13]. Neither listing describes lining up cycles. (⚠ §V AD4)
**Data:** the injection date and normal itch logs. **Trap:** Shotsy draws estimated drug levels; we must not, without published pet data. Never suggest the next dose is due. One cycle is one cycle: show it, conclude nothing.

### 5. Did it stay down?

**What it is.** Migraine apps ask about the rescue medicine afterwards. Postdrome asks "Did your rescue kick in fast enough?" and answers "by medication, by attempt, over time" [E 14]. (⚠ §V AD8)
**Why it works.** It turns "I gave it" into "and then this happened".

**Start here.** The owner gives an as-needed anti-nausea tablet at 7pm. A few hours later one quiet question arrives: "Has Mochi kept food down since the 7pm tablet?" Three answers: "Yes", "Vomited again", "Hasn't eaten". The third matters most, because not eating is a warning sign. "Vomited again" opens a filled-in vomit entry. Over a month the vet sees "given 6 times, vomited again within a day after 4".

**In pets?** None found, though I did not search every medicine app. Our September medicine brief says no pet app it checked analyses a drug's effect [R].
**Data:** one tap per dose. **Trap:** "Yes" is not proof the drug works. Print counts, never a success rate. Ask only for as-needed medicines.

### 6. Same spot, same angle

**What it is.** Skin Tracker shows "your previous photo … as a faint overlay, so each new shot lines up" [E 15]. Apple's Movement Evaluations (iOS 27.3, 2026-12-14) coach a person through a camera test on the device, with "no video … ever recorded, stored, or shared" [E 16].
**Why it works.** Slow change is invisible in memory and in random photos. Fixing the camera removes the noise.

**Start here.** Once a week, during a trial, the owner takes the same photo of the same ear, belly or paw. The camera shows last week's photo as a ghost and says only what helps: closer, more light, hold the ear back. The result is a strip of eight matched photos, one per week, in the vet report. The app does not grade them. Missing weeks stay blank.

**In pets?** I found no skin or coat overlay (not exhaustive). PawBeat compares walking clips by week [E 1].
**Data:** one photo a week. **Trap:** fur, lighting and clipping can fake improvement. No AI "better" label, and never hold back an owner who wants to photograph a sudden change today.

## Seven to twelve, in short

**7. Say the limits before day 1.** Baseline (first release 2026-12-03, 0 ratings) promises "before you begin, you'll know what we can measure, what we can't" and allows the verdict "Not enough data to say" [E 17]. WHOOP turns a routine described in the person's words into a trackable daily question they approve [E 18, secondary]. *Pets:* the trial opens with the owner's question ("Is it the chicken?") and what the log needs to answer it. *In pets:* KibbleLab prints a counting rule, not limits [R]. *Data:* one sentence. *Trap:* a target that shames a missed day.

**8. Monthly "what can she still do?"** Visible replaced its questionnaire with PROMIS in October 2026: fewer questions, separate areas, compared with last time [E 19]. *Pets:* five plain questions: jumps up, finishes meals, greets you, sleeps through, plays. *In pets:* PawBeat has a weekly joint check [E 1]. *Data:* a minute a month. *Trap:* licensed vet questionnaires cannot be copied (our rule D11), and one total score hides a decline in one area.

**9. The overnight listener.** Sleep Cycle counts coughs from a phone by the bed [E 20]. PawBeat "keeps two seconds of any sound that stands out", and in the morning "you confirm each cough" [E 1]. *Pets:* catch the 4am retching and give the vomit found at breakfast a time. *In pets:* coughs yes, retching by sound no (one search). (⚠ §V AD5) *Data:* a phone left near the cat. *Trap:* a quiet night proves nothing, since the cat may be in another room. It also needs microphone consent and custom native code [A]. *First test:* can a phone tell retching from a hairball cough or snoring on 50 recorded clips?

**10. Holiday do-not-feed sheet.** The baby food log runs a "Holiday Foods Log" event: "give relatives a do-not-feed sheet before the big day" [E 3]. *Pets:* one printed page for grandparents and sitters. *In pets:* ThePawcess's demo has a fridge card [R]. *Data:* the trial's food list. *Trap:* an out-of-date list. Sharing the list is already planned (CUL-1293); the timing is the new part.

**11. What is left in the bowl.** VizWeight scans the plate before and after eating [E 21]. *Pets:* two photos give "about half eaten". *In pets:* PETKIT's feeder does it with hardware [S 22]. *Data:* two photos a meal, realistic only for a few days before a vet visit. *Trap:* another pet finished it. Our camera-roll brief excludes bowl photos because a full bowl may be a refusal; a before-and-after pair differs, but needs a PM ruling. VizWeight also needs a Pro iPhone.

**12. A live vet link.** Visible's Clinician Dashboard is one link that updates itself and can be revoked "at any time" [E 23]. Google Health added QR sharing in August [E 24]. *In pets:* WagWatch sells a read-only vet link [E 9]. *Data:* none new. *Trap:* privacy. The team has held back a public link on purpose; nothing here reopens that.

## Five tempting ideas to reject

1. **One health number.** Apple now shows a Health Age [E 16]. For a pet it would mostly measure how often the owner logs, and it can look fine while a cat stops eating.
2. **A pain or mood scan from one face photo.** Pet apps already do it. CatsMe says a photo helps you tell "probably fine" from "needs attention" [E 25]. That is a one-photo reassurance, which we never give.
3. **A forecast of the next episode.** Migra sells an "AI Attack Forecast" [E 26]. With few events and no sensor, "low risk today" is a guess that could delay a call.
4. **Streaks.** Pawbably already has "itch-free streaks" [R]. They break on the pet's worst day and reward not logging the itch. PawBeat's "2 of 2 this week" [E 1] is a better pattern if we ever need a goal.
5. **A green light on a food before feeding.** Libre Assist shows green, yellow or orange, but it then checks against a sensor. Abbott still warns the scores "should not be used to make treatment decisions" [E 27]. We have no sensor to correct a wrong green.

**Near miss.** Visible's Clinical Trials Finder (2026-12-22) matches members to studies by diagnosis and location, using a public registry [E 28]. The AVMA runs a similar pet registry [S 29], and studies can mean free care.

## Method: how to run this lane again

**Most productive per hour**
- **App Store listings and version histories.** Dated and detailed. They gave most of the top 12.
- **Single-condition and baby apps.** They share our problem: a tired caregiver, often a patient who cannot speak.
- **Dated company posts and clinical bodies** (Visible, Abbott, Apple, NICE).
- **Searching the pet shelf for each idea, straight away.** This found PawBeat, BreathPet and Nite, none of which are in our landscape.
- **Opening the paper behind a number.** It caught the flare-time error.

**A waste**
- Release notes of the biggest apps ("bug fixes and improvements").
- Search summaries of "best new features 2026": undated, and they blur announced with launched.
- Sites that block reading: WHOOP, Huckleberry's help centre, Android Authority.

**How to choose products each time.** A small fixed set plus a rotating panel, chosen by the owner's problem and not by brand.
- **Fixed, 20 minutes:** Apple Health, Oura, Huckleberry, Visible. Read only what changed since the last run's date.
- **Rotating, three slots:** pick three owner problems from our own backlog or reviews ("she vomits at night", "the sitter gave a treat", "the shot wears off"). For each, find who solves it for humans.
- **One wildcard** from outside health.
- **Three kill questions first:** Does it need a sensor we lack? Does it reassure on thin data? Does a pet app already do it?
- **A running ledger:** one line per idea with date, state, pet equivalent and verdict. NEW or STUDIED becomes a lookup.
- **Stop at 12.** Each survivor gets a named first test, ready for a kickoff.

## Looked for and not found

- A pet app that listens for vomiting, reads an owner's handwritten symptom notes, or puts itch on days since an injection.
- An action-plan app for eczema, the closest human match for itch.
- Accuracy figures for Huckleberry's photo logging or PawBeat's Night Log, or whether Huckleberry shows entries for review before saving.
- A pet app that places pollen beside itch logs. Paw Relief gives "local allergen alerts based on air quality and pollen" [E 30], but does not say it compares them with the log.

**Not checked this time:** Levels, Zoe, Function, Natural Cycles, Flo, Napper, Finch, How We Feel, One Medical, MyChart and Dexcom Stelo. Earlier briefs cover some. Clue, Garmin, Samsung and WHOOP were seen mostly in snippets. Reddit was not searched.

## Source table

All pages read 2026-12-23. App dates are the current version's release date unless noted.

| # | Source | Source date | Tag | URL |
|---|---|---|---|---|
| 1 | PawBeat: Pet Breathing Rate, v1.9.1, 3 ratings, first release 2026-06-26 | 2026-12-22 | E | https://apps.apple.com/us/app/id6782558499 |
| 2 | Olivry and Mueller, time to flare after a food challenge, BMC Vet Res (315 dog and 72 cat flare times) | 2020 | E | https://bmcvetres.biomedcentral.com/articles/10.1186/s12917-020-02379-3 |
| 3 | Log: Baby Solid Food & Allergy, v2.7.2, 3 ratings; notification buttons in v2.7.0, 2026-11-09 | 2026-11-21 | E | https://apps.apple.com/us/app/id1445346223 |
| 4 | Abbott, how Libre Assist works | 2026-06-03 | E | https://www.abbott.com/en-us/corpnewsroom/diabetes-care/how-does-libre-assist-work |
| 5 | NICE HTG778, digital platforms for asthma | 2026-05-05 | E | https://www.nice.org.uk/guidance/htg778/chapter/2-Information-about-the-technologies |
| 6 | NICE news, draft recommendation | 2026-01-07 | E | https://www.nice.org.uk/news/articles/digital-platforms-recommended-to-help-people-manage-their-asthma |
| 7 | BreathPet, v1.4.0, 3 ratings | 2026-11-16 | E | https://apps.apple.com/us/app/id6815614649 |
| 8 | Huckleberry help, image in AI logging (page blocked) | undated | S | https://huckleberry.zendesk.com/hc/en-us/articles/43377273904787-How-do-I-upload-an-image-in-AI-logging |
| 9 | WagWatch, v2.5.1, 13 ratings | 2026-12-23 | E | https://apps.apple.com/us/app/id6787262395 |
| 10 | Shotsy GLP-1 Tracker, v3.4.2, 36,290 ratings | 2026-11-17 | E | https://apps.apple.com/us/app/id6499510249 |
| 11 | Zoetis Canada, Cytopoint (vendor-reported duration) | undated | S | https://www.zoetispets.com/en-ca/products/cytopoint/ |
| 12 | Zoetis Canada, Cytopoint itch tracker PDF | 2025 (file name) | E | https://www.zoetispets.com/_assets/pdf/en-ca/cytopoint_itch_tracker_eng_2025.pdf |
| 13 | Nite, v1.4.1, 1 rating | 2026-12-21 | E | https://apps.apple.com/us/app/id6809130254 |
| 14 | Postdrome: Migraine Tracker, v1.0.4, 1 rating | 2026-07-14 | E | https://apps.apple.com/us/app/id6764532400 |
| 15 | Skin Tracker: Moles & Spots, v1.0.9, 0 ratings, first release 2026-04-06 | 2026-11-11 | E | https://apps.apple.com/us/app/id6755881207 |
| 16 | Apple Newsroom, redesigned Health app | 2026-12-14 | E | https://www.apple.com/newsroom/2026/12/the-redesigned-apple-health-app-is-now-available/ |
| 17 | Baseline: Personal Tracker, v1.1.1, 0 ratings | first release 2026-12-03 | E | https://apps.apple.com/us/app/id6797527438 |
| 18 | Terra on WHOOP custom journal behaviours (third party; WHOOP's site blocked) | 2026-10-07 | E | https://tryterra.co/blog/whoop-journal-ai-coaching-developer-access |
| 19 | Visible, the new Monthly Check-in | 2026-10-20 | E | https://www.makevisible.com/blog/introducing-the-new-monthly-check-in |
| 20 | Sleep Cycle, coughing feature | 2024-04-25 (older) | E | https://www.sleepcycle.com/features/coughing/ |
| 21 | VizWeight, v1.1, 0 ratings | 2026-12-05 | E | https://apps.apple.com/us/app/id6811005278 |
| 22 | PETKIT YumShare Dual-Hopper 2 (vendor-reported) | undated | S | https://petkit.com/blogs/blog/introducing-yumshare-dual-hopper-2-the-ai-pet-feeder-that-tracks-every-cat-and-sees-every-meal |
| 23 | Visible, Clinician Dashboard | 2026-10-16 | E | https://www.makevisible.com/blog/introducing-the-clinician-dashboard |
| 24 | 9to5Google, Google Health 5.05 (US only) | 2026-08-03 | E | https://9to5google.com/2026/08/03/google-health-5-05-release-notes/ |
| 25 | CatsMe, v4.4.14, 7 ratings | 2026-12-08 | E | https://apps.apple.com/us/app/id6478842291 |
| 26 | MyMigraine (Migra), v1.2, 4 ratings | 2026-07-30 | E | https://apps.apple.com/us/app/id6759896254 |
| 27 | Abbott FAQ, Libre Assist scores | undated | E | https://www.freestyle.abbott/en-us/support/faq/apps/how-libre-assist-calculates-predicted-glucose-impact-scores-.html |
| 28 | Visible, Clinical Trials Finder (rolling out) | 2026-12-22 | E | https://www.makevisible.com/blog/clinical-trials-finder |
| 29 | AVMA Veterinary Clinical Trials Registry | undated | S | https://atwork.avma.org/blog/introducing-your-new-and-improved-clinical-studies-registry |
| 30 | Paw Relief, v1.4, 3 ratings | 2026-04-16 | E | https://apps.apple.com/us/app/id6757600850 |

**Repo sources [R]:** `docs/culprit-competitive-landscape-2026-12.md`, `docs/research/2026-12-competitive-evidence.md`, `docs/research/2026-12-home-next-competitive-scan.md`, `docs/research/2026-09-medication-competitive-landscape.md`, `docs/research/2026-12-camera-roll-drafting.md`, `docs/nyx-visit-summary-requirements.md`, `lib/dietTrial.ts` (`CHALLENGE_WINDOW_DAYS`).

## §V Verification pass, 2026-12-23

A skeptic was given each claim and its link, without the argument for it, and tried to break it. Each claim above keeps its original wording and carries a ⚠. The corrected sentence is here. Nothing broke outright. These were too broad.

| ID | What was too broad | What is true |
|---|---|---|
| AD1 | "No pet app keeps an open window for the owner" | None found opens one after a **slip**, or says how long a reaction can take. Two watch a **planned** new food: PetRoot checks in on stool and appetite during a food switch, and PawTrial's paid plan records each reintroduction window |
| AD2 | A vet's threshold "for breathing only", in two apps | Still breathing only, but at least three: PawBeat, BreathPet and Pet Resting Respiratory Rate (id 6835713416, 2026-11-30) |
| AD4 | "Neither listing describes lining up cycles", and PawBeat as "heart disease only" | PawBeat already does this for joints: its store screenshot shows "Day 24 of this cycle" for Librela, with scores for the week before, the week after and late in the cycle. None found does it for itch. Zoetis also has an app, The Pack, that logs itch and medicines |
| AD5 | Coughs, but not retching, caught by apps | No app found listens for vomiting. Two cameras already alert on it: Petcube and Furbo. PawBeat does not recognise coughs: it keeps any sound that stands out and the owner says which were coughs |
| AD6 | The baby allergen app's follow up, where cited for a new food | It checks in after **any** meal, one hour later and the next morning. The 14 day window is for each new allergen |
| AD8 | Postdrome "asks" whether the medicine worked | It **tells** the user, from what they log. No sign was found that it asks |
