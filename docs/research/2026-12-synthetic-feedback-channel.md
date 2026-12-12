# Synthetic owners as a feedback channel: what simulation can say about love, hate and requests

**Date:** 2026-12-12 · 🧊 **Frozen** (a dated evidence capture; correct it additively with a dated §V section at the foot, never in place) · **Written for:** [CUL-3163](https://linear.app/projectnyx/issue/CUL-3163)
**Claim tags:** **[E]** external evidence, URL given · **[R]** repo fact, path given · **[M]** measured in this session, method given · **[J]** judgment, not evidence
**A delta, not a re-tell.** The validity table, the failure modes and the sample-size reasoning are in [`2026-10-synthetic-user-testing.md`](./2026-10-synthetic-user-testing.md); read it first. This brief covers what was published or measured since, and the three things the October brief did not ask: can simulated owners predict what real ones will like, what they will ask for, and how they will use the app over time.
**The program built on this evidence** is Part 2 of [`docs/synthetic-testing-protocol.md`](../synthetic-testing-protocol.md) (living).

---

## TL;DR, plain English

The question (PM, 2026-12-12): if we simulate the first owners to download Culprit, each with a different pet and a different reason for coming, what will they love, hate and ask for, and can that become a standing source of feedback?

1. **Love and hate: no.** In the largest test so far, simulated users picked the same favourite as real users in 53% of 78 real preference tasks, and richer personas did not help (§1.1). A simulated "they loved it" carries no information.
2. **Requests: only the obvious ones.** Models repeat the commonest answer and lose the long tail; the best model in one benchmark covered under half of what real people actually raised (§1.2). Real owners have already written down what they want from apps like this one, and this container can read it (§3.2). That is a better source than any simulation.
3. **Misreads, dead ends and missing things: yes**, as October found, when each is checked against the real app.

So a simulated owner is useful when it is tied down at both ends: to something a real owner said, and to something true about the app. Two things measured here change what is practical. A default subagent in this repo already knows the whole manual, so it cannot play a first-time owner (§3.3). And the real app can now be photographed inside this container, so a panel no longer waits on the PM's phone for layout (§3.4).

---

## 1. What the evidence says about the three new asks

### 1.1 Love and hate: preference and attitude

| Study | What was compared | Result |
|---|---|---|
| Kuric, Demcak & Krajcovic, May 2026, "Distorted Perspectives of LLM-Simulated Preferences: Can AI Mislead Design?" [E] https://arxiv.org/abs/2605.18311 | 29 real UXtweak preference tests (2,073 participants, 78 tasks) replayed with GPT-4.1, plus GPT-5.2, sampling and persona variants | "Chi-squared tests return different distributions in 44% tasks, with 53% agreement on the first choice." Detailed personas did "not systematically improve the generated preferences": the detailed and the generic persona variants differed from real users in 44% and 46% of tasks, no significant difference (the two readings of the paper made for this brief disagree on which figure is which). Simulated choices were more evenly spread than real ones (normalized entropy 0.93 against 0.86). Same lab as October's first-click study |
| Peng, Toubia et al. (23 authors, Columbia), "Digital Twins as Funhouse Mirrors: Five Key Distortions", v5 April 2026 [E] https://arxiv.org/abs/2509.19088 | Twins of 1,784 people, each built from that person's answers to about 500 questions, across 19 pre-registered studies and 164 outcomes | Twins "correlate weakly with human responses (average r = 0.20)" and are "only modestly more accurate than those from the (homogeneous) base LLM". The five distortions: insufficient individuation, stereotyping, representation bias, ideological biases, hyper-rationality |
| NN/g, Banawa, 2026-10-16, "Synthetic Users vs. Human Respondents: Same Conclusion, Less Variation" [E] https://www.nngroup.com/articles/synthetic-users-vs-human-respondents/ | 120 synthetic respondents (Synthetic Users platform) against 604 human professionals on one open question | Same headline answer. 84% of synthetic answers used the dominant term against about 70% of humans; humans gave more than 50 distinct labels, synthetic respondents "collapsed onto a dozen". "Treat synthetic findings as a starting point rather than as evidence of what users think, say, or do." |
| Chidichimo et al., Sept 2026, "Artificial Societies Benchmark" [E] https://arxiv.org/abs/2609.30030 (three of four authors work for a synthetic-research vendor) | 9 models against 20 human sources on 11 tests | Models "answer too consistently, compress response scales, and alter relationships between traits". Doing well on one test "does not establish fidelity in the others", and behaviour needs its own validation |
| Maier et al. (PyMC Labs with Colgate-Palmolive), Oct 2025, semantic similarity rating [E] https://arxiv.org/abs/2510.08338 | 57 personal-care concept surveys, 9,300 human responses | Asking for free text and mapping it to a scale reached 90% of human test-retest reliability, where asking the model for a number directly did not. An interested party, a mature product category, and a ranking of concepts, not a verdict on one new app |

[J] The one favourable result (Maier) is the narrowest: ranking toothpaste concepts in a category the model has read about for years. Its method lesson transfers (ask for words, never a number). Its accuracy does not. For one new app in a small category, a simulated preference is close to a coin flip, and it comes with fluent reasons attached.

### 1.2 Requests: what will they ask for?

| Study | What was compared | Result |
|---|---|---|
| Wang, Li & Lin, May 2026, ConsumerSimBench [E] https://arxiv.org/abs/2605.17079 | Models write the comments a real crowd would post on 1,553 real trending topics; scored against 23,122 things real people raised (RedNote, 2025) | Best model 47.8%; "GPT-5.2: 35.8%, Claude-Opus-4.6: 32.8%". A structured reasoning prompt "decreases coverage". "Frontier LLMs remain far from reliably predicting what consumers will actually care about." One platform, one language, an LLM judge |
| NN/g, Banawa 2026 (above) | | "If you need only the most common response, synthetic data may be sufficient." "If you need to uncover less-common responses ... you need human participants." |
| Ataei et al. (Autodesk Research), 2024, Elicitron [E] https://arxiv.org/abs/2404.16045 | 20 simulated users walk a product scenario step by step (action, observation, challenge), then are interviewed for needs | Surfaced needs nobody stated directly; the authors report more of them than conventional interviews in an earlier published human study. That baseline was not re-run and no statistical test against it was possible, and the authors note that "prioritizing latent needs remains a designer's task" |
| Son et al. (UC Davis), Nov 2026, user-centric mobile testing [E] https://arxiv.org/abs/2611.06922 | Personas "constructed from real reviews of entirely different applications" (about 250 reviews become 40 to 50 personas) drive an agent through 10 commercial Android apps and write synthetic reviews of what they met | Covered 64.1% of 3,012 features that real descriptions and reviews mention. No human check of the personas or the generated reviews |
| Maiorano, June 2026, proxy-validated micro-simulations [E] https://arxiv.org/abs/2608.13563 (single author) | Simulated friction themes against six public corpora of real complaints (app reviews, support tweets) | Weak overlap that was "systematically unstable under resampling". Useful as an idea (score a simulation against public complaints), not as a result |

[J] Read together: a simulation run without real input returns the requests anyone could guess, and misses most of what real people raise. The two studies with something to show both started from real reviews or walked a real scenario. The model works as a reader that carries real owners' needs across to a new app; it does not originate them.

### 1.3 "Using the app in different ways": behaviour over time

- **Stated and done come apart, and simulations report the stated.** In twelve industry what-if cases with simulated cohorts, about 98% called a cheaper intro offer a good deal and about 51% said they would subscribe; the authors frame every result as "directions for subsequent human testing with rationale rather than validated predictions of real-user behavior", and say cohorts "do not estimate population proportions" (Zhu et al., Nov 2026, no human comparison, a possibly interested party) [E] https://arxiv.org/abs/2611.14700.
- **Simulated people do not change their minds or drift.** Humans gave a different answer to a paraphrased question about 15% of the time; eight of nine models never did. About 48% of human belief sequences showed a decrease; no model sequence did (Chidichimo et al., above) [E]. A simulated week has no forgetting, no boredom and no bad Tuesday.
- **No study found validates simulated retention or diary behaviour against real diaries** [E, searched 2026-12-12; one design-stage paper reports a simulated retention curve with no real comparison]. October's rule stands: reasons someone would stop, never rates.
- **Comparing two versions with simulated users is not a clean experiment.** Changing the stimulus also shifts who the simulated person is ("user drift"), which biases the comparison. The fix: pin down more of the persona before the stimulus is shown, and check outcomes that should not move (Lin et al., May 2026) [E] https://arxiv.org/abs/2605.20767. October's protocol already tests variants between subjects; this is why the card must be fixed first.

---

## 2. What makes a simulated finding worth acting on

### 2.1 Where the persona comes from matters more than how rich it is

- **The more of a persona the model writes, the more biased the result.** Personas sampled from census data with no model-written text were the least biased; each added layer of model-written description pushed simulated election results further one way, across three elections and six models (Li, Chen, Namkoong & Peng, NeurIPS 2025) [E] https://arxiv.org/abs/2503.16527. Their advice: decide which attributes matter, and calibrate them to real joint distributions.
- **Personas alone barely move accuracy.** A twin with 500 answers was not significantly more accurate than one with demographics only (Peng et al., above), and detailed UX personas did not improve preference (Kuric et al., above) [E].
- **Real text does.** Buyers each given one real review's text (never its star rating) and scored against the held-out half of the reviews reached a per-product correlation of 0.60, with the simulated mean 3.96 against a real 4.20 (Choi et al., COLM 2026) [E] https://arxiv.org/abs/2604.04468. This agrees with October's strongest lever (Park 2024; Arora's 16 pet-owner transcripts).
- **The industry now names the distinction.** A standards body launched on 2026-11-25 sorts synthetic research products into six types (digital twin, derived or grounded persona, derived or grounded panel, sample boost) by "who does it speak for, and what data is it built from" [E] https://syntheticdatastandard.org/publications, and plans a certification (SDX-1) for "fidelity, transparency and bias handling" [E] https://www.research-live.com/article/news/industry-group-launches-synthetic-data-certification/id/5155196. Its definitions sit behind a form and were not read.

[J] So a seat should be assembled from a short list of real attributes plus a few real owners' lines, and the model should write as little of the biography as possible. A long, vivid, invented backstory makes the output more believable and no more accurate (Kuric's phrase in October: "inflating believability").

### 2.2 Spread has to be designed in

- Simulated answers cluster (§1.1). Asking for a set of answers with stated probabilities, instead of one answer, raised diversity 1.6 to 2.1 times in creative and dialogue tasks (Zhang et al., ICML 2026, "Verbalized Sampling") [E] https://arxiv.org/abs/2510.01171. NN/g's caution applies: prompting for variety "does not guarantee the variety is representative".
- Zhu et al. (above) name the sampling choices: mirror reference data, balance across segments, oversample, go broad, or stress test. Before launch there is no reference data on who arrives, so a panel can be balanced or a stress test, and cannot be a sample [J].

### 2.3 How a channel earns trust: calibration

- **Held-out real text.** Build seats from half of a real corpus and score predictions against the other half (Choi et al., above) [E].
- **Mixed designs.** Once real responses exist, simulated ones can be combined with them validly: a small human sample corrects the bias in a large simulated one (Broska, Howes & van Loon, *Sociological Methods & Research* 2025) [E] https://ideas.repec.org/a/sae/somere/v54y2025i3p1074-1109.html. This is the published route from "problem finder" to numbers, and it needs real owners first.
- **No test transfers.** Passing one validity test "does not establish fidelity in the others" (Chidichimo et al.) [E]. A channel calibrated on comprehension is not thereby calibrated on requests.

---

## 3. This repo since October

### 3.1 Two panels ran [R]

| | Panel 1, the AI consent (`docs/consent-panel-1-2026-10.md`) | Panel 2, the store page (`docs/store-page-panel-2-2026-10.md`) |
|---|---|---|
| Shape | 8 personas × 3 runs, pre-registered, one isolated verifier; a second round of 12 runs on the fixed mock | 8 × 3, pre-registered, one isolated verifier |
| What it found | A read that flags nothing was taken as an all-clear in 17 of 21 runs; no frame said the AI is not a vet check. Fixed in the mock before the client was built | "Find triggers" read as "the app finds the cause" at the search card, confirmed; cats never named; the pre-vet owner shut out by the listing's first line |
| What went wrong with the method | One card carried an opinion about the app ("if the app seems to want it") and two runs echoed it | Three cards primed the reading they then produced; 3 of 12 findings died as artifacts of draft stand-in frames; one question on the sheet differed from the pre-registration |
| Grounding | Voice packs "thin this round: Reddit is blocked to the crawler" | Two to three paraphrased lines per card |

Both produced verified, cheap fixes before code or listing was locked. Both met the same two weaknesses: the card leaking into the answer, and thin real-owner grounding. Panel 1's session record proposed a card rule ("never an opinion about the app under test") that was not yet in the protocol. Nothing has been calibrated, because the app has not launched.

### 3.2 Real owner voice is reachable, and partly read [R] [M]

- `docs/research/2026-12-competitive-evidence.md` §4.1 (2026-12-10) read 1,271 written US App Store reviews across 12 apps, 771 of them on pet apps. Its findings are real owners' words: price and paywalls draw the one-star reviews (14 of 47 low-star reviews on three trackers; another 14 name bugs or lost data); owners resent data held behind a paywall; about 10% of tracker reviews name a vet; the tool they left is a notes app or a spreadsheet; some run a chronic condition (IBD, diabetes) in a general tracker; AI decoration on a tracker is resented [R].
- Those were keyword counts on reviews cut at about 400 characters. No pass has yet coded them into what owners ask for, by kind of owner [R].
- [M] The public review feed answers from this container: HTTP 200, 50 reviews a page, 10 pages, for two apps on `scripts/competitive/watchlist.json` (2026-12-12). 12 of the 14 small wedge rivals have no written US review, so the corpus is adjacent apps (general pet trackers, human symptom diaries), rarely a direct rival [R].
- Still unreachable: Reddit, Facebook groups, Google Play reviews [R, same brief].

### 3.3 A default subagent is not naive [M]

Four probes, 2026-12-12, each asked to answer from its context alone with no tool call:

| Agent type | Sees the manual (`CLAUDE.md`)? | Sees the skill list? | Other |
|---|---|---|---|
| `general-purpose` | **Yes, in full.** It quoted the brand principle and the n=1 invariant word for word and named Jordan, Sam and Dr. Chen | yes | the memory index |
| `Explore` | No | Yes: it named Jordan and Sam and "the n=1 escalate-but-never-reassure asymmetry" from skill descriptions | the memory index |
| `pm-feature-review` (`omitClaudeMd: true`, tools Read, Grep, Glob) | **No** | **No** | the memory index (a few one-line titles), the working directory |
| `panel-seat` (`omitClaudeMd: true`, tool Read; added this session) | **No** | **No** | the memory index (three one-line titles), the working directory. No persona, no safety principle, no name or email |

The panel records say each participant "saw only its card and the rendered frames" and do not name the agent type. If a general-purpose agent was used, every participant also carried the product's principles and both safety invariants, which makes correct teach-back answers even weaker evidence than the records say. It does not weaken the misreadings found: those survived a reader who knew too much. [J] A seat needs an agent type that omits the manual and has no search tool.

The `panel-seat` agent this session added is built to that shape. A new agent type loads only when a session starts: two launches in the session that wrote it returned "Agent type 'panel-seat' not found", and it became available after the session's worker restarted, when the fourth probe ran [M]. One leak remains. Every agent in a session is handed the index of the session's memory notes, and its three titles here name the brand ("Culprit"), a "PM" and "the Signal". A seat therefore knows a little product vocabulary before it sees a screen, and the repository's name from its working directory. A round states that, and a teach-back that turns on the app's name or on those words is discounted.

### 3.4 The real app can be photographed here [M]

October's §2.5 said this container cannot run the app. Since then `scripts/web-capture` (CUL-1895, CUL-2150) builds the real app for the browser and photographs it on the device-pass fixture account, at phone widths and iOS text sizes. [M] On 2026-12-12 the signal step, the web build and the capture all completed in this container (exit 0 each), using the commands in `scripts/web-capture/README.md`: **68 screens at 390 points wide, none reported unsettled** [M]. The capture set covers Home for three fixture pets, History, the incident screen in four read states, logging, Foods, the trial, Patterns, vet visits, settings, onboarding and the signed-out screens [R, `scripts/web-capture/capture.mjs`].

What it is not: a phone. Motion, haptics, permission prompts, the camera and anything native are absent, and the README records one layout fault a browser could not show [R]. A panel that needs those still needs the PM's captures or the simulator job (`.github/workflows/sim-smoke.yml`, which films one real flow on a Mac runner).

### 3.5 One dry run of one seat [M]

To learn what a seat returns before any round of record, one sheet was run once on 2026-12-12: an owner who shares a dog's care with a partner, three evening tasks (record tonight's tablet, check whether the dog was fed this morning, find her last weight), six real captures revealed in order, a glance image before each. It ran on an `Explore` agent as a stand-in, which §3.3 shows is not naive. There was no pre-registration and no isolated verifier, so nothing below is a finding. It is a measurement of the method.

The seat opened only the twelve named images, kept a diary, quoted labels, and gave no praise and no ratings. It raised nine things. Sorted afterwards by the author against the code and the staging:

| What the seat raised | What it was |
|---|---|
| A safety banner about a second pet "I don't have" | **Staging fault.** The card said one dog; the fixture account holds four pets |
| The tablet page "has no way to say I gave it tonight" | **Staging fault.** The file staged for that task was the medication's own page (`/medication/<id>`), not the path that records a dose |
| Could not find the vet report | **Staging fault.** The screen that holds it was not among the six |
| A cut-off email that "is not mine" | **Staging fault.** The fixture account's address |
| No way to see who fed her, or to add a second carer | A Gap candidate. Real owners ask for exactly this in the reviews on file (competitive evidence brief §4.1). The app side was not checked |
| Nothing visible about taking the records away | A Gap candidate with the same real source (records held behind a subscription). The app side was not checked |
| The weight page says "No readings yet" straight after the profile showed a weight, and offers no way to add one | Checkable. `app/weight-history.tsx` renders that empty state with no action; whether that is a defect is a design call, not made here |
| "6 timed of 11 episodes" not understood | A Misread candidate on Home. Unverified |
| "you watched and rated" not recognised as something the owner did | A Misread candidate on Home. Unverified |

Four of nine were the stimulus, not the app. Panel 2 lost 3 of 12 the same way to draft stand-ins (§3.1); real captures do not remove the problem, they move it to the card and the path. Two rules follow for a round: the card must describe the account the captures show, and each task's staged path must be walked against the app's real route before a seat sees it. Both are now in the protocol (§9 step 2).

---

## 4. What a feedback channel built this way still cannot tell us

| Tempting report | Why it carries nothing |
|---|---|
| "Six of eight simulated owners loved the Signal." | Preference agreement with real users is about a coin flip (Kuric 2026) |
| "The top request was reminders." | It is the most common answer in the model's reading, with the tail removed (NN/g 2026; ConsumerSimBench). A real review saying so is evidence; a simulation saying so is an echo |
| "Chronic-condition owners are 30% of the panel, so…" | A balanced panel has no proportions (Zhu 2026) |
| "Nobody quit during the simulated week." | Simulated people do not drift, forget or change their minds (Chidichimo 2026) |
| "Version B tested better than version A." | The stimulus shifts the simulated person (Lin 2026); direction at best, never size |
| "The panel was right about the store page, so trust it on features." | No validity test transfers (Chidichimo 2026) |

---

## Sources

**New since the October brief**
- Kuric, Demcak & Krajcovic 2026, preference tests: https://arxiv.org/abs/2605.18311
- Peng et al. 2025 to 2026, digital twins: https://arxiv.org/abs/2509.19088
- NN/g, Banawa 2026: https://www.nngroup.com/articles/synthetic-users-vs-human-respondents/
- Chidichimo et al. 2026: https://arxiv.org/abs/2609.30030
- Wang, Li & Lin 2026, ConsumerSimBench: https://arxiv.org/abs/2605.17079
- Zhu et al. 2026: https://arxiv.org/abs/2611.14700
- Lin et al. 2026: https://arxiv.org/abs/2605.20767
- Son et al. 2026: https://arxiv.org/abs/2611.06922
- Choi et al. 2026, RetailSim: https://arxiv.org/abs/2604.04468
- Maiorano 2026: https://arxiv.org/abs/2608.13563
- Research Live, 2026-11-25, Synthetic Data Standard: https://www.research-live.com/article/news/industry-group-launches-synthetic-data-certification/id/5155196

**Older, not in the October brief**
- Ataei et al. 2024, Elicitron: https://arxiv.org/abs/2404.16045
- Li, Chen, Namkoong & Peng 2025: https://arxiv.org/abs/2503.16527
- Maier et al. 2025, semantic similarity rating: https://arxiv.org/abs/2510.08338
- Zhang et al. 2025 to 2026, Verbalized Sampling: https://arxiv.org/abs/2510.01171
- Broska, Howes & van Loon 2025: https://ideas.repec.org/a/sae/somere/v54y2025i3p1074-1109.html

**How these were read.** Fetched on 2026-12-12 (the abstract page, and the HTML full text where the abstract lacked the number): Kuric, Peng, Chidichimo, Wang, Zhu, Lin, Son, Choi, Maiorano, Ataei, Li, the NN/g article and the Research Live article. Read only as search-result excerpts of the abstract: Maier, Zhang, Broska. Long pages were read in part: the figures for Peng (accuracy by persona type), Zhu (the case figures and the longer quotations), Chidichimo (the paraphrase and belief figures), Choi (the held-out design) and Ataei (the experiment details) came through a model-made summary of the later text, not verbatim; check the paper before printing one. One Springer chapter on "Active Personas" was behind a login and is not cited.

**Repo (read for this brief)**
- `docs/research/2026-10-synthetic-user-testing.md`, `docs/synthetic-testing-protocol.md`, `docs/consent-panel-1-2026-10.md`, `docs/store-page-panel-2-2026-10.md`, `docs/sessions/2026-10-12-cul-1833-consent-panel-1.md`, `docs/sessions/2026-10-13-cul-1831-store-page-panel-2.md`
- `docs/research/2026-12-competitive-evidence.md` §4.1, `scripts/competitive/watchlist.json`, `scripts/competitive/snapshots/2026-12-10.json`
- `scripts/web-capture/README.md`, `scripts/web-capture/capture.mjs`, `.github/workflows/sim-smoke.yml`, `.claude/agents/pm-feature-review.md`, `.claude/commands/design-critique.md`
