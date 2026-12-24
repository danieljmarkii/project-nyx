# Competitive research with AI agents: how others run it, what is measured, and how to turn it into work

**For:** [CUL-3346](https://linear.app/projectnyx/issue/CUL-3346). Evidence behind `docs/culprit-competitive-pilot-2026-12.md`, frozen 2026-12-23. Part 1 is practice and accuracy. Part 2 is table stakes, prioritising, the handoff and page design. The accuracy figures in [14], [15] and [17] and the two app feature studies were re-read at the source by the commissioning session.

# Part 1. Practice and accuracy

Research date 2026-12-23. Tags: **[E]** I opened the page and it says this. **[S]** search snippet only. **[A]** my inference. **[T]** I ran the test myself today. Numbers in square brackets point to the source table.

## The short answer

The best-measured lesson of 2026 is that **research agents mostly fail at reading, not at finding.** They cite pages they never opened, then state conclusions more firmly than the page does. More searching makes this worse. The fixes that have been measured are cheap: open the page, copy the exact words into a record, tell the writer to calibrate, and have a separate checker attack only the claims a decision rests on.

The second lesson comes from practitioners and vendors, and is argued more than measured: **keep a standing record and report what changed**, rather than writing a fresh landscape each time.

---

## 1. What practitioners actually do

I read skill files where I could. Most public "competitive analysis" skills are report templates. These are the ones with something structural to borrow.

**Browserbase `competitor-analysis`** [1] has the best structure I read. [E]
- *Research yourself first, at the same depth as rivals.* Your own row in the table may not be filled "from memory".
- *A person confirms the rival list before the expensive step.* It shows pass, unknown and rejected candidates.
- *A capped fact-check.* The authors logged a real failure: the table said a security certificate was unique to the user's company, and checking showed three rivals had it too. Their phrase is that the model "will hallucinate moats". They also logged the opposite failure: checking all 231 cells got stuck past 111 tool calls. The default is now 25 calls, spent only on cells that carry the story.
- *Order matters.* Strategy text is written after the fact-check, from surviving facts only.

**daymade `competitors-analysis`** [2] compares open-source rivals. [E] It says a feature table or "a list of features to borrow" is not a landscape. Each judgment needs the evidence, the choice it implies, the cost, another explanation, and **the observation that would overturn it**. "No change is warranted" is a valid result. Later runs open with "Decisions changed by the evidence".

**Enterpret's PM skill** (June 2026) [3] is the simplest version of a living record: three files, one of which is `PREVIOUS.md`. [E] The first run is a full teardown; "every one after it should be a delta". Prices need a URL and a check date. Positioning is quoted, never paraphrased. A weakness needs two sources. A blocked page is reported as a gap.

**Chris Lema** (Jan 2026) [4] saves dated company profiles; a "trend" skill reads across the dates. [E]

**Sachin Rekhi** (Mar 2026) [5] sends a browser agent to each live pricing page, because Deep Research and ChatGPT gave him "woefully out of date" prices. It is slower. [E]

**Anthropic's own plugin** [6] has two versions. The product-management one is a report template with little on dates or checking. The sales one is stricter: state sample sizes, separate "blank" from "not queried", and "a quiet week is one line, not padding". [E]

**Zapier and GoTo** (Nov 2026, told by their vendor Crayon) [7]: both run agents that check *existing documents* against new facts, daily or weekly, instead of writing new ones. [E, vendor-reported]

**Missing from all of this:** I found no practitioner who measured whether the work changed a decision, or how often it was wrong. Time savings are self-reported.

## 2. What competitive-intelligence vendors do that a one-off report cannot

| Capability | Who, and status | Worth copying? |
|---|---|---|
| **Redline the old document.** An agent compares hand-written content with newly tracked facts and proposes edits with the reason and source. A person accepts or rejects. | Crayon Refresh, SHIPPED 4 Nov 2026 [8] [E] | **Yes.** The best idea in the category, and free with files in git. |
| **Keep watching after the chat ends.** Page monitors set up by an agent, with a plain summary and an important/not-important flag against your own rule. | Visualping Reports, SHIPPED 12 Mar 2026 [9]; MCP server live on every plan including free [10] [E] | **Yes, small.** Free tier reported as 5 pages, 150 checks a month [11] [E, third party]. |
| **Tie rival moves to won and lost deals.** Call recordings, CRM records, buyer interviews. | Klue [12], Crayon. SHIPPED [E] | **Not yet.** No sales calls exist. The stand-in is beta-tester words and rivals' reviews. [A] |
| **Answer inside your AI tool, with citations.** | Klue, Crayon, AlphaSense. SHIPPED [7][11][12] [E] | No. Built for business software and finance. [A] |

I could not confirm 2026 agent releases for Kompyte or Contify from their own pages. Parano.ai's features appear only in third-party listings. [S]

Two cautions. Volume is the default outcome: Visualping says about 1 in 3 of its 1.7 million monitors detects a change each month (vendor-reported) [9] [E]. And these tools are a security exposure: on 12 June 2026 attackers used Klue's stored access tokens to take customer data from Salesforce, Gong and other linked systems, and FINRA lists more than a dozen affected firms [13] [E].

## 3. Architecture and measured accuracy

**Citations look better than they are.** Across 14 models and 130 research questions, links worked and pages were on-topic most of the time, but the page supported the specific claim only 39–77% of the time for frontier models [14] [E]. An AI judge did the scoring, spot-checked by people on 50–100 judgments.

**More searching made facts worse.** In the same paper, going from 2 to 150 tool calls dropped factual support from 78.6% to 16.7% for GPT-5.4 and from 80.0% to 57.9% for Claude Opus 4.6. Links and relevance stayed above 92% throughout, so the report still *looked* well sourced [14] [E]. The text I read does not give the number of questions in that sub-test, so trust the direction more than the exact figures.

**Agents cite pages they did not open.** An October 2026 paper traced this directly: Sonnet 5 opened 34 of the 1,458 documents it cited (2%); another agent opened 95 of 496 (19%) [15] [E].

**What helped, measured** (same paper, 61 questions, academic topics) [15] [E]:

| Change | Overstated claims, Sonnet 5 | Overstated claims, second agent |
|---|---|---|
| Baseline web search | 61% | 29% |
| Full page text **plus** instructions to calibrate | 25% | 12% |

Neither change was enough alone. A second result matters for cost: asking a model to "revise" with no new evidence did almost nothing (+0.4 and +1.1 points, not significant). Revising against *extracted evidence* gained 4.4 and 12.0 points, using a fifth to a tenth of the tokens of the full documents.

**Checking links by script works.** Deep-research agents invented 10.7% of their URLs against 4.8% for ordinary search-backed models. A link checker cut dead links from 4.9–16.0% to under 1% [16] [E]. It proves the page exists, not that it supports the claim.

**Checkers beat authors, people included.** PhD-level experts labelling claims cold were right 60.8% of the time. As *auditors* of disputes that came with evidence, the benchmark reached 90.9%. The best AI checker reached 83.4%, against 58.5% for the best older pipeline, at about **$1.16 per claim**; checking five claims at a time cost less and scored 77.9% [17] [E]. That price is why checking must be rationed. **For the PM: rule on a short list of disputes; do not proofread the whole report.** [A]

**Over-spawning.** Anthropic reports multi-agent research uses about 15 times the tokens of a chat, and early versions spawned 50 subagents for simple questions. Its own guide is 1 agent for a fact, 2–4 for a comparison, more than 10 only for complex work with clearly divided jobs [18] (June 2025) [E]. It beat a single agent by 90.2% on Anthropic's own test. But a controlled study of 260 set-ups found results from +80.8% on work that splits cleanly to −70.0% on step-by-step work, and that teams without a central check tend to spread errors more [19] [E]. A Stanford paper found single agents match or beat teams on multi-step reasoning when both get the same thinking budget [20] [E].

So **split the gathering, not the thinking.** Rivals and sources divide cleanly. Judgment about what to build should be written by one agent that sees everything. [A]

## 4. Signals beyond the store listing

**App Store history, free, no account.** [T] I tested three pet apps today.
- Apple's lookup address returns version, release date, rating count, screenshots and release notes.
- The public store page listed 25 past versions for each app. But 25 Tractive releases carried only **3 distinct notes** and 25 Fi releases carried **1** ("Bug fixes and performance improvements"). DogNote had 17 distinct, useful notes. *Release notes work for small rivals and are nearly blank for the leaders.* For those, compare saved screenshots, in-app prices and listing text between runs. [A]
- The public review feed holds up to 500 recent reviews. It **returns empty pages at random while reporting success**: with up to three tries per page I got 400 for Tractive and 350 for Fi. Any script must retry and print the count, or a run will quietly rest on a partial sample.

**Reviews.** Best used for the owner's own words about why they left or stayed. Always give the count, date range and star mix. One 2025 study found about 20% of reviews have stars that disagree with the text [21] [S], so do not filter by stars alone.

**Reddit is closing.** It ended RSS feeds on 13 November 2026 and is moving its data interface to paid-only access [22] [E]. Reports put the final public cut-off in March 2027 [S]. Plan on search snippets or a person reading threads, not mirrors, which run against the site's stated policy. [A]

**Using the rival's app.** No agent can do this in the iOS Simulator, because App Store apps cannot be installed there [23] [E, third party]. It takes a real phone. A Claude Code plugin that walks onboarding on a real iPhone exists [S; not opened, see Limits]. Reliability is modest: the best agent finished 52% of tasks on a June 2026 iPhone benchmark [24] [E]. The practical version is a person tapping and recording while the agent takes notes from the recording. [A]

**Screen libraries.** Mobbin opened its library of over 600,000 screens to AI agents (paid plans) [25] [E]. That suits *adjacent* apps. I did not check its pet coverage.

**Job posts.** Epoch AI finds them "imperfect" and most useful when they reveal a new bet, not an upgrade to an existing product [26] [E]. Check quarterly, funded rivals only. [A]

**FDA filings are close to useless here.** Animal devices need no FDA premarket approval, and makers of animal-only devices need not register [27] [E]. Human health filings may still show where adjacent products are heading. [A] I did not research patents.

**Ad libraries.** Meta's data interface covers commercial ads only if they reached the EU; the public website shows the rest [28] [S]. Look by hand. [A]

**Vendor "best of" lists are polluted.** In 232,000 AI citations on software questions, about 11% came from lists where a company ranks its own product [29] [E, vendor-reported]. The same bias will hit "best pet health app" searches. [A]

## 5. Living record or one-off report

The clearest public description is Andrej Karpathy's April 2026 "LLM Wiki" note, which names competitive analysis as a use [30] [E]. Raw sources never change; the AI maintains the pages; a rules file governs both. A regular "lint" pass looks for contradictions and stale claims.

**Its weak spot is measured: models are bad at noticing that a stored fact has expired.** The best model tested scored 55.2% on spotting and acting on outdated memories [31] [E]. When one fact changed, memory systems updated the facts depending on it about 3% of the time; the best fix cost roughly 23 times more [32] [E]. These tests used personal-assistant memories, not competitor files.

What that implies [A]:
- **Dates and rules do the remembering, not the model.** Each fact carries a "checked on" and a "check again by" date. A script lists what is overdue.
- **Old facts are inputs to re-check, never evidence.** Quoting last quarter's report as a source is how an error becomes permanent.
- **Record the link from fact to decision,** so when a fact flips you can see which conclusions to reopen.
- I found no evidence for numeric confidence that "decays" over time. A status (confirmed, vendor says so, not verified, gone) plus a date is easier to audit.

---

## (a) Ten practices most worth adopting

| # | Practice | Evidence | Rough cost |
|---|---|---|---|
| 1 | **No page opened, no claim.** Each cited fact stores the exact words, URL, source date and check date. Snippet-only facts are labelled and cannot support a recommendation. | Strong, measured [14][15] | Text change; more page reads |
| 2 | **Give the writer calibration rules with the evidence:** keep "beta", "some users", "vendor says". Say when sources disagree. | Strong, measured; academic topics [15] | Free |
| 3 | **Lanes hand over rows, not essays.** One file of claims; the report is written only from it. | Medium-strong [15][18] | Small set-up; saves tokens |
| 4 | **A separate checker attacks only claims that change a decision,** above all "nobody does this", "only we do this" and "rival lacks this". Cap it near 25 checks; one paper's checker cost about $1 a claim. | Medium-strong [1][17] | One extra agent |
| 5 | **Few lanes, a call limit each, one writer.** Start at 3–5; stop when new pages stop adding facts. | Medium-strong [14][18][19][20] | Saves money |
| 6 | **Update a standing record and lead with what changed.** Redline old conclusions; a quiet quarter is one line. | Medium: many adopters, no measured outcome [3][7][8][30] | One-time build |
| 7 | **Expiry dates by type of fact, enforced by script.** For example price 30 days, features 90, company facts 180 (my numbers, not a standard). | Medium: the failure is measured, this fix is inferred [31][32] | Small script |
| 8 | **Snapshot each rival's store page every run:** version, price, screenshots, rating count, listing text, reviews with counts. | Tested today [T] | Free; one script |
| 9 | **Hands-on session with the 2–3 rivals that matter,** recorded on a real phone. The only way to learn how long a log takes or what the PDF looks like. | Medium: agents too unreliable alone [24] | PM time, plus subscriptions |
| 10 | **Every finding ends as a decision card:** what we saw, what it suggests, cost, what would prove it wrong, next step (build, research, watch, ignore). The PM confirms the rival list and questions first. | Weak-medium: practitioner consensus [1][2] | Free |

Add script-based link checking [16] to number 1; it costs almost nothing. In number 10, "we should not copy this" must be an allowed answer.

## (b) Five popular practices to reject

1. **"More agents and more searches make it more thorough."** Factual support fell as searching rose [14], and error spread is the known cost of teams with no central check [19].
2. **The yes/no feature grid as the main product.** It rewards copying, invents moats [1], and says nothing about how well a feature works. Keep it as an appendix, with "not found" distinct from "absent".
3. **"Now review your report and improve it."** Without new evidence this did almost nothing [15]. Give the reviewer sources and a claim to break.
4. **Daily alerts or a full intelligence platform.** Visualping puts Klue and Crayon at about $16,000 a year (a rival's figure) [9]. They are built around sales teams. Before launch, a scheduled snapshot of a few pages plus the full pass every few months is enough. [A]
5. **Discovering rivals from "best app" lists.** Use store search, review text and "switched from" comments; treat any list by a vendor as an ad [29].

## (c) What surprised me

- **How rarely agents open what they cite:** 2% for a current Claude model [15]. Past landscape runs should be checked on this one point. [A]
- **Newer was not better.** Claude Opus 4.5 scored 76.8% on factual support; Opus 4.6 scored 54.2% [14]. A stronger model does not replace the process.
- **The leaders' release notes are blank by design,** while the free store page still exposes their exact release rhythm: Fi and Tractive each shipped 25 versions in about five months [T].
- **Experts were poor at fact-labelling and excellent at settling disputes** [17]. That argues for a very different PM review step.
- **Crayon's newest agent does what a git diff with a reviewer does** [8]. A team working in a repo is most of the way there. [A]

## Limits

- **Two community repos were not opened:** `deanpeters/Product-Manager-Skills` and `kma300/onboarding-teardown` (the iPhone walkthrough plugin).
- Browserbase and daymade skills were read on public skill-directory pages, not in their repos. Anthropic's was read in its repo at commit `cda82fc` (18 Dec 2026).
- **Paywalled past the introduction:** Department of Product, The Product Marketer. One search each for Lenny's Newsletter and Every, Aakash Gupta, Reforge and Teresa Torres found no readable, step-by-step competitive workflow. Torres's published set-up concerns small context files and nightly paper summaries [S].
- Accuracy studies use academic or general questions. I found none on consumer-app research.

## Source table

| # | Source | Date | Tag |
|---|---|---|---|
| 1 | claudeskills.info/skills/sickn33/agentic-awesome-skills/competitor-analysis/ (copy of browserbase/skills) | updated 27 Jul 2026 | E |
| 2 | claudemarketplaces.com/skills/daymade/claude-code-skills/competitors-analysis | 21 Aug 2026 | E |
| 3 | enterpret.com/blog/build-a-competitive-analysis-claude-skill-for-pms (sells feedback software) | 16 Jun 2026 | E |
| 4 | chrislema.com/competitive-intelligence-the-claude-way | 15 Jan 2026 | E |
| 5 | sachinrekhi.com/p/claude-code-for-product-managers (part paywalled) | 11 Mar 2026 | E |
| 6 | github.com/anthropics/knowledge-work-plugins: `product-management/skills/competitive-brief`, `sales/skills/competitive-intelligence` | commit 18 Dec 2026 | E |
| 7 | crayon.co/blog/building-with-crayon-and-claude (vendor) | 11 Nov 2026 | E |
| 8 | crayon.co/blog/announcing-refresh (vendor) | 4 Nov 2026 | E |
| 9 | visualping.io/blog/q1-2026-release-recap (vendor) | 26 Mar 2026 | E |
| 10 | visualping.io/mcp-server (vendor) | undated | E |
| 11 | industry-lens.com/reports/alphasense-ships-superanalyst-mcp-november-2026/md | 24 Nov 2026 | E |
| 12 | klue.com/compete-agent (vendor) | undated | E |
| 13 | finra.org/rules-guidance/guidance/cybersecurity-alert-klue-oauth-breach-and-salesforce-data-exfiltration | 2026, page date not captured | E |
| 14 | arxiv.org/html/2605.06635 "Cited but Not Verified" | 7 May 2026 | E |
| 15 | arxiv.org/html/2610.35793v1 "Quantifying Claim Smoothing" | 26 Oct 2026 | E |
| 16 | arxiv.org/html/2604.03173v1 "Detecting and Correcting Reference Hallucinations" | Apr 2026 | E |
| 17 | arxiv.org/html/2603.05912 "DeepFact" | 6 Mar, rev. 3 Apr 2026 | E |
| 18 | anthropic.com/engineering/multi-agent-research-system | 13 Jun 2025 (older) | E |
| 19 | arxiv.org/abs/2512.08296 "Towards a Science of Scaling Agent Systems" | 9 Dec 2025, rev. 8 Apr 2026 | E, abstract |
| 20 | arxiv.org/html/2604.02460 single vs multi-agent at equal budget | 2 Apr 2026 | E |
| 21 | arxiv.org/html/2509.20953v1 star and text mismatch | Sep 2025 | S |
| 22 | socialmediatoday.com/news/reddit-ends-support-for-rss-feeds/831844 (March 2027 cut-off is from TechCrunch, 30 Sep 2026, snippet only) | 30 Sep 2026 | E / S |
| 23 | macincloud.freshdesk.com/support/solutions/articles/8000092700 | undated | E |
| 24 | arxiv.org/abs/2606.09764 "iOSWorld" (133 tasks, 26 purpose-built apps) | 8 Jun 2026 | E, abstract |
| 25 | mobbin.com/mcp (vendor) | undated; launch May 2026 [S] | E |
| 26 | epoch.ai/gradient-updates/ai-lab-job-postings | Mar 2026 [S] | E |
| 27 | fda.gov/animal-veterinary/animal-health-literacy/how-fda-regulates-animal-devices | undated | E |
| 28 | shortsintel.com/guides/meta-ad-library-api (vendor) | Nov 2026 | S |
| 29 | peec.ai/blog/self-promotional-listicles-analysis-from-232k-citations (vendor) | 3 Mar 2026, upd. 21 Sep 2026 | E |
| 30 | gist.github.com/karpathy/442a6bf555914893e9891c11519de94f | Apr 2026 | E |
| 31 | arxiv.org/abs/2605.06527 "STALE" (400 scenarios) | 7 May 2026 | E, abstract |
| 32 | arxiv.org/abs/2605.12477 "MEME" (100 episodes, 6 systems) | 12 May, rev. 27 Nov 2026 | E, abstract |
| T | itunes.apple.com/lookup, the customer-reviews feed, and apps.apple.com pages for Tractive (921588809), Fi (1438036784) and DogNote (1527756855) | tested 23 Dec 2026 | T |

---

# Part 2. From insight to something we build, and how the page should look

 Tags: **[E]** I opened the page and it says this. **[S]** search snippet only. **[A]** my inference. Dates are the source's own.

## The six findings that should change the workflow

1. **"Most apps have it" does not mean owners want it.** In health apps the two have been measured apart (below). Our "table stakes" list needs a second test beside the count.
2. **170 apps is the wrong denominator.** April Dunford calls rivals a buyer never shortlists "phantom competitors" and says to leave them out. The first rival is the status quo ([Dec 2020](https://www.aprildunford.com/post/positioning-and-competition)) [E]. For us that is a notes app or paper.
3. **Our own passes use "table stakes" with no number.** October and December each list five items under that label. October names some rivals; neither says "out of how many" [E, repo: both landscape docs, §8].
4. **Scores are weak at picking winners.** Use gates and a short ranked list with reasons.
5. **Borrow from both near and far products.** The research conflicts, usefully.
6. **Grade last time's advice first.** The best annual reports do this in public.

---

## From insight to build

### 1. Table stakes, measured

**What the terms mean**
- *Points of parity* (Keller, Sternthal, Tybout): features shared with rivals that people need to see before they accept you as a real member of the category ([HBR, Sept 2002](https://store.hbr.org/product/three-questions-you-need-to-ask-about-your-brand/R0209F)) [E, summary page only].
- *Kano*: must-have, more-is-better, delighter, indifferent. Kano says features usually drift from indifferent, to delighter, to must-have ([Gimpel et al., citing Kano 2001](https://link.springer.com/article/10.1007/s12525-020-00455-y)) [E].
- **The drift is real but not automatic.** 24 packaging features, 1,456 customers, 2003 against 2009: some followed the classic path, some were "flavour-of-the-month", some stayed put, and some moved backwards ([Löfgren et al., 2011](https://doi.org/10.1108/17542731111110267)) [E, abstract].

**Published numeric thresholds**

| Source | Rule | Basis given |
|---|---|---|
| [jwynia product-analysis skill](https://skillselion.com/skills/jwynia/agent-skills/product-analysis) (Jan 2026) [E] | ≥80% table stakes; 50–79% and rising, emerging; 30–49% contested; 10–29% differentiator; <10% rare | None |
| [Rove](https://rove.helpscoutdocs.com/article/44-features-specification-comparison-and-your-openings) (Aug 2026) [E] | Present in "the majority of ranked units" | None |
| [Umbrex guide](https://umbrex.com/resources/ultimate-guide-to-company-analysis/ultimate-guide-to-marketing-analysis/competitive-product-feature-benchmarking/) (undated) [E] | Cover 70–90% of key rival features | None |

So the numbers in circulation are conventions, not findings. The same skill also warns that "Prevalence is Not Priority", and that a rare feature may be an opening or a graveyard [E]. Rove adds a rule we should copy: a blank means "not stated", never "not present" [E].

**The evidence against counting alone**
- 105 middle-aged adults rated 52 exercise-app features. One was a delighter; 51 left them indifferent. **Social comparison and social support, the most commonly built features, were among the indifferent ones.** The average app had only about 4 of the 21 features that the less active people wanted (20%) ([Liao et al., 2017](https://doi.org/10.2196/mhealth.6233)) [E, abstract].
- Across 234 health apps, the presence of 12 common features explained **9.3%** of the difference in ratings ([2015](https://doi.org/10.2196/mhealth.4283)) [E, abstract].
- Pendo: 80% of features rarely or never used, 615 products ([2019 data](https://go.pendo.io/rs/185-LQW-370/images/Pendo_Whitepaper_2020_FeatureAdoptionReport_Refresh.pdf)) [E, vendor-reported].

All are old, two are small, and none covers pets. They agree.

**On copying.** Cagan's book *Inspired* says to obsess over customers, not competitors [S]. The counterpoint: one PM ignored rivals and confused users whom rivals had already trained ([Patil, July 2025](https://harshalpatil.substack.com/p/use-competitive-research-not-just-customer-insights)) [E]. Copy conventions freely; question copied features [A].

### 2. Prioritising when building is cheap and attention is not

Andrew Ng: deciding what to build "is the new bottleneck" ([July 2025](https://charonhub.deeplearning.ai/p/2f4e9d05-bd2b-4cc8-9b82-a8ce29c55f57)) [E].

The humbling number: the median success rate of tested ideas is **10%**, and "practically every one of those ideas went through a prioritization exercise" ([Kohavi, 2024](https://docs.google.com/document/d/1Web5OpU3Dh67ojFpbR6JF8xHRfgi3MYb/export?format=pdf)) [E]. Mostly large, mature products [A].

| Method | Verdict for us [A] | Why |
|---|---|---|
| **Appetite** (Shape Up) | **Keep** | "Estimates start with a design and end with a number. Appetites start with a number and end with a design" ([link](https://basecamp.com/shapeup/1.2-chapter-03)) [E]. State it in PRs, not weeks. |
| **Opportunity solution tree** | **Keep the idea** | Pick a problem before a feature, then work one small opportunity at a time ([Torres](https://www.producttalk.org/opportunity-solution-trees/)) [E]. Skip the diagram. |
| **Cost of delay** | **Keep as a question** | "What do we lose by waiting one pass?" There is no revenue to put into the formula yet. |
| **RICE / ICE** | **Theatre at our size** | Intercom, which invented RICE, says it is not a hard rule and names table stakes as an exception ([Jan 2018](https://www.intercom.com/blog/rice-simple-prioritization-for-product-managers/)) [E]. Jason Cohen calls RICE and its cousins "mostly noise" ([June 2026](https://longform.asmartbear.com/confidence/)) [E]. We have no reach data. |
| **Opportunity scoring (ODI)** | **Skip** | Needs a survey of many owners. Its 86% success rate is published [by the vendor](https://strategyn.com/outcome-driven-innovation-process/) [E]. |

**Use instead:** three gates (is there a need, does it fit the wedge, is it safe), then an order set by *PM decisions needed*, *appetite*, and *how sure we are*. Every card says in words why it is not ranked higher [A].

### 3. Borrowing from other industries

- **For distance.** 213 roofers, carpenters and skaters each worked on all three groups' safety-gear problems. Outsiders' ideas were more novel and less immediately usable. Near outsiders gave 40% of the novelty gain that lead users give; far outsiders gave 77%. The effect was strongest among the best ideas ([Franke, Poetz, Schreier, 2014](https://www.wu.ac.at/fileadmin/wu/d/i/mm/paper/2014_NF_MP_MS_Management_Science.pdf)) [E].
- **Against distance.** Across 2,341 OpenIDEO concepts in 12 challenges, citing a source helped, but *closer* sources helped more ([Chan, Dow, Schunn, 2014](https://joelchan.github.io/files/2014-desstudies-nearfar-in-press.pdf)) [E].

Franke measured novelty; Chan measured what expert judges picked. So far sources give surprise and near sources give things that ship. **Split the slots two near to one far, and label which is which** [A].

**How to do it well.** IDEO's method starts with the *activity, behaviour or emotion*, then asks where else it happens ([undated](https://www.designkit.org/methods/analogous-inspiration.html)) [E]. Applied to us [A]:
1. Write our problem without the word "pet": *a carer keeps a record for someone who cannot speak*.
2. Find who else has it. Near: baby-tracking, carers of children with diabetes, human food diaries. Far: aircraft incident logs, restaurant temperature logs. Oura and Apple Health are different: their user is the patient and a sensor does the logging. Borrow how they *show* data, not how they collect it.
3. Name the principle, not the feature, and say what must change for a pet.
4. Check that nobody in pets ships it, and say how you checked.

### 4. The handoff

| Format | The part worth taking |
|---|---|
| **Amazon PR/FAQ** | The sentence "Today, customers with this problem use x, y, or z… Those products fall short…" ([link](https://workingbackwards.com/concepts/working-backwards-pr-faq-process/)) [E] |
| **Shape Up pitch** | Problem as one specific story, appetite, solution, rabbit holes, no-gos ([link](https://basecamp.com/shapeup/1.5-chapter-06)) [E] |
| **GitHub Spec Kit** | Stories that can each be tested alone; Given/When/Then; a literal `[NEEDS CLARIFICATION]` marker; an assumptions list ([template](https://raw.githubusercontent.com/github/spec-kit/main/templates/spec-template.md)) [E] |
| **Osmani's agent spec** | Three-tier limits: always, ask first, never ([Jan 2026](https://addyosmani.com/blog/good-spec/)) [E] |

**Caution.** Thoughtworks rates Spec Kit "Assess", reports instruction bloat and over-long markdown, and traces much rework to "unclear intent, hidden assumptions and late discovery of constraints" ([April 2026](https://www.thoughtworks.com/en-us/radar/languages-and-frameworks/github-spec-kit)) [E]. So keep a card to one page, then link out.

**Kickoff prompt every card should end with** [A]:

> Mode: DISCOVERY. Card: `<ID, link>`. Read first: `<2–4 files>`.
> The owner's problem: `<one line>`. Already decided: `<list>`. Not decided: `<list>`.
> Never: `<safety limits>`. Deliver: `<requirements doc / mock>`, at most `<appetite>`.
> Stop and ask if: `<the riskiest assumption fails>`.

### 5. Closing the loop

**There is no trustworthy figure for unused research.** The common claim that 40–60% of findings never influence a product decision names no study ([Koji, 2026](https://www.koji.so/docs/activating-research-insights)) [E]. Do not quote it. Firmer, though small: 37% of 101 B2B product marketers say sales mostly ignores their competitive content; 47% say it goes stale within three months ([Wynter, 2026](https://wynter.com/research/the-state-of-competitive-intelligence-in-b2b-saas)) [E].

**A ready-made measure.** NN/g's Recommendation-Adoption Score gives a shipped item 3, 2 or 1 points by value, a scheduled one 0.66, a merely delivered one 0, and drops cancelled ones. The result is a percentage of the total possible; 55–79 is "good" ([Feb 2026](https://www.nngroup.com/articles/recommendation-adoption-score/)) [E]. The bands come from hypothetical scenarios, so watch our trend instead.

**Change for us** [A]: a fast "no" is a success, so also track the *share of cards ruled within 30 days*. Score the October and December recommendations first for a baseline.

---

## The page

### 6. References, one move each

I viewed each one live today.

| Reference | The one move |
|---|---|
| [State of AI 2026](https://www.stateof.ai/) (Oct 2026) [E] | **Grade yourself.** "Two hits, five partial outcomes, and three misses" on last year's predictions. |
| [GitHub Octoverse](https://github.blog/news-insights/octoverse/octoverse-commits-pushes-reach-new-highs-in-2026-as-developers-build-with-agents/) (Oct 2026) [E] | **Restate last year's claim, then say if it held.** Also: reading time, a contents list that follows you, method at the end. |
| [Baymard benchmark](https://baymard.com/ux-benchmark) (undated) [E] | **One dot per product, one row per topic.** Closest match to our data. |
| [Built for Mars](https://builtformars.com/case-studies/granola) (undated) [E] | **The title is the finding, and one screen carries one boxed comment.** "Why Granola's Lack of Onboarding Backfires When You Test It", 7 mins, 72 slides. |
| [Our World in Data](https://ourworldindata.org/child-mortality) [E] | **Key insights as sentences**, each paired with a single chart. |
| [The Pudding, Film Dialogue](https://pudding.cool/2017/03/film-dialogue/) (2016) [E] | **Say how you counted**, limits included, on the page itself. |
| [Information is Beautiful, Snake Oil](https://informationisbeautiful.net/visualizations/snake-oil-scientific-evidence-for-nutritional-supplements-vizsweet/) (Nov 2020) [E] | **A dated log of upgraded and downgraded evidence.** (Its chart did not load for me.) |
| [Oura, 2025 in review](https://ouraring.com/blog/2025-year-in-review/) [E] | **Two or three large numbers on a deep night card**, quiet labels, no axis. Closest to the PM's taste. |
| [Linear changelog](https://linear.app/changelog) (Dec 2026) [E] | **Dates in a left rail** on a dark ground: right for "what moved". |
| [Mobbin](https://mobbin.com/mcp) (2026) [E] | **Name the pattern beside the screen** (its example: "Soft rejection", dashes in place of red X marks). Paid plans let agents search 600,000+ screens. |

Not verified: Growth.Design's case study sat behind a sign-up wall.

**Reading rules from NN/g:** main points in the first two paragraphs, headings that start with the key words ([2017](https://www.nngroup.com/articles/f-shaped-pattern-reading-web-content/)) [E]; no more than two levels of hidden detail ([2006](https://www.nngroup.com/articles/progressive-disclosure/)) [E].

**One honest cost of the night ground.** Light mode wins for proofreading, and its lead grows as text gets smaller ([NN/g, Feb 2020](https://www.nngroup.com/articles/dark-mode/)) [E]. Keep the house night style, but use body text of 17px or more, no small grey text, and leave long prose to the .md [A].

### 7. Which chart for which content

People judge **length and position** well, and area, angle and colour badly ([NN/g, June 2017](https://www.nngroup.com/articles/dashboards-preattentive/)) [E]. The choices below are [A] on that basis.

| Our content | Use | Detail |
|---|---|---|
| Feature prevalence | **Sorted bars** | Label in counts ("16 of 20"). Mark whether Culprit has it at the row start. Faint tick for last pass. |
| Spread across all ~170 | **Dot strip** (Baymard) | One dot per app; tap for its name and date. |
| Gap map | **Sorted dot grid** | Features down, core apps across, Culprit and "notes app" first. Filled: shipped and checked. Ring: only marketed. Dash: checked, not found. Blank: not checked. About 15 rows, the rest behind one tap. |
| Opportunity ranking | **Numbered cards** | Order is the ranking. No score bar. |
| Movement | **Slope chart** for up to 10 features, plus a dated list | Only when both passes count the same apps by the same rule. |
| Confidence and age | **A plain sentence and a date** | "We used the app on 14 Dec" or "Only their listing says so". |
| Competitor screen | **One screen, at most three numbered notes** | Each note: what it does, why it works, what we would change. Show app version and date. |

Plain words have trial evidence. Readers who correctly understood how sure the evidence was: 37% with plain language against 21% with none (US), and 53% against 42% (Norway). Formal grading labels were inconclusive ([JMIR, 2025](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC11962331/)) [E].

**Forms to avoid**

| Form | Problem | Strength of source |
|---|---|---|
| **Radar** | Shape changes with axis order; area exaggerates gaps | Good ([Data to Viz](https://www.data-to-viz.com/caveat/spider.html), [Scott Logic, 2011](https://blog.scottlogic.com/2011/09/23/a-critique-of-radar-charts)) [E] |
| **2×2 with invented axes** | In experiments, 64% of people shown the BCG matrix chose the clearly less profitable project, against 45% of controls | Good for BCG; stretching it to every 2×2 is [A] ([Armstrong & Brodie, 1994](https://mpra.ub.uni-muenchen.de/81684/1/MPRA_paper_81684.pdf)) [E]. Fine if both axes are real counts. |
| **Donuts, gauges, treemaps** | Rely on area and angle | Good (NN/g above) [E] |
| **Traffic lights** | Colour has no natural order; about 8% of men are colour-blind | Good on colour (NN/g) [E]; no study found on status lights |
| **Harvey balls** | Different raters fill them differently | Weak: a practitioner guide that otherwise *defends* them ([Sept 2025](https://deckary.com/blog/harvey-balls-powerpoint)) [E]. No perception study found. |

---

## Recommendations (all [A], built on the above)

### (a) Opportunity card schema

*The pilot trimmed this to the fields in its own table.*

| # | Field | What goes in | Why it earns its place |
|---|---|---|---|
| 1 | **ID and title** | Stable ID; title is a claim, not a noun | Next pass can grade it |
| 2 | **Which question** | One of: quick win, table stakes, adjacent, AI | Maps to the PM's four questions |
| 3 | **The moment** | One owner, one situation, two sentences | Tests every solution against one real case |
| 4 | **What they do today** | Includes a note, paper, or nothing | The status quo is the first rival |
| 5 | **What we saw** | Up to 3 items: link, date, *shipped / beta / marketed*, screen | A cold reader can check it |
| 6 | **Who has it** | "16 of 20 core apps, 2 unknown; was 13" | Replaces the adjective "table stakes" |
| 7 | **Who wants it** | Real owner or vet words, with a count | The second test; prevalence alone misleads |
| 8 | **What we already have** | Checked in our code, with file or issue | July found docs and code disagreed |
| 9 | **What changes for a pet** | Adjacent and AI cards only | Forces a principle, not a copy |
| 10 | **Smallest version and appetite** | First slice, in PRs | Caps scope before design starts |
| 11 | **Limits** | Always / ask first / never, plus no-gos | Carries the safety rules into a fresh session |
| 12 | **Riskiest guess, cheapest test** | One of each | Most ideas fail; find out early |
| 13 | **Decisions needed** | At most 2, each with a recommendation | Attention is the scarce cost, so show it |
| 14 | **Done, and stop if** | 2–4 Given/When/Then; one kill line | Turns straight into acceptance criteria |
| 15 | **How sure we are** | One plain sentence, plus why not ranked higher | Honest, and beats a score |
| 16 | **Ruling** | New / yes / no / parked until; date; Linear link | Without it the loop cannot be measured |
| 17 | **Kickoff prompt** | The block in §4 | The handoff is a paste, not a rewrite |

Fields 1, 3, 6, 10 and 13 show on the closed card. The rest open with one tap.

### (b) Page structure

**First 60 seconds (one screen): what do I need to know and decide?**
1. Verdict in one sentence; date, apps checked, reading time.
2. **Last pass, graded:** shipped, ruled no, still open, wrong.
3. **Four answers**, one per question: one line and the top card.
4. **Your calls:** five at most, each with a recommendation.

**Five minutes: what would we build?**

5. Ranked opportunity cards, seven at most across all four questions.
6. What moved since last time, dates in a left rail.

**Twenty minutes: do I believe it?**

7. Table stakes chart, with the need test marked.
8. Gap map.
9. Adjacent gallery: 3–5 annotated screens, near or far labelled.
10. AI: what others ship, what we could, and the line we will not cross.
11. What is common that we *decline*, with the principle.
12. What we could not check, what is ageing, evidence upgraded or downgraded.
13. Method, core list, link to the .md and the data.

**One data file should feed both the page and the .md** so they cannot disagree. The kickoff session reads the .md.

### (c) Numeric rules for table stakes

*A proposal for the full run. The December 23 sample counted 106 trackers and split out the 17 most rated; it did not fix a core set.*

**Who counts.** Fix a **core set of 15–25 products** an owner on a vet-ordered diet trial would really shortlist, *before* counting. The other ~150 are context. Adjacent products never enter the count.

**What counts as a yes.** Shipped, seen, and checked within 180 days. "Marketed" is separate. "Not stated" is unknown, not no.

| Label | Prevalence in core set | Need test |
|---|---|---|
| **Table stakes** | ≥80% (16 of 20) | Passed |
| **Table stakes soon** | 50–79% (*rising* if 3 or more core apps added it since last pass) | Passed |
| **Common, not needed** | ≥50% | Failed. Leave it |
| **Unmet need** | <50% | Passed. Often the best find |
| **Watch** | <50% | Failed |
| **Not measured** | Over 25% of the core set unknown | No label allowed |

**Need test: any two of three.** (1) At least 5 different owners, across at least 3 apps, complain it is missing or name it as a reason to switch. (2) A real owner or vet asks us unprompted; simulated owners do not count. (3) The diet-trial job fails without it.

**Two overrides.** Safety and Pets > $ can force an item in at 0% or keep it out at 100%.

**Quick win** = any label that passed the need test, **and** at most 2 PRs, at most 1 PM decision, easy to undo, and nothing touching clinical logic, privacy, money or schema.

**Weaknesses, stated plainly**
- **80, 5, 3 and 180 are conventions.** I found no study behind any threshold.
- **Small sets wobble.** Treated as a sample, 16 of 20 is consistent with a true rate of 58–92%. Never argue over one app.
- **Whoever picks the core set steers the answer.** Publish it and name every change.
- **A yes hides depth.** "Has reminders" can be thin or excellent; note depth in words.
- **Counting looks backwards.** It shows parity, never the next idea.
- **Reviews over-represent angry owners**, and the diet-trial owner is rare among them.

## What I looked for and did not find
A validated prevalence threshold; a Reforge definition with a number (page 404); a sourced unused-research rate; a study of Harvey balls or status lights; a controlled test showing spec-driven development helps; any Kano study of pet apps. Keller's full text and *Inspired* were not readable, nor was Fu et al.'s "sweet spot" paper on middle distance.

---

## Source table

| Source | Date | Tag | Used for |
|---|---|---|---|
| [Liao et al., JMIR mHealth](https://doi.org/10.2196/mhealth.6233) | 2017 | E (abstract) | Prevalence is not demand |
| [Valuable features in mHealth apps](https://doi.org/10.2196/mhealth.4283) | 2015 | E (abstract) | 9.3% of ratings |
| [Löfgren et al., TQM Journal](https://doi.org/10.1108/17542731111110267) | 2011 | E (abstract) | Kano drift |
| [Gimpel et al.](https://link.springer.com/article/10.1007/s12525-020-00455-y) | online 2021 | E | Kano categories, 274 people |
| [Keller et al., HBR](https://store.hbr.org/product/three-questions-you-need-to-ask-about-your-brand/R0209F) | Sept 2002 | E (summary) | Points of parity |
| [Cagan, *Inspired* ch. 26](https://www.oreilly.com/library/view/inspired-2nd-edition/9781119387503/c26.xhtml) | 2nd ed. | S (403) | Customers over competitors |
| [Patil](https://harshalpatil.substack.com/p/use-competitive-research-not-just-customer-insights) | July 2025 | E | Counterpoint |
| [Dunford](https://www.aprildunford.com/post/positioning-and-competition) | Dec 2020 | E | Phantom competitors |
| [jwynia skill](https://skillselion.com/skills/jwynia/agent-skills/product-analysis) | Jan 2026 | E | 80% threshold |
| [Rove](https://rove.helpscoutdocs.com/article/44-features-specification-comparison-and-your-openings) | Aug 2026 | E | Majority rule; "not stated" |
| [Umbrex](https://umbrex.com/resources/ultimate-guide-to-company-analysis/ultimate-guide-to-marketing-analysis/competitive-product-feature-benchmarking/) | undated | E | 70–90% coverage |
| [Pendo](https://go.pendo.io/rs/185-LQW-370/images/Pendo_Whitepaper_2020_FeatureAdoptionReport_Refresh.pdf) | 2019 data | E, vendor | Unused features |
| [Kohavi notes](https://docs.google.com/document/d/1Web5OpU3Dh67ojFpbR6JF8xHRfgi3MYb/export?format=pdf) | April 2024 | E | 10% median success |
| [Ng](https://charonhub.deeplearning.ai/p/2f4e9d05-bd2b-4cc8-9b82-a8ce29c55f57) | July 2025 | E | Deciding is the bottleneck |
| [Intercom RICE](https://www.intercom.com/blog/rice-simple-prioritization-for-product-managers/) | Jan 2018 | E | RICE limits |
| [Cohen](https://longform.asmartbear.com/confidence/) | June 2026 | E | Confidence scores |
| [Torres](https://www.producttalk.org/opportunity-solution-trees/) | Dec 2023 | E | Opportunity trees |
| [Shape Up ch. 3](https://basecamp.com/shapeup/1.2-chapter-03), [ch. 6](https://basecamp.com/shapeup/1.5-chapter-06) | undated | E | Appetite, pitch |
| [Strategyn ODI](https://strategyn.com/outcome-driven-innovation-process/) | undated | E, vendor | 86% claim |
| [Franke et al.](https://www.wu.ac.at/fileadmin/wu/d/i/mm/paper/2014_NF_MP_MS_Management_Science.pdf) | 2014 | E | Far analogies |
| [Chan et al.](https://joelchan.github.io/files/2014-desstudies-nearfar-in-press.pdf) | 2014 | E | Near analogies |
| [IDEO Design Kit](https://www.designkit.org/methods/analogous-inspiration.html) | undated | E | Method steps |
| [PR/FAQ](https://workingbackwards.com/concepts/working-backwards-pr-faq-process/) | undated | E | Handoff |
| [Spec Kit template](https://raw.githubusercontent.com/github/spec-kit/main/templates/spec-template.md) | live, read 2026-12-23 | E | Handoff |
| [Thoughtworks Radar](https://www.thoughtworks.com/en-us/radar/languages-and-frameworks/github-spec-kit) | April 2026 | E | Spec Kit caution |
| [Kiro](https://kiro.dev/docs/specs/) | Dec 2026 | E, vendor | Same split: requirements, design, tasks |
| [Osmani](https://addyosmani.com/blog/good-spec/) | Jan 2026 | E | Three-tier limits |
| [NN/g adoption score](https://www.nngroup.com/articles/recommendation-adoption-score/) | Feb 2026 | E | Loop measure |
| [Koji](https://www.koji.so/docs/activating-research-insights) | 2026 | E, vendor | Uncited 40–60% |
| [Wynter](https://wynter.com/research/the-state-of-competitive-intelligence-in-b2b-saas) | 2026 | E, n=101 | Ignored and stale intel |
| [Uncertainty wording trials](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC11962331/) | 2025 | E | Plain-word confidence |
| [Armstrong & Brodie](https://mpra.ub.uni-muenchen.de/81684/1/MPRA_paper_81684.pdf) | 1994 | E | 2×2 harm |
| [Data to Viz](https://www.data-to-viz.com/caveat/spider.html), [Scott Logic](https://blog.scottlogic.com/2011/09/23/a-critique-of-radar-charts) | undated, 2011 | E | Radar |
| [Deckary](https://deckary.com/blog/harvey-balls-powerpoint) | Sept 2025 | E, vendor | Harvey balls |
| NN/g: [dashboards](https://www.nngroup.com/articles/dashboards-preattentive/), [scanning](https://www.nngroup.com/articles/f-shaped-pattern-reading-web-content/), [disclosure](https://www.nngroup.com/articles/progressive-disclosure/), [dark mode](https://www.nngroup.com/articles/dark-mode/) | 2017, 2017, 2006, 2020 | E | Page rules |
| Design references in §6 | as shown | E (screenshots) | Page moves |
