# Culprit · Competitive Landscape & Claims Check (December 2026)
**Date:** 2026-12-10 · **Issue:** [CUL-3105](https://linear.app/projectnyx/issue/CUL-3105) · **Method:** 18 agents (2 audits of our own product run against the code, 6 market sweeps, 1 browser walk of rivals' pages and store art, 1 adversarial verifier per market report and per walk, an adversarial run of our own claims ledger, 1 completeness critic), then a main-session recheck of every load-bearing claim · **Scope:** US market · **Evidence:** `docs/research/2026-12-competitive-evidence.md` · **Snapshot:** `scripts/competitive/snapshots/2026-12-10.json`

> **Status.** 🧊 Frozen, dated artifact. Supersedes `docs/culprit-competitive-landscape-2026-10.md` as the current read. Earlier landscape files are not edited; §14 lists the corrections they need, for PM ratification.
>
> **Evidence convention.** `[E]` verified against a source fetched in this pass (store record, first-party page, paper) · `[S]` seen on a rendered page or in store art · `[A]` reasoned assumption · `[C]` verified in **our own code or live system** (file and line, a query, a test run, a deployed version). A rival counts as **shipping** only with a live store listing or a first-party source dated on or after 2026-09-11. Marketed and shipped are separated throughout. Every count states its denominator.
>
> **Read this first.** Two limits govern every line below. **(1) Culprit is still not on the App Store**, so each "where we win" row means "where the product we have built would win, once it ships". **(2) No rival was installed**, for the fourth pass running. Every rival capability is listing text, a help page, a demo or store art. The phone script that closes this is ready ([CUL-1777](https://linear.app/projectnyx/issue/CUL-1777); evidence file §6).

---

## 0. One screen

**What changed since October**

1. **We did not ship.** 527 commits merged; an outside owner can still install nothing; one account is active; the only binary in use trails `main` by at least 158 commits `[C]`.
2. **Three claims that broke in October now hold, each in a narrower sentence, and AI consent shipped.** Run again, the adversarial review took 15 "may say" sentences: 8 held, 6 narrowed, 1 broke `[C]`.
3. **That review found a live safety gap.** A model writes the sentence on three Signal card types behind a word list. It accepted "she may just be choosy about it, which is common and usually passes on its own" on a card that can sit beside a cat's call-today card `[C]` ([CUL-3112](https://linear.app/projectnyx/issue/CUL-3112)).
4. **The wedge shelf barely moved.** Four products now market a diet-trial object. None has a rating or a written review. Nobody combines the trial object, protein-level food identity, a stated statistical design and a free report `[E]`.
5. **Three of our differentiators lost the word "only":** showing which days were logged, free logging with no pet limit, and confirmed document facts feeding a chart are each on someone's listing `[E]`.
6. **The kept subtitle, "Track symptoms, find triggers", is already the subtitle of three human health apps**, word for word `[E]`.
7. **General assistants got free scheduled check-ins** (ChatGPT, Gemini). None has a pet health feature, and none tells an unanswered check-in from a clean day `[E]`.
8. **Owners' own words were read for the first time** (1,271 store reviews). What they used before is a note, a post-it or a spreadsheet, and the vet is the most common reason they give for logging `[E]`.

**What the listing, the site or a pitch may say today** (exact wording and conditions in §5)

- "A photo read's verdict is never an all-clear: the calmest thing it says is 'Keep an eye out'."
- "Culprit asks your permission once before any photo is sent to AI. Until you say yes, no photo is sent. You can change your answer in Settings."
- "The report is put together by code from your records, not written by AI. Where it quotes an AI read of a symptom photo, it says so."
- "Every food pattern in the report is either statistically tested or labelled 'Not confirmed'."
- "The vet report says how many days had a meal logged, next to what it says about the trial."
- "A week with meals logged on fewer than four days is never shown as a clean week."
- "Every pattern card shows the counts it rests on."
- "The most urgent eating alerts use fixed wording, not AI."
- "Free. No paywall on care." · "No affiliate or retailer links."

**What to decide** (briefs in §13, on [CUL-3113](https://linear.app/projectnyx/issue/CUL-3113))

| | Call | Recommendation |
|---|---|---|
| **D1** | How to close the model-sentence gap on Signal cards ([CUL-3112](https://linear.app/projectnyx/issue/CUL-3112)) | Fixed wording on every eating card; a code check on the food card |
| **D2** | "Blood: None visible" printed from one photo | Keep the row, scope it to the photo |
| **D3** | The subtitle, with the collision as new evidence ([CUL-1929](https://linear.app/projectnyx/issue/CUL-1929)) | "Track pet symptoms & patterns" |
| **D4** | How the next pass runs: a living claims register and a monthly snapshot diff | Adopt both |

---

## 1. Executive summary: what would change a roadmap decision

**① Distribution is still the competitive fact, and it is still ours.** Culprit has never been submitted ([CUL-559](https://linear.app/projectnyx/issue/CUL-559), [CUL-560](https://linear.app/projectnyx/issue/CUL-560) and [CUL-173](https://linear.app/projectnyx/issue/CUL-173) are Todo). Nine accounts exist, none created since 2026-08-11, and one logged anything in 30 days. The only binary in use is TestFlight build 62, whose JavaScript dates from 2026-11-08 to 11-19; at least 158 of the 527 commits since October are in no binary anyone runs. Most of what was built since October is on for one account or for none: the visit summary and vet contacts are on for nobody, the new report and saved reports for one, Ask for two `[C]`. In the same two months the four trial-object rivals collected no ratings between them. The window October described is still open. It is open because nobody else has traction, not because we moved.

**② The claims list got better, and it got more honest.** October withheld three universal sentences because our own code broke them. All three were fixed and re-run: the cat's low-eating day now follows the owner's local day (0 silent instants across 8 time zones × 60 instants), a report week logged on fewer than four days never prints a measured zero, and the Home trial strip says "off-diet check incomplete" below 80% coverage `[C]`. AI consent is built and enforced by the server, so "we ask before any photo goes to AI" is sayable for the first time. An adversarial pass then attacked the new "may say" list by running counterexamples through the real modules: 8 of 15 sentences held as written, 6 survive only in a narrower wording, and one broke ("where an AI read is quoted, it is labelled": food and protein names that came from a label photo print with no AI label). §5 carries the wording that survived.

**③ The same pass found that model-written sentences reach owners through a word list, on safety cards.** Three Signal card types are model-phrased: the non-urgent "eating less" card, the "refused a usual food" card and the single-protein food card. The dismissive-word screen is three words (`picky|fussy|finicky`). Run today, the validator accepted "choosy about her food", "common and usually passes on its own", "rarely anything to be concerned about", a sentence with no vet routing, "the last five days" on a two-day finding, "Chicken" on a beef finding and "the culprit … try switching foods" `[C]`. No model was called; these are what the validator lets through. Every call-today eating card rejected every candidate and fell back to fixed wording. This is the one finding in the brief that is about harm, not position: [CUL-3112](https://linear.app/projectnyx/issue/CUL-3112), `Live harm`, decision D1.

**④ The wedge is still unclaimed as a whole and is being claimed in parts.** PawTrial has not shipped an update since launch (v1.0, 0 ratings, its own Google Play link returns 404). Pawbably added "a structured 6- or 8-week elimination diet trial" on 2026-11-27 (0 ratings). KibbleLab, live before October and missed, runs trials of shop-bought foods and its terms exclude vet-prescribed diets. ThePawcess still has no store listing. None of the four says what an unlogged day does to its adherence figure. No pet app found states a significance test with a correction, or a false-positive rate, for a food and symptom link `[E]`. Against that, three things we called ours are now on a listing somewhere: Pawsitive, Tend & Mend and ThePawcess each show which days were logged; Booply says every feature is free for every pet; Sereno's confirmed lab values feed a chart `[E]`. The defensible claim is the combination and the discipline, never a single feature and never "only".

**⑤ "Finds the food" is still the claim we are worst placed to make.** The scorecard has not moved: 18 of 42 symptom-free synthetic pets get a false food card, and hidden chicken is detected in 0 runs within 56 days. The built fix (EN-11, on for one account) removes the false cards and every scored detection with them. No Established food finding is live. The intake detectors that back the safety claims need rated meals, and 1 of the last 91 logged meals was rated `[C]`. The October ruling to lead with the record, the trial and the report (D1 (a), 2026-10-12) is reinforced by everything in this pass.

**⑥ The planned subtitle collides, and the store shelf will not carry the wedge.** "Track symptoms, find triggers" is live as the subtitle of Allergy Log, KoruIn and Everwell, all human health apps, all older than the October ruling that kept it `[E]`. Typing "track symptoms" or "find triggers" on the web App Store returns no pet app in the first ten. Apple's autocomplete suggests nothing for 8 of 11 wedge strings. No pet app is named Culprit; three human apps use "Culprit:" for trigger finding `[E]`. A panel had already found the subtitle reads as "the app finds the cause" ([CUL-1929](https://linear.app/projectnyx/issue/CUL-1929), open). The collision is a second, independent reason to change it: decision D3.

**⑦ The incumbent is a note.** In 1,271 store reviews, owners name an Apple note, post-its and a spreadsheet as what they used before; 39 of 393 reviews on five trackers mention a vet; price and paywalls draw the one-star reviews. None of 20 vet handouts read names a logging app, and a vet school's diet-trial handout is a plan and a checklist with no daily log. One vendor-run survey of 1,250 owners puts notes (digital 19.4%, paper 12.5%) ahead of pet health apps (17.1%), and "share with a vet" as the top-ranked feature `[E]`. The pitch that fits this evidence is the diary a vet already asks for, which also tells the vet which days are missing `[A]`.

---

## 2. Trip-wires from October, resolved

Verdicts are the verifiers' and the critic's, not the lanes' first readings.

| Watch | Verdict | What was found |
|---|---|---|
| **PawTrial**: Android, an update, ≥25 ratings, an association claim | **Did not fire** (all four) | v1.0 of 2026-08-04 is its only release; 0 ratings, 0 written reviews; `com.skorg.pawtrial` returns 404; listing still says it "does not diagnose allergies, identify allergens, or replace veterinary advice" `[E]` |
| **ThePawcess**: a store listing, or evidence of real use | **Did not fire** / unanswered | No listing. Newest dated page 2026-09-11, so it passes the 90-day rule only through today. The script behind its demo was modified 2026-10-23, so "stalled" is not shown. One search found no user `[E]` |
| **Tend & Mend / PawSolids / MyDog**: ≥50 ratings, Android, a trial object | **Fired for MyDog, on ratings only** | MyDog 28 → 142 ratings with one written US review; no trial object. Tend & Mend is recruiting an Android beta by sign-up form. PawSolids is retitled a training app, 0 ratings after a reset; its listing no longer carries "6.2x", its site does `[E]` |
| **Chewy**: "diet trial" in the listing; Symptom Tracker linked to Rx diets | **Did not fire** (listing) / unanswered (in app) | Listing unchanged. The in-app tracker needs a phone `[E]` |
| **Dutch**: owner logging or a trial follow-up | **Did not fire** | 732 → 983 ratings; no logging; 0 of 109 written reviews mention a log or diary `[E]` |
| **Zoetis / Merck**: an itch or symptom score in The Pack; Numelvi tracker goes digital | **Did not fire** | The Pack v0.72.8, 10,468 ratings, no itch score. A same-class tool arrived elsewhere: DOSAS, a validated online owner questionnaire for canine atopic dermatitis, built with Royal Canin (reported 2026-11-02) `[E]` |
| **Wonderdog**: logging in release notes | **Did not fire** | 24 ratings; none of 16 release notes; its site now says "We're integrating clinics now" `[E]` |
| **IDEXX / Digitail / clinic AI**: owner check-ins; a summarizer naming owner reports; Covetrus–MWI | **Fired (FTC)** · partial (summarizers) | FTC and 13 states sued to block the purchase on 2026-11-13 (S.D.N.Y. 1:26-cv-10140-JPO); pending as of 2026-11-18, nothing later read. Vello shipped pre-visit forms, no owner check-ins. 0 of 8 clinic tools read take an owner's file as structured data `[E]` |
| **Hardware**: PETKIT vomit detection; Kitbo report; per-pet attribution; **a feeder that identifies the food** | **Did not fire** · Kitbo not verifiable | PETKIT's promised detection is on no device page. Kitbo's own post says both "launched" and "expected by the end of 2026". Furbo and Petcube state passive vomit alerts, with no per-pet attribution and no vet export. 0 of 13 feeders identify the food `[E]` |
| **Frontier AI**: dependent profiles; a pet plugin that logs; Siri out of beta; Gemini agent on free; a photo evaluation | **Fired (Gemini)** | Tasks in Gemini is free in the US since 2026-11-17. None of seven assistants has a pet or dependent health feature. Siri AI is still beta. No evaluation of a general model on pet stool or vomit photos was found `[E]` |
| **Statistics**: a pet app states a test and a correction, or a false-positive rate | **Did not fire** (narrow form) | None of 232 listings and 26 products. Tend & Mend's brand page says "Bayesian engine"; its dog app prints a confidence-interval chart and "No significant link found" `[E]` `[S]` |
| **Money**: an owner-facing raise ≥ $1M; a Tractive price change | **Partial** / did not fire | Among the raises found, none is an owner logging app. Tractive's US prices equal October's. The list is not complete `[E]` |
| **Name**: a Culprit-named pet app | **Did not fire** | 16 Culprit-named listings read on two stores; none for pets `[E]` |

---

## 3. What changed since October: new information

**Our side** `[C]`
- **AI consent is live and server-enforced.** Nothing reaches a model without a recorded yes; a failed consent read counts as a no. It is a one-time permission: after the yes, symptom photos are read on upload.
- **October's three executed breaks are fixed** ([CUL-94](https://linear.app/projectnyx/issue/CUL-94), [CUL-1779](https://linear.app/projectnyx/issue/CUL-1779), [CUL-1780](https://linear.app/projectnyx/issue/CUL-1780)), each with a named residual (§4.4).
- **The report now prints early food patterns labelled "Not confirmed"** (since [CUL-1978](https://linear.app/projectnyx/issue/CUL-1978), 2026-10-18), so October's "prints only findings that pass a corrected test" is no longer true.
- **Every account now gets:** the AI consent screen, mixed meals, the informational widget, opt-in vet visit reminders, After the visit, Correct the visit.
- **Account deletion checks the password** (deployed v19). The disclaimer link resolves. The password reset fix is merged.
- **Built and dark:** visit summary and vet contacts (nobody), report v2, saved reports, the send sheet and exam-room mode (one account, 0 reports kept), Ask (two accounts), EN-11 (one account).
- **The repository has a license file** (all rights reserved, 2026-10-11). It is public, not open source.

**The wedge** `[E]`
- **Pawbably** (iOS, 0 ratings) added an elimination-trial tracker in v1.1.0 on 2026-11-27, with slip logging and "itch-free streaks". No reintroduction step and no food and symptom link is described.
- **KibbleLab** (web, dogs and cats) was live before October and missed. Free 8-week trials of shop-bought foods; the finding and re-challenge sit in a $12.99 a month tier; the finding is a counting rule ("Found in 4 of 4 foods that didn't work, and 0 of 2 foods that worked"). Its terms say it is not for pets on veterinary-prescribed diets. No independent evidence of use was found.
- **Pawsitive** draws logging completeness on its report ("Cell color = how fully logged", "25 of 30 doses logged") and footnotes its lab table "The app does not interpret them." `[S]`
- **Digestly** (human, free, first released 2026-10-02) is still the bar: its method page describes an exact test, a correction for the pairings tried and a re-run with days rotated, and states that on generated diaries with no real relationship "3% produce any pattern and 1% produce one at the stronger label".
- **Wedge-adjacent diaries are on Google Play** (Amaeru, 100+ installs; LittlePetApp, 10+), and KOTrol's Play version history names an elimination-diet calendar. "No elimination-trial app is on Android" is not safe to say.

**The owner shelf** `[E]`
- **136 listings** with a pet word and a health or care word in the name were first released after 2026-10-10 (a floor: 34 of 40 terms answered). None has 10 ratings.
- **The AI-vet shelf:** 49 listings in the top 12 for 15 terms; the median has 0 ratings; at least 7 promise an all-clear or fewer vet visits; 2 (Dr. Meow, Zavro) and PawTriage say a result cannot rule out a problem. Listings with traction sit outside that cut (PetMira 1,034 ratings, Dawgz 222), so "no AI vet has traction" is not safe.
- **Document readers:** at least 26 owner listings read a vet document and at least six say the owner confirms before saving. The rise from November's eleven is a wider search, not launches.
- **Appetite rules:** no listing found says one refused meal is enough to alert. The shortest stated rules are PetCheck's "a cat not eating for more than a day" (0 ratings), WagWatch's "eating less three days in a row" and Booply's "refuses food several times in a row".
- **CompanAIn** is flat at 25 ratings; its vet portal is still demo and waitlist. **PerkyPet AI** is still a waitlist.

**The clinic side** `[E]`
- **CoVet** (bought by IDEXX in September) released on 2026-11-03 a visit summary sent to the owner as a web link, with a reply channel on by default ("CoVet replies based on your consult"). That the replies are AI-written is an inference `[A]`.
- **Digitail's Tails Vision** (help article modified 2026-11-30) lets staff analyze "files sent by clients", including CSV, for review only. It names no owner app or export.
- **Vetspire AI Import** writes medications, immunizations and reminders into the chart from any uploaded PDF after staff review. It is the nearest thing to a machine reader of an owner's document.
- **ezyVet's partner process** still asks for six months and a 6-week pilot at 5 sites.
- **No new AI guidance** for vets was found. California's board opened a record-keeping rulemaking on 2026-10-20 (comments close 2026-12-14) that mentions neither AI nor client documents.
- **Every Wag Care Connect** is a shipping product in which a clinic issues the owner a care guide with logging. It is the one clinic-issued log found.

**Hardware and brands** `[E]`
- **Maven** added owner-logged symptoms as markers under its sensor charts (2026-10-20) and scratching and licking tracking (2026-11-25). No food logging.
- **Fi's** undated vet guide tells clinics the collar can "Help owners track diet trial response objectively" from sleep and steps. Its listing shows no food or meal logging.
- **No therapeutic-diet maker** (seven checked; Purina's sites unreadable) ships an owner tool for an elimination trial. Royal Canin publishes a one-page tip sheet that says to keep a diary.
- **TELUS Health MyPet** (Canada) was decommissioned on 2026-12-08.

**Frontier assistants** `[E]`
- **ChatGPT's free plan has had scheduled tasks since 2026-08-25:** three tasks, each at most daily, in a window and not at a set time; an inactive task may pause. October called this unconfirmed and priced scheduled check-ins as paid.
- **Gemini** check-ins can arrive by text (Google Messages or iMessage) for US adults since 2026-11-17.
- **OpenAI markets the pet use:** two owner stories on 2026-11-04, one about an owner who "kept a journal in ChatGPT" until it "prompted" a vet visit. Marketed, not a feature.
- **Owners use assistants for pet care:** more than a third of 2,008 US owners in a HABRI and Chewy survey (36% as reported by dvm360), and 83% of those cite "reassurance and peace of mind". Reassurance is the stated draw, which is the posture our safety rules forbid.

**Owner voice and channels** `[E]`
- **Reviews read:** 1,271 across 12 apps. 12 of 14 small wedge rivals have no written US review.
- **Insurers:** 0 of 11 insurer apps describe symptom or meal logging; 5 bundle a vet line. They are a telehealth channel, not tracker rivals.
- **The adherence base rate:** of 192 owners of dogs prescribed an elimination trial at one dermatology practice, 77 (40.1%) reported full adherence (JAVMA, 2019). The clinic's own adherence tool is a follow-up call.

---

## 4. Ground truth: what Culprit actually ships

Audited at `main` `39a7096df` (2026-12-10). Behaviour claims were executed against the real modules, not read.

### 4.1 Distribution and usage `[C]`

| Fact | October | Today |
|---|---|---|
| Store status | Not submitted | Not submitted; no git tag, no release |
| Newest binary known | The 2026-08-29 cut | TestFlight build 62; bundle between #1492 (11-08) and #1569 (11-19) |
| Commits in no running binary | about 420 | at least 158, at most 230, of 527 |
| `app.json` version; SDK | 1.2.0; 57 | 1.3.0; 58 (the SDK bump used the version as an update fence, so the first store build would be 1.3.0) |
| Accounts; owners active in 30 days | 9; 1 | 9; 1 |
| Deployed functions | 8 | 13, each deployed within minutes of its last commit |
| Vomit reads ever; stool reads ever | 117; 0 | 134; 0 |
| CI required on `main` | unconfirmed | verified not required ([CUL-1491](https://linear.app/projectnyx/issue/CUL-1491)) |

No sentence about Culprit may use the present tense for availability. "On TestFlight" is also wrong for the public: no external tester group is on record. Build numbers map to no commit anywhere, and `docs/dev-handoff-runbook.md` still names the August cut.

### 4.2 Availability by class `[C]`

| Class | What is in it |
|---|---|
| **Every account, in build 62** | Logging, the fan, mixed meals, History v2, Noticed, Design v2, the trial screen, the AI consent screen, vomit photo reads, the informational widget, the v1 PDF report through the share sheet, account deletion with password |
| **Every account in code; not in, or not confirmed in, the binary in use** | Correct the visit and anything merged after 2026-11-19 (not in it); opt-in vet visit reminders and After the visit (not confirmed) |
| **One account plus a device opt-in** | Report v2, saved reports, the send sheet, exam-room mode, the AI lead (0 reports kept; the lead has never run in production) |
| **Two accounts** | Ask |
| **Nobody** | The visit summary (0 ever made), vet contacts |
| **Unbuilt** | Household sharing, data export, purchases, crash reporting, a remote kill switch or version floor, iPad, dark mode, Siri, localization, a distributed Android build, medication reminders, push notifications, reintroduction ([CUL-1770](https://linear.app/projectnyx/issue/CUL-1770)) |

Flag hygiene: 8 of 29 `app_config` rows are read by no code, and 5 keys the code reads have no row. One missing row means the stool read's kill switch is on by default and cannot be turned off without inserting it first. Another means the visit summary is free for everyone the day its flag opens.

### 4.3 The engine `[C]`

- **Design:** a case-crossover with an exact McNemar test. Only the Established tier is significance-gated. Every food card an owner sees is the Early tier (no test).
- **Live:** 0 Established food findings. One Early food finding.
- **Scorecard at HEAD** (39 synthetic scenarios × 3 seeds; a drift report, not a field rate):

| Measure | What ships | EN-11 on |
|---|---|---|
| Symptom-free pets with a false food card | 18 of 42 | 0 of 42 |
| Symptom-free pets with any false card | 32 of 42 | 11 of 42 |
| Hidden chicken detected within 56 days | 0 | 0 |
| Beef detected | 2 of 3 | 0 of 3 |

The shipped engine cannot support "finds the food" or "low false alarms". The built replacement supports "does not raise a food card on noise" in the harness and nothing about finding one.

### 4.4 Safety posture, executed `[C]`

| Area | What ran | Result |
|---|---|---|
| Cat low-eating day across midnight ([CUL-94](https://linear.app/projectnyx/issue/CUL-94)) | 8 zones × 60 instants, server and phone detectors | **Fixed.** 0 silent instants, 0 disagreements. Residual: with no stored zone the server falls back to UTC days |
| Report weekly off-diet chart ([CUL-1779](https://linear.app/projectnyx/issue/CUL-1779)) | The real v1 report rendered at 1/7, 3/7 and 4/7 | **Fixed for sparse weeks.** Residual: a 4-of-7 week prints a measured 0 on a window with no trial |
| Home trial strip ([CUL-1780](https://linear.app/projectnyx/issue/CUL-1780)) | `lib/dietTrialCard.ts` at 28, 30 and 45 of 56 days | **Fixed at 50%.** Residual: at 80% coverage or more the bare end date returns with no coverage beside it |
| Model note beside an escalated call ([CUL-2211](https://linear.app/projectnyx/issue/CUL-2211)) | The real vomit card rendered | **Not fixed.** "Foreign material · a piece of string, usually passes on its own" shows beside "Call your vet today." |
| Model prose on a read the model itself escalated | Real parse and card | **New.** "Worth a call · … usually nothing serious … A tan hairball, nothing unusual." The only guard is the prompt. Noted on [CUL-2211](https://linear.app/projectnyx/issue/CUL-2211) |
| Failed history read ([CUL-119](https://linear.app/projectnyx/issue/CUL-119)) | Stool context loader | **Not fixed.** A failed read turns `worth_a_call` into `monitor` |
| Signal card sentences | `validatePhrasing` on real findings | **New.** Softeners, a wrong food and wrong counts accepted on three card types: [CUL-3112](https://linear.app/projectnyx/issue/CUL-3112) |
| A new cat refusing every rated meal | Server detector, New York | First card at about 49 hours with one rated meal a day, about 25 hours with two or three. Noted on [CUL-2394](https://linear.app/projectnyx/issue/CUL-2394) |
| Ask's answer validator | Candidate sentences through `validateAnswer` | Accepts "No off-diet foods have been logged during Miso's trial." and relayed photo-read reassurance. Two accounts. Noted on [CUL-1689](https://linear.app/projectnyx/issue/CUL-1689) |
| AI consent | 15 guard tests, 188 pipeline tests, every model caller read | **Held.** No path to a model without a recorded yes |

Two cautions on the evidence itself. The probes behind the first pass of this table assert nothing: "passed" meant "ran", and their printed output was read. A fix for [CUL-3112](https://linear.app/projectnyx/issue/CUL-3112) needs asserting tests. And three safety or AI features are correct in tests and unexercised in production: the intake detectors (1 of 91 recent meals rated), the stool read (0 ever) and the visit summary (0 ever).

---

## 5. Claims: what may be said, and what may not

The left column is the wording that survived the adversarial run. Lift it as written. A sentence not on this list has not been tested.

| # | May say | Condition, and what it must not become |
|---|---|---|
| A | "A photo read's verdict is never an all-clear: the calmest thing it says is 'Keep an eye out'." | Never "never reassures" or "never tells you everything is fine". The words around the verdict can still calm ([CUL-2211](https://linear.app/projectnyx/issue/CUL-2211); D2) |
| B | "Culprit asks your permission once before any photo is sent to AI. Until you say yes, no photo is sent. You can change your answer in Settings." | True as a one-time permission. Never "photos are only analysed when you ask". Text also goes to a model under the same consent |
| C | "The report is put together by code from your records, not written by AI. Where it quotes an AI read of a symptom photo, it says so." | Never "everything AI in the report is labelled": food and protein names read from a label photo print unlabelled |
| D | "Every food pattern in the report is either statistically tested or labelled 'Not confirmed'." | The tested half is empty today. Never "statistically proven" |
| E1 | "Rate your cat's meals, and once Culprit has a few days of ratings, it flags a day of eating little that same day. Food left out all day isn't counted." | Never "from day one" or any unconditioned form |
| E2 | "If your pet refuses a food they've eaten well at least three times on earlier days, Culprit flags it for up to two days. This works from the meals you rate." | "Up to", and "on earlier days", are load-bearing |
| F1 | "Culprit's Home, trial screen and vet report never print 'no off-diet foods logged'." | Names the three surfaces. Ask can still say it |
| F2 | "The vet report says how many days had a meal logged, next to what it says about the trial." | As written |
| F3 | "A week with meals logged on fewer than four days is never shown as a clean week." | As written |
| G | "Every pattern card shows the counts it rests on." | Never imply the card's sentence agrees with them (D1) |
| H | "Photograph the label and Culprit reads the protein ingredients it names, keeping hydrolyzed proteins separate. Fats, oils, broths, digests, grains and vegetables are not counted." | Recall is model behaviour and unmeasured |
| I1 | "Deleting your account requires your password." | Held in code; confirm on a device before printing |
| I2 | "Free. No paywall on care." | While `paywall_enabled` stays off. The onboarding paywall mock says "Start 7-day free trial" |
| I3 | "No affiliate or retailer links." | Ownership is a company fact, not a code fact |
| J | "The most urgent eating alerts use fixed wording, not AI." | Never "eating alerts never use AI" |

**Sayable from the surface audit:** logging a repeat meal in two taps; mixed meals; an AI permission screen before any label photo; an optional evening summary and optional vet visit reminders; everything free today.

**Must not say, in any form**

- **About availability:** "available on the App Store", "download", any rating or user count, "in beta", "on TestFlight", "version 1.2.0".
- **About intelligence:** "finds the food", "identifies the trigger", "statistically proven", "low false alarms", "elimination and reintroduction", "never reassures", "AI stool analysis" as a proven feature.
- **About the report:** "no AI text in the vet report", "vet-approved", "clinical-grade" as a third-party claim, "share a link with your vet", "keeps a copy of every report".
- **About features that are dark or unbuilt:** the visit summary, vet contacts, Ask, saved reports, medication reminders, push notifications, export, household sharing, offline use, iPad, Android, dark mode, Siri.
- **About privacy and trust:** "photos are only read when you ask", "our privacy policy lists every AI use" (it omits Ask and the visit summary; [CUL-1769](https://linear.app/projectnyx/issue/CUL-1769)), "open source", "we collect crash reports".
- **About rivals:** anything stronger than listing text until the phone pass lands; "the only"; any search rank as a fixed number; "has search volume" on the strength of autocomplete.

---

## 6. Head-to-head: the wedge

Every rival cell is **marketed** text or store art read on 2026-12-10; none is observed behaviour. ✓ stated · ◐ partly, paid or copy only · ✗ not offered · n/s not stated.

| Product (ratings) | Trial object | Reintroduction | Food and symptom link · stated method | Unlogged day | Vet artifact | After a slip | Price |
|---|---|---|---|---|---|---|---|
| **Culprit** (no listing) | ✓ dated allowed foods, target protein | ✗ ([CUL-1770](https://linear.app/projectnyx/issue/CUL-1770)) | ◐ case-crossover and exact test designed; owner cards untested; 0 tested findings live | ✓ days logged printed beside every trial sentence; a sparse week is never a clean week | ✓ free PDF, code-written | Records it; "the record, not a result" | Free |
| PawTrial (0) | ✓ 8 to 12 weeks, hydrolyzed or novel protein | ◐ Pro | ✗ "does not … identify allergens" | ◐ art: "12 of 14 days clean · 1 exposure", the empty day is not clean; no logged-day count | ◐ on-screen free; PDF Pro; not AI-written | "ask your veterinarian whether any action is needed" `[S]` | $2.99 / $19.99 / $49.99 once |
| ThePawcess (web) | ✓ three phases, 84 days | ✓ scheduler | ◐ "AI ranks the likely trigger"; none | ◐ sample: "96% compliance" beside "81/84 days logged" | ◐ paid; "Generated by AI" | "your trial almost certainly survived" `[S]` | $39 once per dog |
| KibbleLab (web) | ✓ 8 weeks, shop-bought foods | ◐ paid "Re-feed it once" | ◐ counting rule across foods; none | n/s; no logged-day count on the sample report | ◐ one PDF a month free | n/s | $12.99 a month |
| Pawbably (0) | ✓ 6 or 8 weeks, slip logging | ✗ | ◐ "pinpoint food triggers" (lead line only) | n/s; "itch-free streaks" | ◐ "vet-ready PDF packet" | n/s | $4.99 / $34.99 / $69.99 once |
| Tend & Mend (0) | ✗ four-week programs | ✗ | ◐ rate against baseline; "Bayesian engine" on the brand page | ◐ drew the missing day in a 2026-10-30 teardown; not in today's listing | ◐ Premium | n/s | $3.99 / $34.99 |
| PawSolids (0) | ✗ | ✗ | ◐ same food then same symptom twice in 14 days; none | n/s | ◐ subscription | "LOOKS GOOD" on a two-day sample screen `[S]` | $6.99 a week |
| Pawsitive (3) | ✗ (a July template, not in today's art) | ✗ | ✗ by design: "the app adds no interpretation" | ✓ completeness drawn on the report `[S]` | ✓ summary PDF | n/s | Logging free; Premium $9.99 a month |
| *Digestly (human, free)* | ✓ | ✓ | **✓ exact test, correction, rotation check, published false-pattern rates** | n/s | n/a | n/a | Free |

**What nobody fills:** a trial object, protein-level food identity, a link with a stated design, a free report no model writes, and a single-sample posture that cannot reassure, in one product. That sentence held in October and holds today. Three cautions: our link is designed and untested on what owners see; three rivals show logged days; and PawTrial, not us, is the product that answers a slip by deferring to the vet in so many words.

**Two things seen on rivals' own sample screens** `[S]`: ThePawcess's slip triage tells an owner after a crumb-sized slip that the trial "almost certainly survived", and none of its three verdicts says to contact a vet. Three of 8 products walked show a reassuring label over a thin record (PawSolids, KOTrol, KibbleLab). These are vendor-chosen samples, not running apps.

---

## 7. Where we win, re-tested

October's nine rows, each attacked again against rivals and against our own code.

| # | October's claim | December verdict | The sentence that survives |
|---|---|---|---|
| 1 | The record keeps coverage apart from adherence | **Held on our side, narrowed on theirs.** Our three leaks are down to residuals. Three rivals show logged days | "None of the four trial products says what an unlogged day does to its adherence figure, on the pages read. Culprit prints the days logged beside every trial sentence." |
| 2 | A free PDF report written by templates, whose food section prints only tested findings | **Changed.** Early patterns now print, labelled "Not confirmed". Model-read names print unlabelled | Claims C and D in §5 |
| 3 | A photo read never returns an all-clear | **Narrowed further.** Two routes put calming model words on a card; one photo prints "Blood: None visible" | Claim A |
| 4 | A logged refusal is read toward illness | **Narrowed further.** A model-phrased refusal card can stand beside a call-today card; a new cat can wait 49 hours | Claims E1, E2 and J. Fix first (D1) |
| 5 | Independence | **Held** for links. No sponsor-backed app was found naming its own food as a cause | Claim I3 |
| 6 | Protein-level food identity, free | **Narrowed.** The engine's identity is protein-level; the owner-facing sentence on the food card is unchecked model text | Claim H |
| 7 | A disciplined trial record | **Held as quality, not as "only".** Four rivals run trial objects; three have reintroduction or re-challenge and we do not | "Dated allowed foods, a target protein that never permits a food, and a report block headed 'the record, not a result'." |
| 8 | A stated statistical design | **Held as design only.** No pet app states a test with a correction. Ours gates nothing an owner sees today | Do not lead with it (October D1 (a) stands) |
| 9 | No paywall on care and no pet-count gate | **Not unique.** Booply states both; DogCat states a free core for any number of pets, with ads | Claim I2. About 113 of 1,038 listings state a pet gate, so "no pet limit" still reads as unusual, not as only |

Ranked by what a rival cannot copy in a week: (1) the record's coverage discipline, executed and now nearly leak-free; (2) a report a vet has read (the July clinic read, October D5); (3) fixed wording on urgent safety cards; (4) independence. "AI" and "finds the food" are not on the list.

---

## 8. Where we are behind

1. **Not shipping.** Unchanged, and the gap between `main` and any binary is still three figures.
2. **No reintroduction phase.** Three wedge rivals market one (PawTrial Pro, ThePawcess, KibbleLab's paid re-challenge), as does every human elimination app.
3. **The engine's food lane.** Measured weak, unchanged since October, and the built fix trades false cards for no detection.
4. **The safety claims lean on meal ratings owners rarely give.** 1 of 91 recent meals was rated.
5. **Model-written sentences on safety-adjacent cards** behind a word list ([CUL-3112](https://linear.app/projectnyx/issue/CUL-3112), [CUL-2211](https://linear.app/projectnyx/issue/CUL-2211), [CUL-1689](https://linear.app/projectnyx/issue/CUL-1689)).
6. **Table stakes small rivals ship:** household sharing, medication reminders, data export, a read-only vet link, Siri or Watch logging. Reviewers punish a tracker that holds data behind a paywall ("my pets info is being held hostage"), so export matters to the "free" claim.
7. **Operations before a public launch:** no crash reporting, no kill switch or version floor ([CUL-2859](https://linear.app/projectnyx/issue/CUL-2859) blocks the store cut), CI not required on `main`, a privacy policy that describes a different photo trigger than the code and omits two AI uses, an unprovisioned stool kill switch.
8. **Platform reach:** iOS phone only. Wedge-adjacent diaries are on Google Play, and DogCat and DogLog each show 100K+ installs there.
9. **No published validation**, and no numbers yet worth publishing.

---

## 9. Strategic risks

**R1. Time and dilution (now).** 136 more pet-health listings since October, none with 10 ratings. The trial object is claimed by four products with 0 ratings. The risk is unchanged: arriving on a shelf where each claim has been made in an adjective by someone with no users. **Mitigation:** ship, and show verifiable artifacts (a report page with its logged-day count) in place of adjectives.

**R2. Our claims outrunning our evidence.** Unchanged in kind and sharper in detail. The name promises culprit-finding; the measured weak layer is culprit-finding; a model can name the wrong food on the food card today. A one-star review from an owner told "Chicken" on a beef finding is the failure mode.

**R3. App Review.** October's two blockers moved: the consent gate is built; the privacy policy still misstates the photo trigger and omits Ask and the visit summary ([CUL-1769](https://linear.app/projectnyx/issue/CUL-1769), In Review). One is new: guideline 2.5.19 (2026-10-16) "clarifies long-standing policy on hidden, dormant, or undocumented features". A first submission carrying the visit summary, vet contacts, report v2 and Ask switched off by remote configuration is the pattern that rule names `[E]` for the text, `[A]` for the reading. It belongs in the submission checklist before [CUL-560](https://linear.app/projectnyx/issue/CUL-560).

**R4. General assistants.** Re-estimate of what an assistant plus the camera roll delivers, by job `[A]`:

| Scenario | July | October | December | What moved |
|---|---|---|---|---|
| Acute GI episode, 1 to 3 weeks | 60–70% | ~55–60% | **~55–60%** | Nothing measured. Capture, counting and meal timing are flat |
| 8-week elimination trial | 20–30% | ~25% (~29% paid) | **~27–29%, on a free tier** | The scheduled check-in is free on ChatGPT and Gemini. None of five scheduling pages read records a non-reply as different from a "no", and an inactive task may pause |

The October line still holds and is still the one to use: *an assistant can read the photo you took; it cannot count the ones you didn't, and it cannot tell a quiet day from a day nobody looked.* The new fact beside it: 83% of owners who use AI for pet care say they use it for reassurance.

**R5. Fast followers where the diet is bought.** Chewy, Dutch and Zoetis show no sign of a trial counter. The nearer signal is on the clinic and brand side: Every Wag Care Connect (a clinic-issued care guide with logging), DOSAS (a validated owner itch questionnaire with Royal Canin), Fi's vet guide claiming "diet trial response" from a collar, and Maven's owner-logged symptom markers. Each attaches owner observation to a channel we do not have.

**R6. The reader of the artifact is becoming a machine (12 months).** Vetspire writes chart rows from an uploaded PDF; Digitail analyzes client files; CoVet answers owners from the consult. None names an owner's app as an input. The owner-carried PDF is still the only route to any vet, and [CUL-1771](https://linear.app/projectnyx/issue/CUL-1771) (harden it for machine readers) is still Todo.

**The structural good news, re-verified:** no pet-side interoperability standard exists, practice-system write access still costs months and a pilot, and nobody can stop an owner handing a vet a PDF.

---

## 10. App Store positioning

**The subtitle.** "Track symptoms, find triggers" (kept by ruling D2 (b), 2026-10-12) is the live subtitle of three human health apps:

| App | Subtitle as printed | Ratings | First released |
|---|---|---|---|
| Allergy Log: Intolerance Diary (id 6738300083) | Track symptoms, find triggers | 4 | 2024-11-26 |
| KoruIn: Food & Symptom Tracker (id 6756243511) | Track Symptoms, Find Triggers | 6 | 2025-12-18 |
| Everwell: Health Tracker (id 6477316510) | Track Symptoms & Find Triggers | 0 | not read |

All three were at their current versions before 2026-10-10 `[E]`; that the subtitles are that old is `[A]`. Small apps, no legal weight claimed. The point is the shelf: the subtitle's two phrases return no pet app in the first ten web results, the only species word on our search card is in a name the card truncates, and the panel finding that it reads as "the app finds the cause" is still open on [CUL-1929](https://linear.app/projectnyx/issue/CUL-1929). Decision D3.

**The shelf.** Apple suggests nothing for 8 of 11 wedge strings typed. This shows what is suggested, not how many people search; keyword popularity is still unmeasured. On five pet shelves re-read, the median rating count in the first ten is 0 for four of them. 10 of 12 diet-trial terms return no pet trial product on the web search page. No position is quoted as a rank: web order and API order disagree, and positions moved within hours `[E]`.

**Price.** No mode reproduces. The median lowest annual price is about $30 across 48 pet-shelf apps with an annual tier ($5.99 to $99.00), and about $50 on the AI-vet shelf. One-star reviews on the big trackers name price, paywalls and ads as often as bugs `[E]`.

**The channel.** Owners with a prescribed trial arrive from a vet and from the web, as October found. What they are handed is a plan and a checklist; what they use is a note. None of 20 handouts read names an app; none is a specialty dermatology practice's own, so this is 20 documents and not "the channel" `[E]`.

**The name.** No Culprit-named pet app on either store. Three human apps use the "Culprit:" prefix for trigger finding on iOS (Pattern Finder, Acne Trigger Finder, Skincare Diary), and the first is also on Google Play as "Culprit: Food & Symptom Diary". Trademark registers and other countries' stores were not read.

---

## 11. Recommendations

In order. None is new work the 1.2.0 project does not already imply, except the first.

1. **Close the model-sentence gap before a public owner sees a Signal card** ([CUL-3112](https://linear.app/projectnyx/issue/CUL-3112), D1). It is the only item here that can soften a warning.
2. **Ship.** Every position in §7 is hypothetical until a listing exists. Put guideline 2.5.19 and the privacy policy text on the submission checklist.
3. **Lead with the record, the trial and the report** (October D1 (a), reinforced). Use §5's sentences and no others.
4. **Change the subtitle while a change is still free** (D3). After submission it costs a version.
5. **Run the phone pass** ([CUL-1777](https://linear.app/projectnyx/issue/CUL-1777)). Twenty minutes on the PM's phone settles five open cells, including what PawTrial's empty day means and what Chewy's Symptom Tracker does.
6. **Provision the stool read's kill switch** before the first public stool photo.
7. **Keep reintroduction where it is** ([CUL-1770](https://linear.app/projectnyx/issue/CUL-1770)). Three rivals market it and none has a user; it is expected, not urgent.
8. **Pitch against the note, not against the apps** `[A]`. The owner's alternative is a note and the clinic's is a phone call. "The diary your vet asked for, which also shows the days you missed" is a claim §5 supports.

---

## 12. Persona positions

No new conflict. October's (the positioning lead) was ruled (a) on 2026-10-12, and this pass strengthens the ruled side: the scorecard is unchanged and the food card's sentence is unchecked.

One call was contested inside the review and is put to the PM as D2: whether "Blood: None visible" from one photo is an observation or a reassurance. Dr. Chen's lens values the negative finding in the record; the Data Scientist's lens reads it against the rule that a single sample never reassures on absence. Both accept the recommended wording.

Sign-off: Data Scientist ✓ (every count restated with its denominator; counterexamples in §4.4 and §7) · Dr. Chen ✓ (clinical calls routed to D1 and D2, not settled here) · Trust & Safety ✓ (aggregates only; security specifics kept out of a public repository) · Product Owner ✓ (one decision round; finds filed by class) · Designer N/A (no surface changed; the subtitle options are drawn side by side in the published page) · Engineer ✓ (snapshot tool tested).

---

## 13. Decisions for the PM

One round, on **[CUL-3113](https://linear.app/projectnyx/issue/CUL-3113)**. Everything else in this brief is a team call, logged on [CUL-3105](https://linear.app/projectnyx/issue/CUL-3105).

**D1. How to close the model-sentence gap on Signal cards** ([CUL-3112](https://linear.app/projectnyx/issue/CUL-3112); clinical).
- **Deciding:** whether a model keeps writing the sentence on the three card types where the validator accepted softeners, a wrong food and wrong counts.
- **Options:** (a) fixed wording on every eating card, and on the food card a code check that the sentence names the finding's own food and counts, with fixed wording when it fails (**recommended:** it is how the call-today cards already work, and it closes the class instead of one word at a time); (b) widen the word lists; (c) leave it for Engines v3.1.
- **Consequence:** (a) makes claim J true of every eating card and lets claim G drop its caveat. (b) leaves the next synonym open. (c) holds the gap through the first public release.
- **Forecast:** 2 rows.

**D2. "Blood: None visible" from one photo** (clinical; a better-than-the-rule brief).
- **The rule and its date:** the card shows blood "even when none is visible", as "a factual observation feeding the report, distinct from the n=1 read's reassurance ban" (the comment in both analysis cards). It protected a clinically central field from being dropped.
- **Deciding:** whether that row, on a calm read from a single photo, is an observation or a reassurance on absence. The code's own partial-view guard already calls the same row "a reassurance-on-absence".
- **Options:** (a) keep as is; (b) keep the row and scope it to the sample, for example "None seen in this photo", on the card and in the report (**recommended:** the field and the owner's way to correct it both stay, and the sentence can no longer be read as "no blood"); (c) show blood only when present.
- **Consequence:** (b) is one copy change in two cards and the report appendix, and lets claim A be stated without its caveat once [CUL-2211](https://linear.app/projectnyx/issue/CUL-2211) lands. (c) removes the correction affordance.
- **Forecast:** 1 row.

**D3. The subtitle** ([CUL-1929](https://linear.app/projectnyx/issue/CUL-1929), open since 2026-10-13; App Store).
- **Deciding:** whether the App Store Connect subtitle changes before submission. New since the issue was filed: three human health apps already carry the kept subtitle verbatim, and its phrases return no pet app in the first ten results.
- **Options:** (a) keep "Track symptoms, find triggers"; (b) "Track pet symptoms & patterns" (**recommended**, as on the issue: it names the species, drops the cause word the panel misread, and stops sharing a line with three human apps); (c) (b) plus a short panel round on the new line.
- **Consequence:** (b) or (c) unseats ruling D2 (b) of 2026-10-12 and changes the keyword string coupled to it in `docs/store-listing-copy.md`. A change after submission needs a new version.
- **Forecast:** 0 rows to build; one copy edit. The options are drawn side by side in the published page.

**D4. How the next pass runs** (scope).
- **Deciding:** whether the two habits this pass tried become standing.
- **Options:** (a) adopt both (**recommended**): `docs/claims-register.md` becomes the living "may say" list the listing work reads, re-run when a cited surface changes, and a monthly scheduled task diffs the store snapshot and reports only when a §15 trip-wire fires, with a full pass before each store submission; (b) the claims register only; (c) neither, and passes stay quarterly and frozen.
- **Consequence:** (a) creates one Tier 2 document (drafted in this PR, marked unratified) and one scheduled task, which is not created without this ruling. October's pass took 25 agents; a diff is one command.
- **Forecast:** 1 row.

**Already on the queue and touched by this pass:** [CUL-1777](https://linear.app/projectnyx/issue/CUL-1777) (the phone pass; the script is ready), [CUL-1769](https://linear.app/projectnyx/issue/CUL-1769) (privacy policy text), [CUL-1491](https://linear.app/projectnyx/issue/CUL-1491) (the repository is public).

---

## 14. Corrections and proposed Tier-2 edits (for PM ratification; not written in)

Frozen briefs are corrected additively: a dated `§V` section at the foot and an inline ⚠ pointer on each corrected claim.

| # | File | Published wording | What is true |
|---|---|---|---|
| 1 | October brief §1 ⑤, §9 R4, Matrix A | Free-tier scheduled tasks "unconfirmed"; scheduled check-ins "(paid)" | ChatGPT Free has had three daily-window tasks since 2026-08-25; Gemini's are free in the US since 2026-11-17 |
| 2 | October brief §7 row 2, Matrix B | The report's food section "prints only findings that pass a corrected test" | Since 2026-10-18 it also prints early patterns labelled "Not confirmed" |
| 3 | October brief §7 row 9 | No rival keeps capture free and free of a pet-count gate | Booply states both; DogCat states a free core for any number of pets |
| 4 | October brief §5, §7 row 1 | PawTrial "does not say how an unlogged day counts" | Still not said in words. Its art shows 12 of 14 "clean" with one exposure and one empty day `[S]` |
| 5 | October brief §2, every matrix | KibbleLab absent | Live before October; a web trial product whose terms exclude prescribed diets |
| 6 | October brief §13 D7 | "$39.99/yr is still the modal annual price" | No mode reproduces; median about $30 on the pet shelf |
| 7 | October brief §1 ③, §3 | PawSolids "6.2x" on its listing | The listing no longer carries it; the site does |
| 8 | `docs/research/2026-11-visit-summary-competitive.md` line 237 | "At least eleven products say it" | At least 26 owner listings read a vet document; at least six state a confirm step. A wider search, not growth |
| 9 | `docs/research/2026-12-home-next-competitive-scan.md` line 113 | "Petcube Care alerts are sound and motion; no vomit alert found" | Petcube's support article lists pet vomiting among Care events for two paid tiers |
| 10 | `docs/dev-handoff-runbook.md` line 24 | "Installed TestFlight build: the 1.2.0 cut of 2026-08-29" | Build 62, 1.3.0 era, in use on 2026-12-10. A living doc: a plain edit, proposed |
| 11 | `docs/store-listing-copy.md` | The kept subtitle | Pending D3 |

Two things October got right that a lane tried to correct: its Tractive quote ("patterns that might indicate food allergies") and its Ollie quotes are verbatim on the vendors' pages.

---

## 15. Trip-wires for the next pass

Rows marked ⚙ are read from `scripts/competitive/snapshot-cli.ts diff` against the committed snapshot; the rest need a page read.

| Watch | Fires when |
|---|---|
| ⚙ **PawTrial, Pawbably** | Any update, any rating, a Google Play listing, an association claim |
| **ThePawcess, KibbleLab** | A store listing; third-party evidence of use; KibbleLab's terms admit prescribed diets |
| ⚙ **Tend & Mend, PawSolids, MyDog, Pawsitive** | ≥50 ratings; a trial object; Tend & Mend's Android app leaves beta; Pawsitive's Diet Trial template returns to its art |
| **Coverage** | Any trial product states what an unlogged day does to its adherence figure |
| **Statistics** | Any pet app states a test with a correction, or a false-positive rate |
| **Appetite** | Any listing states a single-refusal or 24-hour cat rule |
| ⚙ **Chewy, Dutch, Zoetis** | "diet trial" or "food trial" in a listing; an itch or symptom score in The Pack |
| **Clinic** | The Covetrus–MWI outcome; a clinic tool names an owner's app or export as an input; Every Wag Care Connect adds a diet-trial guide; a vet board rule on client-generated records |
| **Hardware and brands** | A feeder identifies the food; Kitbo's vet report is confirmed live; a therapeutic-diet maker ships an owner trial tool; DOSAS ships inside an app |
| **Frontier AI** | A pet or dependent health feature in any assistant; a scheduler that records a non-reply; an evaluation of a general model on pet stool or vomit photos; Siri AI leaves beta |
| ⚙ **Subtitle and name** | A pet app takes "Track symptoms, find triggers" or a Culprit name; "Culprit: Pattern Finder" passes 50 ratings |
| **App Review** | A published rejection under 2.5.19 for remotely disabled features |
| **Ours** | A store listing exists; an Established food finding is live; rated meals pass 25% of logged meals; [CUL-3112](https://linear.app/projectnyx/issue/CUL-3112) and [CUL-2211](https://linear.app/projectnyx/issue/CUL-2211) close |

---

## 16. Research debt

1. **Nothing was installed,** for the fourth pass. Five cells wait on a phone: PawTrial's empty day and free tier, Chewy's Symptom Tracker, Pawsitive's trial template, KOTrol's elimination calendar, ThePawcess's real use.
2. **Keyword popularity is unmeasured,** and the proxy got weaker: an autocomplete echo can be a zero-rating app's exact title.
3. **Reddit, Facebook groups and cat forums were unreachable.** Owner voice rests on store reviews and one vendor survey. No thread from an owner in the middle of a trial was read.
4. **The build state** (history, tester list, what a newer build than 62 holds) is readable only by the PM.
5. **Device outcomes** are code-level: password reset, deletion against the live function, EXIF removal, the consent race after a flip to no.
6. **No model was called.** Every "accepted" in §4.4 is what a validator lets through, not a sentence a model was seen to write.
7. **A1 (our shipped surface) had no adversarial verifier.** Its license, function and flag counts were rechecked in the main session; the rest rests on one reader.
8. **Vendor accuracy figures** from October (IAMS PoopScan, Joii) were not re-read and should not be reprinted.
9. **Not covered:** Android as a market, shelters and rescues, specialty practices' own handouts, clinic-chain owner portals, non-US stores (one German shelf read), Microsoft Copilot and Grok, App Store editorial, accessibility on rival listings.
10. **Funding completeness** is low; databases refused.
11. **The sweep is not saturated.** Every verifier found products its lane missed (Sereno, PetSage, Pawlio, Every Wag Care Connect, DOSAS, the insurers' apps). Expect more.
12. **The Covetrus–MWI docket** was not read after 2026-11-18.

---

## 17. Method and verification log

- **Format changes from October:** aimed at what the listing may say; a delta over October plus the six feature briefs written since; a scripted store snapshot with a committed watchlist (175 listings, 29 search terms); a browser walk that read store art as images (228 captures); our own claims executed, then attacked; a one-screen front page; decisions routed through the kept list.
- **Lanes:** A1 our shipped surface · A2 our intelligence, safety and claims · M1 wedge rivals · M2 owner apps · M3 clinic side · M4 hardware and brands · M5 frontier assistants · M6 demand, shelf, money and the name · H1 browser walk.
- **Verification:** one adversarial verifier per market lane and for the walk, each with a 15-search budget, returning CONFIRMED, NARROWED, REFUTED or UNVERIFIABLE per claim and a "safe to state" list. This brief prints from those lists. An adversarial review ran A2's 15 "may say" sentences against the real modules. A completeness critic checked October's 26 asks (13 answered, 5 in part, 7 unanswered, 1 standing), found 30 cross-lane contradictions and closed three gaps (owner reviews, insurers, printables).
- **Main-session rechecks:** the subtitle collision (two store pages fetched by hand); the name search; A2's phrasing probe and three of the reviewer's probes re-run; PawTrial's store art read; the license file; the tracker state of every issue cited as open; October's rulings read from [CUL-1768](https://linear.app/projectnyx/issue/CUL-1768).
- **What the verifiers overturned,** as a measure of the first drafts: "owners prefer ChatGPT's answers" (the sample was mostly vets and vet students); "5 of 8 rivals reassure on thin data" (3, on sample art); "KibbleLab is new" (an October miss); "no rival states how an unlogged day counts" (three show logged days); "no rival states a short appetite window" (three do); a modal price in two lanes (neither reproduces); two proposed corrections to October's quotes (October was right).
- **Incidents:** a container restart stopped seven agents mid-run; all resumed from saved state. A keyword harvest failed on the store's rate limit and was re-run clean. One tool defect was found by the critic and fixed with a test (the review reader returned nothing for an app with exactly one review).
- **Not done:** no install, no purchase, no account, no form submitted on any rival's site; our own bundle id was never sent to a store; no database write; no deploy.
- **Adversarial passes used:** one of the two this PR allows.
