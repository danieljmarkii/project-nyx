# AI features scan: what is shipping, what Culprit has built, and what gets used

**For:** [CUL-3346](https://linear.app/projectnyx/issue/CUL-3346). Evidence behind `docs/culprit-competitive-pilot-2026-12.md`, frozen 2026-12-23. The commissioning session then counted production usage and corrected this file where the count disagreed with our older docs.

**Date:** 2026-12-23. **Question:** the PM believes the app under-uses AI. Is that true, and what is worth adding?

**Tags.** [E] page opened and it says this. [S] search snippet only. [A] my inference. [R] read in our own repo; on an outside fact, our brief says it and I did not reopen the original. The usage counts were added afterwards from the production database (read only, totals only).

---

## 1. The short version

1. **The belief is half right.** Culprit has plenty of AI built. What is missing is AI that is switched on, exercised, and pointed at the hard part, which is getting things logged. [A]
2. **Of eight AI features written, two ran in the last 30 days**: Signal card wording (159 calls) and the vomit photo read (6). Stool read, visit summary and the report's AI lead have never run in production. Ask has 50 messages from two accounts, the last on 2026-10-11. [counted 2026-12-23]
3. **Most of our AI describes the record. Only label reading helps an owner make it.** People-health and baby apps have moved there, and one small pet rival has too. [A]
4. **One built feature looks broken.** The visit summary calls its model in a way Anthropic's reference says that model rejects (section 2). It is now noted on [CUL-1783](https://linear.app/projectnyx/issue/CUL-1783) and [CUL-3030](https://linear.app/projectnyx/issue/CUL-3030).
5. **The strongest new evidence supports a structured pre-visit interview**, not a chat box (randomized, 866 conversations, October 2026). [E]
6. **The evidence against a vet chatbot got stronger.** People using good models did no better than people without them. [E]

A caution on point 2: the app has nine accounts and one active owner. Low use means *unproven*, not *unwanted*. [R]

---

## 2. What Culprit already does with AI

| Use | Model in the code | State |
|---|---|---|
| Vomit photo read | Sonnet 4.6 | **Live**, everyone. 138 reads ever, 6 in the last 30 days |
| Food label reading | Sonnet 4.6 | **Live**. 13 reads ever, last 2026-11-07. Accuracy never measured |
| Medicine label reading | Sonnet 4.6 | **Live**. 1 read ever, 2026-11-22 |
| Signal card wording | Haiku 4.5 | **Live**. 1,138 calls ever, 159 in the last 30 days. Code decides, model words. The safety defect in [CUL-3112](https://linear.app/projectnyx/issue/CUL-3112) is fixed. A written summary is built and off |
| Stool photo read | Sonnet 4.6 | **Live in code, 0 reads ever** |
| Ask (questions about the record) | Sonnet 4.6 | **Two accounts**. 50 messages, last 2026-10-11 |
| Visit summary | Sonnet 5.5 | **Built, dark, 0 ever** |
| Vet report AI lead | Opus 5.5, checked by Sonnet 5.5 | **One account, never run in production** |
| Record page summary; Siri phrases; AI-ready export | varies | **Specced, not built** (`docs/nyx-record-`, `nyx-siri-logging-` and `nyx-data-export-requirements.md`) |
| Drafts from the camera roll | on-device | **Researched, not built** (`docs/research/2026-12-camera-roll-drafting.md`) |
| Pet memory; a connector for outside assistants | none | **Researched only** |

Code state [R]. Usage counted 2026-12-23.

**The visit summary mismatch.** `supabase/functions/summarize-visit/model.ts` line 138 forces the model to use one named tool, and the model is Sonnet 5.5. Anthropic's reference (bundled copy, cached 2026-12-10) says that combination returns an error: *"tool_choice: type "tool" and "any" are not supported for this model."* The build record for PR-04 says the live run was never done and was handed to PR-09. So tests pass on recorded answers, and every real call would likely fail. **Verified by reading both sides, not by a live call.** The fix looks small; make one real call before giving anyone access.

**Our models are a generation behind, and the upgrades are not equal work.**
- Signal wording, Haiku 4.5 to 5.5: price falls from $1/$5 to $0.10/$0.50 per million tokens in/out. Haiku 5.5 accepts the way we call it.
- Photo reads, labels and Ask, Sonnet 4.6 to 5.6: price falls from $3/$15 to $2/$10. But all of them force a tool call, which 5.6 rejects. It is a code change plus a re-test, not a name swap. The new models can also decline to answer; that must show as "not enough to say", never as calm.

---

## 3. The frontier: what is really shipping

**Logging by talking, typing or snapping: shipped.**
- **Huckleberry** (baby tracker: a carer logging for someone who cannot speak). *"Log multiple activities at once. Say something like, 'Baby had a bottle at 7 and napped from 9 to 10:30.'"* (updated 2025-08-14) [E]. It now sells text, voice or photo logging on its Plus plan (undated) [E].
- **Google Health**: meals by *"a quick photo or chat with your Coach"* (2026-10-12) [E].
- **WHOOP**: voice into the Journal, My Memory, Proactive Check-Ins (2026-05-08) [S; site blocks us].

**Coaches with memory: shipped for people.** Google cites *"improved Coach memory"* [E]. Oura's Advisor asks *"up to three short questions to fill in the gaps"* [R]. Every AI memory product we studied in November writes silently and shows it later. [R]

**On-device vision: shipped.** Apple's iOS 27.3 Health app (article 2026-12-15) has movement evaluations using the iPhone camera, and *"no video is ever recorded, stored, or shared"*. [E] Apple's developer framework now takes images on-device, reaches Claude through the same interface, and gives small developers its private cloud model *"with no cloud API cost"* (undated page). [E]

**Siri acting inside other apps: preview only.** Developers can build against it in iOS 27.3. App Store apps cannot use it yet. [S]

**Not checked:** screens a model composes on the fly (generative UI), and Google's Gemini Nano (the app is iPhone only).

---

## 4. AI on the pet side

- **Samsung with Lifet**: a phone photo flags dental disease, kneecap problems and more, *"up to 97%"* (vendor-reported). Shown at VivaTech, 2026-06-17. **Announced**; I could not confirm a rollout. [E]
- **Pawsitive**: one spoken sentence becomes several logs, checked before saving. Shipped, 3 ratings (listing read 2026-12-11). [R]
- **Petlibro Granary 2**: a bowl scale separates food given from food eaten. The camera identifies *which* pet. No photo-only intake accuracy found (reviewed 2026-10-06). [S]
- **Furbo and Petcube**: vomit alerts from a home camera. Neither names the pet or exports. **Petivity** asks the owner to label litter visits. [R]
- **Document reading is close to table stakes.** At least 26 owner app listings describe it; at least six say the owner confirms. [R]
- **Dog gait**: a model trained on phone video of 408 client-owned dogs, checked on 20 and 14 (AJVR 2026). Research, not a product. [S]
- **Sleeping breath rate**: 27 dogs filmed from the side, error about 1 breath a minute. No cats. [E]
- **Itch**: collars are validated against owner itch scores (2023). I found no validated *video* itch score. [S]
- **Vet X-ray AI**: six commercial tools on 53 dogs caught specific conditions 28% to 78% of the time (JAVMA, 2026-03-20). [S]

**Looked for and not found:** any peer-reviewed 2026 test of an owner-facing pet photo app; a dog-stool phone photo study scored against vets; an independent false-alarm rate for any pet collar; a verified case of a pet dying from chatbot advice.

---

## 5. Where AI in health logging helps and hurts

**Helps**
- **Structured visit prep.** 802 US adults, 866 conversations, randomized, in the Google Health app. A guided agent beat a plain chatbot on the same model: patients felt prepared 73.8% against 57.0%, and knew what to ask 81.4% against 67.1% (preprint, 2026-10-30; the authors built it). [E] (⚠ §V AI3) Same model, so the structure did the work. [A] The comparison was a plain chatbot, not no preparation.
- **Easier capture.** Photo logging was faster than voice in a 2025 randomized trial. [S] I found no 2026 randomized trial showing AI logging keeps people logging longer, so we must test that, not assume it.

**Hurts**
- **Advice.** 1,298 people. Models alone named a relevant condition 94.9% of the time. People *using* them managed under 34.5%, against 47.0% for the control group. [E]
- **Steering.** In a hospital field experiment, a pre-visit chatbot shifted prescriptions and tests, and lowered patients' compliance and satisfaction (preprint, 2026-07-09). [E] A prep tool should gather, not opine. [A]
- **Counting.** Fourteen models scored 19.6% to 72.9% on questions about real wearable records (2026-09-04). [E] That supports our rule: code counts, models only word. [A]
- **Both kinds of triage error for pets.** ChatGPT over-called about 60% of non-urgent dog cases. On 73 cat fractures, all five models leaned toward under-calling. [R]
- **Reassurance is what owners value.** Of US owners who use AI for pet care, 83% cite *"reassurance and peace of mind"* (HABRI and Chewy survey, 2026). [R] That is the one thing we must not sell.

---

## 6. Rules in force, late 2026

| Rule | What it means for us |
|---|---|
| App Review 5.1.2(i) [E] | Say plainly that data goes to *"third-party AI"* and get *"explicit permission"*. We do, enforced on the server [R] |
| App Review 2.5.19 [E] | No *"hidden, dormant, or undocumented features"*. Our dark AI is a submission risk. Declare it or leave it out |
| App Review 1.4.1 [E] | A health measurement must *"disclose data and methodology"* or be rejected. This binds idea 9 |
| Colorado HB 26-1263 [E] | Signed 2026-05-29, effective **2027-01-01**. Covers public services that mainly simulate conversation. Ask could be in scope if it goes wide. **Counsel question** [A] |
| California AB 1979 [E] | Effective **2027-01-01**. "Health care chatbots" become providers under a medical privacy law. Source silent on pets; probably out of scope [A]. **Counsel question** |
| California AB 489 [R] | In force. AI may not imply a licensed professional. Veterinary medicine is included |
| FDA [R] | No premarket review of animal devices. No 2026 guidance on owner-facing pet AI found |

---

## 7. Ten opportunities, ranked

Ranked by value to the record, then evidence, then cost to try.

| # | Idea | State today | Answers | Ruling needed |
|---|---|---|---|---|
| 1 | One question that fills the gap | **New** as a rule | Adjacent | Which gaps, how often |
| 2 | Switch on the visit summary | Built, dark, likely broken | Table stakes | Who gets it first |
| 3 | Say it once, get the log | **Not built**; our taxonomy spec lists it as a non-goal | Parity with one pet rival | Reopen the non-goal |
| 4 | Photo-read test bench, then upgrade | Recommended Sept, not built | Quick win | Go for owned photos |
| 5 | Pre-visit interview | Partly there (Get ready) | Adjacent | Scope |
| 6 | A second reader that can only object | Exists in the report only | Unused AI | Open question, row 24 |
| 7 | Camera-roll drafts | Researched, not built | Adjacent | Run the spike |
| 8 | Bowl photo to intake draft | **New**; camera-roll brief left bowls out on clinical grounds | Adjacent | Clinical |
| 9 | Sleeping breath count by phone | Manual counter specced; automation is a non-goal | Cutting edge | Clinical and privacy |
| 10 | Check a treat before giving it | Parts exist | Quick win | Wording |

Costs are per use, from list prices, before thinking tokens: orders of magnitude only. Eval bars are my proposals unless noted. [A]

### 1. One question that fills the gap
- **Moment:** the day after a vomit. "Did Nyx finish dinner last night?"
- **Code:** picks the single missing fact that matters most. **Model:** little or nothing; fixed wording is safer.
- **Why now:** no new technology; Oura and WHOOP made being asked normal. Of 98 meals logged in the last 30 days, one got an intake rating, and our eating alerts depend on it. [counted 2026-12-23]
- **Closest:** Oura Advisor's gap questions.
- **Safety:** no answer stays "unknown", never "fine". No assistant we checked gets this right. [R]
- **Prototype:** replay the PM's record and list the question each day would have asked.
- **Eval bar:** the PM calls at least 8 in 10 worth answering, then at least half get answered over two weeks.
- **Cost:** about **$0**.

### 2. Switch on the visit summary
- **Moment:** home from the vet with a crumpled discharge sheet.
- **Model:** points at lines. **Code:** prints only the owner's or clinic's exact words.
- **Why now:** models read documents well, and rivals made it normal.
- **Closest:** Pawtient; Vetspire for clinics. [R]
- **Safety:** the model has no free-text field to reassure in.
- **Prototype:** fix the call, then run the PM's own three to five visits.
- **Eval bar:** every "call us if" line kept.
- **Cost:** about **$0.03**.

### 3. Say it once, get the log
- **Moment:** 9pm, catching up. "Half her breakfast, threw up around 2, pill at 6."
- **Model:** splits the sentence into draft rows. **Code:** checks each row against real foods, medicines and times. The owner taps to save.
- **Why now:** a parse costs about **$0.0004** on Haiku 5.5, and the iPhone keyboard already does dictation.
- **Closest:** Pawsitive already does this for pets: one sentence, several logs, *"a quick check before anything is saved"* (3 ratings). Huckleberry and Google elsewhere. [R]
- **Caution:** demand looks small. Voice comes up in 0.8% of 510 pet-tracker reviews. [R] So test typing and pasting first, not speech.
- **Safety:** anything unclear stays blank. Anything it cannot place is shown back ("I couldn't place this"), so a symptom is never silently lost. A refusal goes to the health flag.
- **Prototype:** 100 synthetic sentences plus the PM's own notes, run offline.
- **Eval bar:** 0 dropped symptoms, 0 invented rows, 95% of fields right. Kill it if fixing drafts is slower than tapping.
- **Extension:** paste old notes on day one, so a new owner starts with a history. In one vendor-paid survey, 19.4% of owners track in a running digital note. [R]

### 4. Photo-read test bench, then upgrade
- **Moment:** a vomit photo at 2am gets a steadier read.
- **Model:** re-reads owned photos several times. **Code:** scores agreement, and flags where the owner corrected it.
- **Why now:** newer models are cheaper and see larger images. We hold about 60 reads with the original answer beside the owner's edit, never used. [R]
- **Closest:** none found that publishes one.
- **Safety:** an edit is a disagreement, not proof. A model that loses a flag the old one raised fails, whatever its average.
- **Prototype:** 98 photos, five times, two models: under **$50**. Needs the PM's go and a safe place for the key.
- **Eval bar:** no lost red flags; steadier across repeats.
- **Cost:** about **$0.01** a read on Sonnet 5.6, $0.02 on Opus 5.6.

### 5. Pre-visit interview
- **Moment:** three days before a booked visit.
- **Code:** picks five questions from holes in the record. **Model:** orders them and sorts the answers. The owner's words print unchanged.
- **Why now:** the October trial.
- **Closest:** Google's trial agent [E]; Digitail's intake chat, Dutch and Pawtio's prep briefs [R]. None found asks only what the record is missing. [A] (⚠ §V AD3)
- **Safety:** gathers only. It never suggests a test, a drug or a cause.
- **Prototype:** by hand, for the next real visit. Show the vet both reports, unlabelled.
- **Eval bar:** the vet picks the interviewed one and finds nothing wrong in it.
- **Cost:** about **$0.01**.

### 6. A second reader that can only object
- **Moment:** invisible. A soft sentence never reaches the owner.
- **Model:** reads the finished card and answers "too calm?" or "wrong fact?". **Code:** on any objection, falls back to fixed wording.
- **Why now:** a Haiku 5.5 check costs under **$0.001**. The need is proven: in December our live validator accepted "she may just be choosy about it", and a test render of the vomit card showed "usually passes on its own" beside "Call your vet today". [R]
- **Closest:** our own report checker.
- **Safety:** it can remove calm, never add it. **It does not replace the fixed wording already recommended for eating cards.**
- **Prototype:** run it over the December counterexamples and the synthetic pets.
- **Eval bar:** catches every known bad sentence; objects to under 5% of good ones.

### 7. Camera-roll drafts
- **Moment:** opening the app hours after photographing a mess.
- **Model (on the phone):** spots likely photos. **Code:** drafts a log with the photo's own time.
- **Why now:** on-device image models. Of 72 vomits with a dated photo, 16 were logged more than an hour later. [R]
- **Closest:** none found for pets. [R]
- **Safety:** drafts only. Finding no photo says nothing.
- **Prototype:** the spike already written.
- **Eval bar (set in the brief):** at least 80% of logged vomit photos found, at most 2 false drafts a week.
- **Cost:** **$0**.

### 8. Bowl photo to intake draft
- **Moment:** picking up a half-full bowl.
- **Model:** proposes "about half left?". **Code:** maps the owner's tap to the rating. A refusal goes to the health flag as today.
- **Why now:** cheap vision. 5 of 5 synthetic owners reached for a bowl photo on a meal: a reason to test, not proof of demand. [R]
- **Closest:** Petlibro, with a scale.
- **Safety:** a photo shows the bowl, not who ate, so multi-pet homes are asked. Never "she ate well". The camera-roll brief excluded bowls because a full one may be a refusal; here the owner answers, but the PM must rule. [R]
- **Prototype:** 30 bowls, weighed and photographed.
- **Eval bar:** within one step of the scale 9 times in 10, and never "all" when food is left.
- **Cost:** about **$0.01**.

### 9. Sleeping breath count by phone
- **Moment:** a heart patient asleep; the vet asked for a nightly count.
- **Model (on the phone):** counts chest movement. **Code:** compares with the vet's threshold.
- **Why now:** the 27-dog study, plus Apple shipping camera analysis that keeps no video.
- **Closest:** Apple's movement evaluations; small breathing apps whose listings show no accuracy data [S].
- **Safety:** high raises a flag; normal shows only the number. **Cats are unvalidated.**
- **Prototype:** 20 clips of the PM's own cat, counted by hand and by code.
- **Eval bar:** within 2 breaths on 95% of clips; refuses when unsure.
- **Cost:** **$0**. Build the manual counter first.

### 10. Check a treat before giving it
- **Moment:** a neighbour offers a treat mid-trial.
- **Model:** reads the label. **Code:** compares ingredients with the trial's list.
- **Why now:** label reading is live; only the door is missing.
- **Closest:** PetAllergyScanner's free label scan; The Pawcess's demo page asks "Is it safe for Bailey?" and answers go or stop, the wording we should avoid. [R]
- **Safety:** says what it found ("lists chicken"). Never "safe". An unreadable label says so.
- **Prototype:** 40 photographed labels, typed out by hand first. It doubles as our first label accuracy test.
- **Eval bar:** 0 missed listed proteins.
- **Cost:** about **$0.01**.

---

## 8. Five ideas to refuse

1. **A vet chatbot or symptom checker that can say "it's fine".** The evidence in section 5 argues against it, and it breaks our safety rule.
2. **A wellness score or "health age" for pets.** Apple ships one for people. [E] A good number is reassurance with a decimal point.
3. **Pain or mood from a face photo.** 95.5% on a lab's own 3,447 cat images (2023) [S], but four chatbots under-scored cat pain in 2025. [R] A miss reads as "not in pain".
4. **Always-listening cough or vomit alarms, and flare forecasts from one pet.** No peer-reviewed validation of dog cough detection found. A quiet night would read as a clean one.
5. **AI that writes to the record without a tap**, including silent memory. One invented row costs the vet's trust in all of it.

---

## 9. What this means for the PM's four questions

- **Quick wins:** fix the visit summary call; move Signal wording to Haiku 5.5 and re-run its checks; the photo bench; the treat check.
- **Table stakes we lack:** reading a vet document (built, dark). Sentence logging is heading there.
- **Adjacent, no real pet version found:** the gap question, a pre-visit interview built from the record's own holes, breath counting with published accuracy.
- **AI we are not using:** a model as input clerk, and a model as objector. Neither poses as an expert.

**Best kickoff candidates:** 1, 3 and 5. One story: *Culprit asks less and learns more.* None needs an app build to test. [A]

---

## 10. Method note: the AI lane in every future pass

**Read monthly, 30 minutes, changes only**
- Release notes: Apple (point releases, App Review updates), Google Health, Oura, WHOOP, Huckleberry, ChatGPT, Gemini, Claude.
- Anthropic's models, pricing and migration pages. **Check every model name in our code against them.** This pass found a break that way.

**Read each pass, in full**
- Journals: JAVMA, AJVR, Vet Record, JVIM, Frontiers in Veterinary Science. arXiv for wearable, triage and visit-prep studies.
- Law: state attorney general pages, a law-firm AI tracker, FDA's veterinary guidance list.
- Our own store snapshots (`scripts/competitive/`).

**Keep one ledger row per AI idea:** researched, specced, built, live, **used**. Production count beside each.

**Two gates before an idea enters the top ten**
1. **Is it already in our specs, or already shipped by a pet rival in our own evidence files?** Name the file. This lane nearly called two rival features new.
2. **One day on our own data.** Pick the cheapest test that could kill it:

| Kind of idea | Test we already own |
|---|---|
| Reads a photo | Re-read owned photos, several times each |
| Changes a finding | `scripts/engine-replay`, then the synthetic pets in `scripts/engine-scorecard` |
| Writes for the vet | The blind bake-off in `docs/vet-report-v3-discovery/bakeoff/` |
| Asks or drafts | Replay the record: what would it have asked, and was it right? |
| Changes a screen | `/panel`, for misreads, never demand |

Our standing privacy rule limits these inputs to synthetic data or the PM's own. [R]

**Add one gate to "built": a single real model call.** Recorded answers cannot prove the model accepts the request.

**Wires that should trigger an early look**
- Siri actions open to App Store apps.
- An assistant adds a pet or dependant profile.
- Anyone publishes an accuracy study of an owner-facing pet photo app.
- A breathing-rate study includes cats.
- A regulator acts on a pet AI product.

---

## Sources

**Opened this session**

| Source | Source date | Tag |
|---|---|---|
| Huckleberry, voice and text logging: https://huckleberrycare.com/blog/huckleberry-ai-chat | updated 2025-08-14 | [E] |
| Huckleberry, Berry and plans: https://huckleberrycare.com/product/berry | undated | [E] |
| Google Health updates: https://blog.google/products-and-platforms/products/google-health/fitbit-google-health-updates/ | 2026-10-12 | [E] |
| iOS 27.3 Health app: https://9to5mac.com/2026/12/15/ios-27-3-adds-all-new-apple-health-app-details-here/ | 2026-12-15 | [E] |
| Apple Foundation Models: https://developer.apple.com/foundation-models-framework/ | undated | [E] |
| App Review Guidelines: https://developer.apple.com/app-store/review/guidelines/ | undated, live text | [E] |
| Visit-prep randomized study (abstract): https://arxiv.org/abs/2610.41437 | 2026-10-30, preprint | [E] |
| Directional AI advice, hospital experiment (abstract): https://arxiv.org/abs/2607.08706 | 2026-07-09, preprint | [E] |
| LLMs helping the public, 1,298 people: https://arxiv.org/html/2504.18919v1 (later in Nature Medicine, 2026-02-09, [S]: https://pubmed.ncbi.nlm.nih.gov/41663592/) | 2025-04, preprint | [E] |
| WearableQA (abstract): https://arxiv.org/abs/2609.05405 | 2026-09-04, preprint | [E] |
| Sleeping dogs' breathing rate (abstract): https://re.public.polimi.it/handle/11311/1301305 | 2025 | [E] |
| Samsung and Lifet: https://www.digit.in/news/general/this-new-samsung-ai-feature-can-spot-signs-of-illness-in-your-dog-or-cat.html | 2026-06-17 | [E] |
| Colorado HB 26-1263: https://leg.colorado.gov/bills/hb26-1263 | signed 2026-05-29 | [E] |
| California AB 1979 analysis: https://www.ebglaw.com/health-law-advisor/countdown-to-january-1-2027-californias-ab-1979-reemphasizes-the-line-between-clinical-ai-and-the-clinician | Dec 2026 | [E] |
| Claude models, prices and migration notes: bundled `claude-api` reference | cached 2026-12-10 | [E], local copy |

**Search snippet only**

| Source | Source date | Tag |
|---|---|---|
| WHOOP features: https://www.businesswire.com/news/home/20260508464188/en | 2026-05-08 | [S] |
| Siri AI third-party preview: https://gadgets.beebom.com/news/ios-27-3-developer-beta-siri-ai-third-party-app-support | undated | [S] |
| Petlibro feeder: https://techcrunch.com/2026/10/06/petlibros-new-ai-powered-feeder-is-a-game-changer-for-multi-cat-homes/ | 2026-10-06 | [S] |
| Dog gait model, AJVR: https://www.cliniciansbrief.com/article/gait-analysis-dogs-learning-module | 2026 | [S] |
| Collar itch tracking: https://www.frontiersin.org/journals/veterinary-science/articles/10.3389/fvets.2023.1123266/full | 2023 | [S] |
| Vet X-ray AI, six platforms (secondary summary of JAVMA): https://allscience.substack.com/p/five-minute-paper-validating-radiology | paper online 2026-03-20 | [S] |
| Image against voice logging trial: https://mhealth.jmir.org/2025/1/e60070 | 2025 | [S] |
| Cat face model: https://www.nature.com/articles/s41598-023-49031-2 | 2023-12 | [S] |
| Breathing apps: App Store listings id6790314840, id6761283968 | undated | [S] |

**From our own repo (not reopened at the original source)**

| Fact | File |
|---|---|
| Accepted soft sentences; note beside "Call your vet today" | `docs/culprit-competitive-landscape-2026-12.md` |
| Visit summary never run live | `docs/sessions/2026-12-08-visit-summary-pr04.md` |
| About 60 reads with owner edits; re-read tool | `docs/research/2026-09-engines-step-change.md` (A4) |
| Photo timing; spike bar; bowl photos left out | `docs/research/2026-12-camera-roll-drafting.md` |
| Pawsitive's sentence logging; voice in pet-tracker reviews | `docs/research/2026-12-siri-voice-logging.md` |
| Sentence logging as a non-goal | `docs/nyx-event-taxonomy-requirements.md` |
| 5 of 5 synthetic owners reached for a bowl photo | `docs/links-panel-2-2026-12.md` (P5-F2) |
| Memory products write silently; no memory table yet | `docs/pet-memory-discovery-2026-11.md` |
| Synthetic or PM-owned evaluation inputs only | `docs/engines-v3-critique-2026-09.md` (PMD-12) |
| Dog triage study: https://bvajournals.onlinelibrary.wiley.com/doi/abs/10.1002/vetr.6126 | December 2025, via our briefs |
| Cat fracture study: https://pubmed.ncbi.nlm.nih.gov/42600647/ | 2026-08-14, via our briefs |
| Owner reassurance figure (83%), 26 document-reading listings, digital-note survey, The Pawcess | December pass and `docs/research/2026-12-competitive-evidence.md` |
| Digitail, Dutch, Oura Advisor's questions, Petivity | `docs/research/2026-11-pet-memory-functionality.md` |
| AB 489 | `docs/research/2026-10-vet-report-ai-written-report.md` |

**Could not open:** WHOOP, Huckleberry's help centre, the California bill text, several journals. **One claim dropped:** snippets said an Oura page covers Advisor memory and photo meals; the page itself mentions neither.

## §V Verification pass, 2026-12-23

A skeptic was given each claim and its link, without the argument for it, and tried to break it. The two claims below keep their original wording above and carry a ⚠.

| ID | What was too broad | What is true |
|---|---|---|
| AI3 | The 73.8% against 57.0%, read as coming from all 866 conversations | They come from the 460 conversations that had a survey answer, only 79 of them in the plain chatbot group. The study is randomized, and is a preprint by the team that built the tool |
| AD3 | "None found asks only what the record is missing" | None found works from the **owner's own home log**. Digitail's clinic intake comes close: it shapes its questions by the pet's history at that clinic |
