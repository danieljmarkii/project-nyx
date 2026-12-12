# Owner voice: what real owners have written about apps like this one

**Version:** 1.0 (read 1) · **Last Updated:** 2026-12-12 · 🌱 Living
**What this is:** the voice file of [`docs/synthetic-testing-protocol.md`](./synthetic-testing-protocol.md) §8. Every row is something real pet owners wrote in a public App Store review of an app on the competitive watchlist, coded and paraphrased. A simulated owner's want counts only when a row here stands behind it (§6 of the protocol).
**What this is not:** a measure of demand. A count here is a count of reviews that say a thing. It is never a share of owners, and it ranks nothing (§1.7).
**Raw reviews are not in this repository**, which is public. Rows carry a paraphrase, the apps, the date range and a count.
**Reads:** read 1, 2026-12-12, [CUL-3166](https://linear.app/projectnyx/issue/CUL-3166). A later read adds a dated entry to §1.8 and never rewrites an earlier read's method.

---

## 1. How read 1 is made (pre-registered)

This section was committed and pushed before any review text was opened; git dates it. It is not edited after that commit. Any deviation is stated in §2.0, before any number.

### 1.1 The corpus

- **Apps:** all 175 listings in `scripts/competitive/watchlist.json` at `main` 747a5df4.
- **Source:** the public US App Store review feed, newest first, up to 10 pages of 50 reviews for each app (the feed's cap is 500). The request carries the app's id and nothing else.
- **Text:** the whole review, title and body. The December competitive brief (§4.1) counted keywords on reviews cut at about 400 characters; this read supersedes those counts where they differ and says so.
- **Unit:** one review. A review can carry several codes.

### 1.2 Which reviews are read

Each app is placed in a group from its store listing, before its reviews are opened.

| Group | Apps | What is read |
|---|---|---|
| **A · Owner trackers** | Every app in lanes M1, M2, M6 and V-M2 whose listing names a pet and is not a game | Every review |
| **B · Human diaries** | Apps in those lanes whose listing names no pet (Bearable, mySymptoms, Monash FODMAP, Lergy, Allergy Log, KoruIn and the like) | Only reviews that match `dog, cat, pet, pets, puppy, kitten, vet, veterinar*` as whole words. These are owners using a human app for an animal |
| **C · Clinic, shop, device, brand** | Lanes M3 and M4, less the tools made for vets | Only reviews that match a record word: `symptom, vomit, diarrh*, stool, poop, itch, allerg*, trial, journal, diary, records, vaccin*, export, spreadsheet, medication, meds, dose, weight, log / logs / logged / logging, reminder`, or `track*` within four words of `health, symptom, food, meal, weight, med` |
| **Not read** | Games and the shop that share the name; tools made for vets (scribes, the vet side of a telehealth app); a listing that no longer resolves | Nothing. Listed by name in §2.1 |

For groups B and C the report gives both numbers: reviews fetched, and reviews that matched and were read. A matched review that turns out not to be about keeping a pet's record is coded `off-topic` and stays in the count of reviews read.

### 1.3 The codes

Each review read gets:

1. **Kind**, one or more: `want` (asks for something the app lacks), `complaint` (something the app does badly or took away), `praise` (something specific the app does for them), or `no content` (one word, spam, unreadable, off-topic). Praise that names nothing ("love it") is `no content`: the protocol discards praise that is not specific.
2. **Need**, one per kind coded. The codebook is open. It starts from the themes the December brief found by keyword and grows as reviews raise new ones; §2.2 lists every theme added during the read.

   Starting themes: price and paywall · ads · data held back or export · lost data and bugs · sharing with the vet (report, print, email) · more than one carer · more than one pet · reminders · records (vaccines, documents, appointments) · medication and doses · food and intake · symptoms (gut, skin, other) · weight · a long illness tracked day to day · AI features · sync, widget, watch · effort to log · customising what is tracked · what they used before · privacy and account.
3. **Owner situation**, only when the review states it, never inferred from the app it was left on: the protocol's segments (W1 diet trial · W2 fussy or sick cat · W3 newly worried, no vet yet · O1 long illness · O2 medication and routine, shared care · O3 records and reminders · O4 puppy, kitten or a healthy pet's journal · O5 senior pet · O6 three or more pets · O7 switcher), or `unstated`. A review can state two.
4. **Species**, when stated.

### 1.4 What becomes a row

- A **row** needs at least two reviews by different reviewers saying the same thing.
- Something said once goes in the *Heard once* list (§3.4). It can still anchor a Gap, marked n=1.
- Each row gives: the kind, the need, the owner situations that stated it, the count as N of M reviews read in its group, the apps, the date range, and one paraphrased line. No reviewer name and no raw quote.

### 1.5 Counting rules

- M is the number of reviews read in the group (§1.2), `no content` included.
- **Launch clusters.** An app with ten or more reviews of which 70% or more fall in one calendar month is flagged. Its praise is counted in a separate column, because a new listing's first month is weak evidence of use (December brief §4.1).
- A review not in English is read if the coder can read it and is counted either way.
- Reviews are not weighted by stars, length or date.

### 1.6 The segment check

The protocol marks four segments as guesses (O3 records and reminders, O4 puppy or healthy journal, O5 senior pet, O6 three or more pets). Decision rule, fixed here: a guessed segment is **shown** when at least 3 reviews on at least 2 apps state that situation. Otherwise it stays a guess. The check reports the count for every segment, including the ones already marked real.

### 1.7 What this file cannot say, whatever it finds

- **How common a need is among owners.** People who write reviews are the delighted and the angry; the middle is silent.
- **Anything about owners in the middle of a diet trial as a group.** The December brief found 12 of 14 small wedge rivals have no written US review. The corpus is adjacent apps.
- **Anything outside the US iOS App Store.** Reddit, Facebook groups and Google Play are not reachable from here.
- **Whether Culprit serves a need.** That is the verifier's check in a simulated round, not this file's.

### 1.8 The coding check

One coder (this session) codes every review. Afterwards a second coder that has not seen the first coder's codes (an isolated agent, given this section and the final theme list, not a simulated owner) codes a random sample of 10% of the reviews read in group A, drawn with a fixed seed. The report gives agreement on kind and on need as N of M, and lists the themes where the two disagreed most. Decision rule: a theme where the coders agree on fewer than 6 in 10 of the sampled reviews either coder gave it is marked *loosely coded* in its rows.

---

## 2. Read 1: results

Read 2026-12-12. 8,547 reviews fetched across the 175 listings; **2,034 read in full** (group A 1,305 · group B 2 · group C 727). 1,637 carried at least one need code; 397 were `no content` or `off-topic` (A 354 · C 43) and stay in M. Eight of those state a situation and nothing else. The reviews read are dated 2017-04-30 to 2026-12-10; 801 of the 2,034 are from 2026 and 1,574 from 2024 onward.

### 2.0 Deviations and clarifications, before any number is read

Nothing in §1 was changed. These are the places where the read departed from §1 or had to settle something §1 left open.

1. **More than one need per kind.** §1.3 says "one per kind coded". Reviews routinely praise three things at once, so each need was coded. A review still counts once in any one row.
2. **Sub-codes are their own rows.** *Paying for each pet*, *broken by an update*, *when the dose was really given* and *grams and ounces* are counted apart from their parent theme and are not included in its count.
3. **PetDesk sits in group A and is 500 of its 1,305 reviews.** §1.2 placed apps from the store listing, and PetDesk's lane and listing put it with the owner trackers. Its reviews are about booking, reminders and a clinic's records, not a daily log; 210 of its 500 are `no content` (mostly praise of a clinic's staff). Every row names its apps so the weight is visible, and §4 separates what was said on apps where the owner keeps the record.
4. **Group B came back short.** The feed returned 450 reviews for mySymptoms, 150 for Bearable and 50 for Monash FODMAP rather than 500 each. That is the feed's behaviour on the day. Two reviews matched, both on mySymptoms.
5. **Situations the protocol does not list were recorded when a review stated them:** a foster or rescue carer (FOS), a paid sitter (SIT), an acute illness or recovery from surgery (ILL), a vet who told them to track (VD), the middle of an incident with the vet shut (INC), a picky dog (PK; the protocol's W2 is a cat). An undiagnosed long problem was coded O1.
6. **O7, the switcher, was under-applied as a situation code** (2 reviews). The better count is the separate "what they used before" field, stated in 44 reviews and reported in §2.4.
7. **Launch clusters** were computed on every review fetched for the app. Two apps are flagged: PawMD (33 of 47 in March 2026) and Wonderdog (18 of 18 in September 2026). Two near misses are not flagged and are named here: SavvyPet (9 reviews, all September and October 2026, under the floor of ten) and WagWatch (7 of 11 in September 2026).
8. **The coding check, details fixed before the second coder's output existed.** Sample: 131 of the 1,305 group A reviews, drawn by a seeded shuffle (seed 3166). Kind agreement: both coders gave the same set of kinds, with `no content` counted as a kind. Need agreement, strict: the same set of themes, ignoring kind and sub-code. Need agreement, lenient: at least one theme shared, or both gave none. Per theme: reviews both coders gave it, over reviews either gave it. The second coder was given §1.3's kind rules and the final theme list with a one line definition each, rather than this file, so that it could work in a folder that held nothing else. It was an isolated agent, not a simulated owner. This round therefore used **one agent**, not zero as the claim on the issue said.
9. **Non-English reviews:** three in Chinese and a handful in Spanish; all read and coded.
10. **Second reading of the group C screen.** A matched review about shipping, a clinic's staff or a product with nothing about a record is `off-topic`: 43 of 727.

### 2.1 The corpus

| Group | Apps | With a written US review | Fetched | Read |
|---|---|---|---|---|
| A · Owner trackers | 108 | 39 | 1,305 | 1,305 |
| B · Human diaries | 13 | 4 | 655 | 2 |
| C · Clinic, shop, device, brand | 39 | 36 | 6,443 | 727 |
| Not read | 15 | 7 | 144 | 0 |
| **All** | **175** | **86** | **8,547** | **2,034** |

Sixty nine of the 108 owner trackers have no written US review at all. They include most of the small apps closest to Culprit.

**Group A.** 108 apps, 39 with a written US review. Read: PetDesk 500 · DogCat 180 · DogLog 149 · DogNote 109 · Dr.Tail 89 · 11pets 48 · PawMD 47 · Meal Time For Pets 23 · Wonderdog 18 · CompanAIn 16 · AllTails 15 · Petfetti 15 · Voyage 12 · VetGPT 11 · WagWatch 11 · FitFido 10 · SavvyPet 9 · Tails: Dog Walk & Poop Tracker 7 · Pet Care Tracker 5 · nuzlo 3 · Pet Health & Vaccine Tracker 3 · PickyCat 3 · Cat360 2 · DogMD 2 · Hau 2 · Paws and Patterns 2 · Puplytics: Dog Poop Tracker 2 · Beagly: Pet Food Scanner 1 · Catwise 1 · Dog Care Assistant AI - MyDog 1 · Goodest 1 · Little Paws: Pet Journal 1 · Luccy: Pet Care & Vet Reports 1 · Pawlaris: Pet Food Scanner 1 · Pawsitive: Pet Health Tracker 1 · Pet Check AI 1 · Pup Tracker 1 · Purrla 1 · Sereno 1. No written US review: Amaeru: Dog & Cat Diary, Barkwell, BooBoo Buddy, Booply, Bridge Pet Health, Cat Food & Vomit Tracker, Chronicat: Cat Health Tracker, Cosmi Dog Feeding Tracker, Critter Chart: Pet Health Log, Digestly: Food Allergy Diary, Dog Better, Dog Food Check, DogPulse: Dog Health & Med Log, Dr. Meow, Every Wag, Hoomanely, iKnowMyCat, Intol4Pets Animal Food Allergy, Joii, K9 Cookbook: Homemade Dog Food, KittyPal, KOTrol - Cat's health Journal, Kovan, Lapka, LittlePetApp, Mamapaw pet check, My Little Lupo, MyPetID, Paw Relief, Pawbably: Dog Allergy Scanner, PawChart, PawCheck: Animal Health & Food, Pawlio, PawNouri: Homemade Dog Food, PawRelief Tracker, PawSkin, PawSolids: Cat & Dog Training, Pawtient AI, Pawtio, PawTriage: Pet Symptoms, PawTrial, PawVitals, Perfect Poop Challenge, Petalife, PetCare AI, PetCheck : Dog & Cat Health, Pethls: Pet Care & Food Scan, PetHubble, Petlog, PetLog, PetLog - Pet Tracker, PetNutriPal, PetRoot: Pet Food Scanner, Pets Food – Pet Health Tracker, PetSage, Pumpkin Health, PupGut — Dog Health, Purr & Wag: Cozy Pet Diary, Purrlyze: Cat Health Tracker, Rootsy, Sirrius, Sniffr Pack, Talli, Tend & Mend: Canine, Vetara, VetBasic, WagLog: Puppy & Dog Tracker, WoofLog: Dog Health Diary, Zavro.

**Group B.** 13 apps, 4 with a written US review. Matched and read / fetched: mySymptoms 2/450 · Bearable - Symptom Tracker 0/150 · Monash FODMAP Diet 0/50 · KoruIn: Food & Symptom Tracker 0/5. No written US review: Allergy Log: Intolerance Diary, Culprit: Acne Trigger Finder, Culprit: Pattern Finder, Culprit: Skincare Diary, Everwell: Health Tracker, Food Allergy Tracker - Lergy, Food Symptom Detective, Tend & Mend: Calm, Vetta: Healthy Food Scanner.

**Group C.** 39 apps, 36 with a written US review. Matched and read / fetched: Petlibro 72/500 · PetMeds 67/228 · Whisker 59/450 · Thrive 40/158 · Dutch Vet 39/109 · Vetster 38/150 · Petivity 38/75 · Petco 33/500 · Ollie 33/236 · myVCA 31/200 · PetPage 24/98 · Otto 24/97 · Furbo 23/500 · Petcube 22/200 · Pawp 21/150 · Fi 19/500 · Tractive GPS 18/500 · Sure Petcare 18/146 · Modern Animal 18/70 · The Pack 14/50 · myPurina 13/500 · AlphaTrak 13/50 · Chewy - Pet Care & Pharmacy 11/500 · PETKIT 9/150 · Digitail - Smarter Pet Care 7/45 · PetSmart 5/150 · IDEXX Vello 5/12 · Maven 4/30 · FarminaGenius 3/20 · Vet2Pet 3/8 · Small Door 1/41 · Petivity Dog Tracker 1/2 · Healthy Pet Connect 1/1 · PetPace Health 0/7 · Sure Petcare - Animo 0/7 · Invoxia for DocuPet 0/3. No written US review: Airvet for Pet Parents, Virbac DailyDerma Monitoring, VitusVet Pet Medical Records.

**Not read, vet tool** (6 apps, 30 reviews fetched and not opened): CoVet - Veterinary CoPilot, PetDesk Scribe, ScribbleVet – the AI Scribe, Scribenote, VetRec, Vetster for Vets.

**Not read, name collision** (7 apps, 114 reviews fetched and not opened): CULLPRIT - Deduction Puzzles, CULPRIT, Culprit: Daily Mystery Game, Find Culprit - Mystery puzzle, Find The Culprit, Murder Sudoku: Cozy Culprits, Who is the culprit?.

**Not read, no listing** (2 apps, 0 reviews fetched and not opened): PetLog, TELUS Health MyPet.

### 2.2 Themes added during the read

The starting set (§1.3) was: price, ads, export, lost data, bugs, vet, carers, more than one pet, reminders, records, medication, food, symptoms, weight, long illness, AI, sync, effort, custom, privacy.

Added as reviews raised them, in the order they appeared:

- **From the trackers:** data put behind a new paywall · other species · everything in one place · charts · seeing change over time · the maker's support · getting in (account and login) · stands in for memory · photos · sitters and boarders · when the dose was really given · a one time price · paying for each pet · paying for each user · unknown age or birthday · a pet that died · fixing a wrong entry · hard to read · finding what sets it off · water · predict the next one · grams and ounces · what the pet likes · works offline · room for notes · training · walks.
- **From ask a vet and clinic apps:** an answer from a vet · does this need a vet now · the cost of the vet · someone checked back · slow answers · booking · refills · messaging the clinic · what the vet meant · the clinic forgets.
- **From device, shop and brand apps:** the device noticed first (or got it wrong) · activity from a collar · needs the maker's servers · nagging · broken by an update · scanning a food label · how much to feed · food recommendation · a food change that helped · a photo screening.

One need that the codebook missed is named in §2.3: a healthy puppy's toilet log.

### 2.3 The coding check

A second coder, isolated, coded the 131 sampled group A reviews without seeing the first coder's codes.

| Measure | Agreement |
|---|---|
| Content or no content | 124 of 131 |
| Kind, same set | 117 of 131 |
| Need, same set of themes (strict) | 86 of 131 |
| Need, at least one theme shared or both none (lenient) | 122 of 131 |
| Among the 84 reviews both coders coded: strict | 46 of 84 |
| Among the 84 reviews both coders coded: lenient | 82 of 84 |

**How to read it.** The coders rarely disagree about what a review is about (82 of 84) and often disagree about how many needs to credit it with (46 of 84). The disagreement runs one way: in 67 theme assignments only the second coder gave the theme (6 of them its catch-all, `other`), in 12 only the first. The first coder, whose codes make every row below, credited a need only when the review said what the app did for them; the second credited it on a mention. **So a count in §3 is a floor, never a ceiling,** and the gap is widest on the themes below.

**Loosely coded** (the two coders agreed on fewer than 6 in 10 of the sampled reviews either gave the theme; shown as both of either):

| Theme | Agreed | What the disagreement was |
|---|---|---|
| Symptoms | 3 of 9 | The second coder counted a healthy puppy's toilet log as symptom tracking; the first kept *symptoms* for a pet that is unwell and recorded the puppy as situation O4. The toilet log of a well pet has no row of its own, which is a gap in the codebook, not in the reviews: 31 of the 81 O4 reviews use a toilet word |
| More than one pet | 1 of 8 | The second coder coded any mention of several pets; the first only praise or complaint about how the app handles them, and recorded the rest as situation O6 |
| Seeing change over time | 2 of 6 | Each coder gave it where the other did not, twice each. The line between "I can look back" and "I saw a change" is not sharp |
| Things that do not work | 2 of 5 | Small faults the second coder put under `other` |
| Stands in for memory | 1 of 5 | The second coder gave it on general praise for keeping track; the first needed the owner to say they forget |
| Slow answers | 0 of 5 | The second coder used the theme for praise of a fast answer; the first used it only for complaints and counted a fast answer under *an answer from a vet* |
| Finding what sets it off | 2 of 4 | The second coder gave it twice where the first did not; the first coded one of those as *seeing change over time* |
| Walks 1 of 3 · the cost of the vet 1 of 3 · data behind a new paywall 1 of 2 · charts 1 of 2 · training 0 of 2 · water 0 of 1 · a photo screening 0 of 1 · room for notes 0 of 1 · lost data 0 of 1 | | Three or fewer sampled reviews each. Marked because the rule says so; the sample is too small to say more |

Themes that agreed on 6 in 10 or better with five or more sampled reviews: records 15 of 15 · booking 9 of 10 · price 8 of 9 · carers 8 of 9 · the vet 4 of 5 · account 5 of 5 · refills 5 of 5 · medication 11 of 15 · reminders 8 of 11 · custom 5 of 7 · one place 8 of 12 · effort 4 of 6 · food 5 of 8 · an answer from a vet 5 of 8.

**Not checked:** the sample is group A only, as pre-registered, so the device, shop and clinic themes that live in group C (the device noticed first, activity, refills on a pharmacy app and the like) were coded once and not checked.

### 2.4 The segment check

Counts are reviews that state the situation in their own words. They are not shares of owners (§1.7).

| Segment | Reviews stating it | Apps | Result |
|---|---|---|---|
| W1 · diet trial | 2 | 2 | Marked real in the protocol; almost silent here. One cat on a food trial for suspected IBD (2022), one dog on a restricted diet (2026) |
| W2 · fussy or sick cat | 5 | 4 | Marked real; thin here |
| W3 · newly worried, no vet yet | 9 | 3 | Marked real; found on the ask a vet apps |
| O1 · long illness | 68 | 27 | Marked real; confirmed, and the most widely spread situation |
| O2 · medication and routine, shared care | 80 | 13 | Marked real; confirmed |
| **O3 · records and reminders** | 21 | 8 | **Shown** (rule: 3 reviews on 2 apps) |
| **O4 · puppy, kitten or a healthy pet's journal** | 81 | 15 | **Shown.** The largest stated situation; 31 of the 81 use a toilet word (house training a new puppy) |
| **O5 · senior pet** | 43 | 21 | **Shown** |
| **O6 · three or more pets** | 48 | 18 | **Shown** |
| O7 · switcher | 2 | 2 | Under-applied (§2.0); see "what they used before" below |

Situations the protocol does not list, stated in reviews:

| Situation | Reviews | Apps | Where |
|---|---|---|---|
| In the middle of an incident, the vet shut | 22 | 6 | Ask a vet apps |
| Acute illness or recovery from surgery | 17 | 8 | Trackers: a discharge sheet with several drugs on a clock |
| Foster or rescue carer | 11 | 5 | Trackers: many animals, short stays, unknown birthdays, weights in grams |
| Picky dog | 7 | 1 | One fresh food brand's app |
| Paid sitter | 6 | 4 | Trackers |
| A vet told them to track | 1 | 1 | Heard once |

**Species, where stated:** dog 449 · cat 229 · dog and cat 3 · another animal 4.

**What they used before, where stated (44 reviews):** paper, a notebook or sticky notes 16 · a spreadsheet 7 · another pet app 6 · searching the web 5 · a notes app 5 · a calendar 4 · memory 2 · the clinic's portal 1 · something else 2. A review can name two. One of the "another app" reviews had been using a baby tracker for a senior dog.

### 2.5 Where this read differs from the December brief

`docs/research/2026-12-competitive-evidence.md` §4.1 counted keywords on 771 pet app reviews cut at about 400 characters. That brief is frozen and is not edited. Where the two differ, this file is the one to cite:

| December brief | This read |
|---|---|
| 1 of 771 reviews names a food trial | 2 of 2,034 state a diet trial or a restricted diet. Still almost none |
| 39 of 393 reviews on five trackers mention a vet (keyword) | 32 of the same 393, read in full, say they took the record to the vet. 54 of 2,034 in all |
| What they used before is a note, not an app | Paper leads (16 of 44), then a spreadsheet (7). A notes app is 5 |
| Of 47 low star reviews on three trackers, 14 name price or ads and 14 name bugs or lost data | Of the same 47, read in full: 17 price, paywall, ads or export; 24 bugs or lost data |
| mySymptoms: 2 of 500 are owners tracking a pet | The same 2, of 450 the feed returned on the day |
| Launch clusters: Wonderdog and PawMD | The same two, by the rule in §1.5 |

---

## 3. The rows

One row per need, by kind, largest first. **A count is the number of reviews read that say it, never a share of owners, and it ranks nothing** (§1.7). After the coding check, read each count as a floor.

How to read a row: *Reviews* is N of M read in each group (A owner trackers, M 1,305 · B human diaries, M 2 · C clinic, shop, device and brand, M 727). *Situations stated* lists the four most stated, with the number of the row's reviews that state each; most reviews state none. *Apps* lists the four largest sources. *(loosely coded)* is the mark from §2.3.

### 3.1 Complaints

| Need | In one line | Reviews, N of M read | Situations stated | Apps | Years |
|---|---|---|---|---|---|
| **Things that do not work** *(loosely coded)* | The app crashes, freezes, or a core job (saving an entry, pairing the device, placing the order) simply fails. | A 78 of 1,305 · C 127 of 727 | O4 6 · O2 6 · O6 4 · O5 4 | PetDesk 20, PetMeds 19, DogLog 13, Whisker 13, 35 more | 2018 to 2026 |
| **Getting in** | Cannot log in, is logged out again and again, or the verification code never arrives. The record is there and they cannot reach it. | A 32 of 1,305 · C 169 of 727 | O2 4 · O4 3 · O1 3 · O6 2 | Petlibro 32, Petco 26, PetDesk 24, Thrive 19, 22 more | 2017 to 2026 |
| **Price and paywall** | A subscription for what was free, or on top of a device or a visit already paid for; charges that are hard to stop. | A 21 of 1,305 · C 75 of 727 | O6 2 · O3 2 · O4 2 · O2 2 | Petlibro 15, Vetster 12, Dutch Vet 8, Whisker 8, 17 more | 2022 to 2026 |
| **The maker's support** | Wrote to support and got silence, a script, or no fix. | A 10 of 1,305 · C 52 of 727 | O2 2 · O6 1 · O4 1 | Vetster 9, Petlibro 8, Tractive GPS 5, PetDesk 4, 17 more | 2020 to 2026 |
| **The clinic's record in the app** | The record the clinic shows them is missing visits, wrong, or out of date; vaccines marked overdue that were given elsewhere. | A 20 of 1,305 · C 37 of 727 | O3 2 · O5 2 · O4 2 · O6 1 | PetDesk 19, PetPage 10, Thrive 7, Otto 6, 6 more | 2020 to 2026 |
| **Booking** | Booking through the app fails, shows the wrong time, or is only a request the clinic never confirms. | A 32 of 1,305 · C 14 of 727 | O4 1 | PetDesk 32, Petco 4, Thrive 4, Modern Animal 2, 4 more | 2020 to 2026 |
| **Effort to use** | Too many taps, cluttered screens, slow to enter one thing or change one setting. | A 17 of 1,305 · C 23 of 727 | O2 3 · O5 3 · O1 2 · O6 1 | DogCat 7, Petlibro 4, Sure Petcare 4, 11pets 3, 15 more | 2018 to 2026 |
| **Broken by an update** *(loosely coded)* | It worked, then an update or a redesign broke it or took a feature away. | A 16 of 1,305 · C 23 of 727 | O1 4 · O4 1 · O2 1 | 11pets 6, AlphaTrak 6, Petlibro 6, DogNote 5, 9 more | 2020 to 2026 |
| **Slow answers** *(loosely coded)* | Waited hours or days for the online vet's answer or for the medicine to ship while the pet was unwell. | A 8 of 1,305 · C 30 of 727 | O1 4 · INC 3 · O6 1 · O5 1 | Dutch Vet 11, Vetster 11, Dr.Tail 8, Pawp 3, 3 more | 2022 to 2026 |
| **Lost data** *(loosely coded)* | Months or years of entries gone after an update, a sign in problem or a device reset. The diabetes meter's app is the largest single source. | A 9 of 1,305 · C 24 of 727 | O1 5 · O4 1 · O2 1 · O6 1 | AlphaTrak 7, 11pets 3, DogLog 3, Petlibro 3, 9 more | 2018 to 2026 |
| **The online vet's answer** | The answer was generic, the vet would not prescribe, or the call did not happen. | C 30 of 727 | O5 2 · INC 2 | Vetster 17, Pawp 8, Dutch Vet 4, myVCA 1 | 2023 to 2026 |
| **Reminders that misfire** | Reminders arrive at the wrong time, repeat, cannot be switched off, or never arrive. | A 13 of 1,305 · C 16 of 727 | O2 2 | Petlibro 7, PetDesk 6, DogNote 4, DogCat 2, 7 more | 2017 to 2026 |
| **Adverts and selling** | Adverts and upsell inside an app they opened to look after their pet. | A 8 of 1,305 · C 19 of 727 | O5 1 | Petlibro 8, PetDesk 6, Pawp 2, Petcube 2, 8 more | 2022 to 2026 |
| **The device gets the event wrong** | The litter box, feeder or camera credits the wrong cat, misses visits or reports a wrong weight, so the record cannot be trusted. | C 27 of 727 | O1 3 · O6 2 | Petivity 12, Whisker 11, Furbo 2, PETKIT 2 | 2022 to 2026 |
| **Privacy** | Always on location or tracking demanded, data passed to marketers, an account that is hard to delete. | A 10 of 1,305 · C 13 of 727 | none | PetDesk 6, Fi 5, DogLog 3, Petco 2, 7 more | 2018 to 2026 |
| **One login per household** | A second person signing in logs the first one out, or there is no way to add a partner at all. | A 5 of 1,305 · C 17 of 727 | O2 5 · O1 1 | Petlibro 10, Petivity 4, DogCat 2, PetDesk 2, 4 more | 2022 to 2026 |
| **Cannot fix a wrong entry** | No way to correct or delete an entry that is wrong: a spilled bowl logged as a drink, the wrong cat, a wrong date. | A 4 of 1,305 · C 16 of 727 | O1 2 · O5 1 · O2 1 | Petivity 4, Ollie 3, DogLog 2, PetDesk 2, 7 more | 2017 to 2026 |
| **Refills** | Refill requests fail, vanish, or go to the wrong place. | A 5 of 1,305 · C 15 of 727 | O5 1 · O1 1 · INC 1 | Dutch Vet 6, PetDesk 5, Modern Animal 3, myVCA 2, 3 more | 2023 to 2026 |
| **Their own data put behind a new paywall** *(loosely coded)* | History, export or a feature they already had was locked behind a new subscription or a forced upgrade. Two events: one tracker in 2023, one litter box maker in 2026. | A 10 of 1,305 · C 9 of 727 | O3 1 | 11pets 10, Whisker 8, Petlibro 1 | 2023 to 2026 |
| **Nagging** | The app keeps asking for a rating, for notifications to be on, for goals or bookings. | A 3 of 1,305 · C 11 of 727 | none | Fi 5, PetDesk 3, Petlibro 2, Petco 1, 3 more | 2024 to 2026 |
| **Getting the record out** | Export stopped working, was removed, or now costs money, so the record cannot go to the vet or leave the app. | A 6 of 1,305 · C 7 of 727 | O1 3 · O3 1 | PetDesk 3, Whisker 3, 11pets 2, AlphaTrak 2, 3 more | 2022 to 2026 |
| **Charts** *(loosely coded)* | Graphs that are wrong or hard to read; a relative time where they wanted the clock time. | A 1 of 1,305 · C 11 of 727 | O1 1 · O6 1 | Petivity 5, Whisker 3, DogLog 1, AlphaTrak 1, 2 more | 2017 to 2026 |
| **Paying for each pet** | The second or third pet sits behind the paywall. | A 9 of 1,305 | O6 4 · O3 2 · O7 2 · O1 1 | DogNote 6, 11pets 3 | 2023 to 2025 |
| **AI they did not ask for, or that is wrong** | An AI chat pushed into the app, AI artwork, or an AI that cannot tell their cats apart. | A 3 of 1,305 · C 5 of 727 | O2 1 | DogCat 3, Furbo 3, Petivity 1, Whisker 1 | 2024 to 2026 |
| **A pet that died** | When the pet died the clinic app erased its profile and its history without asking. | A 4 of 1,305 · C 2 of 727 | none | PetDesk 4, myVCA 2 | 2024 to 2026 |
| **The cost of the vet** *(loosely coded)* | A problem that grew into months of visits and thousands of dollars. | C 6 of 727 | O5 2 · O1 1 · O6 1 | Modern Animal 4, myVCA 1, Thrive 1 | 2021 to 2026 |
| **Medication through a device** | A feeder or meter app that cannot hold a medication routine: a timed feeding window removed, a dose that cannot be recorded. | C 5 of 727 | O6 1 | AlphaTrak 1, myVCA 1, Petlibro 1, Sure Petcare 1, 1 more | 2025 to 2026 |
| **Needs the maker's servers** | When the maker's servers went down the feeder stopped feeding on schedule. | C 5 of 727 | none | Petlibro 5 | 2026 |
| **Hard to read** | Low contrast, small text, no dark mode. | A 2 of 1,305 · C 2 of 727 | O4 1 | Petlibro 2, DogCat 1, PetDesk 1 | 2024 to 2026 |
| **The clinic forgets** | Each visit or chat starts from nothing: the clinic's own staff do not read the pet's history, so the owner retells it or keeps their own dated log. | C 4 of 727 | none | Modern Animal 3, myVCA 1 | 2023 to 2026 |
| **Food tracking by a device** | The feeder's food weights are wrong, or the dog's food has to be typed in by hand. | C 4 of 727 | O5 1 | Petlibro 3, Sure Petcare 1 | 2023 to 2026 |
| **More than one pet** *(loosely coded)* | Switching between pets is awkward, or a second pet cannot be added without paying. | A 2 of 1,305 · C 2 of 727 | O6 1 · O1 1 | DogLog 2, Petlibro 1, PetMeds 1 | 2017 to 2026 |
| **Messaging the clinic** | Messages to the clinic are archived, lost or never answered. | C 4 of 727 | none | Otto 2, Thrive 1, Vet2Pet 1 | 2020 to 2026 |
| **Fixed lists** | A fixed list of symptoms or event types that cannot be changed or trimmed. | A 1 of 1,305 · C 2 of 727 | none | DogLog 1, Pawp 1, Petlibro 1 | 2024 to 2026 |
| **Food recommendations that ignore an allergy** | Told the app the dog cannot have chicken; it recommended or sent chicken. | C 3 of 727 | O1 1 | myPurina 2, Ollie 1 | 2025 to 2026 |
| **After the online visit** | The prescription was wrong or hard to use and nobody followed up. | C 2 of 727 | none | Vetster 2 | 2025 |
| **When the dose was really given** | The app records a dose at its scheduled time, not the time it was given, which matters for a drug that must be a set number of hours apart. | A 2 of 1,305 | O2 1 · O1 1 | DogCat 1, PetDesk 1 | 2025 |
| **Built for a different animal** | Tracking options made for dogs on a cat, or cat defaults on a dog. | C 2 of 727 | O5 1 | Petlibro 1, The Pack 1 | 2026 |

### 3.2 Praise

| Need | In one line | Reviews, N of M read | Situations stated | Apps | Years |
|---|---|---|---|---|---|
| **Records in one hand** | Vaccine dates, visit history and documents are on the phone when a groomer, a boarder or a new vet asks. | A 133 of 1,305 · C 31 of 727 (10 in a launch cluster) | O3 14 · O4 11 · O6 11 · O1 6 | PetDesk 47, DogCat 39, Thrive 10, Wonderdog 8, 21 more | 2019 to 2026 |
| **Reminders** | Reminds them of doses, vaccines, appointments and refills so nothing is missed. | A 116 of 1,305 · C 19 of 727 (2 in a launch cluster) | O6 11 · O4 10 · O2 9 · O3 8 | PetDesk 42, DogCat 28, DogNote 11, Meal Time For Pets 6, 26 more | 2018 to 2026 |
| **Booking** | Booking and seeing appointments without phoning the clinic. | A 85 of 1,305 · C 28 of 727 | O6 2 · ILL 2 · O1 2 · O3 1 | PetDesk 85, Thrive 9, myVCA 7, Otto 4, 4 more | 2019 to 2026 |
| **An answer from a vet** | A vet or vet team answered a question quickly, at night or at a weekend, and took time over it. | A 69 of 1,305 · C 44 of 727 (13 in a launch cluster) | INC 15 · W3 5 · O6 4 · O1 4 | Dr.Tail 55, Dutch Vet 22, PawMD 13, Vetster 11, 6 more | 2020 to 2026 |
| **Weight** | Weight logged or measured over time: a growing puppy or kitten, a pet on a diet, an old or ill pet losing weight. | A 64 of 1,305 · C 34 of 727 (1 in a launch cluster) | O4 10 · O5 8 · O1 8 · ILL 6 | DogCat 42, Whisker 17, Petivity 11, DogLog 6, 14 more | 2019 to 2026 |
| **More than one carer** | Everyone in the house sees who fed, walked or medicated the pet, so nothing is done twice or missed. | A 87 of 1,305 · C 1 of 727 | O2 57 · O4 22 · O5 6 · O1 5 | DogLog 45, DogNote 22, DogCat 10, AllTails 2, 7 more | 2017 to 2026 |
| **Medication** | Keeps track of which medicine was given, when and by whom, often for several drugs at once. | A 74 of 1,305 · C 12 of 727 | O2 17 · O6 9 · O1 9 · O5 8 | DogCat 25, DogLog 13, PetDesk 10, DogNote 5, 17 more | 2019 to 2026 |
| **Food and intake** | Logs what and how much was eaten: a double fed dog avoided, an ill pet's appetite watched. | A 75 of 1,305 · C 3 of 727 (1 in a launch cluster) | O2 25 · O4 14 · O5 8 · O6 6 | DogCat 20, DogLog 20, DogNote 9, FitFido 6, 11 more | 2017 to 2026 |
| **Free, or fair** | The useful part is free, or the price is fair, with no adverts. | A 50 of 1,305 · C 21 of 727 (1 in a launch cluster) | O4 12 · O2 7 · O5 5 · ILL 3 | DogLog 14, PetMeds 13, DogCat 12, DogNote 7, 8 more | 2018 to 2026 |
| **Everything in one place** | One app holds what used to be paper, notes, a spreadsheet and several clinic portals. | A 62 of 1,305 · C 7 of 727 (7 in a launch cluster) | O1 5 · O6 2 · O4 2 · O5 2 | PetDesk 21, DogCat 11, Wonderdog 5, AllTails 3, 16 more | 2019 to 2026 |
| **Refills** | Refills ordered in a few taps. | A 20 of 1,305 · C 43 of 727 | O6 2 · O5 2 · O1 1 | PetMeds 23, PetDesk 20, Otto 6, Chewy - Pet Care & Pharmacy 5, 3 more | 2017 to 2026 |
| **Taking the record to the vet** | Showed or sent the log to the vet, who could see dates, frequency and doses instead of hearing a guess. | A 46 of 1,305 · B 1 of 2 · C 7 of 727 (2 in a launch cluster) | O1 14 · O4 5 · O2 5 · O6 4 | DogCat 15, DogLog 10, WagWatch 5, Petfetti 4, 14 more | 2020 to 2026 |
| **Messaging the clinic** | Can message the clinic and get an answer without a phone call. | A 32 of 1,305 · C 16 of 727 | O6 2 · O5 1 | PetDesk 32, Otto 11, myVCA 2, Vet2Pet 2, 1 more | 2022 to 2026 |
| **Symptoms** *(loosely coded)* | Logs vomiting, stools, seizures, itching or behaviour as they happen, usually for a pet that is already ill. | A 37 of 1,305 · B 1 of 2 · C 2 of 727 | O1 11 · O5 8 · O2 7 · O4 5 | DogCat 12, DogLog 9, WagWatch 4, DogNote 3, 9 more | 2019 to 2026 |
| **A visit saved** *(loosely coded)* | An online answer saved an emergency fee or a visit they could not afford. | A 22 of 1,305 · C 17 of 727 (3 in a launch cluster) | INC 6 · W3 4 · O1 3 · O6 2 | Dr.Tail 16, Dutch Vet 11, Voyage 3, Wonderdog 2, 6 more | 2020 to 2026 |
| **More than one pet** *(loosely coded)* | Handles several pets, each with its own record. | A 36 of 1,305 · C 1 of 727 | O6 10 · FOS 2 · SIT 2 · O4 2 | PetDesk 10, DogCat 9, DogNote 6, DogLog 4, 7 more | 2021 to 2026 |
| **A maker who answers** | The maker replied to them and changed the app. | A 31 of 1,305 · C 5 of 727 | O4 6 · O1 5 · O2 3 · O6 2 | DogCat 12, 11pets 4, DogLog 3, DogNote 3, 12 more | 2018 to 2026 |
| **An AI that answers** | An AI chat answered a health question clearly. About half of these sit in two launch clusters. | A 30 of 1,305 · C 2 of 727 (15 in a launch cluster) | O1 5 · O5 1 · INC 1 · W3 1 | PawMD 9, Wonderdog 6, CompanAIn 5, VetGPT 3, 6 more | 2024 to 2026 |
| **Their own categories** | Could add their own event types, symptoms or fields, so the app fits this pet. | A 27 of 1,305 · B 2 of 2 · C 1 of 727 | O4 11 · O2 7 · O1 4 · ILL 2 | DogLog 12, DogNote 9, DogCat 5, mySymptoms 2, 2 more | 2019 to 2026 |
| **Photos** | A photo or video on an entry or sent to the vet shows what words cannot. | A 25 of 1,305 · C 5 of 727 | O4 7 · O2 3 · O1 2 · ILL 1 | DogCat 10, DogLog 6, DogNote 4, Voyage 3, 6 more | 2020 to 2026 |
| **Seeing change over time** *(loosely coded)* | Looking back over weeks showed a pattern or a change they would have missed. | A 24 of 1,305 · C 5 of 727 | O4 10 · O2 6 · O5 4 · O1 4 | DogLog 9, Petivity 4, DogNote 3, Pet Care Tracker 2, 9 more | 2020 to 2026 |
| **The device noticed first** | A litter box, camera or collar recorded the visits, the weight or the event when nobody was watching, and that prompted a vet visit. | C 27 of 727 | O1 6 · ILL 3 · O5 2 · INC 1 | Whisker 11, Petivity 8, Furbo 5, PETKIT 2, 1 more | 2022 to 2026 |
| **Does this need a vet now** | Helped them decide at night whether to go in, wait or watch. | A 21 of 1,305 · C 5 of 727 (7 in a launch cluster) | INC 4 · W3 2 · O1 1 · O6 1 | Dr.Tail 9, PawMD 4, Voyage 4, Wonderdog 3, 4 more | 2022 to 2026 |
| **Sitters, walkers, boarders** | The sitter or walker logs into the same record, or the owner hands over a complete care sheet. | A 20 of 1,305 · C 3 of 727 | O2 6 · SIT 3 · O6 2 · O3 2 | DogLog 7, DogNote 4, DogCat 2, Pet Care Tracker 2, 6 more | 2018 to 2026 |
| **Stands in for memory** *(loosely coded)* | They forget whether the pet was fed or dosed; the app remembers. Several name ADHD, autism or a chaotic household themselves. | A 16 of 1,305 · C 1 of 727 | O6 1 · O2 1 · O5 1 · O1 1 | DogCat 5, DogLog 4, Meal Time For Pets 2, 11pets 1, 5 more | 2017 to 2026 |
| **Quick to log** | An entry takes a tap or two, which is why they kept it up. | A 16 of 1,305 | O4 4 · O2 2 · O5 2 · O6 1 | DogLog 6, DogCat 3, DogNote 2, Petfetti 2, 3 more | 2022 to 2026 |
| **Someone checked back** | The vet team checked back the next day to ask how the pet was. | A 12 of 1,305 · C 2 of 727 | W3 3 · INC 3 · O6 1 | Dr.Tail 12, Dutch Vet 2 | 2022 to 2026 |
| **Activity from a collar** | Steps and sleep from a collar, and a drop noticed. | C 13 of 727 | O4 1 · O1 1 | Tractive GPS 6, Fi 5, Furbo 1, Petivity Dog Tracker 1 | 2024 to 2026 |
| **A food change that helped** | After a change of food the stomach trouble or itching eased, or a fussy dog ate. | C 13 of 727 | PK 5 · O5 2 · O4 1 | Ollie 10, myPurina 3 | 2023 to 2026 |
| **Scanning a food label** | Scan a food and see what is in it. Eleven of twelve are one app's launch month. | A 12 of 1,305 (11 in a launch cluster) | none | PawMD 11, Pawlaris: Pet Food Scanner 1 | 2026 |
| **No adverts** | No adverts and nothing being sold. | A 10 of 1,305 | O3 1 · O5 1 · O4 1 · O2 1 | DogLog 4, SavvyPet 3, 11pets 1, DogCat 1, 1 more | 2020 to 2026 |
| **A long illness, day by day** | A daily record of a diabetic, asthmatic, epileptic or otherwise chronically ill pet that the vet can act on. | A 5 of 1,305 · C 5 of 727 | O1 10 · O5 2 | Maven 3, DogCat 1, DogLog 1, Petfetti 1, 4 more | 2019 to 2026 |
| **Charts** *(loosely coded)* | Graphs of weight or events over time that they could read and show. | A 7 of 1,305 · C 2 of 727 | O1 2 · O4 1 · VD 1 · O5 1 | DogCat 4, Petfetti 3, AlphaTrak 1, Petivity 1 | 2024 to 2026 |
| **Walks** *(loosely coded)* | Walks tracked and shared. | A 6 of 1,305 · C 2 of 727 | none | Tails: Dog Walk & Poop Tracker 5, WagWatch 1, The Pack 1, Tractive GPS 1 | 2026 |
| **Room for notes** *(loosely coded)* | Free text beside an entry holds the detail no checkbox has. | A 5 of 1,305 · C 2 of 727 | W2 1 · O1 1 | Voyage 3, Meal Time For Pets 1, PetDesk 1, Furbo 1, 1 more | 2022 to 2026 |
| **Other animals** | Works for ferrets, rabbits, reptiles, a hamster, not only dogs and cats. | A 7 of 1,305 | O6 3 | DogCat 3, VetGPT 2, DogNote 1, Dr.Tail 1 | 2021 to 2026 |
| **What the vet meant** | The app explained the vet's notes or lab results in plain words. Four of six are one app's launch month. | A 5 of 1,305 · C 1 of 727 (4 in a launch cluster) | O1 2 | Wonderdog 4, VetGPT 1, Dutch Vet 1 | 2026 |
| **How much to feed** | A feeding amount worked out for this pet. | A 1 of 1,305 · C 4 of 727 | PK 1 · FOS 1 · ILL 1 | Ollie 2, FitFido 1, FarminaGenius 1, Petivity 1 | 2021 to 2026 |
| **Finding what sets it off** *(loosely coded)* | Tracking showed which food or event was behind the problem: an IBD dog's triggers, a cat whose food was the cause. | A 4 of 1,305 · B 1 of 2 | O1 2 | DogLog 2, DogNote 1, Paws and Patterns 1, mySymptoms 1 | 2021 to 2026 |
| **What the pet likes** | Notes which foods a fussy or underweight pet will eat. | A 4 of 1,305 | W2 2 · O6 1 · O4 1 | DogCat 3, PickyCat 1 | 2022 to 2026 |
| **Privacy** | No account needed, or data kept on the phone. | A 4 of 1,305 | none | DogCat 1, DogNote 1, Little Paws: Pet Journal 1, Petfetti 1 | 2023 to 2026 |
| **Sync** | A watch app, or records already filled in from the clinic. | A 3 of 1,305 · C 1 of 727 | none | DogNote 1, PetDesk 1, WagWatch 1, Thrive 1 | 2019 to 2026 |
| **Water** *(loosely coded)* | Drinking logged for a diabetic or kidney pet. | A 1 of 1,305 · C 3 of 727 | O1 1 · O2 1 | FarminaGenius 2, DogLog 1, Petlibro 1 | 2021 to 2026 |
| **Getting the record out** | Can export to a file or PDF. | A 2 of 1,305 · C 1 of 727 | O1 1 | DogCat 1, SavvyPet 1, Sure Petcare 1 | 2023 to 2026 |
| **A photo screening** *(loosely coded)* | A photo based weight or dental check. | C 3 of 727 | PK 2 | Ollie 3 | 2024 to 2025 |
| **Food recommendation** | A food suggested for this pet's age, weight and breed. | C 2 of 727 | none | Pawp 2 | 2026 |

### 3.3 Wants

| Need | In one line | Reviews, N of M read | Situations stated | Apps | Years |
|---|---|---|---|---|---|
| **Their own categories and fields** | Add their own event types, symptoms and behaviours; hide the ones they never use. | A 15 of 1,305 · C 6 of 727 | FOS 2 · O2 2 · O1 1 · O6 1 | 11pets 4, DogCat 3, DogLog 3, DogNote 2, 7 more | 2018 to 2026 |
| **A fuller record** | A place for vaccine dates, lab results and records from more than one vet. Over half are on one clinic app. | A 15 of 1,305 · C 4 of 727 | O3 4 · O1 1 · O6 1 | PetDesk 10, PetPage 3, 11pets 1, DogCat 1, 4 more | 2021 to 2026 |
| **Better reminders** | Reminders that repeat on their schedule, alarm at a set gap after an event, and mark the entry done. | A 12 of 1,305 · C 2 of 727 | O4 2 · O3 1 · O2 1 | DogLog 4, DogCat 3, 11pets 2, DogNote 2, 3 more | 2017 to 2026 |
| **Widget, watch, calendar** | A home screen widget, a watch app, Siri or calendar sync, so logging needs no app open. | A 11 of 1,305 · C 2 of 727 | O2 6 · O4 4 · O1 1 | DogLog 6, DogNote 2, PetDesk 2, Meal Time For Pets 1, 2 more | 2017 to 2026 |
| **Charts** *(loosely coded)* | Graphs of what they log, a calendar view, exact times. | A 9 of 1,305 · C 3 of 727 | O4 3 · O2 2 · O1 1 · O6 1 | DogNote 5, DogLog 3, Petivity 2, 11pets 1, 1 more | 2020 to 2026 |
| **Other animals** | Fish, reptiles, birds, horses, small mammals, with fields that fit them. | A 12 of 1,305 | O6 1 · O2 1 | 11pets 3, DogCat 3, DogLog 1, DogNote 1, 4 more | 2019 to 2026 |
| **A second carer** | Let a partner or family member in on the same record. | A 3 of 1,305 · B 1 of 2 · C 5 of 727 | O2 6 · O5 1 · O1 1 | Petivity 4, DogCat 1, Meal Time For Pets 1, WagWatch 1, 2 more | 2021 to 2026 |
| **Photos on entries** | Attach a photo to an entry. | A 8 of 1,305 | O2 2 · O1 1 | DogLog 3, DogNote 3, Dog Care Assistant AI - MyDog 1, Petfetti 1 | 2017 to 2026 |
| **Trend and history** *(loosely coded)* | A longer history, lab values trended over time, a summary of change. | A 1 of 1,305 · C 6 of 727 | W2 1 · O5 1 | Whisker 3, Meal Time For Pets 1, IDEXX Vello 1, Petlibro 1, 1 more | 2022 to 2026 |
| **Food detail** | Name the food on each meal without retyping it; more feeds a day for a grazing cat. | A 4 of 1,305 · C 1 of 727 | W2 1 | DogLog 2, DogCat 1, FitFido 1, Petlibro 1 | 2019 to 2026 |
| **A note on each event** *(loosely coded)* | A note field on each event, for example stool firmness and size. | A 3 of 1,305 · C 2 of 727 | O2 1 | DogLog 2, Petivity 2, DogNote 1 | 2019 to 2025 |
| **A pet that died** | A way to mark a pet as passed so the reminders stop, without losing its record. | A 1 of 1,305 · C 3 of 727 | none | PetDesk 1, myVCA 1, PetMeds 1, Tractive GPS 1 | 2024 to 2026 |
| **Fewer taps** | Faster entry and fewer steps for the things logged many times a day. | A 4 of 1,305 | O2 2 | DogLog 2, DogNote 2 | 2023 to 2026 |
| **Export** | Export to a file or a printable report. | A 3 of 1,305 · C 1 of 727 | O5 1 | DogLog 2, DogNote 1, Sure Petcare 1 | 2019 to 2023 |
| **More than one pet** *(loosely coded)* | Log one event for several pets at once; see all pets together. | A 4 of 1,305 | O2 2 · O6 2 · O4 1 | DogLog 2, DogNote 1, Dr.Tail 1 | 2020 to 2026 |
| **Catching what happens when nobody is home** | A device that records the episode itself (an asthma attack, a missed litter visit). | C 3 of 727 | O1 2 | Maven 1, Petivity 1, Tractive GPS 1 | 2022 to 2026 |
| **Sitter access** | Temporary access for a sitter. | A 2 of 1,305 · C 1 of 727 | O2 1 | 11pets 1, Meal Time For Pets 1, PetPage 1 | 2023 to 2026 |
| **Water** *(loosely coded)* | A water event of its own instead of "other". | A 3 of 1,305 | O1 1 | DogLog 2, DogCat 1 | 2017 to 2022 |
| **Weight** | A weight entry of their own. | A 2 of 1,305 · B 1 of 2 | O2 1 · O1 1 | Meal Time For Pets 1, PetDesk 1, mySymptoms 1 | 2026 |
| **Appointment detail** | Say what the appointment is for; book a single service. | A 2 of 1,305 | none | PetDesk 2 | 2025 |
| **Fix what the device got wrong** | Edit or delete an event the device logged wrongly or missed. | C 2 of 727 | O5 1 | Petlibro 1, Whisker 1 | 2026 |
| **How much to feed** | A feeding amount that fits this pet's age and activity. | C 2 of 727 | O4 1 | Ollie 1, Petlibro 1 | 2025 |
| **Works offline** | Log without a connection. | A 2 of 1,305 | none | DogLog 1, DogNote 1 | 2024 to 2026 |
| **Predict the next one** | Predict the puppy's next toilet time from the log. | A 2 of 1,305 | O4 2 · O2 1 | DogLog 2 | 2021 to 2026 |
| **A one time price** | Pay once instead of every month. | A 2 of 1,305 | FOS 1 | DogCat 2 | 2021 to 2025 |
| **More on health** *(loosely coded)* | More specific health tracking than a general care log gives. | A 2 of 1,305 | none | DogCat 1, DogLog 1 | 2023 to 2024 |
| **Grams and ounces** | Weigh a neonatal kitten or a reptile in grams or ounces, not pounds. | A 2 of 1,305 | FOS 1 | DogCat 2 | 2021 to 2024 |

### 3.4 Heard once

One review each. Each can anchor a Gap marked n=1 and nothing more. Some entries are a single detail from a review that also counts in a row above.

**Close to Culprit's own ground**

- A cat showing signs of IBD is on a food trial; the owner logs intake, weight and gut episodes in a general tracker and shares it with a partner (DogCat, 2022). The only review of 2,034 that names a food trial.
- A dog on a restricted diet; the owner logs how much he is fed and his symptoms as the diet changes (FitFido, 2026).
- A dog with chronic gut trouble tracked in a human food and symptom diary, used to talk to the vet; the owner wants a second user (mySymptoms, 2022).
- An owner rotating flavours wants the food named on each meal without typing it every time, so they can see what was fed recently (DogLog, 2023).
- An owner worked out, from which flavours were followed by diarrhoea, that the dog could not have beef or lamb (Ollie, 2024). No app helped; they noticed.
- An owner made their own category for symptoms, filtered on it, and could tell the vet the day an eye problem began (DogNote, 2023).
- A pet with an undiagnosed problem: the owner could not recall details in front of the vet for weeks, then found charts and a report to share (Petfetti, 2026).
- An owner of old cats wants bloodwork history and its trend, not only vaccine dates (IDEXX Vello, 2026).
- A litter box owner wants a note on each event for stool firmness and size, and clock times in place of relative ones (Petivity, 2024).
- After two years of chronic diarrhoea, three local vets and thousands spent on diet foods and tests, an online vet was the first the owner felt listened (Dutch, 2026).
- An AI chat told an owner what to watch for when a cat had soft stool; it cleared in a day and the owner counts a vet visit saved (Voyage, 2026). **A single reassuring read praised by the owner it reassured.** Culprit's own rule is that one sample never reassures; this is the pull against it, heard once.
- A tapering course (two tablets for three days, then one for five, then one every other day) has to be rebuilt by hand at each step; the owner wants an end date and steps (PetDesk, 2024).
- A cat on chemotherapy: the app shows the dose at noon when it was given at 3:40 (PetDesk, 2025). The second review behind *when the dose was really given*.
- An owner kept their own dated log across five vets at one practice because each started from nothing (Modern Animal, 2026).
- A blind owner uses the log to show the vet the dog's routine (DogLog, 2025).

**Other singles**

- After a forced upgrade, the reports they used to generate for the vet were gone (11pets, 2023).
- Wants the paid tier per household, not per person (DogCat, 2024).
- A weight feature removed (DogLog, 2021); a watch app removed (DogNote, 2022).
- Wants the clinic's app to show weight in pounds (myVCA, 2026).
- A feeding amount from an AI that assumes a middle aged dog (Ollie, 2025).
- A dog that vomited after every meal of one fresh food (Ollie, 2025).
- A photo for a weight screening that would not upload (Ollie, 2024).
- A feeder that needs zeroing by hand, which a sitter cannot be asked to do (Sure Petcare, 2025).
- Praise for a breed choice of "unknown" for cats that are not purebred (DogCat, 2024).
- Praise for hiding the profile of a kitten that died without deleting her growth record (DogCat, 2024).
- Wants an "unknown" for sex and to skip the birthday (DogCat, 2024).
- Wants a place for what a picky dog likes and dislikes (DogCat, 2023).
- Wants to keep the vet's details in the pet's profile and put the fields in their own order (DogNote, 2023).
- Wants refills sent to a pharmacy of their choice (PetDesk, 2025).
- Wants to scan a barcode to fill in the food when logging a meal (Petfetti, 2026); wants play and training tracked beside health (Petfetti, 2025).
- Wants vaccinations from more than one vet in one place (PetPage, 2025).
- Wants longer than 48 hours to report back to the online vet, because the medicine takes days to arrive (Vetster, 2026).
- A vet told them to track (once, in a review that also praised charts).

---

## 4. What read 1 shows, and what it does not

This section is the reader's summary of §3. It adds no evidence and it does not judge Culprit (§1.7).

**What is loud.**

1. **The record they cannot reach.** Login trouble (201), things that do not work (205), an update that broke it (39) and lost data (33) are the largest complaints by far, and most of the login complaints are on device and clinic apps. Lost data is said with the most force where the record was medical: one diabetes meter's app accounts for 7 of the 33.
2. **Their own data put behind a new paywall.** 19 reviews, two events (a tracker in 2023, a litter box maker in 2026). Small in count, uniform in tone: they write as people whose own records were taken from them. Paying for each pet is its own complaint (9).
3. **What trackers are praised for is shared care, not insight.** In group A the praise is: reminders (116, 42 of them on the clinic app), who fed or dosed the pet (87), food (75), medication (74), weight (64). Taking the record to the vet is 46. Seeing a change over time is 24. Finding what sets a problem off is 4, with one more on a human diary.
4. **The situations that speak.** A new puppy (81), shared care (80), a long illness (68), several pets (48), a senior pet (43). All four of the protocol's guessed segments are shown by the rule in §1.6.

**What is nearly silent.**

- **The diet trial.** 2 of 2,034. The apps built for it have no written reviews (§2.1), so this file holds almost nothing from the owner Culprit is built for first. It cannot say that owner is rare; it can only say they have not written where this read could reach.
- **Trigger finding as a thing an app did.** 5 praise, 1 want. Owners who found a food culprit mostly describe noticing it themselves.
- **Export as a want.** 4 wants and 13 complaints. Owners ask for it when it is taken away, not before.

**Three things a reader should not take from this file.**

- That a need with a large count matters more to owners than one with a small count. Counts follow which apps have reviews: PetDesk alone is a quarter of everything read.
- That praise shows a need is met. Praise is what the delighted wrote in an app's best month; two launch clusters are marked and two more sit just under the rule.
- That silence about diet trials means no demand. It means no voice.

---

## 5. Reads

| Read | Date | Issue | What it added |
|---|---|---|---|
| 1 | 2026-12-12 | [CUL-3166](https://linear.app/projectnyx/issue/CUL-3166) | Created the file. 2,034 reviews read in full; 111 rows; the segment check; the coding check |

**The codes behind the rows** are in [`docs/owner-voice/`](./owner-voice/): one line per review read, with its app, date, stars, codes and a match key, and no review text and no reviewer name. A later round that must hold one app's reviews out of a seat card (the protocol's test on a rival) recounts from that file.

A later read appends here, states its own method under §1.8's rule (a dated entry, never a rewrite of read 1's method), and adds to or corrects rows with the read named.
