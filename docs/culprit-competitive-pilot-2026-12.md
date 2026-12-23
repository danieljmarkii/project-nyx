# Competitive research, rebuilt: the new run and a working sample

**Date:** 2026-12-23 · **Issue:** [CUL-3346](https://linear.app/projectnyx/issue/CUL-3346) · **Page:** [Competitive research, rebuilt](https://claude.ai/artifact/V6TT47kE6jrV717HRVg71r) (source: `docs/culprit-competitive-pilot-2026-12.html`)
**Status:** proposal. The command is not built and waits on ruling W-1 below.

> **Starting a kickoff session?** Go to [the cards](#the-seven-cards), take one, and paste its prompt. Everything a card needs is in the card or in the files it names.

| If you want | Go to |
|---|---|
| The rulings | [Your calls](#your-calls) |
| Why we are changing it | [What the last four passes did](#what-the-last-four-passes-did) |
| How a run works from here | [The new run](#the-new-run) |
| What to build | [The seven cards](#the-seven-cards) |
| Who has which feature | [Table stakes](#table-stakes-counted) |
| The evidence | [practice](research/2026-12-competitive-practice.md), [adjacent products](research/2026-12-adjacent-products-scan.md), [AI features](research/2026-12-ai-features-scan.md) |

---

## Your calls

**W-1. Build this as a command?**
- **Deciding:** whether every future pass runs this way.
- **Options:** (a) build it, **recommended**, because this sample ends in seven startable cards where December's pass ended in a claims list; (b) one more run by hand first; (c) keep the old way.
- **Consequence:** also settles D4 on [CUL-3113](https://linear.app/projectnyx/issue/CUL-3113) and replaces the research helper in [CUL-877](https://linear.app/projectnyx/issue/CUL-877).
- **Forecast:** 3 rows. The measuring scripts with tests, then the `/landscape` command with its card and page template, then the monthly check. The command's text has to be paid for inside the `.claude` size cap.

**W-2. Which card goes first?**
- **Deciding:** the first kickoff.
- **Options:** (a) CR-1, one good question, **recommended**: smallest, no AI, and the adjacent and AI research both ranked it first; (b) CR-5, messy notes into drafts: the biggest change to daily use; (c) CR-6, the interview before a visit: the best evidence.
- **Consequence:** the other two stay cards until picked.
- **Forecast:** CR-1 is 1 to 2 rows.

**W-3. Vaccine dates, in or out?**
- **Deciding:** whether a gap no pass had named joins the plan.
- **Options:** (a) in, as one date on the stored file, reminded like a vet visit, **recommended**; (b) out, written down so it stops coming back.
- **Consequence:** if in, it joins the medicine reminders round on [CUL-1902](https://linear.app/projectnyx/issue/CUL-1902).
- **Forecast:** 2 rows.

---

## What the last four passes did

| | Count |
|---|---|
| Core recommendations, June to December | 88 |
| Shipped since, for any reason, in part or whole | 23 |
| Shipped because a pass said so | 5, all bug fixes |
| New features among those five | 0 |

- **The same gaps keep returning.** 39% of October's items and 68% of December's repeat an earlier pass.
- **Three gaps were named in July, October and December,** and none needed more research:

| Gap | State |
|---|---|
| Medicine reminders | Filed July 4. Waiting on your rulings since October 13. |
| Household sharing | Two full specs. Ten rulings waiting since October. |
| Data export | Every ruling made December 11. Fifteen PRs, none started. |

- **What moved got a kickoff at once.** December gave Siri logging four words. [CUL-3115](https://linear.app/projectnyx/issue/CUL-3115) was filed ten minutes after the brief merged, and a full spec existed within a day.
- **December barely covered the PM's four questions:**

| Question | What December had |
|---|---|
| Quick wins | No features. Fixes and store copy only |
| Table stakes | 140 words of 9,888, with nothing sized or counted |
| Adjacent products | 0 mentions of Apple Health, Oura or Whoop |
| AI to add | 0 words. AI appears only as a threat or a risk |

**How this was counted.** Each pass's core recommendations were matched to session records, git and Linear. "Shipped" means merged, since nothing is on the App Store. "Because a pass said so" needs a written link from the work to the pass, so quiet influence is missed. Another reader could move two or three items. No shipped feature credits a pass.

**What a better report will not fix.** Two of the three repeating gaps wait on PM rulings. So a card asks for two decisions at most, each with a default.

---

## The new run

| Step | Who | What happens |
|---|---|---|
| 1. Measure | Script | A script reads all 175 store listings, lists what changed since last time, flags sudden drops in ratings, and counts who has which feature. Reading the listings took five seconds today. |
| 2. You point it | You, a minute | Confirm the 20 or so rivals an owner on a diet trial would really compare us with. Add any owner problem you want chased. |
| 3. Gather | Four researchers | One each for table stakes, adjacent products, AI, and what moved. Each has a search limit, opens every page it cites, and hands back rows with a quote, a link and a date. |
| 4. Attack | One skeptic | Tries to break the 25 claims the page leans on, starting with every "nobody else does this". |
| 5. Write | One writer | The page, the brief and the cards all come from one data file, so they cannot disagree. |
| 6. Rule | You | Cards you pick become kickoffs. The rest are ruled no, or parked with a date. The next run opens by grading this one. |

**Rhythm.** A ten minute check each month (the script plus what changed). A full run each quarter.

### What changes

| | Until now | From here |
|---|---|---|
| Question it answers | What may we claim? | What should we start? |
| Table stakes | A label | Counted, then checked against what owners say |
| Adjacent products | Not covered | Its own section, near and far |
| AI | A threat to watch | What we built and never use, then what to add |
| Size | 18 to 25 agents, 9,888 words | Four researchers and one skeptic, one page |
| Where it ends | A brief | Cards, each with a kickoff prompt |
| Follow up | None | Last run graded first |
| Rhythm | From scratch every two months | Ten minute check monthly, full run each quarter |

### Rules a run must keep

1. **No page opened, no claim.** Each fact stores the exact words, the link, the source's date and the date we checked. A search snippet is labelled and cannot carry a recommendation.
2. **Four researchers at most, each with a search limit.** Split the gathering, never the judging. One writer sees everything.
3. **The skeptic checks what decisions rest on,** about 25 claims, starting with every "nobody does this". It does not proofread.
4. **"Not stated" is not "absent".** Listings that say nothing are counted as no, and the page says these are floors.
5. **Count, then ask who wants it.** A feature is table stakes when it is common and owners or the diet trial job need it. Common alone is not enough.
6. **Two sources of ideas from outside:** fixed (Apple Health, Oura, Huckleberry, Visible: read only what changed) and rotating (three owner problems, each asked as "who solves this for people?").
7. **AI starts from our own usage.** Built against used first, then what to add. Every model name in our code is checked against the maker's current documentation.
8. **"No" is a good answer.** Each card ends yes, no, or parked with a date. The next run opens by grading this one.
9. **Measure our own process:** the share of cards ruled within 30 days, and how many became work.

### The card

| Field | Rule |
|---|---|
| ID and title | A claim, not a noun. The ID never changes, so the next run can grade it |
| Kind | Quick win, table stakes, adjacent or AI |
| Moment | One owner, one situation, two sentences |
| Who has it | A count, or "none found" with how we looked |
| What we saw | Up to three items, each with a link and a date |
| What owners say | Real words with a count, or "our inference" |
| What we have | Checked in the code, with a file or an issue |
| What changes for a pet | Adjacent and AI cards only |
| Smallest version, and size in PRs | Size is a cap set before design |
| Never | The safety limits a fresh session must carry |
| Riskiest guess, and the test for it | One of each, cheapest first |
| Your decisions | Two at most, each with a recommendation |
| Done when | Two to four, ready to become acceptance criteria |
| How sure we are | A plain sentence. No score |
| Kickoff prompt | Paste and go |

**A quick win** is at most two PRs and one decision, easy to undo, and touches nothing clinical, private, paid or in the schema.

---

# The working sample, December 23

## Table stakes, counted

Culprit has 11 of the 14 most common features across 106 pet trackers.

| Feature | All 106 | 17 most rated | 43 newest | Culprit |
|---|---|---|---|---|
| Trends and charts | 79 (75%) | 14 | 29 | Has it |
| Symptom log | 73 (69%) | 11 | 27 | Has it |
| Medicine log | 72 (68%) | 11 | 32 | Has it |
| More than one pet | 72 (68%) | 9 | 28 | Has it |
| Report or summary for the vet | 70 (66%) | 10 | 27 | Has it |
| Any reminder | 67 (63%) | 11 | 28 | Has it |
| Weight | 61 (58%) | 10 | 28 | Has it |
| Medicine and care reminders | 57 (54%) | 11 | 23 | **Vet visits only** |
| Meal log | 56 (53%) | 8 | 25 | Has it |
| Any AI | 52 (49%) | 8 | 19 | Has it |
| Vaccine records | 50 (47%) | 10 | 20 | **A file, no dates** |
| Shared with family or sitter | 47 (44%) | 9 | 20 | **Missing** |
| Vet appointments | 46 (43%) | 8 | 19 | Has it |
| Stool log | 45 (42%) | 8 | 19 | Has it |
| Reads vet documents | 24 (23%) | 4 | 14 | **Built, switched off** |
| Data export | 21 (20%) | 2 | 15 | **Planned** |

**How it was counted.** One reader coded each store listing against written rules. A text search agreed on most features nine times in ten. The 106 come from our own watchlist, which leans toward small new apps. Silence counts as no, so these are floors.

### The four gaps

| Gap | Who has it | What owners say | Today | Next |
|---|---|---|---|---|
| **Medicine reminders** | 57 of 106 trackers. 11 of the 17 most rated. | Reminders are praised in 135 of 2,034 reviews. 29 complain of reminders that misfire. | Waiting on your ruling since October 13. The scheduler already exists: vet visit reminders use it. | Rule the reminders brief [CUL-1902](https://linear.app/projectnyx/issue/CUL-1902) |
| **Vaccine dates** | 50 of 106. 10 of the 17 most rated. | Having records to hand is the most praised need: 164 of 2,034 reviews, visits and documents included. | The app can hold the certificate but not the date. No pass ever named this gap and no issue exists. | Rule it in as one date on the file, using the same scheduler. Not a vaccine section. |
| **Household sharing** | 47 of 106. 9 of the 17 most rated. | Praised in 88 reviews. 22 complain that a second person cannot get in. | Two specs written. Ten rulings waiting. | Rule the round [CUL-1935](https://linear.app/projectnyx/issue/CUL-1935) |
| **Data export** | 21 of 106, but 15 of the 43 newest. | 33 reviews lost their data. 13 could not get the record out. | Every ruling made on December 11. None of its 15 PRs has started. | Start it. The first two PRs need nothing from you. |

Owner counts come from `docs/owner-voice.md` (2,034 store reviews read in full on December 12). They count people who wrote reviews, not a share of owners.

## AI: eight features written, two used in 30 days

| Feature | Last 30 days | All time | State |
|---|---|---|---|
| Wording on Signal cards | 159 | 1,138 | Live |
| Vomit photo read | 6 | 138 | Live |
| Ask | 0 | 50 | Two accounts. Last message October 11 |
| Food label read | 0 | 13 | Live. Last used November 7 |
| Medicine label read | 0 | 1 | Live. Last used November 22 |
| Stool photo read | 0 | 0 | Live. Never used |
| Visit summary | 0 | 0 | Built, switched off |
| AI opening on the vet report | 0 | 0 | Built, never run |

Runs counted in our own database on December 23, totals only. With one active household, zero means untested, not unwanted. In the same 30 days 98 meals were logged and one got an eating rating.

**AI we keep saying no to**

| Idea | Why |
|---|---|
| A chatbot that says "it is fine" | In a trial of 1,298 people, those using AI to judge symptoms did no better than those without it. |
| One health score | It can look fine while a cat stops eating. |
| Pain or mood from one photo | CatsMe already sells it. One photo must never reassure. |
| A forecast of the next episode | A quiet guess delays a call to the vet. |
| Streaks | They break on the pet's worst day and reward not logging it. |

## What moved since December 10

Of 173 listings compared, 55 shipped a new version, 11 rewrote their description and two disappeared. No listed price changed.

| When | What | Why it matters |
|---|---|---|
| Dec 21 | Tend & Mend hands off to a sitter | Its dog and cat apps now send a sitter the care plan as a link, with no app to install. It is one of our four closest rivals. |
| Dec 14 | Purina switched its AI assistant off ([listing](https://apps.apple.com/us/app/id1500596230)) | Petivity: "Turned off access to Petivity Assistant as we work on updates." No reason given. |
| Nov 14 to Dec 18 | VitusVet owners say their records are gone ([listing](https://apps.apple.com/us/app/id955252538)) | The app became VetHero in November. All ten US reviews since give one or two stars, and most say their records are gone, some of them without warning. The company has said nothing we could find. |
| Since June | PawBeat, a rival we had missed ([listing](https://apps.apple.com/us/app/id6782558499)) | Heart disease only and just three ratings, but it already keeps the vet's instructions word for word and records coughs overnight for the owner to confirm. |

---

# The seven cards

| Card | Kind | Size | From the PM |
|---|---|---|---|
| [CR-1. Ask one good question, when the answer exists](#cr-1-ask-one-good-question-when-the-answer-exists) | Adjacent | 1 to 2 PRs. No AI, no new data. | 1 decision |
| [CR-2. Repair the visit summary, then test it on three real visits](#cr-2-repair-the-visit-summary-then-test-it-on-three-real-visits) | Quick win | 1 PR, then your documents. | No decision |
| [CR-3. Send the family the list of foods the pet can eat](#cr-3-send-the-family-the-list-of-foods-the-pet-can-eat) | Quick win | 1 PR. | 1 decision |
| [CR-4. Keep the vet's "call us if" line awake](#cr-4-keep-the-vets-call-us-if-line-awake) | Adjacent | 3 PRs, after CR-2. | 2 decisions |
| [CR-5. Turn messy notes into draft entries](#cr-5-turn-messy-notes-into-draft-entries) | AI | About 5 PRs. | 1 decision |
| [CR-6. Interview the owner before the visit](#cr-6-interview-the-owner-before-the-visit) | AI | 2 PRs for the first version. | 1 decision |
| [CR-7. Tell people they can correct the AI](#cr-7-tell-people-they-can-correct-the-ai) | Quick win | One line of copy. No code. | No decision |

## CR-1 Ask one good question, when the answer exists

*Day 23 of the trial. The dog steals a piece of chicken and Jordan logs it. Nobody tells them an itch can take two weeks to show, so they watch for a day and relax.*

| | |
|---|---|
| **Kind** | Adjacent |
| **Size** | 1 to 2 PRs. No AI, no new data. |
| **Who has it** | No tracker we checked keeps a watch open for the owner after a slip. |
| **What we saw** | • A baby food log asks one hour after a new food and again the next morning, and keeps a 14 day window open. Version 2.7.2, November 21. [Source](https://apps.apple.com/us/app/id1445346223)<br>• Abbott's Libre Assist predicts what a meal will do, then checks what really happened three hours later. June 3. [Source](https://www.abbott.com/en-us/corpnewsroom/diabetes-care/how-does-libre-assist-work)<br>• Postdrome asks whether the migraine medicine worked. July 14. [Source](https://apps.apple.com/us/app/id6764532400) |
| **What owners say** | No review asks for this by name, so the need is our inference. What we can measure: of 98 meals logged in the last 30 days, one got an eating rating, and our eating alerts depend on those ratings. |
| **What we have** | The waiting times (14 days for dogs, 7 for cats) are already in lib/dietTrial.ts and on the vet report. No owner screen shows them. |
| **What changes for a pet** | The owner answers for a patient who cannot speak. "Nothing I noticed" must never read as "safe". |
| **Smallest version** | After a slip is logged, one line and a soft band on the trial timeline: "Itch from a food can take up to two weeks to show in dogs. We will keep this open until January 6." |
| **Later** | One question inside the band. Then the same idea for the fact missing after a vomit: "Did Nyx finish dinner last night?" |
| **Never** | • Say the trial survived a slip<br>• Ask every day, or go over one nudge a day<br>• Use the skin numbers for vomiting |
| **Riskiest guess** | That owners will answer. |
| **Test it first** | Replay your own record and list the question each day would have asked. Go if you call at least 8 in 10 worth answering. |
| **Your decisions** | • Start with itch only, and leave vomiting until a vet gives us wording? Recommended: yes. |
| **Done when** | • Given a slip on day 23, the timeline shows a band to day 37 for a dog and day 30 for a cat.<br>• Given nothing is logged in the band, it closes by saying what was logged, never that all is well. |
| **How sure we are** | The waiting times come from a published study of 315 dogs and 72 cats. Demand is unproven. |

**Kickoff prompt**

```text
Mode: DISCOVERY. Card CR-1: Ask one good question, when the answer exists.
Read first: lib/dietTrial.ts (CHALLENGE_WINDOW_DAYS), docs/nyx-diet-trial-requirements.md, docs/research/2026-12-adjacent-products-scan.md, .claude/skills/clinical-guardrails/SKILL.md.
The owner's problem: Day 23 of the trial. The dog steals a piece of chicken and Jordan logs it. Nobody tells them an itch can take two weeks to show, so they watch for a day and relax.
What we have: The waiting times (14 days for dogs, 7 for cats) are already in lib/dietTrial.ts and on the vet report. No owner screen shows them.
Smallest version: After a slip is logged, one line and a soft band on the trial timeline: "Itch from a food can take up to two weeks to show in dogs. We will keep this open until January 6."
Not decided: Start with itch only, and leave vomiting until a vet gives us wording? Recommended: yes.
Never: Say the trial survived a slip; Ask every day, or go over one nudge a day; Use the skin numbers for vomiting.
Riskiest guess: That owners will answer. Test it first: Replay your own record and list the question each day would have asked. Go if you call at least 8 in 10 worth answering.
Deliver: a short spec and one mock round. Size: 1 to 2 PRs. No AI, no new data.
Evidence: docs/culprit-competitive-pilot-2026-12.md, card CR-1. Check any rival claim again before relying on it.
```

## CR-2 Repair the visit summary, then test it on three real visits

*Home from the vet with a crumpled discharge sheet, and no idea which line matters tonight.*

| | |
|---|---|
| **Kind** | Quick win |
| **Size** | 1 PR, then your documents. |
| **Who has it** | Built and switched off. As written, every real summary would very likely fail. |
| **What we saw** | • WagWatch scans a pill bottle, a vaccine record or a vet receipt into a draft. Version 2.5.1, December 23. [Source](https://apps.apple.com/us/app/id6787262395) |
| **What owners say** | 24 of 106 trackers read vet documents, and 14 of the 43 newest. 6 reviews praise an app for explaining what the vet meant. Small, but the feature is already paid for. |
| **What we have** | The code asks the model for its answer in a way that model rejects, so it returns an error. Found by reading the code against the model's documentation, not by a live call. [CUL-1783](https://linear.app/projectnyx/issue/CUL-1783) |
| **What changes for a pet** | The app prints only the vet's own words, never a judgement. |
| **Smallest version** | Fix the one call, then run three to five of your own visits and check each line against the paper. |
| **Later** | Card CR-4. |
| **Never** | • Show a summary that dropped a "call us if" line<br>• Put real names in the repo, which is public |
| **Riskiest guess** | That it reads real paperwork well enough. |
| **Test it first** | Your own three to five visits. Every "call us if" line must survive. |
| **Your decisions** | None |
| **Done when** | • Given a real discharge sheet, the function returns a summary instead of an error.<br>• Given a "call us if" line on the page, it appears word for word. |
| **How sure we are** | High on the fault, unproven on quality. |

**Kickoff prompt**

```text
Mode: BUILD. Card CR-2: Repair the visit summary, then test it on three real visits.
Read first: supabase/functions/summarize-visit/model.ts, docs/nyx-visit-summary-requirements.md, CUL-1783, CUL-3030.
The owner's problem: Home from the vet with a crumpled discharge sheet, and no idea which line matters tonight.
What we have: The code asks the model for its answer in a way that model rejects, so it returns an error. Found by reading the code against the model's documentation, not by a live call.
Smallest version: Fix the one call, then run three to five of your own visits and check each line against the paper.
Never: Show a summary that dropped a "call us if" line; Put real names in the repo, which is public.
Riskiest guess: That it reads real paperwork well enough. Test it first: Your own three to five visits. Every "call us if" line must survive.
Deliver: the fix, then a dated accuracy note. Size: 1 PR, then your documents.
Evidence: docs/culprit-competitive-pilot-2026-12.md, card CR-2. Check any rival claim again before relying on it.
```

## CR-3 Send the family the list of foods the pet can eat

*Grandma is about to give Mochi a biscuit. The answer is in Jordan's phone, in another room.*

| | |
|---|---|
| **Kind** | Quick win |
| **Size** | 1 PR. |
| **Who has it** | Handing off to a sitter is moving: Tend & Mend shipped it on December 21. |
| **What we saw** | • A baby food log tells parents to "give relatives a do-not-feed sheet before the big day". [Source](https://apps.apple.com/us/app/id1445346223) |
| **What owners say** | 23 reviews praise apps that let a sitter or walker see what to do. |
| **What we have** | The trial screen already holds the list. The idea is filed and nothing blocks it any more. [CUL-1293](https://linear.app/projectnyx/issue/CUL-1293) |
| **What changes for a pet** | Food names only. No symptoms, no health details. |
| **Smallest version** | A share button on the trial's food list that sends plain text. |
| **Later** | Real household sharing, once ruled. |
| **Never** | • Create a public link<br>• Call a food "safe"<br>• Include anything about symptoms |
| **Riskiest guess** | That the list is still right when someone reads it. |
| **Test it first** | Send your own to one person who feeds your pets and see what they ask. |
| **Your decisions** | • Date the list and say it can change? Recommended: yes. |
| **Done when** | • Given a trial with foods listed, sharing sends the names and today's date as text.<br>• Given no trial, there is nothing to share and no button. |
| **How sure we are** | High. It is small and easy to undo. |

**Kickoff prompt**

```text
Mode: BUILD. Card CR-3: Send the family the list of foods the pet can eat.
Read first: components/trialScreen/, lib/trialFoodsScreen.ts, CUL-1293.
The owner's problem: Grandma is about to give Mochi a biscuit. The answer is in Jordan's phone, in another room.
What we have: The trial screen already holds the list. The idea is filed and nothing blocks it any more.
Smallest version: A share button on the trial's food list that sends plain text.
Not decided: Date the list and say it can change? Recommended: yes.
Never: Create a public link; Call a food "safe"; Include anything about symptoms.
Riskiest guess: That the list is still right when someone reads it. Test it first: Send your own to one person who feeds your pets and see what they ask.
Deliver: code and a draft PR. Size: 1 PR.
Evidence: docs/culprit-competitive-pilot-2026-12.md, card CR-3. Check any rival claim again before relying on it.
```

## CR-4 Keep the vet's "call us if" line awake

*The vet said to call if she vomits more than twice in a day. Three weeks later, at 2am, nobody remembers the number.*

| | |
|---|---|
| **Kind** | Adjacent |
| **Size** | 3 PRs, after CR-2. |
| **Who has it** | Two small breathing apps hold a vet's threshold. We found none for vomiting, itch or a trial. |
| **What we saw** | • Asthma action plans: a clinician sets the threshold on a calm day. England's health guidance lets the NHS use seven digital versions while evidence is gathered. May 5. [Source](https://www.nice.org.uk/guidance/htg778/chapter/1-Recommendations)<br>• PawBeat: "Your vet's plan, not ours", instructions kept word for word. [Source](https://apps.apple.com/us/app/id6782558499) |
| **What owners say** | No review asks for it directly. 4 say the clinic forgets what was agreed. |
| **What we have** | The visit summary already pulls out every "when to call" line, word for word. It stops there. |
| **What changes for a pet** | The app counts only what the owner logs, so it can miss an episode nobody wrote down. |
| **Smallest version** | The owner confirms one line. When the log crosses it, the vet's sentence comes back with the clinic's number. |
| **Later** | More than one line. Lines that cannot be counted stay as words. |
| **Never** | • Say anything while under the line, because silence must not read as fine<br>• Let a looser vet line hold back our own safety alert |
| **Riskiest guess** | That we read the vet's number correctly. |
| **Test it first** | Pull the "call us if" lines from your own documents and count how many could be checked by a log. |
| **Your decisions** | • Which lines can be watched: counts only? Recommended: yes.<br>• Does it wait for the summary to pass its test? Recommended: yes. |
| **Done when** | • Given a confirmed line of two a day, the third vomit shows the vet's sentence.<br>• Given two, the app says nothing about the line. |
| **How sure we are** | The idea is proven in asthma. Nothing shows it for pets. |

**Kickoff prompt**

```text
Mode: DISCOVERY. Card CR-4: Keep the vet's "call us if" line awake.
Read first: docs/nyx-visit-summary-requirements.md, docs/nyx-care-state-requirements.md, docs/research/2026-12-adjacent-products-scan.md.
The owner's problem: The vet said to call if she vomits more than twice in a day. Three weeks later, at 2am, nobody remembers the number.
What we have: The visit summary already pulls out every "when to call" line, word for word. It stops there.
Smallest version: The owner confirms one line. When the log crosses it, the vet's sentence comes back with the clinic's number.
Not decided: Which lines can be watched: counts only? Recommended: yes. Does it wait for the summary to pass its test? Recommended: yes.
Never: Say anything while under the line, because silence must not read as fine; Let a looser vet line hold back our own safety alert.
Riskiest guess: That we read the vet's number correctly. Test it first: Pull the "call us if" lines from your own documents and count how many could be checked by a log.
Deliver: a spec, after CR-2 passes. Size: 3 PRs, after CR-2.
Evidence: docs/culprit-competitive-pilot-2026-12.md, card CR-4. Check any rival claim again before relying on it.
```

## CR-5 Turn messy notes into draft entries

*9pm, catching up: "Half her breakfast, threw up around 2, pill at 6." Or three weeks of notes on the fridge.*

| | |
|---|---|
| **Kind** | AI |
| **Size** | About 5 PRs. |
| **Who has it** | Pawsitive turns one sentence into several logs. It has 3 ratings. |
| **What we saw** | • Huckleberry, a baby tracker, logs several activities from one sentence. Updated August 2025. [Source](https://huckleberrycare.com/blog/huckleberry-ai-chat)<br>• Google Health takes a meal as a photo or a chat. October 12. [Source](https://blog.google/products-and-platforms/products/google-health/fitbit-google-health-updates/) |
| **What owners say** | Of 44 owners who said what they used before, 16 said paper and 7 a spreadsheet. Almost none ask for voice, so start with typing and pasting. |
| **What we have** | Label reading only. A discovery on this has been in review since October, and our event spec lists it as something we do not do. [CUL-2162](https://linear.app/projectnyx/issue/CUL-2162) |
| **What changes for a pet** | A skipped day in the notes is unknown, never a good day. |
| **Smallest version** | Paste or type a note, get draft entries, tap the ones that are right. |
| **Later** | A photo of a handwritten page. Then the notes a new owner arrives with, so day one starts with a history. |
| **Never** | • Save anything without a tap<br>• Drop a symptom it could not place: show it back<br>• Soften "ate half" |
| **Riskiest guess** | That checking a draft is quicker than tapping it in. |
| **Test it first** | 100 made up notes plus your own, run offline. No lost symptom, no invented entry. Costs well under a dollar. |
| **Your decisions** | • Reopen the rule that says we do not parse text? Recommended: yes, for drafts the owner confirms. |
| **Done when** | • Given "threw up around 2", a vomit draft appears at 2pm marked approximate.<br>• Given a phrase it cannot place, the phrase is shown back unchanged. |
| **How sure we are** | The pattern is proven for babies. The demand from pet owners looks small. |

**Kickoff prompt**

```text
Mode: DISCOVERY. Card CR-5: Turn messy notes into draft entries.
Read first: CUL-2162 and its comments, docs/nyx-siri-logging-requirements.md, docs/research/2026-12-ai-features-scan.md.
The owner's problem: 9pm, catching up: "Half her breakfast, threw up around 2, pill at 6." Or three weeks of notes on the fridge.
What we have: Label reading only. A discovery on this has been in review since October, and our event spec lists it as something we do not do.
Smallest version: Paste or type a note, get draft entries, tap the ones that are right.
Not decided: Reopen the rule that says we do not parse text? Recommended: yes, for drafts the owner confirms.
Never: Save anything without a tap; Drop a symptom it could not place: show it back; Soften "ate half".
Riskiest guess: That checking a draft is quicker than tapping it in. Test it first: 100 made up notes plus your own, run offline. No lost symptom, no invented entry. Costs well under a dollar.
Deliver: the offline test first, then a spec. Size: About 5 PRs.
Evidence: docs/culprit-competitive-pilot-2026-12.md, card CR-5. Check any rival claim again before relying on it.
```

## CR-6 Interview the owner before the visit

*Three days before the appointment. The record says she vomited nine times. It does not say whether she is drinking more, and the vet will ask.*

| | |
|---|---|
| **Kind** | AI |
| **Size** | 2 PRs for the first version. |
| **Who has it** | A few clinic tools run intake chats. We found none that asks only what the record is missing. |
| **What we saw** | • Google's October trial, 866 conversations: people guided through visit prep felt ready 73.8% of the time, against 57.0% with a plain chatbot. [Source](https://arxiv.org/abs/2610.41437) |
| **What owners say** | 54 of 2,034 reviews praise taking the record to the vet. |
| **What we have** | The Get ready screen lists what to bring up. It does not ask anything. |
| **What changes for a pet** | It gathers and never advises. In one hospital, a chatbot before the visit shifted prescriptions and lowered satisfaction. |
| **Smallest version** | Five plain questions chosen by code from holes in the record. The owner's words print unchanged. No AI in this version. |
| **Later** | AI orders the questions and sorts the answers. |
| **Never** | • Suggest a test, a drug or a cause<br>• Rewrite what the owner said |
| **Riskiest guess** | That the vet finds it useful. |
| **Test it first** | Do it by hand for your next real visit. Show the vet both reports, unlabelled, and ask which they want. |
| **Your decisions** | • Is five questions the ceiling? Recommended: yes. |
| **Done when** | • Given a visit in three days and no drinking answer on record, that question is asked.<br>• Given the owner skips it, the report says it was not answered. |
| **How sure we are** | The best evidence of any AI idea here, though it comes from the tool's own makers and from people, not pets. |

**Kickoff prompt**

```text
Mode: DISCOVERY. Card CR-6: Interview the owner before the visit.
Read first: lib/getReady.ts, docs/research/2026-12-ai-features-scan.md, .claude/skills/clinical-guardrails/SKILL.md.
The owner's problem: Three days before the appointment. The record says she vomited nine times. It does not say whether she is drinking more, and the vet will ask.
What we have: The Get ready screen lists what to bring up. It does not ask anything.
Smallest version: Five plain questions chosen by code from holes in the record. The owner's words print unchanged. No AI in this version.
Not decided: Is five questions the ceiling? Recommended: yes.
Never: Suggest a test, a drug or a cause; Rewrite what the owner said.
Riskiest guess: That the vet finds it useful. Test it first: Do it by hand for your next real visit. Show the vet both reports, unlabelled, and ask which they want.
Deliver: five questions for one real visit, then a spec. Size: 2 PRs for the first version.
Evidence: docs/culprit-competitive-pilot-2026-12.md, card CR-6. Check any rival claim again before relying on it.
```

## CR-7 Tell people they can correct the AI

*The litter box blames the wrong cat, and there is no way to fix it.*

| | |
|---|---|
| **Kind** | Quick win |
| **Size** | One line of copy. No code. |
| **Who has it** | A steady complaint about devices that log by themselves. |
| **What we saw** | • Reviews of Petivity and Whisker, 2022 to 2026. [Source](https://apps.apple.com/us/app/id1500596230) |
| **What owners say** | 27 reviews say a device got the event wrong. 20 say an entry could not be corrected. |
| **What we have** | Owners can already correct what the vomit and stool reads say. We have never mentioned it on the store page. |
| **What changes for a pet** | Nothing. |
| **Smallest version** | One line in the store listing and on the site: "If the AI gets it wrong, you can fix it." |
| **Never** | • Claim accuracy we have not measured |
| **Riskiest guess** | That it reassures more than it worries. |
| **Test it first** | Include it in the next store page panel. |
| **Your decisions** | None |
| **Done when** | • Given the store listing, the line appears and matches what the app does. |
| **How sure we are** | High. |

**Kickoff prompt**

```text
Mode: BUILD. Card CR-7: Tell people they can correct the AI.
Read first: docs/store-listing-copy.md, docs/owner-voice.md, components/event/VomitFieldsEditor.tsx.
The owner's problem: The litter box blames the wrong cat, and there is no way to fix it.
What we have: Owners can already correct what the vomit and stool reads say. We have never mentioned it on the store page.
Smallest version: One line in the store listing and on the site: "If the AI gets it wrong, you can fix it."
Never: Claim accuracy we have not measured.
Riskiest guess: That it reassures more than it worries. Test it first: Include it in the next store page panel.
Deliver: the line, in the listing copy. Size: One line of copy. No code.
Evidence: docs/culprit-competitive-pilot-2026-12.md, card CR-7. Check any rival claim again before relying on it.
```

## Next in line

| Idea | What it is | Seen in |
|---|---|---|
| Days since the shot | Lines up itch by injection cycle, so fading relief is not blamed on food. | Shotsy, 36,290 ratings. Zoetis already hands owners a paper chart for this. [Source](https://apps.apple.com/us/app/id6499510249) |
| Did it stay down? | One question after an anti nausea tablet. | Postdrome asks the same of migraine medicine. [Source](https://apps.apple.com/us/app/id6764532400) |
| Same spot, same angle | A weekly skin photo lined up over last week's. | Skin Tracker, released in April. [Source](https://apps.apple.com/us/app/id6755881207) |
| The overnight listener | A phone by the bed catches the 4am retching nobody saw. The bold bet: it needs a sound test first. | PawBeat does it for coughs. [Source](https://apps.apple.com/us/app/id6782558499) |

---

## How sure we are

- **Nobody used a rival.** Fifth pass running. Everything about rivals is what their listings and release notes say. The phone session on [CUL-1777](https://linear.app/projectnyx/issue/CUL-1777) would settle more than another round of agents.
- **"We found none"** means one or two searches, not proof. No skeptic pass was run on this sample beyond the checks on its main claims.
- **The visit summary fault** was read from the code and the model's documentation. No live call was made.
- **The yield numbers** are our own reading of our own briefs.
- **The visit interview trial** was run by the team that built the tool.

*Generated from one data file with the page, so the two cannot disagree. This is a dated snapshot: re-check any rival fact before it goes into copy or a spec.*
