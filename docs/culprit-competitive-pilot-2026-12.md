# Competitive research, rebuilt: why and how a run works now

**Date:** 2026-12-23 · **Issue:** [CUL-3346](https://linear.app/projectnyx/issue/CUL-3346) · **Page:** [Competitive research, rebuilt](https://claude.ai/artifact/V6TT47kE6jrV717HRVg71r) (source: `docs/culprit-competitive-pilot-2026-12.html`)
**Status:** built. The PM ruled W-1 on December 23: build it as a command, with the audit of our own app as a fifth researcher. The command is `.claude/commands/landscape.md`.

> **Looking for something to build?** The first run's cards are in [the December run](culprit-competitive-landscape-2026-12-23.md) ([page](https://claude.ai/artifact/MGXMYanHnJtZTB6GiR9wt2)). This file is the reasoning behind the workflow.

| If you want | Go to |
|---|---|
| Why it changed | [What the last four passes did](#what-the-last-four-passes-did) |
| How a run works | [The new run](#the-new-run) |
| What to build next | [The December run](culprit-competitive-landscape-2026-12-23.md) |
| The evidence | [practice](research/2026-12-competitive-practice.md), [adjacent products](research/2026-12-adjacent-products-scan.md), [AI features](research/2026-12-ai-features-scan.md) |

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
| 1. Measure | Script | A script reads every store listing we watch, lists what changed since last time, flags sudden drops in ratings, and counts who has which feature. Reading the listings took five seconds today. |
| 2. Aim | No questions | It uses the 20 or so rivals an owner on a diet trial would really compare us with, and any owner problem you type after the command. It does not stop to ask. |
| 3. Gather | Five researchers | One each for table stakes, adjacent products, AI, and what moved. The fifth audits our own app against what we claim. Each has a search limit, opens every page it cites, and hands back rows with a quote, a link and a date. |
| 4. Attack | One skeptic | Tries to break the 25 claims the page leans on, starting with every "nobody else does this". |
| 5. Write | One writer | The page, the brief and the cards all come from one data file, so they cannot disagree. |
| 6. Rule | You | The only stop. You answer once: yes, no or later for each card. Every yes is filed and started for you. The next run opens by grading this one. |

**One command.** `/landscape` runs every step and stops once, for the PM's yes or no on the cards. The short monthly mode and the questions partway through were dropped on December 24, at the PM's ask. Once a quarter is enough.

### What changes

| | Until now | From here |
|---|---|---|
| Question it answers | What may we claim? | What should we start? |
| Table stakes | A label | Counted, then checked against what owners say |
| Adjacent products | Not covered | Its own section, near and far |
| AI | A threat to watch | What we built and never use, then what to add |
| Our own app | Audited, and the source of all five fixes | Kept, with its own researcher every run |
| Size | 18 to 25 agents, 9,888 words | Five researchers and one skeptic, one page |
| Where it ends | A brief | Cards, each with a kickoff prompt |
| Follow up | None | Last run graded first |
| Rhythm | From scratch every two months | One command, whenever you want it, about once a quarter |

### Rules a run must keep

1. **No page opened, no claim.** Each fact stores the exact words, the link, the source's date and the date we checked. A search snippet is labelled and cannot carry a recommendation.
2. **Five researchers at most, each with a search limit.** Four look outward. The fifth audits our own app and store claims, because every fix the old passes are credited with came from that audit. Split the gathering, never the judging. One writer sees everything.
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
| Kind | Quick win, table stakes, adjacent, AI or our own app |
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

## How sure we are

- **The yield numbers** are our own reading of our own briefs.
- **One run is one run.** The new way has not shipped a feature either. The next run opens by counting how many cards were ruled and how many became work.
- **The studies on research agents** are from this year and mostly not yet peer reviewed. They agree on the direction, not the size.

*Generated from one data file with the page, so the two cannot disagree. This is a dated record of why the workflow changed.*
