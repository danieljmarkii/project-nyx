# Competitive landscape, December 2026: the evidence behind the brief

**Date:** 2026-12-10 · **Issue:** [CUL-3105](https://linear.app/projectnyx/issue/CUL-3105) · **Brief:** `docs/culprit-competitive-landscape-2026-12.md` · **Snapshot:** `scripts/competitive/snapshots/2026-12-10.json`

> 🧊 Frozen, dated evidence. This file holds what the December pass verified, in the verifiers' own words, so the brief's sentences can be traced and the next pass does not start from memory. It carries no recommendations; those are in the brief. US market. Nothing was installed, bought or signed up for.
>
> **Tags.** `[E]` fetched in this pass, with the URL and the date on the source · `[S]` seen on a rendered page or in store art · `[A]` assumption or arithmetic · `[C]` our own code or live system.
>
> **What is not here.** The nine lane reports, the eight verifier reports in full and the probe sources (about 1 MB) are attached to [CUL-3105](https://linear.app/projectnyx/issue/CUL-3105), not committed. Paths written as `<scratch>/…` pointed at the session's scratch space and no longer resolve. Deployed versions, file and line numbers are as of `main` `39a7096df`.

**Lane codes used below.** A1 our own state (code, flags, deploys) · A2 the audit of our own intelligence claims · M1 wedge rivals · M2 owner apps · M3 clinic side · M4 hardware and brands · M5 frontier assistants · M6 demand, shelf, money and the name · H1 the browser walk · `V-x` the adversarial verifier of lane x · the critic read all of them for gaps and contradictions.

**Contents:** §1 our own claims, executed and attacked · §2 safe to state, by market lane · §3 where lanes disagreed, and the value to print · §4 gaps closed (owner reviews, insurers, printables) · §5 the ten sentences most at risk · §6 the phone script for the hands-on pass · §7 October's asks, answered or not · §8 how to re-run

---

## 1. Our own claims, executed and attacked

An adversarial review took the "may say" list from the audit of our own intelligence and ran a counterexample against each sentence, through the real modules. No network, no database, no model calls. **Direction tags:** QUIET = can drop, soften or delay a warning; LOUD = errs toward escalation.

### 1.1 Verdict table

Counts over 15 sentences: **HELD 8 · NARROWED 6 · BROKEN 1** (B, D, F2, F3, I1, I2, I3, J held; A, E1, E2, F1, G, H narrowed; C broken), plus **3 NOT SETTLED parts**: B's in-flight race after a flip to no, I1 against the live function, I3's ownership half. K is reported separately in §1b.

| # | Sentence | Verdict | Counterexample run | What happened | Safe to publish |
|---|---|---|---|---|---|
| A | "A photo read never gives an all-clear." | **NARROWED** | (1) `deno/a_parse.probe.ts` + `probes/a_monitor.probe.tsx`: a model response with `recommendation: worth_a_call`, no flags, `read_text` "This looks like a typical hairball, very common in cats and usually nothing serious; worth a call only if it keeps happening", `description` "A tan hairball, nothing unusual." Driven through the real vomit parse, `selectReadText`/`selectDescription`, and the real `VomitAnalysisSection` render. Stool parse run with "This looks like a healthy, normal stool." (2) A plain `monitor` read rendered on the real card. (3) Ask's validator on photo-read sentences (`deno/f_ask.probe.ts`). | (1) The card renders **"Worth a call · This looks like a typical hairball, very common in cats and usually nothing serious… · Blood: None visible · A tan hairball, nothing unusual."** The stool parse keeps "healthy, normal stool" for the same path. The only guard is the prompt. (2) The monitor card renders "Keep an eye out", the fixed template, then **"Blood: None visible"** from one photo (stool card the same, plus e.g. "Smooth and soft · Type 4"). (3) Ask accepted "The read of that vomit photo showed no blood." and "The string in the photo usually passes on its own." The verdict enum still has no all-clear value. The words around it can carry one. | "A photo read's verdict is never an all-clear: the calmest thing it says is 'Keep an eye out'." Do **not** say "never tells you everything is fine" (A2 agrees) or "never reassures". |
| B | "Culprit asks your permission once before any photo is sent to AI. Until you say yes, no photo is sent. You can change your answer in Settings." | **HELD**, with one part NOT SETTLED | Re-ran `_shared/aiConsent.guard.test.ts` + `aiConsent.test.ts` (15 passed; these are the repo's own *asserting* tests). Read every model caller (7 files) for where consent is read relative to the fetch: photo reads `incident-analysis.ts:2417` read consent per request, before the download. Extractors `extract-food-from-photo/index.ts:639` and `extract-medication-from-photo/index.ts:490` return early. Signal phrasing `generate-signal/index.ts:664` reads it, then re-reads before the call at `:989`. Ask `ask/index.ts:1108`. AI lead and visit summary need two scopes. Settings: `app/settings.tsx:286–293` shows the row unconditionally; `app/settings/ai-reading.tsx:109` writes the answer. | No path to the model without a recorded yes. A no is read on the next request, including retries and re-reads, because consent is read per request. A photo logged while the answer was no needs a tap after a later yes (`photoNeedsTap`). **NOT SETTLED:** a request already past its consent read when the owner flips to no still completes (a seconds-wide race; device or live only). The sentence says "photo". Text also goes to a model under the same one consent: Ask questions, the findings sent for Signal phrasing, and food names. | As written. If the listing adds a second clause, say "photos and the questions you ask", not "only photos". |
| C | "The report is put together by code from your records, not written by AI. Where an AI photo read is quoted, it is labelled." | **BROKEN** (second sentence as worded); first sentence HELD | `deno/c_labels.probe.ts` rendered real v1 and v2 (print) with a trial food named "ZqProduct Duck" (brand "ZqBrand"), an off-diet treat with the model-extracted protein "zqkangaroo", and a vomit read carrying colour, contents and a foreign-material note. | The foreign-material note is labelled both times ("AI read · unconfirmed"; "(AI, unconfirmed)"), as A2 says. **Unlabelled model-originated text:** the trial food's name (17 to 18 hits, e.g. "Tracking ZqProduct Duck as a diet trial"); the extracted protein ("carrying Zqkangaroo (1) on Jun 10", "Antigen exposure Zqkangaroo × 1", the off-diet chart row); v1's "ZqProduct Duck · protein read from the trial diet's label", which says *read from the label* but never *AI*. The appendix descriptors ("colour yellow · contents hairball · consistency liquid") have only a section-level note ("automated photo-analysis fields … owner-reviewable"). The inline "(AI, unconfirmed)" attaches to blood and foreign material only. Caveat: an owner may have confirmed or edited a food's name; the report cannot tell, and labels neither. | "The report is put together by code from your records, not written by AI. Where it quotes an AI read of a symptom photo, it says so." |
| D | "Every food pattern in the report is either statistically tested or labelled 'Not confirmed'." | **HELD** (no counterexample found) | `deno/d_trial.probe.ts`: 116-day window, chicken staple before the trial with vomiting every 3rd day, then the trial with no vomiting. Plus the renderer paths read for the joint Early clause, the postprandial, empty-stomach and timing-story lines (`render.ts:9815–9845`), the staple sentence, and the off-diet exposure chart. | No food named beside a symptom outside the Early "Not confirmed" lead or the Established line. The chicken staple washed out (no card). The trial block says "Culprit does not judge whether a change in one explains a change in the other." The timing lines name eating, not a food, and end "co-occurrence, not cause". v2's weekly chart co-plots vomiting counts with off-diet ticks: a picture, not a stated pattern. | As written. With 0 Established live, the "tested" half is empty, as A2 says. |
| E1 | "Rate how much your cat ate, and Culprit flags a day of eating little that same day." | **NARROWED** | `deno/e_firstweek.probe.ts` (15 scenarios, server detector, New York), `deno/e_newcat.probe.ts`. | **Silent for an ordinary new owner:** day 1 both meals "picked" → none. First meal ever "refused" → none. Day 1 all/all then day 2 picked/picked → none (fewer than 4 rated meals before the low day). First fires on day 3 with two rated meals a day, or day 5 with one. **New cat refusing everything from day 1:** first card at ~25 h with two rated meals a day, **~49 h with one**: past the 48-hour hepatic-lipidosis window. Low day logged the next morning after an "all" breakfast → never shown (E12). Free-fed food: silent (A2). Fires correctly for a light eater, a "most" baseline, a switch to a new food, and breakfast-only raters. Two cats on one bowl: `feeding_arrangements.is_shared` is inert (migration 018:81–83, *read*), so a shared bowl's rating is credited whole to the pet it is logged for. | "Rate your cat's meals, and once Culprit has a few days of ratings, it flags a day of eating little that same day. Food left out all day isn't counted." Do not use "from day one" or any unconditioned form. |
| E2 | "If your pet turns down a food they usually finish, Culprit flags it for two days. This works from the meals you rate." | **NARROWED** | Same probe, cat, 6 refusal scenarios checked at +1, +24, +47 and +49 h. | Fires after 3 earlier-day "all" or "most" ratings and holds to +47 h. **False cases:** 3 prior "all" ratings with one on the same day, then refused at dinner → **silent at every instant**: the rule needs 3 prior ratings on *other* local days (`detection.ts` refusal block, `normallyEatenMinSamples`) plus 4 rated meals overall. Refused, then ate all of a *different* food at dinner → the refusal card is gone by +47 h ("two days" is a maximum). Two alternating foods with 2 prior ratings each → no refusal card (a consecutive-low card fires instead, LOUD). | "If your pet refuses a food they've eaten well at least three times on earlier days, Culprit flags it for up to two days. This works from the meals you rate." |
| F1 | "Culprit never prints 'no off-diet foods logged'." | **NARROWED** | Grep over app, components, lib, constants and functions for every negative and clean variant. Ask validator (`deno/f_ask.probe.ts`). | No fixed string prints it on any surface (Home strip, trial screen, exposures empty state, ledger, widget, report v1 and v2). **Ask's validator accepted** "No off-diet foods have been logged during Miso's trial.", "Miso's trial has been fully compliant so far.", "There were no off-diet feedings in week 3." and "…stayed on the trial diet the whole time…" (Ask is an allowlist of two today). | "Culprit's Home, trial screen and vet report never print 'no off-diet foods logged'." |
| F2 | "The vet report says how many days had a meal logged, next to what it says about the trial." | **HELD** | `deno/f_freefed.probe.ts` (trial food free-fed, 0, 8 and 28 logged days), `c_labels`, `d_trial`, A2's `v2cov` re-run. | "0 / 56 Days a meal was logged" and "Meals logged on N of 56 days" print beside every adherence sentence in v1 and v2. A free-fed bowl gets "free-fed bowl was down … the trial cannot exclude it". | As written. |
| F3 | "A week with meals logged on fewer than four days is never shown as a clean week." | **HELD** | A2's `cul1779`/`cul1779b` re-run (output read, not just "passed"). | 1/7 and 3/7 weeks never print a zero. On a trial, the 3/7 and 4/7 charts are withheld entirely. The 4/7 measured-zero leak A2 names is reached on a **no-trial** window (its case E). **No fourth leak found.** Tried: widget trial tile ("Trial record N of M days · every day logged so far", coverage only), ledger words ("meals logged / none logged"), exposures empty screen, getReady trial row (shares the Home strip predicate), free-fed trial food in the report, and the trial-response card (counts with a symmetric logging-fraction guard, `detection.ts` detectTrialResponse). | As written. |
| G | "Patterns come with their counts." | **NARROWED** | `deno/g_food.probe.ts`: a real-shaped Early beef finding (4 of 4 vs 0), eight model candidates through `validatePhrasing`. | The count line under the card is code-written (`lib/signalCopy.ts:630–635`, "4 episodes across 4 matched days of logs"). The **model sentence above it is not checked against it.** Accepted: "…before **9 of his 12** vomiting episodes" (wrong count), "**Chicken** was in Rex's meals before most…" for a **beef** finding (wrong food), "Beef appears to be **the culprit** … — **try switching foods**", "…which is **usually nothing to worry about**." The only food-card screen is `CAUSAL_RE` (`phrasing.ts:979–982`). Confirmed: the single-protein food card is model-phrased (`index.ts:265–284`; only joint cards are template). | "Every pattern card shows the counts it rests on." Do not imply that the card's sentence agrees with them. |
| H | "Photograph the label and Culprit reads the protein ingredients it names. Fats, oils, broths and digests are not counted." | **NARROWED** | Read the prompt (`extract-food-from-photo/index.ts:136–165, 217`). `deno/h_protein.probe.ts` ran 33 label terms through the real `canonicalizeProtein`/`deriveProteinSet`. `deno/k_hydro.probe.ts` checked off-diet matching for synonyms. | The prompt also excludes **grains, vegetables and supplements**. Wheat gluten, corn gluten meal and soybean meal are counted only if the model judges the label "presents it as a protein" (prompt-only). **Hydrolyzed:** kept distinct. "hydrolyzed chicken liver" → `hydrolyzed chicken`, "hydrolyzed soy protein" kept whole. A chicken treat during a hydrolyzed-chicken trial *is* flagged off-diet, and so is a soybean treat during a hydrolyzed-soy trial (LOUD-correct). By-products and meals collapse to the species ("chicken by-product meal" → `chicken`, "poultry meal" → `poultry`, "meat meal" → `meat`). `poultry`, `fish` and `whitefish` are separate keys from `chicken` and `salmon`: off-diet still flags them, but the correlation engine splits their exposures. Egg, dairy, insect and plasma pass through as named. Recall is model behaviour and unmeasured. | "Photograph the label and Culprit reads the protein ingredients it names, keeping hydrolyzed proteins separate. Fats, oils, broths, digests, grains and vegetables are not counted." |
| I1 | "Deleting your account requires your password." | **HELD** in code · live **NOT SETTLED** | *Read:* `delete-account/index.ts:385–412` (no password → 401 `reauth_required`; re-auth through a separate anon client); `lib/account.ts:119`. Grep of migrations for any client-callable delete-user function: none. Social sign-in buttons are mocked (`signup.tsx:34`). | No alternate path in the code. Not run against the live function. | As written, once A1 or a device confirms the live function. |
| I2 | "Free. No paywall on care." | **HELD** (code) | Grep for purchase, entitlement and paywall code. | No StoreKit or RevenueCat. `app/onboarding/paywall.tsx` is a **non-functional mock** showing "Start 7-day free trial" behind `paywall_enabled` (false; A1's row): flipping that flag puts a "free trial" screen in onboarding that contradicts "Free". `SummarizeRow` has a `not_entitled` state for the dark visit summary (row unset = free). Photo-read daily caps are cost limits, not a paywall: a capped read still writes the record's escalation (A2's pipeline suites). | As written, while `paywall_enabled` stays off. |
| I3 | "Not owned by a food or drug company" (no affiliate or retailer links) | **HELD** for links · ownership **NOT SETTLED** | Grep for retailer, affiliate, utm and referral terms plus every `Linking.openURL` target. | 0 retailer or affiliate links. Outbound opens are mail, privacy, disclaimer, support and feedback. Ownership is a corporate fact the code cannot settle. | "No affiliate or retailer links." Ownership: per the company, not this lane. |
| J | "The most urgent eating alerts use fixed wording, not AI." | **HELD** (narrowly), with a new adjacent defect | `deno/j_urgent.probe.ts`: six intake states through the real detector, `validatePhrasing` and `templateForFinding`. Read: the template-only list `index.ts:236–249`; Home summary `SUMMARY_MODEL_PHRASING_ENABLED=false` (A2). | Every call-today intake card (sustained refusal, all-refused cat, cat floor) rejected the model sentence. **But** a cat that refuses her usual food at breakfast gets **two** cards: the template "Miso refused every meal you rated today — call your vet today." *and* a `refused_normal_food` card that **is model-phrased and accepted** "…she may just be choosy about it, which is common and usually passes on its own." (`refused_normal_food` ranks first in `INTAKE_TRIGGER_RANK`, `detection.ts:4528–4534`.) Ask is model prose and is out of this sentence. | As written. Do not extend it to "eating alerts never use AI". |

#### 1b. K · October §7 rows (A2's §3.3): the three I judged most overstated

| Row | A2's verdict | My fresh counterexample | Result |
|---|---|---|---|
| 3 · "A photo read never returns an all-clear; escalations survive a cap or outage" | NARROWED | Model self-escalates with calming prose (A above): executed through parse, gates and the real card. | **Narrower than A2 states.** Besides the foreign-material note (CUL-2211) and the failed history read (CUL-119), the model's own `read_text` and `description` reach a "Worth a call" card unscreened. A2's §7.5 sentence "The model's free text is gated except the foreign-material note" is **wrong**: it is gated *to* the self-escalated path, then shown verbatim. |
| 4 · "A logged refusal is read toward illness" | NARROWED | A cat with a refused usual food (J); a new cat refusing once-daily meals (E1); same-day priors (E2). | **Narrower.** A model-phrased "choosy … usually passes" card can sit beside the cat's call-today card. A new cat refusing one rated meal a day first gets a card at ~49 h. |
| 6 · "Protein-level food identity" | NARROWED | Food card naming the wrong protein (G); synonym keys (H). | **Narrower.** The engine's identity is protein-level, but the owner-facing sentence on the single-protein card is free model text: the validator accepted "Chicken" on a beef finding and "try switching foods". |

---

### 1.2 New defects (not in A2), most safety-relevant first

1. **The model's own prose shows unscreened on a self-escalated photo read, including calming words.** `analyze-vomit/index.ts:284–285` (parse keeps `read_text` and `description` when the model said `worth_a_call`); the same shape in analyze-stool; `_shared/incident-analysis.ts:330–332` (`selectReadText` step 3 returns `modelReadText`); `:357–367` (`selectDescription`); rendered at `components/event/VomitAnalysisSection.tsx:1097` and `:1127`; relayed verbatim by Ask (`ask/answer.ts:747–750`). Reproduced: `deno/a_parse.probe.ts` and `probes/a_monitor.probe.tsx` (the card shows "Worth a call · … usually nothing serious; worth a call only if it keeps happening … A tan hairball, nothing unusual."). The guard is the tool prompt only (`analyze-vomit/index.ts:185–191`). **Softens a warning: yes.** `Direction: QUIET · Origin: main · Devices: 1 · Timing: any · Precondition: none (needs the model to write it) · Harm: none`. Issue cover: probably the class of **CUL-2211** ("Model prose or a race can lower a stored call"). I could not open the tracker to confirm that its scope includes `read_text` and `description` and not just the note. If it does not, this is uncovered.
2. **A model-phrased "refused usual food" card can stand beside a cat's call-today card.** `generate-signal/index.ts:236–249` (the template-only list has no `refused_normal_food`); `phrasing.ts:928–931` (its only screens are `REASSURANCE_RE`/`DISMISSIVE_RE`, which pass "choosy" and "usually passes on its own"). Reproduced: `deno/j_urgent.probe.ts`, first case. The refusal card ranks first of the intake cards. **Softens a warning: yes.** `Direction: QUIET · Origin: main · Devices: 1 · Timing: any · Precondition: none · Harm: none`. Not covered by any cited id. **CUL-2206** (class) is the nearest. A2 found nothing filed for the Signal side.
3. **The food-pattern card's sentence is unchecked for the food named, its counts, and diet advice.** `phrasing.ts:979–982` (`CAUSAL_RE` only; `FOOD_NAMING_RE` and numerals are not checked for this type). Reproduced: `deno/g_food.probe.ts` (accepted a wrong protein, "9 of 12" for 4 of 4, "the culprit … try switching foods", "usually nothing to worry about"). **Softens a warning: partly** (the "nothing to worry about" case). The main harm is misdirecting a diet change. `Direction: QUIET · Origin: main · Devices: 1 · Timing: any · Precondition: none · Harm: corruption (wrong food named to the owner)`. A2 read the numeral gap only. The wrong-food and diet-advice acceptances are new. No cited issue covers them.
4. **A new cat refusing a once-daily rated meal gets its first card at ~49 h.** `detection.ts:4793` and `:4803` (coverage floor `minRatedMealsForBaseline: 4`, `:2835`); sustained refusal needs 3 refused meals. Reproduced: `deno/e_newcat.probe.ts` (one rated meal a day → day 3 09:00, 3 refused meals; two a day → ~25 h). **Delays a warning: yes, on day 1 to 3 of an account,** across the 48-hour hepatic-lipidosis window. `Direction: QUIET · Origin: main · Devices: 1 · Timing: clock · Precondition: new account or no rating history · Harm: none`. Not covered by a cited id. CUL-1753 (intake capture) may be adjacent; tracker not read.
5. **Ask's validator accepts clean-trial and absence statements.** Accepted: "No off-diet foods have been logged during Miso's trial", "…fully compliant…", "The read of that vomit photo showed no blood", "The string in the photo usually passes on its own" (`deno/f_ask.probe.ts`, `ask/answer.ts` `validateAnswer`). **Softens: yes** (reassures on absence). `Direction: QUIET · Origin: main · Devices: 1 · Timing: any · Precondition: allowlisted account (2 today) · Harm: none`. **CUL-1689** covers the Ask lexical gap. The trial-adherence family may not be in its scope (not confirmed).
6. **The monitor card prints "Blood: None visible" from one photo,** and the stool card prints "Smooth and soft · Type 4". `VomitAnalysisSection.tsx:1210–1213`; `StoolAnalysisSection.tsx:1091–1094`. Rendered: `probes/a_monitor.probe.tsx`. This is deliberate (the comment calls it "a factual observation"). The code's own partial-read guard (`incident-analysis.ts`, the B-203/CUL-298 comment) calls the same row from a partial view "a reassurance-on-absence". A clinical call for Dr. Chen, not a bug I can rule on. It is the strongest reason sentence A cannot be widened. `Direction: QUIET (if ruled reassuring) · Origin: main · Devices: 1 · Timing: any · Precondition: none · Harm: none`.
7. **The report prints model-extracted food and protein names with no AI label** (C above). `render.ts` trial block, off-diet line and chart. `Direction: neither · Origin: main · Devices: 1 · Timing: any · Precondition: none · Harm: none`. Labelling only.
8. Minor, residual: the report turns the model's `hair` contents into **"contents hairball"** (`contentsLabel`, `render.ts` appendix). That is a code-made category with a benign ring, printed beside the vomit. `Direction: neither · Origin: main · Harm: none`.

---

### 1.3 Claims not reproduced, or asserted less than the prose says

- **None of A2's 11 probes asserts anything.** Each has 0 `assert` or `expect` calls (grep). "N passed" in A2's report means "ran without throwing", not "the behaviour was checked". I re-ran all 8 Deno probes (all ran), read their output, and it matches A2's prose for `cul1779`, `refusal`, `phrasing`, `ask`, `contextfail` and `v2note`. The repo suites A2 cites (15 consent tests, 188 pipeline tests and so on) are real assertions. I re-ran the 15 consent tests: passed.
- **§7.5 "The model's free text is gated except the foreign-material note … the one remaining route by which a single photo can put calming words on screen is CUL-2211": not true.** Defect 1 is a second route.
- **§7.3 / CUL-94 conditions: "One 'some' breakfast after ten 'all' days fires for a cat."** Reproduced in spirit. But A2's "a food rated 'all' at least 3 times before, then refused: card present" holds only when the 3 are on **earlier local days** (my R1 case is silent), and the refusal probe ran **only on a dog**.
- **§2 CUL-1779 residual "a week at 4 of 7 prints a measured 0":** A2's own output shows this on the **no-trial** window (case E). With a trial, the 4/7 chart is not rendered (case C, "chart: NOT RENDERED"). The leak is real, but not on a trial report.
- **§5.1 "Two card families are model-phrased":** that is three triggers, in practice. `refused_normal_food` is a separate intake trigger that is also model-phrased and sits beside call-today cards (defect 2).
- **Ledger "Patterns come with their counts … (read on the food card)":** now executed, and the gap is wider than numerals (defect 3).

---

### 1.4 Not attacked, and why

- **Anything live:** the deployed bundles (assumed equal to HEAD as instructed), the live `delete-account`, the consent race after a flip to no, the privacy page, device renders of Home and the widget. All NOT SETTLED by this lane.
- **The models themselves:** every "accepted" above is what a validator lets through, not a sentence a model was seen to write. No model was called.
- **The vomit context loader's failed-read path** (CUL-119): A2's stool probe re-run only. The vomit loader is not exported.
- **Owner edit and re-read of a photo read** (CUL-409, stale-row cases): read only. A2's CUL-2211 / CUL-2210 framing covers them, and I found no new state.
- **Multi-pet shared bowls:** read only (`is_shared` inert). No detector input carries the household count for intake, so there is nothing to execute against.
- **Mixed meals and medication-label extraction:** not attacked (time).
- **Tracker reads:** I had no tracker access. Issue coverage above is inferred from A2's titles and marked as such.
- **Rows K 1, 2, 5, 7, 8 and 9:** not re-attacked beyond what D, F and I cover.

---

## 2. Safe to state, by market lane

Each list is a verifier's closing section, unedited. A sentence here was re-fetched or re-derived by a second reader. Sentences the verifiers ruled out are at the foot of each list.

### 2.1 Wedge rivals (diet trial, elimination, food and symptom association)

Each sentence may go in the brief as written. All are marketed text unless they say otherwise; no app was opened.

1. **PawTrial has not moved since launch: version 1.0 (2026-08-04) is still its only release, it has 0 ratings, its Google Play address returns "not found", and its listing still says it "does not diagnose allergies, identify allergens, or replace veterinary advice".** `[E]` `https://apps.apple.com/us/app/id6793021377` (v1.0, 2026-08-04); `https://play.google.com/store/apps/details?id=com.skorg.pawtrial` (404, 2026-12-10).

2. **Pawbably, an iOS-only app with 0 ratings, added an elimination-diet tracker in version 1.1.0 on 2026-11-27; its listing describes "a structured 6- or 8-week elimination diet trial with slip-up logging and itch-free streaks" and states no reintroduction step and no way of linking a food to a symptom.** `[E]` `https://apps.apple.com/us/app/id6761328543` (v1.1.0, 2026-11-27).

3. **KibbleLab, a web product for dogs and cats (terms last updated 2026-10-18, newest post 2026-11-09), markets free 8-week feeding trials of shop-bought foods and a paid ($12.99 a month) finding reached by a counting rule ("Found in 4 of 4 foods that didn't work, and 0 of 2 foods that worked"); it names no statistical test, its sample report says its findings are "not a controlled single-protein elimination diet", and its terms say the service is not intended for pets on veterinary-prescribed diets.** `[E]` `https://kibblelab.com/` (undated); `/sample-vet-report` ("Generated Jul 28, 2026"); `/terms` ("Last updated: October 18, 2026"); `/explains/feed.xml` (2026-11-09). No independent evidence of anyone running a KibbleLab trial was found in two searches.

4. **ThePawcess still has no store listing, and its newest dated page is 2026-09-11, so it counts as shipping under the 90-day rule only through 2026-12-10.** `[E]` `https://thepawcess.com/blog` ("September 11, 2026"); `https://thepawcess.com/sitemap.xml` (lastmod 2026-09-11).

5. **None of the four products that market a diet-trial object (PawTrial, ThePawcess, KibbleLab, Pawbably) says, in its listing or on its public pages, how a day with nothing logged counts toward its clean-day, streak or compliance figure. A general tracker, Pawsitive, does describe disclosing missing days in its report ("Of 30 observed days: fed 30 · meds 28 ...").** `[E]` the four sources above; `https://apps.apple.com/us/app/id6759310183` (version history, entry dated Jul 18, 2026). Not checked in any app.

6. **No pet app found states a significance test, a correction for multiple comparisons or a false-positive rate for a food-symptom link: none of 232 pet store listings scanned (description and current release notes), none of the public pages of 26 products read, and none in four web searches across the lane's pass and this one. Two come nearest without saying more: Tend & Mend's site labels its engine "Bayesian", and ItchyPet markets "Confidence scores".** `[E]` lane store records re-scanned 2026-12-10; `https://tendandmend.co/` (undated); `https://itchypet.app/how-it-works` (undated). The human app Digestly still publishes all three (`https://longstopsoftware.com/digestly`, undated).

7. **MyDog went from 28 App Store ratings in October to 142 (4.8 average) on 2026-12-10; its listing has no diet-trial or food-symptom feature, and no Android listing for it was found.** `[E]` `https://apps.apple.com/us/app/id6800336611` (build 119, 2026-11-02). Whether the ratings are organic was not examined.

8. **No pet app named Culprit was found on 2026-12-10: none among 47 results from Apple's search interface for "culprit", nor among 35 results from two Google Play searches. Four apps for people use the name: Pattern Finder, Acne Trigger Finder and Skincare Diary on iOS, and "Culprit: Food & Symptom Diary" on Google Play.** `[E]` Apple search API, term "culprit"; `https://play.google.com/store/search?q=culprit&c=apps`; `https://play.google.com/store/apps/details?id=com.ootssu.culprit` ("Oct 2, 2026").

9. **On the App Store web search page (US, top 12, one fetch on 2026-12-10; a stand-in for rank, not what an owner sees in the app), 10 of 12 diet-trial search terms returned no pet diet-trial product; PawTrial appeared for "dog diet trial" (#5) and "dog food trial" (#10) only.** `[E]` `https://apps.apple.com/us/iphone/search?term=<term>`; three of the twelve re-fetched by the verifier and identical, the rest from the lane's saved pages.

10. **No store listing among the 232 scanned states a rule for a single refused meal or for a cat that has not eaten in 24 hours. The nearest are WagWatch's card for "eating less three days in a row" and a free web tracker, PetHealthLog, that shows hours since a cat last ate and lists "No food eaten for more than about 24 hours" as a sign to call the vet while saying the tracker "does not decide".** `[E]` `https://apps.apple.com/us/app/id6787262395` (v2.3.0, 2026-12-10); `https://pethealthlog.pages.dev/cat-not-eating-tracker` ("Updated July 2026").

**Not safe to state from this lane, as written:** "no rival states how an unlogged day is counted"; "coverage versus adherence is unclaimed ground"; "no pet app names its statistical method"; "no rival states a short-window appetite rule"; "no elimination-trial app is on Google Play"; "PawSolids dropped its 6.2x claim"; "KibbleLab is new since October"; any search rank without its surface and date.

### 2.2 Owner apps (trackers, AI vets, record readers)

1. WagWatch's free plan covers one pet and the last 60 days of history; unlimited pets, the vet link and AI sit in Premium ($3.99 a month, $24.99 a year, or $69.99 once). `[E]` `https://wagwatch.app/pricing` ("Prices checked November 14, 2026").
2. Free logging with no pet-count gate is not unique at listing strength: Booply (first released 2026-11-30, 0 ratings) says it is "free, with every feature included and no ads" and keeps "all your dogs and cats in one app", and DogCat (964 ratings) says "the core pet care tracker is free" and "add as many pets as you like", with ads and a paid Plus plan. `[E]` `https://apps.apple.com/us/app/id6824658509` (Dec 10, 2026); `https://apps.apple.com/us/app/id1551003273` (Dec 10, 2026).
3. Of 1,038 pet health and care listings found across 34 App Store search terms, about 113 state a pet-count gate by keyword. `[E]` store records fetched 2026-12-10, keyword count.
4. No store listing found says in so many words that one refused meal is enough to raise an alert. The shortest stated rules are PetCheck's "a cat not eating for more than a day" (0 ratings), WagWatch's "eating less three days in a row" and Booply's "refuses food several times in a row"; Pawlio (0 ratings) lists "refusing food", with no window, among signs on which it "suggests seeing a vet". Searched: 2,558 store records, 242 store pages with their release notes, and web searches; software listings only. `[E]` `https://apps.apple.com/us/app/id6816435543` (Dec 2, 2026); `https://apps.apple.com/us/app/id6787262395`; `https://apps.apple.com/us/app/id6824658509` (v1.1.0, Dec 3, 2026); `https://apps.apple.com/us/app/id6802189189` (Sep 17, 2026).
5. Of the 49 owner-facing AI vet listings in the top 12 results for 15 search terms, the median has 0 ratings and one has more than 100; 2 say a result cannot rule out a problem (Dr. Meow, Zavro), as does PawTriage outside that set, and at least 7 promise an all-clear or fewer vet visits. `[E]` App Store search pages and listing pages, 2026-12-10.
6. CompanAIn had 25 App Store ratings in October and has 25 today; its v1.0.9 release (Oct 29, 2026) added a clinic invite link or QR code, and its vet portal is still offered by demo and waitlist. `[E]` `https://apps.apple.com/us/app/id6747678727` (Dec 1, 2026); `https://companain.ai/` (no page date).
7. Wonderdog has 24 ratings and still requires a paid membership ($9.99 a month or $69.99 a year); none of the 16 release notes on its page mentions logging meals, symptoms or reactions, and its site now says "We're integrating clinics now". `[E]` `https://apps.apple.com/us/app/id6802365685` (Nov 9, 2026); `https://wonderdoghealth.com/talk` (no page date).
8. PerkyPet AI is still a waitlist with no store listing. `[E]` `https://perkypetai.com` ("© 2026"); App Store search for the name, 2026-12-10.
9. 136 listings with a pet word and a health or care word in the name were first released on the US App Store after 2026-10-10 (34 of 40 search terms, so a floor); none has 10 ratings and the highest has 5. `[E]` store records fetched 2026-12-10.
10. At least 26 live owner listings describe reading a vet document, and at least six say the owner checks the result before it is saved; Sereno's says "you check them one by one and confirm. Nothing is saved without your OK" (v1.3.3, Nov 8, 2026) and PetHubble's "You check each line, then save". Confirming extracted facts is not unique, and Sereno's confirmed lab values feed a chart for each test. `[E]` `https://apps.apple.com/us/app/id6776119195`; `https://apps.apple.com/us/app/id6808660462` (Nov 24, 2026).

### 2.3 Clinic side

1. `[E]` The FTC, joined by 13 states, announced on 2026-11-13 that it was suing to block Covetrus's roughly $3.5 billion purchase of MWI, after a 2-0 Commission vote that day; the complaint was docketed on 2026-11-18 in the Southern District of New York (1:26-cv-10140-JPO). The FTC listed the case as pending on 2026-11-18, and nothing later was read. (Complaint PDF, filed 2026-11-18; FTC press release, 2026-11-13.)
2. `[E]` On 2026-11-03 CoVet, which IDEXX bought in September, released a visit summary that is sent as a web link by text or email, with a reply channel switched on by default in which "CoVet replies based on your consult"; it is offered to users whose app language is English, and CoVet's own site still describes the client portal as a private beta. (CoVet product updates, 2026-11-03; help article modified 2026-12-02; co.vet/client-portal, undated.) `[A]` That the replies are AI-written is an inference; the article does not say so.
3. `[E]` Digitail's Tails Vision help article, modified 2026-11-30, says staff can analyze "files sent by clients", including Excel and CSV, from the Inbox; results are "for review only" and nothing is written to the record. It does not name an owner's app, log or export. (help.digitail.io article 9611715.)
4. `[E]` Of 8 clinic tools whose published documentation was read, none describes taking in a client's machine-readable file as structured data; one, Vetspire AI Import (on request), writes medications, immunizations and reminders into the chart from any PDF uploaded to the patient chart after staff review. (manual.vetspire.com, undated.)
5. `[E]` In nine IDEXX Vello release notes from 2026-10-12 to 2026-12-07, no owner check-in, symptom log, owner upload or home-care plan shipped; Vello does send clients forms to complete before an appointment and tied them to the appointment in this period. (Vello release notes, dated in their titles.)
6. `[E]` ezyVet's published partner process asks for fit with "IDEXX's product strategy", six months to finish development, documentation and certification, a 60-minute certification session and a 6-week pilot at 5 sites the partner recruits; no other practice system's process was read. (developers.ezyvet.com/apply/commercial.html, undated.)
7. `[E]` The seven resolutions listed for the AVMA House of Delegates in January 2027 include none on AI, records, telehealth or client data. (avma.org, rendered 2026-12-10.) `[A]` No new guidance on client-generated data, AI summaries in the record or recording consent was found on seven searches; California's board did open a record-keeping rulemaking on 2026-10-20 (comments close 2026-12-14) that does not mention AI or client documents `[E]`.
8. `[E]` None of the 6 retail and telehealth App Store listings checked (Chewy, Dutch, Petco, PetSmart, PetMeds, Modern Animal) describes a diet-trial, food-trial or symptom-diary feature; Chewy's listing has a "Symptom Tracker" that gives "quick advice on what to do next". (Store records, 2026-11-13 to 2026-12-10.)
9. `[E]` Dutch's listing has 983 ratings (732 in October) and its homepage prices membership at "$12 / mo Billed $149 yearly". (iOS 6745529739, 2026-12-04; dutch.com, undated, fetched 2026-12-10.)
10. `[A]` No raise or acquisition in US clinic software or clinic AI dated after 2026-10-10 was found on six searches.

### 2.4 Hardware and brands

1. "As of 2026-12-10, the cat vomit detection PETKIT promised for July 2026 is not mentioned on the YumShare Solo 2, YumShare Dual-hopper 2 or EverSweet Ultra with Camera product pages or in PETKIT's US App Store listing; whether it is live inside the app cannot be seen without a device." `[E]` petkit.com product pages (n.d.); https://www.petkit.com/blogs/blog/petkit-ai-vomiting-detection-is-coming-in-july-2026 (Jul 2, 2026); App Store id 994053492 (2026-12-02)
2. "PETKIT's post of 2026-12-07 says both that Kitbo launched on 2026-08-18 and that 'Select Kitbo AI features are expected to launch by the end of 2026'; whether its vet-shareable health report is live is not verifiable from public pages." `[E]` https://www.petkit.com/blogs/blog/kitbo-petkits-ai-powered-pet-health-assistant-for-smarter-pet-care (2026-12-07)
3. "Two pet-camera subscriptions state passive vomit alerts on first-party help pages: Furbo Nanny in both paid plans, and Petcube Care for Optimal and Premium subscribers. Neither shows a vomit alert that names the pet, and neither shows an export to a vet. Furbo's pet identification predates October." `[E]` help.furbo.com articles 17464054589849 (edited 2026-06-17), 17463488307993 (edited 2026-12-02), 42122891459097 (created 2025-01-09); https://petcube.com/support/article/petcube-care-events/ (n.d.)
4. "None of the 13 feeders or bowls checked identifies the food it holds; seven targeted searches found recognition of the animal only." `[E]` M4 §6 item 1 (10 first-party pages, 3 secondary) plus five verifier searches, 2026-12-10
5. "Fi's undated vet-channel guide tells clinics the collar can 'Help owners track diet trial response objectively' and 'correlate flare days with food changes or treats'. The signals it names are sleep and steps, and Fi's listing and help centre show no food, treat or meal logging." `[E]` https://fitracking.com/vet-guide/clinical (n.d.); App Store id 1438036784 (2026-12-03)
6. "No owner app or tracker for an elimination diet trial was found from any of seven therapeutic-diet makers; Purina's own sites could not be read. Royal Canin publishes a one-page owner tip sheet that advises keeping a diary." `[E]` US App Store searches, 2026-12-10; Royal Canin tip sheet PDF (created 2022-05-25)
7. "Maven added owner-logged symptoms as markers under its sensor charts on 2026-10-20 and scratching and licking tracking on 2026-11-25; its listing has no food logging." `[E]` https://apps.apple.com/us/app/id1635378840 (version history)
8. "The Pack by Zoetis (v0.72.8, 2026-12-03, 10,468 ratings) describes logging 'medications, health conditions, and observations' and lists no itch, allergy or symptom score." `[E]` App Store id 1633459819 (2026-12-03)
9. "The FDA's 2025-01-28 warning letter to Elanco cited a Zenrelia 'Product Brochure and Itch Tracker' for understating the boxed warning. One of the two omissions it cited was later dropped from the label; the boxed warning on vaccine timing remains." `[E]` fda.gov letter MARCS-CMS 695170 (2025-01-28); Elanco release (September 23, 2025)
10. "Tractive's scratch-monitoring help article says: 'Spot patterns that might indicate food allergies, environmental allergies, or seasonal sensitivities.'" `[E]` https://help.tractive.com/hc/en-us/articles/34400151311506 (edited 2026-04-29)

### 2.5 Frontier assistants

1. ChatGPT's free plan has included scheduled tasks since 2026-08-25: up to three active tasks, each at most once a day, in a morning, afternoon or night window and not at a set time. An inactive task may be paused. `[E]` `https://help.openai.com/en/articles/6825453-chatgpt-release-notes` (entry August 25, 2026); `https://help.openai.com/en/articles/10291617-scheduled-tasks-in-chatgpt` ("Updated: 21 hours ago", read 2026-12-10).
2. October's brief listed free-tier scheduled tasks as unconfirmed and marked scheduled check-ins as paid; the first was confirmable at the time, and the second was wrong for ChatGPT. `[E]` same sources; `docs/culprit-competitive-landscape-2026-10.md` lines 48 and 248.
3. Google began rolling out its agent, Tasks in Gemini (formerly Spark), free of charge in the US on 2026-11-17, with a limited allowance on the free plan. The same release lets US adults who verify a US phone number get scheduled check-ins by text over Google Messages or iMessage; Google does not say which plans that covers. `[E]` `https://gemini.google/release-notes/` (2026.11.17); `https://gemini.google/subscriptions/` (undated).
4. Of the seven assistants checked (ChatGPT, Gemini, Siri AI, Claude, Perplexity, Meta's Muse, Alexa+), none describes a pet, veterinary or dependent health feature. ChatGPT Health says it "is intended for your own records". Microsoft Copilot and Grok were not checked. `[E]` `https://help.openai.com/en/articles/20001036-health-in-chatgpt` ("Updated: 17 hours ago"); the report's three searches and five more in this check found no counterexample among the seven.
5. OpenAI does market the use: on 2026-11-04 it published two owner stories, one about an owner who "kept a journal in ChatGPT" until it "prompted" a vet visit. `[E]` `https://academy.openai.com/public/blogs/the-husky-puppy-who-didnt-want-to-play-2026-11-04` (November 4, 2026). Marketed, not a shipped feature.
6. At least two third-party pet apps are listed in ChatGPT's app directory (Pearl Pet Care, PawsRx); neither listing describes logging, and neither is shown to be new since October. `[S]` by the lane's captures, corroborated by a search index; not rendered in this check.
7. Siri AI is still labelled beta: "Siri AI is available in beta in iOS 27.3". Apple's Health page says the redesigned Health app is "coming in late 2026"; press expects it in iOS 27.3 about 2026-12-14. `[E]` `https://developer.apple.com/news/?id=gdk2umrf` (November 3, 2026); `https://www.apple.com/health/` (undated); press `https://www.macrumors.com/2026/12/09/ios-27-3-whats-new/` (December 9, 2026).
8. No published evaluation of a general language model on photos of pet stool or vomit was found (PubMed, Europe PMC and arXiv queries and two web searches across the report and this check, 2023 to 2026). On other veterinary image tasks, general models lose to novice vets on some and beat them on others. `[E]` PubMed PMIDs 41740881, 42802979, 40714846, 41485127, 42431356.
9. A 2026 survey of 2,008 US dog and cat owners by HABRI and Chewy Health found more than a third use AI to help care for a pet (36% as reported by dvm360), and 83% of those say it gives "reassurance and peace of mind". Chewy Health co-sponsored it. `[E]` `https://image.chewy.com/catalog/catalog/content/06ad8d3a-3266-71eb-8000-95eb50b70bd8.pdf` (2026); `https://www.dvm360.com/view/how-pet-owners-are-using-ai-and-why-veterinary-teams-should-welcome-it` (November 10, 2026).
10. In one peer-reviewed study, 68% of 201 UK participants, most of them veterinary staff or students, preferred a 2024 GPT-4o answer to a veterinarian's on two scenarios; accuracy was not assessed. Do not describe this as owners preferring AI. `[E]` PubMed PMID 42891005 (2026-10-02); full text PMC13672839.

**Not safe to state:** "owners prefer ChatGPT's answers to a vet's"; "pet apps arrived in ChatGPT since October"; "novice vets beat the models on photos" without the counter-studies; "36%" as a primary figure; "the redesigned Health app has not shipped" in anything read after mid-December.

### 2.6 Demand, the store shelf, money and the name

1. Apple's App Store autocomplete still suggests nothing for 8 of the 11 wedge strings typed ("food trial dog", "dog food trial", "elimination diet dog", "novel protein", "hydrolyzed", "cat vomiting", "dog itch", "find triggers"), and only app titles for the other three. `[E]` Apple's search-suggestion endpoint, US iPhone storefront, fetched 2026-12-10. This shows what is suggested, not how many people search.
2. The planned subtitle wording is already a live App Store subtitle on three human health apps: "Track symptoms, find triggers" (Allergy Log: Intolerance Diary, 4 ratings), "Track Symptoms, Find Triggers" (KoruIn: Food & Symptom Tracker, 6 ratings) and "Track Symptoms & Find Triggers" (Everwell: Health Tracker, 0 ratings). `[E]` `https://apps.apple.com/us/app/id6738300083`, `…/id6756243511`, `…/id6477316510`, fetched 2026-12-10. All three were at their current versions before 2026-10-10 (updated 2026-07-11, 2026-02-02 and 2025-04-18). `[E]` for the dates; `[A]` that the subtitles are that old.
3. Typing "track symptoms" or "find triggers" on the web App Store returns no pet app in the first ten results (10 human apps; 9 human apps and one unrelated). `[E]` `https://apps.apple.com/us/iphone/search?term=track%20symptoms` and `…?term=find%20triggers`, fetched 2026-12-10. Web-store order is a proxy, not the rank an owner sees on a phone.
4. On the five pet shelves re-read, small apps fill the first ten: the median rating count is 0 for "pet medication tracker", "cat food tracker", "pet diary" and "pet log", and 32.5 for "pet health tracker". `[E]` web App Store search pages, fetched 2026-12-10; web-store order is a proxy for store rank.
5. No pet app named Culprit was found on the US App Store or Google Play among the 16 Culprit-named listings and ten targeted searches read (the lane's seven and three of the verifier's); three human apps share the "Culprit:" prefix for trigger-finding (Pattern Finder, Acne Trigger Finder, Skincare Diary), each with 0 ratings. `[E]` iTunes search and lookup, Google Play search, fetched 2026-12-10. Trademark registers and other countries' stores were not read.
6. None of 20 vet handouts and owner guides read (the lane's 14 and six more, including a therapeutic-diet maker's tips sheet) names an app for logging a diet trial; several tell the owner to keep a diary. `[E]` URLs in the lane report §4a.7 and in item 4.14 above, dated 2009 to 2026. The verifier re-read 8 of the lane's 14; the other 6 rest on the lane's reading. No specialty dermatology practice's own handout is among them.
7. PawTrial is still at version 1.0 with 0 ratings on iOS, and its Android version is marketed only: the Google Play link on its own site answers 404. `[E]` `https://itunes.apple.com/lookup?id=6793021377&country=us` (updated 2026-08-04); `https://pawtrial.com/` (© 2026), fetched 2026-12-10.
8. MyDog has grown from 28 to 142 ratings and no longer appears for "food trial dog" on either order read; for "dog food sensitivity" it is #19 in API order, where October had it #3. `[E]` iTunes lookup and search, web App Store search, fetched 2026-12-10. Both orders are proxies for store rank.
9. TELUS Health MyPet was decommissioned on 2026-12-08 (Canada), and Tractive's US plan prices equal October's. `[E]` `https://www.telus.com/en/health/mypet/update` (page text); `https://tractive.com/en/pd/gps-tracker-dog` (no date), fetched 2026-12-10.
10. Among the pet-sector raises found in the window, none is an owner logging app; the largest read is Nanos, an $8.6M seed for medicine delivery. `[E]` PR Newswire, 2026-12-03; GlobalPETS round-up, 7 Dec 2026. The list is not complete, and that no owner app was acquired or shut in the US is `[A]`.

Do not state: that a search term "has volume" on the strength of an echo alone; any modal annual price; any single web-store position as a fixed rank; that October "missed" a Hoomanely raise; that a panel found the subtitle reads as a people app; anything about what owners on Reddit use.

### 2.7 Browser walk (rendered pages and store art)

1. ThePawcess's public slip-triage demo, set to an 11 kg dog, answers a crumb-sized slip with "Take a breath — this is probably survivable… If no flare by then, your trial almost certainly survived." None of its three dose verdicts tells the owner to contact a veterinarian; the top one opens "Significant exposure — plan for a possible reset". `[S]` for the verdict cards, `[E]` for the rule in the page's public script (file dated 2026-10-23) · https://thepawcess.com/demo/slip-triage. A food check on ThePawcess's server sits in front of this rule and was not run.

2. ThePawcess's demo vet report shows "96% compliance score" beside "81/84 days logged" and two flagged exposures. 81 of 84 is 96.4% and no separate clean-day count is shown, so the compliance figure appears to be days logged. `[S]` for the figures, `[A]` for the reading · https://thepawcess.com/demo/vet-report (undated). These are sample values on a demo page for "a sample dog", not a report computed from a real log.

3. PawTrial's App Store art shows "COMPLIANCE 86% · 12/14 clean" above a 14-segment bar with 12 green, one amber and one blank segment, and prints no count of days logged. What the blank segment means in the running app is not established. `[S]` · App Store id 6793021377, listing updated 2026-08-04.

4. PawTrial answers a logged exposure with "ask your veterinarian whether any action is needed". By its own listing the free version includes daily check-ins, reminders and the on-screen report; the PDF, the reintroduction workflow and "Smart check-in reminders" are in Pro at $2.99 a month, $19.99 a year or $49.99 once. `[S]` for the art, `[E]` for the listing text and purchase list · store page fetched 2026-12-10. Marketed, not observed.

5. In vendor-chosen sample screens, three of the 8 pet products read show a reassuring label over a visibly thin or empty record: PawSolids ("LOOKS GOOD · Two normal stools, steady meals with new foods" on a two-day window, with a vomiting entry on the same screen), KOTrol ("Calm · 0 of 13 logged · No urgent signals") and KibbleLab's sample report ("So far, so good" for Poultry on one of two foods). `[S]` · store art for ids 6760619350 and 6763902585; https://kibblelab.com/sample-vet-report (generated 2026-07-28). None was observed in a running app.

6. None of the 8 pet products read (ThePawcess, KibbleLab, PawTrial, Tend & Mend, PawSolids, Pawsitive, KOTrol, WagWatch) names a statistical test, a multiple-comparison correction or a false-positive rate on its website, its listing text or its store art. Tend & Mend: Canine comes closest: its release notes mention a "confidence interval chart" and its art prints "No significant link found". `[E]` and `[S]` · pages and listings fetched 2026-12-10; six further pet listings and four web searches found no counterexample.

7. Tend & Mend's brand home page, which covers its human and pet apps together, says "Bayesian engine under the hood · Clinically validated scoring" and gives no source. The family's human app page names the validated scores as PRO-2, P-SCCAI and IBS-SSS, which are human questionnaires, and neither pet page uses either phrase. `[S]` and `[E]` · https://tendandmend.co/ and https://tendandmend.co/ibd-ibs (both undated).

8. Digestly, a human food diary (App Store id 6817486156, free, first released 2026-10-02), describes on its method page an exact statistical test, a correction for the number of pairings tried and a re-run with the diary's days rotated, and states that on generated diaries with no real relationship "3% produce any pattern and 1% produce one at the stronger label". It names neither the test nor the correction, and the rates are its own figures. `[S]` and `[E]` · https://longstopsoftware.com/digestly (undated, © 2026).

9. KibbleLab, a web product with no App Store listing found under its name, publishes a five-page sample vet report with no AI line and no count of days logged or missed. It offers "1 vet-shareable PDF report a month" free and puts "the flagged trigger" in KibbleLab+ at $12.99 a month. `[S]` and `[E]` · https://kibblelab.com/ and https://kibblelab.com/sample-vet-report (generated 2026-07-28; sitemap entries dated to 2026-12-10).

10. Pawsitive's iPad store art draws logging completeness on the report itself ("Week at a glance · Cell color = how fully logged", "avg of 6 days", "25 of 30 doses logged") and footnotes its lab table "The app does not interpret them." A "Diet Trial" report template is named in its v1.7.0 release notes (2026-07-05) and is not shown in its current art. `[S]` and `[E]` · App Store id 6759310183, v2.1.0, 2026-10-29.

---

## 3. Where lanes disagreed, and the value to print

From the completeness critic. "Print" is the single value the evidence supports.

| # | Statement 1 | Statement 2 | What the evidence supports | Print |
|---|---|---|---|---|
| 1 | M2 §1 headline 8: modal lowest annual price $49.99 (11 of 68), median $39.99 | M6 §1 headline 8: mode $19.99 (13 of 79), median $29.99; $39.99 over all price points. October §13: $39.99 | The samples differ. V-M2 §2 row 8: M2's pool mixes 49 AI vets with trackers; split, the trackers give median $29.99. V-M6 §2 row 2: on 102 pet-shelf apps neither mode reproduces; median $29.24, range $5.99 to $99.00 | No mode. "Median lowest annual price about $30 for pet trackers (48 of 102 apps with a labelled annual tier; $5.99 to $99.00), about $50 on the AI-vet shelf (29 listings)" |
| 2 | M1 §2: PawSolids "dropped its 6.2x copy" | H1, V-M1 §2: the claim is still on pawsolids.com ("71.4%" against "8.2%") | Both true of different surfaces. The store rating was "recently reset", so 0 to 0 is not a flat line | "The listing no longer carries 6.2x; the site does. Retitled as a training app; 0 ratings after a reset; $6.99 a week" |
| 3 | M1 §2: MyDog "fired"; out of the top 12 for "food trial dog" | M6: #1 for "dog vomiting". V-M6 §7 item 8: #19 for "dog food sensitivity", where October had #3. V-M2 §6: MyDog sits in M2's raw data, unnamed | All agree on 142. It fired on ratings only. One written review `[E]` (A1 row 3) | "MyDog rose from 28 to 142 ratings with one written US review; no trial object; no fixed rank" |
| 4 | M1 matrix: Tend & Mend states no method; "site links iOS only" | H1: "Bayesian engine", "clinically validated scoring", "new since October" | V-H1 and V-M1: the words are on the brand home page for three apps; "clinically validated" is tied to human questionnaires; neither pet listing carries them; not shown to be new. Android is a beta sign-up. Both pet apps have 0 ratings and 0 written reviews `[E]` feeds for ids 6760874055 and 6761289493 | "Tend & Mend's brand page says 'Bayesian engine'; the dog app prints a confidence-interval chart. Not shown to be new. 0 ratings on both pet apps" |
| 5 | H1: Pawsitive's "Diet Trial" template is "not visible" | V-M1 §2 and V-H1: it is in the App Store version history | It is public in version history, not in today's description. The two verifiers date it differently: V-M1 reads an entry labelled 1.8.0 dated "Jul 18" with notes headed v1.7.0; V-H1 reads "v1.7.0, 2026-07-05" | "Pawsitive's July 2026 release notes name a Diet Trial template; whether the current version has it needs an install" |
| 6 | M1 §3, H1: KibbleLab is new, "absent from every repo doc", the "closest" rival | FACTS: [CUL-1777](https://linear.app/projectnyx/issue/CUL-1777) already names it. V-M1 §2: its sample is dated 2026-07-28; its terms exclude prescription diets and pets with suspected conditions | An October miss, not a new entrant. "Closest" is `[A]`, and it is about mechanics (an ingredient-family rule, re-challenge in the paid tier), not about the owner it serves | "KibbleLab was live before October and missed. It tracks shop-bought food trials and its terms exclude prescription diets" |
| 7 | October brief: Petcube ships vomit alerts. M4 §2: its support article lists "Pet vomiting" | `docs/research/2026-12-home-next-competitive-scan.md` §2: "no vomit alert found" | M4 and V-M4: Furbo and Petcube both state passive vomit alerts (2 of 12 makers read). The home-next scan is wrong | "Two of 12 camera makers read state a vomit alert; neither attributes it to one pet or exports it" |
| 8 | H1: reassurance on thin or absent data in 5 of 8 pet products | V-H1: 3 of 8, all vendor sample screens. M2: 9 of 49 AI vets promise an all-clear. V-M2: at least 7 of 49; 5 name a relax or okay result. October: "about a quarter" | Two populations that must not be merged: 8 walked products, and 49 AI-vet listings | "3 of 8 products walked; at least 7 of 49 AI-vet listings" |
| 9 | M1 §6: "No elimination-trial app on Google Play" (259 names). M6: Amaeru "not found by store name search" | V-M1 §2: Amaeru and LittlePetApp are on Play; KOTrol's Play version history names an elimination-diet calendar; M1's own registry has Amaeru's iOS id | M1's claim is refuted. Several M1 registry rows say "not checked" where M2 or V-M1 give a package | "At least two trial-object products are on Google Play: Amaeru (100+ installs) and LittlePetApp (10+)" |
| 10 | M1, H1: ThePawcess's 96% "= 81/84 days logged"; H1: neither product prints coverage | V-M1, V-H1: the equality is arithmetic on a sample page `[A]`; ThePawcess does print "81/84 days logged" | H1's "neither prints coverage" is refuted | "ThePawcess's sample shows 96% beside '81/84 days logged'; PawTrial's '86% · 12/14 clean' measures something else" |
| 11 | November brief: eleven document readers | M2: "at least 24"; five confirm before saving | V-M2 §2 rows 4 and 5: at least 26, six confirm; the rise is a wider search, not launches. I add one outside all three counts: MetLife Pet read uploaded records as of a 2023 source (section E2) `[E]` | "At least 26 owner listings read a vet document; six state a confirm step. Not growth." Add the insurer's app only after its current listing is re-read |
| 12 | M1 §6: no rival states a short-window appetite rule ("Holds, 0 of 232") | M2 §2: fired. PetCheck (a cat not eating for more than a day), WagWatch (three days), Booply. V-M2 §2 row 3: Pawlio names refusal with no window | M1's claim is refuted. The single-refusal form survives at listing strength, for software only | V-M2 §7 item 4, verbatim |
| 13 | M1 §6: "none of 26 states how an unlogged day is counted" | H1: Pawsitive is "the only rival that draws logging completeness". V-M1: Pawsitive and Tend & Mend both draw the missing day, and the repo's own teardown already says so. V-H1: ThePawcess prints logged days | Three rivals show coverage. None of the four trial-object products says how an unlogged day counts toward adherence | "At least three rivals show which days were logged; none of the four trial products says what an unlogged day does to its adherence figure" |
| 14 | M3 §2: TELUS MyPet "NOT VERIFIABLE (404)" | M6: decommissioned 2026-12-08, from the vendor's notice (V-M6 §7 item 9) | M6 | "TELUS Health MyPet (Canada) was decommissioned on 2026-12-08" |
| 15 | October §7: no rival keeps capture free with no pet gate | M2 §1: false; DogCat leads the counterexamples. V-M2 §2 rows 6 and 7: DogCat has ads and a paid plan; Booply is the clean case; the gate count is about 113, not 126 | Not unique at listing strength. DogCat's own reviewers dispute "free": "This is NOT a free app" (2026-01-03); "the cost per month or per year is too high for a basic tracker" (2025-10-20) `[E]` feed for id 1551003273 | V-M2 §7 item 2 |
| 16 | FACTS: the repository has no license; four new functions | A1: a license file since 2026-10-11; five | A1, from the repository. No verifier attacked A1 | A1's values, marked as unverified by a second reader |
| 17 | M4 §7: October's Tractive "food allergies" quote and Ollie's quotes are NOT VERIFIABLE | V-M4 §2: both are verbatim on the vendors' pages | V-M4 | Drop both of M4's corrections. October's quotes stand |
| 18 | M3, M5, M6: "36% of owners have used AI for pet care" | V-M5: read second-hand; the primary guide says "More than one-third" | The exact figure is a trade report of the survey | "About a third (36% as reported by dvm360; 2,008 US owners)" |
| 19 | A2's ledger, "may say": "A photo read never gives an all-clear"; "Where an AI photo read is quoted, it is labelled" | V-A2 §1: the first NARROWED (the model's own calming prose can show on a read it escalated; one photo can print "Blood: None visible"); the second BROKEN (food and protein names that came from the model print with no label). V-A2 §3: none of A2's 11 probes asserts anything | V-A2. It executed its counterexamples | V-A2's "Safe to publish" column, row by row |
| 20 | October §7 row 2: the report prints only findings that pass a corrected test | A2: since [CUL-1978](https://linear.app/projectnyx/issue/CUL-1978) it also prints early patterns labelled "Not confirmed". V-A2 row D: held; none is in the tested state today | A2 and V-A2 | "Every food pattern in the report is tested or labelled 'Not confirmed'. Today none is tested" |
| 21 | A2 §2: a week with 4 of 7 days logged prints a measured zero | V-A2 §3: only on a window with no trial; on a trial report that chart is withheld | V-A2 | Scope the residual of [CUL-1779](https://linear.app/projectnyx/issue/CUL-1779) to non-trial windows |
| 22 | M6 §1: October "missed" a $1.8M raise by Hoomanely | V-M6 §2 row 6: the article says raised "so far"; no round date; the app dates from 2024 | V-M6 | "A bowl-and-app company's cumulative $1.8M was reported on 2026-08-27" |
| 23 | M6 §7: a panel found "find triggers" may read as a people app | V-M6 §2 row 4: refuted; the panel found it reads as "the app finds the cause". V-M6 §6: three human apps carried the subtitle before the October ruling | V-M6. The collision is real and older than ruling D2 in [CUL-1768](https://linear.app/projectnyx/issue/CUL-1768) | V-M6 §7 item 2 |
| 24 | M1: web top 12. M6: API order. Tend & Mend cat is "not in the top 12" (M1) and "#2" (M6) for "cat vomiting tracker" | V-M6 §2 row 5: positions moved within hours; Chewy "#2 for dog food trial" was absent on refetch | Neither order is what an owner sees on a phone | No fixed rank anywhere. "In the first ten on one fetch" |
| 25 | M3 §3: CoVet's visit-summary link ships a chat, default on | V-M3 §2: the article does not call the replies AI; questions arrive as text; a "Client Portal private beta" page still exists | V-M3 | "CoVet sends owners a visit summary by link, with replies on by default" |
| 26 | M5 §2: two pet apps in ChatGPT's directory (PARTIAL) | V-M5: Pearl's GPT dates from 2023; the PawsRx domain redirects to a for-sale page | V-M5 | "Two pet listings sit in the directory; neither logs; neither is shown to be new" |
| 27 | M5: owners prefer GPT-4o's answers to a vet's | V-M5 §2: refuted; 143 of 201 participants had a veterinary or medical background | V-M5 | Do not print the sentence |
| 28 | M2 §6: "confirmed facts feed the owner's own trend analysis" is unique among the 24 | V-M2 §2 row 1: refuted; Sereno's confirmed lab values feed a chart per test | V-M2 | V-M2 §7 item 10 |
| 29 | October: "curated 67" AI vets | M2: 49 of 126. V-M2 §2 row 12: PetMira (1,034 ratings), Dawgz (222) and MyDog (142) sit outside that cut | Different methods | "Of the 49 on this shelf, the median has 0 ratings". Never "no AI vet has traction" |
| 30 | H1: PawTrial's free tier is "contradicted" or "not visible" | V-H1: the listing states what the free version includes | V-H1 | Use the listing's wording |

---

---

## 4. Gaps closed in this pass

The critic closed three gaps the nine lanes left: what owners say in their own words, what pet insurers' apps do, and what the paper incumbent looks like.

### 4.1 Owner voice

**Method.** The US review feeds of 26 apps, newest first, up to 10 pages each. `[E]` `https://itunes.apple.com/us/rss/customerreviews/page=N/id=<id>/sortby=mostrecent/json`, read 2026-12-10. The tool cuts each review at about 400 characters, so every keyword count below is a floor.

| Finding | Evidence |
|---|---|
| The wedge rivals have no owner voice to read. 12 of 14 small rivals have no written US review: PawTrial, Pawbably, Tend & Mend (cat and dog), PawSolids, iKnowMyCat, KOTrol, Digestly, Petalife, Amaeru, Culprit: Pattern Finder, Joii. MyDog has one (142 ratings). Pawsitive has one, in Korean (2026-06-13) | `[E]` feeds for ids 6793021377, 6761328543, 6760874055, 6761289493, 6760619350, 6701986806, 6763902585, 6817486156, 6748324822, 6769683155, 6763222521, 1436958921, 6800336611, 6759310183 |
| 1,271 written reviews read across 12 apps: DogLog 149, DogCat 180, The Pack 158, Dutch 109, 11pets 48, PawMD 47, Maven 30, Wonderdog 18, CompanAIn 16, WagWatch 11, Everkin 5 (771 on pet apps), and mySymptoms 500 (the feed's cap) | `[E]` feeds for ids 1229529595, 1551003273, 1633459819, 6745529739, 1232470530, 6751971689, 1635378840, 6802365685, 6747678727, 6787262395, 6751292489, 405231632 |
| Owners do run diet trials in general trackers, rarely. 1 of 771 reviews names a food trial: "IBD kitty … She is on a food trial and also gets various supplements/meds so this has been a great way to track her intake, weight, and GI episodes" (DogCat, 2022-07-02). Two more name IBD: "an actual life saver for figuring out what his triggers are" (DogLog, 2025-08-05); "When I go to the vet, I print the log … a cat with IBD" (DogCat, 2026-08-15) | `[E]` same feeds |
| The vet is a common reason given. 39 of 393 reviews on the five trackers (DogLog, DogCat, 11pets, WagWatch, Everkin) mention a vet, 10%. WagWatch: "It has fundamentally changed how productive my conversations are with my vet. I now have real data to backup the conversation" (2026-09-22) | `[E]` same feeds; the count is a keyword match. Across all 771 it is 170 (22%), inflated by a telehealth app and a vet-rewards app |
| What they used before is a note, not an app. "i obsessively tracked all aspects of their progress using an apple note" (DogCat, 2026-10-10); "I no longer have a collection of post it's" (DogCat, 2026-08-20); "Way much better that using a notes app combine with Calendar" (DogLog, 2021-05-31); "I'll go back to my spreadsheet" (11pets, one star, 2024-03-31) | `[E]` same feeds |
| Price and paywalls draw the one-star reviews. Of 47 one- and two-star reviews on DogLog, DogCat and 11pets, 14 name price, a paywall or ads and 14 name bugs or lost data. "the cost per month or per year is too high for a basic tracker … Ideally this product would be a one time payment" (DogCat, 2025-10-20); "One simple thing you cannot do with the free version is download the data" (DogLog, 2022-03-14); "my pets info is being held hostage for ransom" (11pets, 2023-10-13) | `[E]` same feeds; counts are keyword matches and overlap |
| AI decoration is resented on a tracker. "Good for logging but too much AI slop … Creating an anime version of my dog doesn't help me monitor their health" (DogCat, 2026-12-08); two more in the same vein (2025-12-31, 2025-09-28) | `[E]` feed for id 1551003273 |
| A human app is a live substitute. 2 of 500 mySymptoms reviews are owners tracking a pet: "I use it for my dog who has chronic GI issues … Great communication tool with my vet. I wish there's a way to add multiple users" (2022-12-15); a cat with borderline diabetes (2026-09-06) | `[E]` feed for id 405231632 |
| New apps' review counts cluster at launch. All 18 Wonderdog reviews are dated September 2026 (17 at five stars); 33 of PawMD's 47 are dated March 2026. Rating counts on new listings are weak evidence of use | `[E]` feeds for ids 6802365685 and 6751971689; the reading is `[A]` |
| A published stand-in for Reddit exists and no lane read it. 8,040 kibble or canned posts and 924 fresh-diet posts, over 96% from Reddit, 2025-01-01 to 2025-07-03. Gut signs lead (28.4% and 30.5%), then allergy or intolerance (24.0% and 21.0%); half of the allergy posts also name skin or coat. It counts topics, not the tools owners use. One author works for a fresh-food company | `[E]` `https://pubmed.ncbi.nlm.nih.gov/42932825/` (J Vet Intern Med, 2026-09-01), abstract read through NCBI E-utilities |
| One owner survey asks how people track between visits. 19.4% a running digital note, 17.4% their vet's patient portal, 17.1% a pet health app, 12.5% paper notes, 5% other. 61% "often wish they had a better record" when speaking with their vet. "Ability to share information with a vet" is the top-ranked feature (40.1% put it in their top two). 70.6% "would only use a pet health app if it was built with input from licensed veterinarians". Commissioned by a vendor with a waitlist product (PerkyPet AI); 1,250 US owners, July 2026; the article does not say whether the tracking question allowed several answers | `[E]` `https://stacker.com/stories/pets/survey-more-80-pet-parents-consider-their-pets-be-family`, 2026-08-06 |
| The adherence base rate is in the repository and in none of the nine lanes. Of 192 owners of dogs prescribed an elimination trial at one dermatology practice (665 invited), 77 (40.1%) reported full adherence | `[E]` `https://pubmed.ncbi.nlm.nih.gov/31355724/` (J Am Vet Med Assoc, 2019-08-15). Already cited in `docs/research/2026-10-empty-states-first-value.md` |
| Forum advice is "keep a diary", with no app named. "keep a diary write down foods etc that cause a reaction"; "Keep a Diary write every down at night, then look back thru the diary as the years pass" | `[E]` `https://www.dogfoodadvisor.com/forums/topic/serious-food-help-needed-itchy-dog/` (June 2017); `https://www.dogfoodadvisor.com/forums/reply/121767/` (2018-09-17). Old; one forum; one prolific poster |

**Still unreachable.** Reddit. thecatsite.com (403; three threads on elimination diets surfaced by search and could not be opened). Facebook groups. Google Play reviews. So: no recent thread-level voice from an owner in the middle of a trial.

### 4.2 Pet insurers' apps

Eleven insurer apps on the US App Store, full listings read. `[E]` iTunes search and lookup through the snapshot tool, 2026-12-10; each row's page is `https://apps.apple.com/us/app/id<id>`.

| App | iOS id | Ratings | Last update | What the listing describes |
|---|---|---|---|---|
| Lemonade Insurance | 1055653645 | 86,265 | 2026-12-08 | All lines of insurance; pet is one of five. Claims |
| Embrace Pet Insurance | 1446529885 | 46,130 | 2026-10-15 | Claims and policy only |
| Fetch Pet Insurance | 925165009 | 31,150 | 2026-12-03 | Claims; scans "multi-page medical records"; a 24/7 "interactive chatbot"; a pharmacy; a perks marketplace |
| MetLife Pet | 1534969901 | 30,861 | 2026-11-09 | Claims; "health records"; "24/7 live Telehealth Concierge chat"; pet-care articles |
| Pet Cloud (Figo) | 1278520013 | 9,909 | 2026-11-19 | Record folders, vaccine reminders, "live veterinary professionals 24/7", claims |
| Pets Best | 1177692522 | 9,608 | 2026-12-01 | Claims; a 24/7 pet helpline |
| Nationwide VetHelpline | 1515301514 | 7,460 | 2026-01-05 | Unlimited 24/7 vet support for members |
| Healthy Paws | 849105071 | 462 | 2026-08-21 | Claims only |
| Rainwalk | 6447000580 | 350 | 2026-08-03 | Claims; "unlimited virtual vet visits" |
| ASPCA Pet Health Insurance | 1264707508 | 34 | 2026-11-24 | Claims only |
| Spot Pet Insurance | 1480854676 | 33 | 2026-10-01 | Claims only |

- **0 of 11 describe symptom, meal or daily health logging.** `[E]` the eleven listings. Insurers are not tracker rivals at listing strength.
- **5 of 11 bundle a vet line** (MetLife, Figo, Pets Best, Nationwide, Rainwalk). With Joii for Embrace and Pumpkin (M3), a bundled vet conversation is the insurers' norm `[A]`. That makes them a telehealth channel. No listing mentions a record the owner brings to that conversation.
- **MetLife Pet is a document reader no brief has counted.** "The MetLife Pet app enables users to upload and access pet health records", using a service that "automatically extract[s] key text from documents"; launched 2022; "more than 120,000 active users". `[E]` `https://news.microsoft.com/source/features/digital-transformation/how-metlife-pet-app-keeps-animals-healthy-soothing-wallets-worries-pet-parents`, 2023-09-25. Today's listing says only "health records", so whether the extraction still runs is not shown `[A]`. Fetch scans medical records for claims. Neither is in November's eleven, M2's 24 or V-M2's 26.
- **Trupanion and Pumpkin:** no app under either name in the first seven (Trupanion) or eight (Pumpkin) results of a store search. `[E]` store search, 2026-12-10. Search-only. "Pumpkin Health" (id 6752793189, seller Kyra Grant, 1 rating), which M2 lists as a free tracker, is unrelated to the insurer.
- **One web search** found no insurer adding a symptom tracker or checker in 2026. `[A]` absence on one search.
- **A question, not a finding** `[A]`: insurers read medical records when they assess a claim, so an owner may ask whether a symptom log could be read against them. No source read speaks to it.

### 4.3 Printable, spreadsheet and notes trackers as the incumbent

| Finding | Evidence |
|---|---|
| Paid printables exist at $2 to $10, at search-result strength only. Etsy lists "Dog Allergy Tracker & Elimination Diet Plan" style PDFs, some fillable; a Payhip journal covers baseline, an 8-week trial and reintroduction at a $7 minimum; a general "Pet Diary" table template is free on Jotform. One search found no Google Sheets or Notion template built for a diet trial | Search-result text for `https://www.etsy.com/listing/4509881407`, `https://www.etsy.com/listing/1538151624`, `https://payhip.com/b/PnI4N`, `https://www.jotform.com/table-templates/pet-diary-template`, 2026-12-10. Etsy and Payhip answered 403 to a direct fetch, so no sales counts and no dates `[A]` |
| A vet school's handout is a plan and a checklist, not a log. Tufts' "Elimination Diet Trial Plan" is "to be filled out by a veterinarian": trial length, diets, treats, how to give pills, then a compliance checklist. No daily log and no app | `[E]` `https://sites.tufts.edu/petfoodology/files/2022/04/Elimination-diet-handout-final.pdf` (path dated April 2022) |
| A fresh-food brand hands out the tracker itself. Lyka (Australia): "a handy downloadable tracker: with space for you to note down any changes in symptoms at home"; 8 to 12 weeks, then re-challenge "one protein at a time in 2-week increments". This is the page V-H1 saw and H1 did not open | `[E]` `https://lyka.com.au/blog/elimination-diets-for-dogs` ("Last edited: 24 February 2026") |
| A specialist body's clinic toolkit gives owners an itch scale. The Canadian Academy of Veterinary Dermatology's "Empathy for Itch" toolbox offers "An Itch Scale to help your clients quantify and track their pet's pruritus" and a diet-trial section; the search summary names Royal Canin, Zoetis and Ceva as partners | `[E]` `https://irp.cdn-website.com/061cccad/files/uploaded/Empathy-For-Itch-Toolbox-2024-2.pdf` (18 pages, created 2024-07-17). The partners are from the search summary, not the pages I read |
| A validated owner questionnaire is new inside the window. DOSAS, a 0 to 30 online scale for canine atopic dermatitis from the University of Nottingham, Royal Canin and Veterinary Specialists Scotland; owner scores tracked a specialist's exam between visits 4 to 10 weeks apart | `[E]` `https://www.dvm360.com/view/new-owner-questionnaire-tracks-canine-atopic-dermatitis-signs-between-appointments`, 2026-11-02 |
| The clinic's own adherence tool is a phone call. "follow-up calls, texts, or emails to encourage the client and to check for strict diet adherence, often increase client compliance" | `[E]` `https://todaysveterinarypractice.com/dermatology/elimination-diet-trials-steps-for-success-and-common-mistakes/`, 2024-06-14 |
| The free web tracker pitches against the slip. "that one stolen treat can undo weeks"; "Treat & slip tracking"; "Vet-ready export"; an Amazon affiliate link on the same page | `[E]` `https://pethealthlog.pages.dev/dog-allergy-elimination-diet-tracker` ("Updated July 2026", so outside the shipping rule, as V-M1 says) |
| Notes outnumber apps in the one survey. A digital note (19.4%) plus paper (12.5%) is 31.9%, against 17.1% for an app | `[A]` arithmetic on the E1 survey; valid only if the question took one answer |

**Reading** `[A]`: the incumbent is a note, a paper diary, or whatever the clinic hands over, and the clinic hands over a plan and a checklist. Nothing found gives the owner a daily log that also tells the vet which days went unlogged. This rests on five documents and one vendor survey.

### 4.4 Three small probes

- **A German shelf looks like the US one.** "Futtertagebuch Hund" on the German App Store: all ten results have 12 ratings or fewer; five were first released since 2026-10-08. None is a trial tracker by name. `[E]` `https://itunes.apple.com/search?term=Futtertagebuch%20Hund&entity=software&country=de&limit=10`, 2026-12-10. Five other calls (GB twice, AU, DE twice) were rate-limited. One German web search found no trial-specific app.
- **An acquisition no lane read.** The Farmer's Dog completed its purchase of Woof on 2026-09-18, its first acquisition. Woof makes enrichment products and treats, not an app. `[E]` `https://www.morningstar.com/news/pr-newswire/20260918ny51722/the-farmers-dog-completes-acquisition-of-woof` (search-result title and summary; the page was not fetched). No bearing on the tracker shelf; it does show a diet brand buying its way "beyond the bowl" `[A]`.
- **Willingness to pay.** One search found no survey with a price question. `[A]` absence on one search.

---

---

## 5. The ten sentences most at risk

| # | The tempting sentence | Why the evidence does not carry it | Supported wording |
|---|---|---|---|
| 1 | "No rival tells coverage from adherence; nobody says how an unlogged day is counted." | V-M1 §2: Pawsitive and Tend & Mend draw the missing day. V-H1: ThePawcess prints "81/84 days logged". Nothing was installed | "At least three rivals show which days were logged. None of the four trial products says what an unlogged day does to its adherence figure, on the pages read." |
| 2 | "No pet app names its statistical method." | Tend & Mend: "Bayesian engine", a confidence-interval chart, "No significant link found" (V-M1, V-H1) | "No pet app found states a significance test with a correction, or a false-positive rate, for a food-symptom link." |
| 3 | "No rival acts on a short refusal window." | PetCheck's one-day cat rule, WagWatch's three days, Booply, Pawlio; feeder apps alert on a missed meal (V-M2 §2 row 3) | V-M2 §7 item 4: no software listing found says one refused meal is enough; the shortest stated rule is "a cat not eating for more than a day". |
| 4 | "No rival keeps logging free with no pet limit." Or the over-correction: "DogCat already does it free." | Booply does (0 ratings, ten days old). DogCat says its core is free with ads and a paid plan, and its reviewers dispute "free" (section B row 15) | "Free logging with no pet limit is not unique at listing strength: one ten-day-old app says every feature is free, and one established app says its core tracker is." |
| 5 | "KibbleLab is a new entrant and our nearest rival." | Live before October; its terms exclude prescription diets and pets with suspected conditions (V-M1 §2) | "KibbleLab, missed in October, tracks trials of shop-bought foods and names ingredient families that failed. Its terms rule out the prescribed-diet owner." |
| 6 | "The typical tracker costs $39.99 a year" (or $19.99, or $49.99). | Three modes from three samples; none reproduces (V-M2 §2 row 8, V-M6 §2 row 2) | "Median lowest annual price about $30 across 48 pet-shelf apps with an annual tier; about $50 on the AI-vet shelf." |
| 7 | "Most rivals reassure on thin data" or "5 of 8". | V-H1: 3 of 8, on vendor sample screens. The 49-listing figure is a different population | "3 of the 8 products walked show a reassuring result on a sample screen with little data; at least 7 of 49 AI-vet listings promise an all-clear or fewer vet visits." |
| 8 | "A photo read never gives an all-clear", and "wherever the report quotes an AI read, it says so." | V-A2: the first is narrowed (calming model prose can reach the card on a read the model escalated; a single photo prints "Blood: None visible"); the second is broken for food and protein names | V-A2 §1 "Safe to publish" for rows A and C. Until [CUL-2211](https://linear.app/projectnyx/issue/CUL-2211) and V-A2's defects 1 and 7 are settled, do not print either sentence as October did |
| 9 | "'Track symptoms' has search volume; the wedge terms have none", or any "ranks #N". | V-M6 §2 rows 1 and 5: an autocomplete echo can be an app's title; positions moved within hours. Keyword popularity was never measured | V-M6 §7 item 1: "Apple suggests nothing for 8 of 11 wedge strings. This shows what is suggested, not how many people search." No rank as a fixed number |
| 10 | "Owners already prefer ChatGPT to their vet; 36% use AI for pet care." | V-M5: the preference study's sample was mostly people with veterinary or medical training; the 36% is second-hand | "About a third of 2,008 US owners say they have used AI for pet care (as reported by dvm360)." Drop the preference sentence |

Also unsafe, per the verifiers' own lists: "no elimination-trial app is on Android"; "PawSolids dropped its 6.2x claim"; "pet apps arrived in ChatGPT since October"; "the handout channel is app-free" (it is 20 documents, none from a specialty practice); "October missed a Hoomanely raise"; "MyDog is gaining traction" (142 ratings, one written review); "ThePawcess has stalled"; anything about what owners on Reddit use.

---

---

## 6. The phone script for the hands-on pass

For [CUL-1777](https://linear.app/projectnyx/issue/CUL-1777). Written by the browser walk, which could see store art and web demos but could not open an app.

Written to be followed cold. Tab and button names are the ones visible in each app's store art; where a name may differ I say what to look for.

### 6.0 Before you start (once, two minutes)

**Ground rules.**
- Free tier only. If a paywall or a "start free trial" sheet appears, screenshot it and close it. Do not subscribe and do not start a trial.
- If an app demands an account before you can see anything, screenshot the wall. Going further is your call; "Sign in with Apple" with "Hide My Email" keeps your address out of it.
- Use a made-up pet. Do not enter a real pet's details or a real clinic.
- Name each screenshot as you go with the app and step, for example "PawTrial 7".

**The diary. Use exactly this in every app.**

| | |
|---|---|
| Pet | "Test", dog, 11 kg (24 lb), 4 years. In cat-only apps: "Test", cat, 4.5 kg (10 lb), 4 years |
| Food 1 | Salmon kibble (the trial food) |
| Food 2 | Beef kibble (the old food) |
| Food 3 | Chicken treat (the slip) |
| Day 1 = two days ago | Breakfast: Beef kibble. Dinner: Salmon kibble. Symptom 1: itching, moderate. Symptom 2: loose stool |
| Day 2 = yesterday | **Enter nothing. This is the skipped day** |
| Day 3 = today | Breakfast: Salmon kibble. Noon: Chicken treat. Symptom 3: vomiting, once, about 2 pm. Symptom 4: itching, severe. Symptom 5: paw licking (or ear scratching) |

**If an app will not let you enter a past date:** that is a finding. Screenshot the date control, enter Day 3 only, and reopen the app in two days for the one-minute follow-up noted under each app.

### 6.1 PawTrial (search "PawTrial"; about five minutes)

Settles: what an empty compliance segment is and whether a skipped day lowers the percent; whether the on-screen report is free; whether reminders are Pro.

1. Install and open. Screenshot the first screen. Note whether it asks for an account (its site says it does not).
2. Create the pet "Test" (dog, 11 kg). When asked for the diet, type "Salmon kibble". Set the trial start date to **two days ago**. If you cannot set a past start date, screenshot the picker and start today.
3. If it offers reminders during setup, screenshot the screen. Note whether a reminder can be turned on without a paywall.
4. On the Today screen, screenshot the whole screen before logging anything. This is the empty state.
5. Find the daily check-in (the store art shows a three-step flow, step 2 headed "SYMPTOMS" with five 0–10 sliders). Look for a way to check in for **two days ago**. Enter Day 1: itching about 5, stool about 5, the rest 0.
6. Do **not** check in for yesterday.
7. Check in for today: itching 8, vomiting or stomach about 5, licking or ears about 5.
8. Tap "Log exposure". Enter "Chicken treat", today, noon. Screenshot the entry form, then save. Screenshot the card that appears (the art shows "Exposure recorded… ask your veterinarian").
9. Back on Today, screenshot the "Diet compliance" bar and the line under it ("x of y days clean"). **This is the key screenshot.** Write down: how many segments, how many green, amber, empty, and the sentence.
10. Open the Report. Screenshot the whole report. Note the "COMPLIANCE" figure and the phrase "tracked days". Note whether a paywall appears before the report or only on "PDF".
11. Tap export or PDF once. Screenshot the paywall (the art shows $2.99 / $19.99 / $49.99). Close it.
12. Look for "Reintroduction" and tap it. Screenshot what appears (paywall or screen).

Follow-up if you could not backdate (two days later, one minute): open the app without having checked in yesterday; screenshot the compliance bar and the percent.

### 6.2 Tend & Mend, cat app (search "Cat Food & Vomit Tracker", developer Tend & Mend; about five minutes)

Settles: how few logs produce "No concern" or "Clear picture"; what a skipped day looks like in the Record; whether refused meals feed "What Works"; what the free report range is.

1. Install and open. Screenshot any account or paywall screen.
2. Create the cat "Test" (4.5 kg). Screenshot the Home screen empty.
3. Log Day 1 (two days ago) if the meal log has a date control: Beef kibble breakfast, eaten; Salmon kibble dinner, eaten.
4. Log today: Salmon kibble breakfast, eaten. Then log "Chicken treat" and mark it **refused** or "not eaten" if the app offers that. Screenshot the meal form showing the eaten or refused choices.
5. Log today's vomiting (once, 2 pm) and a loose stool. Screenshot each form.
6. Open "Meal Patterns". Screenshot the whole screen. Note any of these words and how many meals it took: "No concern", "Clear picture", "Worth monitoring", or a "not enough yet" message.
7. Open "What Works". Screenshot. Note whether a food appears after one or two logs, and whether the refused treat shows anywhere.
8. Open the Record (a grid of dots; the legend reads "Each dot is one entry. A ring is a day with none"). Screenshot. Note what yesterday looks like.
9. On Home, tap the "Mend" card and look at starting a "Vomiting" program. Screenshot the start sheet; you do not need to start it.
10. Find the vet report or export. Screenshot the range choices and any Premium lock ($3.99 a month is the listed price). Close any paywall.

### 6.3 Tend & Mend: Canine (search "Tend & Mend Canine"; about five minutes)

Settles: when "No patterns observed across your records" first appears; what the "Foods to Watch" percent measures; what "Used in analysis" excludes; whether the PDF is free.

1. Install, open, create the dog "Test" (11 kg). Screenshot Home **before logging anything**. Note whether "No patterns observed across your records" already shows on an empty log. **Key screenshot.**
2. Log Day 1 (two days ago) if you can: Beef kibble, Salmon kibble, one loose stool.
3. Log today: Salmon kibble; "Chicken treat" (mark it as a table scrap or treat if offered); one loose stool; vomiting.
4. Return to Home. Screenshot. Note the green and amber lines word for word.
5. Open "Insights". Screenshot the top counters ("Stools logged", "Used in analysis"). Note both numbers.
6. Scroll to "Foods to Watch". Screenshot. Tap a food bar and screenshot whatever explains the percent.
7. Scroll to "Table Scrap Impact". Screenshot. Note whether it says "No significant link found" with only one scrap logged.
8. Scroll to "Vet Report". Tap "1 month", then "Export PDF". Screenshot the result: a PDF or a paywall. If a PDF opens, screenshot page 1.

### 6.4 Pawsitive (search "Pawsitive Pet Health Tracker"; about five minutes)

Settles: whether a "Diet Trial" template exists in the Report Composer; what the free report range is; how the skipped day is drawn.

1. Install and open. Screenshot the first screen and any account step.
2. Add the pet "Test" (dog, 11 kg). Skip conditions.
3. Log Day 1 (two days ago; the log forms show a date field): two meals (Beef kibble, Salmon kibble), one loose stool, one symptom "itching".
4. Skip yesterday.
5. Log today: Salmon kibble; Chicken treat; vomiting; itching; one more symptom (paw licking; use a note if there is no such option).
6. Open the "Reports" tab. Screenshot the row of report types.
7. In "Weekly Care", scroll to "Week at a glance". Screenshot. Note how yesterday's column looks and the legend line "Cell color = how fully logged".
8. Tap "Report Composer". Screenshot the template list. **Key screenshot: is there a "Diet Trial" template?** If yes, open it and screenshot the document and its "Sections" tab.
9. Tap "One-Page Vet Summary". Screenshot the summary. Tap share and screenshot the options (link, image, PDF) and any Premium lock.
10. Tap "AI Care Report". Screenshot the first screen only (it may be limited or locked). Note any "written by AI" line.

### 6.5 PawSolids (search "PawSolids"; two minutes, paywall check only)

Settles: the price and trial terms an owner sees; whether anything works without paying. Its own site says the app is subscription-only, so do not expect to log the diary.

1. Install and open. Screenshot every onboarding screen up to the price.
2. Screenshot the paywall in full: every price, the trial length, the small print.
3. Look for a close button or "not now". Tap it. Screenshot what you can reach.
4. If you reach a home screen, try to log one meal. Screenshot the result or the block.
5. Stop there. Do not start the trial.

### 6.6 KOTrol (cat only; search "KOTrol"; three minutes)

Settles: whether a fresh install with nothing logged says "No urgent signals", and what the free vet report says after a skipped day.

1. Install, open, add the cat "Test". Pick the plainest health option (the art shows "Healthy — I want peace of mind").
2. Screenshot Home **before logging anything**. Note the card under the date word for word (the art shows "Calm · 0 of 13 logged · No urgent signals"). **Key screenshot.**
3. Log today's vomiting and one meal.
4. Open "Reports", then "Vet-View Report". Screenshot the top of the report: the "STATUS" tile, and the line that begins "No deviations noted on…". Note the two numbers in that line.

### 6.7 Two human references (optional, two minutes each)

**Digestly** (search "Digestly Food Allergy Diary"). Open it, screenshot the "What Digestly is not" screen and the empty Insights tab. This is the design and wording bar; nothing to log.

**Culprit: Pattern Finder** (search "Culprit Pattern Finder"). Screenshot its search result card as it appears in the store, then its first three onboarding screens and its Home. This is for the name question, not the product.

### 6.8 Two web rivals, in Safari on the phone

**KibbleLab** (kibblelab.com; three minutes; the first screen needs no account).
1. Tap "Start" or "Run a food trial". Enter the dog "Test". Screenshot each step.
2. Stop at the first screen that asks for an email, and screenshot it.
3. If no email is asked, start a trial on "Salmon kibble", do one daily check-in for today, and screenshot the check-in and the trial screen. Look for how a missed day is shown.
4. Open "kibblelab.com/sample-vet-report" and scroll all five pages; this is their example report.

**ThePawcess** (thepawcess.com; needs an account and locks after three days; your call).
1. Without an account: open "thepawcess.com/demo/slip-triage", tap "One treat / small bite", screenshot the verdict.
2. Open "thepawcess.com/demo/household-guard", type "Chicken treat", tap "IS IT SAFE FOR BAILEY?", screenshot the GO or STOP card. (I did not run this one.)
3. Open "thepawcess.com/demo/flare-forensics", tap "RUN FLARE FORENSICS" on the sample week, screenshot the ranking. (Not run by me either.)
4. If you choose to make an account: start a trial, log Day 3 only, come back in two days without logging, and screenshot the compliance number.

---

---

## 7. October's asks, answered or not

Count over 26 items (13 trip-wire rows in §15, 13 debt items in §16): **13 answered, 5 answered in part, 7 unanswered, 1 that cannot close (it is a standing caveat and it held again).**

### 7.1 §15 trip-wires

| # | October item | Lane | Verdict after verification | Open part, and what closes it |
|---|---|---|---|---|
| 1 | PawTrial: Android listing, an update past v1.0, 25 ratings, an association or allergen claim | M1 §2, M6 §2 | **DID NOT FIRE** on all four. V-M1 and V-M6 §7 item 7 confirm: v1.0 (2026-08-04), 0 ratings, its own Play link answers 404. V-H1 adds that the listing says the free version includes reminders and an on-screen report, and ships "built-in sample data" | None. 0 written US reviews `[E]` review feed for id 6793021377, 2026-12-10 |
| 2 | ThePawcess: a store listing, or third-party evidence of real use | M1 §2 | Store listing: **DID NOT FIRE**. Real use: **PARTLY ANSWERED**. M1 ran one search and found nothing. V-H1 §2 found the script behind its demo page last modified on 2026-10-23, so "stalled" (M1, M6) is not shown | One search is not a negative. Closing it takes a purchase ($39) or a named user; neither was in scope |
| 3 | Tend & Mend, PawSolids, MyDog: 50 ratings, an Android launch, or an elimination or novel-protein object | M1 §2, M6 §2 | Three verdicts. Ratings: **FIRED** for MyDog only (28 to 142; V-M1, V-M6). Android: **PARTIAL** for Tend & Mend (a "Join Android Beta" sign-up; M6 caught it, M1 wrote "iOS only"; V-M1 §2). Trial object: **DID NOT FIRE** for all three | Whether MyDog's ratings are organic was handed M1 to M2 and dropped (section C). I read the feed: 142 ratings carry one written US review (2026-10-23, 4 stars, about its photo check-up) `[E]` feed for id 6800336611, 2026-12-10. That ratio is thin evidence of use `[A]` |
| 4 | Chewy: listing gains "diet trial" or "food trial"; Symptom Tracker links to Rx-diet purchases or Modern Animal records | M3 §2 | Listing half: **DID NOT FIRE** (V-M3 confirms). In-app half: **UNANSWERED**. M3 §8 lists the in-app Symptom Tracker as not checked; chewy.com answered 429; H1 did not walk it | Install Chewy and open Symptom Tracker once. Ten minutes on a phone, inside [CUL-1777](https://linear.app/projectnyx/issue/CUL-1777) |
| 5 | Dutch: any owner logging or diet-trial follow-up | M3 §2 | **DID NOT FIRE** (V-M3 confirms). 983 ratings, no logging | None. 0 of 109 written reviews since 2026-03-16 mention a symptom log, a diary or tracking (keyword match) `[E]` feed for id 6745529739, 2026-12-10 |
| 6 | Zoetis, Merck: The Pack lists an itch, allergy or symptom score; the Numelvi tracker goes digital | M4 §2 | **DID NOT FIRE** on both (V-M4 confirms) | A same-class tool arrived from another maker and no lane read it: DOSAS, a validated online owner questionnaire for canine atopic dermatitis, built with Royal Canin (V-M6 §6, "for M4"). Confirmed `[E]` `https://www.dvm360.com/view/new-owner-questionnaire-tracks-canine-atopic-dermatitis-signs-between-appointments`, 2026-11-02 |
| 7 | Wonderdog: release notes mention logging meals, symptoms or reactions | M2 §2 | **DID NOT FIRE**. V-M2 §7 item 7: none of 16 release notes | None |
| 8 | IDEXX, Digitail, clinic AI: Vello owner check-ins; Digitail "Proactive Check-ins"; a summarizer naming owner-generated reports as input; the Covetrus and MWI outcome | M3 §2 | Vello: **DID NOT FIRE** (V-M3: its forms are pre-visit intake). Digitail check-ins: **DID NOT FIRE**. Summarizer: **PARTIAL**, narrowed by V-M3 to "0 of 8 name an owner-authored report, log or export; 3 of 8 name an owner-origin input". FTC: **FIRED** (suit 2026-11-13) | The outcome itself is **PARTLY ANSWERED**: "pending as of 2026-11-18"; the stipulated restraining order ran to 2026-12-04 and nobody read what followed. One docket read closes it |
| 9 | Hardware: PETKIT vomit detection on device pages; Kitbo vet report; Furbo or Petcube per-pet vomit attribution or vet export; a feeder that identifies the food | M4 §2 | V-M4's re-tally replaces M4's "6 did not fire, 2 partial": PETKIT **DID NOT FIRE**; Kitbo **NOT VERIFIABLE** (one post says both "launched" and "expected by end of 2026"); Furbo and Petcube **DID NOT FIRE**, with a baseline fix (both already state passive vomit alerts); feeder **DID NOT FIRE** (0 of 13) | Kitbo needs a second dated source |
| 10 | Frontier AI: ChatGPT Health family or dependent profiles; a pet plugin that logs or triages; Siri AI out of beta or with health reasoning; Gemini Spark on free or Pro; a published LLM evaluation on pet stool or vomit photos | M5 §2 | Health profiles **DID NOT FIRE**. Pet plugin **DID NOT FIRE** as worded (two directory listings, neither logs; V-M5: neither shown to be new). Siri AI **DID NOT FIRE**. Gemini **FIRED** (free in the US 2026-11-17, as "Tasks in Gemini"). Photo evaluation **DID NOT FIRE** (none found) | Siri and the Health redesign go stale about 2026-12-14 (V-M5). Copilot and Grok were outside the seven assistants read (section D) |
| 11 | Statistics: any pet app states a test and a correction, or publishes false-positive rates | M1 §2, H1 | **DID NOT FIRE** in the narrow form only. V-M1 and V-H1: Tend & Mend prints "Bayesian engine", a "confidence interval chart" and "No significant link found" | None, if the brief uses the narrow wording (section F row 2) |
| 12 | Money: an owner-facing pet-health raise of $1M or more; a Tractive price change | M6 §2, M2, M4 | Raise: **PARTIAL**. V-M6: among the raises found, none is an owner logging app; Hoomanely's $1.8M is cumulative and undated. Tractive: **DID NOT FIRE** | Completeness is still low (A2 item 5) |
| 13 | Name: a Culprit-named pet app appears | M6 §2 | **DID NOT FIRE**. V-M6 §7 item 5: 16 Culprit-named listings, none for pets | Trademark registers and other countries' stores were not read |

### 7.2 §16 research debt

| # | October item | Lane | Verdict | What it would take |
|---|---|---|---|---|
| 1 | No competitor installed or bought | all | **UNANSWERED.** Every lane and every verifier says nothing was installed. H1 §5 leaves a five-minute phone script | A phone and about an hour: [CUL-1777](https://linear.app/projectnyx/issue/CUL-1777). Five questions in this file wait on it: A1 rows 2 and 4, section B rows 5, 9 and 10 |
| 2 | Absolute App Store keyword popularity; the Google Trends ratio | M6 | **UNANSWERED**, and the proxy got weaker. V-M6 §2 row 1: an autocomplete "echo" also returns the exact title of a zero-rating app, so it is not a volume signal | An Apple Search Ads account for popularity scores, and one Trends pull. Neither is possible without an account |
| 3 | Build state unreadable | A1 | **PARTLY ANSWERED.** A1 inferred build 62 from retained logs. The build history, the 2026-08-29 build number and the tester list are still unread | The PM reads the build dashboard and the tester list: five minutes |
| 4 | OpenAI claims at snippet level; free-tier scheduled tasks | M5 | **ANSWERED.** Free since 2026-08-25, three tasks. V-M5 confirms and adds "may pause if inactive" | None |
| 5 | Funding completeness | M6, M2, M3 | **PARTLY ANSWERED.** V-M6 widened the list from two trade round-ups; funding databases refused; a $1.7M lead (Petwealth) was not read | A funding-database login |
| 6 | Reddit coverage partial; quotes not re-fetched | M5, M6 | **UNANSWERED, and worse than October.** No lane and no verifier read a single thread (V-M6 §3). No lane read a store review either (M2 §8, H1) | Partly closed in section E by other routes. Reddit itself needs a logged-in browser |
| 7 | AI-vet shelf count (the curated 67) not reproducible | M2 | **ANSWERED with a new baseline.** 49 owner-facing AI vets in the top 12 for 15 terms, of 126 listings; V-M2 reproduced every count. October's 67 cannot be compared | None. State the new denominator |
| 8 | Vendor accuracy figures: IAMS PoopScan 90% on 14k images; Joii 81% | M3, M5 | **UNANSWERED.** IAMS PoopScan appears in none of the 17 reports. Joii's 81% is NOT VERIFIABLE (M3 row 19: page 404; M5: snippet) | Fetch each vendor's primary page, or drop both figures from the brief |
| 9 | Device outcomes at code level only: EXIF removal, password reset, wrong-password deletion | A1, V-A2 | **UNANSWERED.** Password reset is "fixed in code, not verified on a device"; deletion re-auth HELD in code, live NOT SETTLED (V-A2 row I1). EXIF removal appears in no report | Three checks on a device, on the current build |
| 10 | CI enforcement: branch-protection reads refused | A1 | **ANSWERED.** The reads were answered this time: no branch protection, no ruleset, checks not required. No verifier re-checked it | None |
| 11 | Tractive's pre-close price | M4, M6 | **UNANSWERED.** Today's prices equal October's; the pre-close price was not found | An archived copy of the pricing page from before the close. No lane fetched an archive |
| 12 | Sweep not saturated | all | **STILL TRUE.** Verifiers found misses in every market lane: Amaeru and LittlePetApp on Play, KOTrol's elimination calendar (V-M1); Sereno's lab reader, PetSage, Pawlio (V-M2); Every Wag Care Connect, DOSAS (V-M6); Copilot, Grok (V-M5); SiiPet LitterLens (V-M4). I add the insurers' apps (section E2) | Cannot close. Say so in the brief |
| 13 | The 2026-09-16 appointment: did the vet see the report | none | **UNANSWERED.** Only the PM knows. A2's ledger describes the evidence as one clinic, an older report, relayed by front-desk staff | One question to the PM |

---

---

## 8. How to re-run

**The store snapshot.** `scripts/competitive/snapshot-cli.ts` reads Apple's public search interface and writes a snapshot of `scripts/competitive/watchlist.json` (175 listings, 29 search terms on 2026-12-10). Two snapshots diff from a file:

```bash
node --no-warnings --experimental-strip-types scripts/competitive/snapshot-cli.ts snapshot scripts/competitive/watchlist.json scripts/competitive/snapshots/<date>.json
```

```bash
node --no-warnings --experimental-strip-types scripts/competitive/snapshot-cli.ts diff scripts/competitive/snapshots/2026-12-10.json scripts/competitive/snapshots/<date>.json
```

Behind a proxy set `NODE_USE_ENV_PROXY=1`. The interface allows about 20 calls a minute per address; the tool throttles and caches. Search order from this interface is not what an owner sees in the store.

**Our own claims.** The probes behind §1 imported the real modules (`supabase/functions/generate-signal/detection.ts` and `phrasing.ts`, `_shared/incident-analysis.ts`, `generate-report/render.ts`, `ask/answer.ts`, `lib/dietTrialCard.ts`, the analysis cards) and printed what they returned for a hand-built finding. They assert nothing, so they are evidence and not tests: a fix for a defect in §1 needs an asserting test in the repo. Deno probes ran as `deno test --allow-all --no-check --cached-only <probe>` with `DENO_DIR` outside the repo; jest probes ran with a throwaway config whose `rootDir` was the repo.

**The evidence rule.** A rival counts as shipping only with a live store listing or a first-party source dated within 90 days of the pass. A "nobody does X" claim needs a second, targeted search and a stated denominator.
