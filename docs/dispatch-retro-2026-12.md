# /dispatch review, December 2026: one go, core first, and what your yes was standing in for

**Date:** 2026-12-24 · **Issue:** [CUL-3367](https://linear.app/projectnyx/issue/CUL-3367) · **Status:** 🧊 dated record (correct it additively, never in place)
**Round:** 1 of the research and requirements. Findings and a proposal; nothing here is built or ruled. ⚠ (§ 11.5)
**Covers:** five dispatcher sessions since December 8 (Links, Visit summary, Delight, Loose ends, Weight), 618 launches since September 28, and the 135 pull requests merged December 10 to 24.
**Evidence:**
- Every message the PM typed in those five dispatchers (185), read against what was on screen.
- The Links core replayed minute by minute, and the same replay under each proposed change.
- All 34 pull requests that merged with a last review reading FAIL, read one by one.
- The merge gate run directly with test inputs, not only read.
- 99 outside findings, each opened and checked at its page.
- Eight independent reviewers sent to break the first draft. Four finished; § 10 says what that leaves open. Five more then read the finished text. The last three checked it against our own rules, against the record, and cold as the PM would.

**The page:** `docs/dispatch-retro-2026-12.html`. Prior reviews: `docs/dispatch-retro-2026-10.md`, `docs/workflow-retro-2026-11.md`. Times are Chicago. Dollar figures are list price for weekly allowance used, not a bill.

## TL;DR

- **The PM decides fast and usually once. The system then asks again, waits on something already settled, or never hears it.** That is the finding under all the others.
- **The biggest cost on Links was a wait the PM had already ruled out.** On November 21 the simulator check was ruled to report and never block. The merge rule still waits for it. That wait, and what it set off, took about 17 of the 37 hours it took to build the Links core.
- **The ping already exists and works.** A finished session wakes dispatch in seconds for about 40 cents. What it lacks is permission to launch the next piece.
- **The most serious finding is about safety, not speed.** Since December 10, 33 of 135 changes merged with their last review reading FAIL, including 15 of the 23 that put server code live. In at least 20 of them the fix was never read again, because our rules stop at two reviews and then ask the PM to type merge. A fresh reviewer should read those fixes now. That needs no ruling and no code.
- **Finds jump the core because a rule says so.** "Live" counts a feature only the PM's account can see, so any safety labelled fix to it goes first. And nothing says when to stop: Links shipped 53 fixes, 25 of them already parked by our own rules.
- **It happened again on the morning this was finished.** The PM typed the go dispatch had asked for, and dispatch refused it because of a limit on its own size. Every new session passes that limit while still doing its reading, so this can stop any project (§ 3.10).
- **Finishing is the bottleneck, not starting.** 278 changes have merged since the newest phone build on record. None is on a phone.
- **Proposal:** one go per project; core first, one try at breaking it, one wave of fixes, ship; and a second look at a fix in place of the PM's word. Three decisions, eight rows. The first two rows need only the PM's merge and give back nearly half of the Links time.

---

## 1. What was asked, and the short answers

| Question | Answer |
|---|---|
| Is dispatch an agent? | Mostly no. It is a written procedure that one Claude session carries out, helped by tested code that works out what is ready. It becomes an agent when it decides what runs next without the PM. |
| Is "dispatch" the right word? | For today, yes: it hands out work when told. "Orchestrator" fits the day it takes a project from start to ship by itself. The command stays `/dispatch` either way. |
| Does the PM take the recommendation? | Yes. No ruling found in these sessions went against it. A November count of 304 rulings says the same with one exception: on scope the PM went their own way about one time in four (17 rulings, a small sample). |
| Do sessions wait too long? | Yes. At the desk, ready work waits about 13 minutes. Overnight it waits up to 13 hours. 61% of the time spent waiting to start came from one rule, the limit of 30 questions waiting on the PM, and nearly all of that was three pieces on one night. |
| Could a merged session ping dispatch? | It already does. 111 of 117 sessions reported back, and dispatch answered in 7 to 9 seconds. |
| Core first, then found issues? | Yes, and today's rules prevent it. See § 3.6. |
| What do the best teams do? | They approve the plan and the result, not each step. A finished job starts the next one. Extra finds wait for a set point. See § 4. |
| What did nobody ask about? | The PM's yes had stopped being a check (§ 3.5). Several decisions never took hold (§ 3.4). Finishing is the slow part, not starting (§ 3.7). |

## 2. How dispatch works today

The PM types `/dispatch <project>`. A session reads the project's run order in Linear, works out which rows are ready with tested code (`scripts/dispatch/`), writes a brief, and stops. The PM types which rows to launch. Each row becomes its own session, which builds, reviews, and either merges itself or stops for a word. When it ends it messages the dispatcher, which wakes, updates Linear, writes the next brief, and stops again.

The procedure is 530 lines and 90 KB, six times its size in September. The code beside it in `scripts/dispatch/` went from 5,968 lines on November 21 to 11,375 today.

## 3. What the record shows

### 3.1 Where the time goes

Links, first core row ready to last core row landed: 37.1 hours, December 16, 8:43 AM to December 17, 9:47 PM. This follows the slowest chain of work; other rows ran beside it.

| What the chain was doing | Hours |
|---|---|
| Held by the simulator check, and what that wait set off | 17.2 |
| Finished, waiting for a merge word (checks that should not block were still running for 1.9 of these) | 8.0 |
| Waiting for a ruling or a database change (rightly the PM's) | 3.4 |
| Building and fixing | 3.4 |
| Waiting to start | 3.0 |
| Checks that must pass | 1.5 |
| Machine trouble | 0.7 |

Rounded, so the rows add to 37.2.

About three of the 17.2 hours were the wait itself. The rest followed from it. Eighteen minutes into one wait, dispatch landed another change without running every test, and main broke. The finished piece would already have been in. Main stayed broken for seven and a half hours, most of it with the repair waiting for a merge word. Later a typed merge was refused because the check never got a machine. So about seven of the 17 hours were also spent waiting for a word.

The same chain replayed under each change:

| Change | Links core | Visit summary core |
|---|---|---|
| As it happened | 37.1 h | 38.0 h |
| One go only, 7 AM to 10 PM | 35.8 h | 24.7 h |
| One go only, day and night | 34.0 h | 24.7 h |
| The simulator check stops holding merges | 19 to 21 h | not replayed |

Across the repo, checks that should not block held 33 merges for about 23.5 hours in two weeks. The simulator check was the last one running on 28 of them, about 21 hours. It has run 290 times since November 22 and failed 25 times. None of the 25 was a real fault in the app.

Slots are not scarce. December 10 to 23, about 2.4 of 6 were open in waking hours and about 1.7 were being worked on. Of the time dispatched sessions hold a slot, 36% is a finished change waiting to merge.

### 3.2 What the PM types

- 185 messages. About 127 of them (seven in ten) are a go or a merge, counting requests such as "what else can be launched".
- About two in three were the app's suggested reply, sent as written. That suggestion is the app guessing the next message, not dispatch's recommendation.
- 45 asked for everything at once ("merge whatever can be merged", "launch as much as possible"). That is a standing go, typed 45 times.
- 13 messages were real judgement. None matched a suggestion, and they hold 26% of the words. 11 more asked for status or said they were lost.
- A merge word that named the change landed 39 of 39 times, usually within a minute. The general form landed something on that word alone in 8 or 9 of 26 cases. In 22 of the 26 something landed within the hour, often after a second message naming the change. Once dispatch had said what was held and why, it landed everything, 9 of 9.

### 3.3 The ping

- A wake costs about 40 cents while work is flowing and about $2.40 after a quiet hour. A build session costs about $10.
- Answering the PM cost the Links dispatcher more than answering the pings did (about $80 against $55).
- 39 launches fired on a ping. 19 had been named in advance, like "go 15 once #1786 lands", which started one minute after the merge. 20 had no typed word naming them. Most were found along the way fixes started under a general word such as "launch as much as possible".
- So the wiring for one go exists. The rules around it do not match how it is used.

### 3.4 Decided, but never took hold

| Decided | What still happens |
|---|---|
| Nov 21: the simulator check reports and never blocks ([CUL-2854](https://linear.app/projectnyx/issue/CUL-2854)). Said again by hand December 13 and 16 | The merge rule waits for every check. The check's own file says "Red here holds no merge" |
| Nov 21: one typed go per project ([CUL-2888](https://linear.app/projectnyx/issue/CUL-2888)) | Built November 28, widened December 6, never offered and never typed. It would stall at a second word it asks for |
| Dec 6: a launcher that runs on every merge ([CUL-2881](https://linear.app/projectnyx/issue/CUL-2881)) | Its sessions have no tool that can start a session. About 170 pull requests have closed since, each one a chance to run, and it has launched nothing |
| Oct 11, Oct 22, Dec 4, Dec 6: sort what is found, cap it, and let rare problems wait until after ship ([CUL-1858](https://linear.app/projectnyx/issue/CUL-1858), [CUL-2123](https://linear.app/projectnyx/issue/CUL-2123), [CUL-2992](https://linear.app/projectnyx/issue/CUL-2992), [CUL-2996](https://linear.app/projectnyx/issue/CUL-2996)) | Links shipped 53 fixes. 25 were already parked when dispatch offered them |
| Dec 9 and 18: the core before found issues | A safety label still puts a fix ahead of the core |
| Oct 11: publish the corrected privacy policy ([CUL-1769](https://linear.app/projectnyx/issue/CUL-1769)) | Not published. The pull request with it has sat since October 11 |
| Oct 8: dispatch hands over to a new session at 150K tokens ([CUL-1681](https://linear.app/projectnyx/issue/CUL-1681)) | All five dispatchers in this review ran on to about 367K. For three the record shows why. The meter a session reads its size from says zero through the first turn, so Links and Weight passed at zero, and Delight wrote down 90,000. On December 24 the check fired at last, and refused the PM's go (§ 3.10) |

Nobody dropped these on purpose. Nothing checks that a ruling took effect, so a miss is invisible until the next review finds it. The November retro asked for exactly this audit (`docs/workflow-retro-2026-11.md`, line 97).

### 3.5 The failed reviews

- 33 of 135 merges landed with the last review reading FAIL (a second count gave 34).
- 23 of the 135 put server code live. 15 of those 23 are in this group.
- In at least 20, the session fixed what the review found and no reviewer read the fix. The pull requests say so: "No third pass is allowed, so the merge is the PM's"; "neither reviewer re-read the fixes".
- **Why it happens.** On October 10 safety reviews were capped at two per change. On December 6 a failed last review began waiting for the PM. Together they turn "nobody has read this fix" into "type merge".
- **What it is not.** It is not an incident. Most fixes carry a test that reproduces the fault, some of the FAILs are about code that was already on main, and one was undone by restoring reviewed code. It is a gap: the PM is asked to vouch for something only a reviewer can.
- **What to do about the ones already merged.** A fresh reviewer reads those 20 or more fixes now, the server ones first. The PM hears only about one that fails. The list is on [CUL-3367](https://linear.app/projectnyx/issue/CUL-3367).

### 3.6 Found along the way

**On Visit summary, fixes went ahead of the core.** On December 9 a core row (PR-15) was ready at 8:38 AM and started at 1:39 PM. Four fixes to the same file went first. The PM had asked at 5:59 AM for as many core rows as possible, and at 8:41 AM whether anything else on the core could run. Dispatch answered no. Two minutes earlier it had said, inside a longer message, that the PM could put PR-15 first; the answer did not repeat that. One of the four fixes was already running when PR-15 became ready. The feature was visible to one account, the PM's.

The cause is a rule from October 11 ([CUL-1858](https://linear.app/projectnyx/issue/CUL-1858)). A find with a safety label is "fixed now" when it is live, and live includes "a key with any account on its allowlist, the PM's included" and code waiting for the next build.

**On Links, the core did come first, and there was no place to stop.** 14 planned rows, 74 issues found, 53 shipped. ⚠ (§ 11.5) Round by round, shipped: 17, 9, 7, 9, 5, 3, 3. The first round was found while building the core, the second while fixing the first. After the first round, each one found about as many problems as it fixed. 31 of the 43 fix sessions started after the core had landed.

**Our own rules had already set many of them aside.** 25 of the 53 were parked, with no safety label and nothing waiting on them, when they were launched. They went out because "launch as much as possible" reaches parked finds too. Of the 27 found in round three or later, 12 were caused by an earlier fix. The other 15 were older problems a reviewer happened to notice.

**What waiting costs.** The first round was 17 of the 53. From it, a wave of up to five plus every safety labelled fix would have held about 12, so about 41 would have waited. ⚠ (§ 11.5) Seventeen of those 41 carried a safety label: eight live harm, mostly VoiceOver cutting off a "worth a call" line, and nine privacy. So Links would have shipped with between 12 and 29 of its 53 fixes. A parked safety issue has waited a median of 11.5 days. So a limit alone is not safe; § 6 R9 says which finds are never counted against it.

### 3.7 Finishing

- 278 changes have merged since the newest phone build I can find a record of (TestFlight 62, code from November 8 to 19). 133 touch the app.
- The one phone script ([CUL-2895](https://linear.app/projectnyx/issue/CUL-2895)) has 23 boxes across eight projects. None is ticked, and only two can be done on a build that exists today.
- Visit summary merged about 43 changes without one real run. Its one AI call asks for something the provider's reference says that model refuses, so it very likely fails ([CUL-1783](https://linear.app/projectnyx/issue/CUL-1783)). Nobody has made a live call. One try on a phone would show it.
- Since November 21, 12 projects were created and 2 completed.

### 3.8 Things fail quietly

- Dispatch froze on a permission prompt from Friday, December 18, 9:12 PM to Sunday, December 20, 7:09 AM. Nothing said so.
- The session fixing the one real blocker for Links sat on the same kind of prompt for two and a half days. Dispatch reported it on Sunday morning, as soon as it was unfrozen itself.
- Three weekday morning reports failed on all 63 mornings I could read. Two of them say they have failed since November 9 and 10.
- Four of the eight reviewers on this review froze the same way.

**One check fails the other way, loudly and for nothing.** When a newer push cancels a test run, one job still reports the old commit as failed. That happened 80 times on pull requests since December 10, against 9 runs where something really failed. Each one wakes the session that owns the change; it happened to this review's own pull request. The four I could price cost 29 to 89 cents each, so the money is small. The harm is a red mark that mostly means nothing.

The cause of the December 18 freeze was fixed on December 21. The silence was not ([CUL-3229](https://linear.app/projectnyx/issue/CUL-3229)), and there is a second cause, still live: § 3.10.

### 3.9 Why merges get held

50 real holds since December 10: 19 for a failed last review, 17 for paperwork (a file the plan forgot to name, a review line the script could not read), 11 for a guard, spec, rule or gate file, 3 other. The PM ruled "Keep" on the merge rule on December 16 ([CUL-2883](https://linear.app/projectnyx/issue/CUL-2883)), so § 5 leaves the paperwork rules alone until merges are counted by who said the word ([CUL-3230](https://linear.app/projectnyx/issue/CUL-3230)).

### 3.10 December 24: a go refused

This happened on Weight while this review was being finished.

| Time | What happened |
|---|---|
| Dec 23, 10:23 PM | Dispatch prints its brief and asks for `fix U1 go 01` |
| Dec 24, 7:59 AM | The PM types exactly that |
| 8:01 AM | Dispatch finds itself past 150K tokens. Its rule says start a replacement, launch nothing and stop, so it does |
| 8:02 AM | The replacement freezes on a permission prompt, and then on a second one |
| 8:03 AM | Dispatch asks the PM again, this time whether it may go past the limit |
| 8:06 AM | The replacement finishes its reading, finds itself past the limit too, and also asks to go past it. A yes there only gets a brief; a yes in the first session launches the piece. Nothing has launched. The refused go cost about $7 of allowance, or $11 with the brief the night before |

**The limit no longer fits.** A new session holds 121K tokens before it does anything, and 279K once it has done the reading dispatch requires. So every dispatcher is past the limit before it can print a brief, and handing over to a new one cannot help. The replacement ended up larger (284K) than the session it replaced (202K, after the platform had shortened it).

**Why it never showed.** The check uses a number the session looks up about itself, and that meter reads zero through the first turn. Weight passed at zero the evening before while holding 329K. Links still carried its first zero the next day. Delight wrote down 90,000 while holding 219K. All five ran on to about 367K, where the platform shortens these sessions by itself. The replacement read zero too, noted that passing it on "would have got past the check", and counted from its own record instead. The meter is also out of date after the platform shortens a session. On December 24 it still said 359K while the session held between 134K and 181K. A limit read from it can be wrong in both directions.

**The replacement was frozen by our own guard.** The check that protects production changes also asks before some commands run from the folder where a session keeps its own saved results. Both prompts were for a session reading its own notes. The saved record holds two more prompts from the same guard, from December 14 and 21, both in a dispatcher.

## 4. What other teams do

99 findings gathered. 63 held as written, 30 are used only in corrected form, 6 quotes did not match and were dropped. Most of this is companies describing themselves.

**Approve the plan and the result, not every step between.**
- Anthropic, on permission prompts: "in practice users accept 93% of them anyway" ([March 2026](https://anthropic.com/engineering/claude-code-auto-mode)). It built an automatic check in answer. That check still misses 17% of the real overreaches it looks for ([follow up](https://www.anthropic.com/research/claude-code-auto-mode)), which is why the hard stops here stay in code.
- 400 people who repeatedly reviewed agent code approved more over time (30.1% to 36.8%) and commented 22% less. The authors call it "most consistent with reflexive habituation under growing workload rather than rational trust calibration alone" ([June 2026](https://arxiv.org/abs/2606.22721)).
- Zalando sorts changes by risk: "33% of our PRs are low-risk and are auto-approved by the bot" ([August 2026](https://engineering.zalando.com/posts/2026/08/agentic-engineering-at-zalando-a-snapshot.html)).

**Nothing unattended waits in silence.**
- OpenAI's Symphony reads a Linear board and starts a session for each ready issue ([April 2026](https://openai.com/index/open-source-codex-orchestration-symphony/)). Its spec: "A run MUST NOT stall indefinitely waiting for user input." It treats five quiet minutes as a stall ([spec](https://raw.githubusercontent.com/openai/symphony/main/SPEC.md)).
- It checks its board every 30 seconds with plain code. Our ping is a different choice, made because every wake here is a Claude turn.

**A fixed rule decides what may start. The model does the work.**
- Symphony starts an issue only when nothing blocks it. Factory: "A programmatic runner takes the feature list and spawns a worker for each feature in order" ([April 2026](https://factory.com/news/missions-architecture)).
- Cursor put an AI in the middle to merge its agents' work and took it out: "It quickly became an obvious bottleneck" ([February 2026](https://cursor.com/blog/self-driving-codebases)).

**Extra finds get filed, then a finish line is held.**
- When Symphony's agents find something else, "they simply file a new issue that we can evaluate and schedule later".
- Factory checks each milestone and loops on fixes until it passes.
- Basecamp: "If they don't finish, by default the project doesn't get an extension" ([Shape Up](https://basecamp.com/shapeup/2.2-chapter-08)).
- Linear, on its own bugs: "we eliminated the option of sending bugs to the backlog." Each is fixed on a clock or closed as won't fix ([September 2025](https://linear.app/blog/zero-bugs-policy)).
- **Against us:** Scrum.org says "There is no such thing as a hardening Sprint in Scrum", because work should be releasable at every step ([2021](https://www.scrum.org/resources/blog/hardening-sprint-fallacy-making-your-scrum-work-2)). Our answer is that every row still passes its own review; the wave is for what only shows up when the pieces meet.
- No source gives a number at which to stop. Five is our judgment. ⚠ (§ 11.5)

**Believe a failed review.** Google measured fixes needed within 60 days: 0.9% after a clean AI review, 3.4% normally, 7.6% when code merged past a critical warning ([November 2026](https://cloud.google.com/blog/products/application-development/lessons-from-building-sashiko-an-agentic-code-review-system)).

**What to leave alone.**
- Splitting one job across more agents. On step by step work, "every multi-agent variant we tested degraded performance by 39-70%" ([Google, January 2026](https://research.google/blog/towards-a-science-of-scaling-agent-systems-when-and-why-agent-systems-work/)). A fresh reader who only checks is a different thing, and it is all this plan adds.
- A countdown that proceeds on silence. No source shows it is safe.
- Claude's own Projects feature, for now. Its cloud threads skip a repo's hooks and permission rules ([docs](https://code.claude.com/docs/en/claude-projects.md)), and the production gate here is a hook.
- Linear's coding agent. It bills model use on top of the plan already paid for ([docs](https://linear.app/docs/linear-cloud-coding-agent.md)).

## 5. The proposal

### 5.1 How a project would run

| Phase | What dispatch does | What the PM does |
|---|---|---|
| **Kickoff** | Puts every question the project needs, the finish line and the forecast on one page | Answers in one sitting, then types `go project` |
| **Build** | Each merge launches the next ready core piece. Finds are filed and sorted, and stay off the screen | Nothing, unless a database change, a merge today's rules still hold, or a question only they can settle comes up |
| **Break** | The core lands on the phone, and one agent pass tries to break it | Uses it once, for real |
| **Fix** | One list, one wave: up to five, plus every find on the harm list (§ 6 R9) ⚠ (§ 11.5) | Picks from the list, once |
| **Ship** | Closes the project. What is left goes where grooming v2 sends it | Says when other people get it, and rules any safety question still tied to that switch |

### 5.2 The one stop list

**It asks for the PM for:**
- a question on the kept list;
- a database change;
- a row that touches server secrets or sharing, and any research or design row;
- a fix whose second look failed, or that leaves something on the harm list;
- any merge today's merge rule still holds, such as a guard, a spec, a rule or gate file, or a file the plan did not name;
- two changes that disagree about the same rule, or the same test failing twice;
- a check only a phone can do.

**It pauses everything and calls when:** main is broken; two sessions die in a row; a session freezes; either weekly usage meter is on pace to run out before it resets; the project passes its forecast by one row.

`pause`, typed from anywhere, stops new launches. Sessions already running finish.

### 5.3 What this replaces

| Rule today | Since | Becomes |
|---|---|---|
| Only a typed pick can launch a row | Sep 28 | One go covers every core row that was on the page when it was typed |
| A project's first dispatch gets one slot | Sep 28 | Gone once the project has its go |
| `auto` rows never launch on a ping | Nov 28 | `auto` is deleted, and with it the rule that a standing yes needs its own word (Dec 6). The go replaces both |
| While more than 30 questions wait on the PM, dispatch holds back any piece that brings another | Nov 21 (the limit itself Oct 2) | Limits starting a new project, never a piece inside a started one ⚠ (§ 11.5) |
| Approval never travels between sessions | Oct 6 | An answer typed in dispatch counts when dispatch showed the exact question. A database change is still typed where it runs |
| Nothing launches from 10 PM to 7 AM, and no check is set overnight | Oct 2, Jul 25 | Lifted once R3 has held for a week |
| Live includes the PM's own account, and code waiting for the next build | Oct 11 | Live means someone else can hit it. Assume so unless production settings prove otherwise. A database change already applied always counts |
| A fix outside the core needs its own pick, and never queues | Oct 11 | One pick off one list covers the whole wave |
| Dispatch hands over at 150K tokens, before anything else | Oct 8 | 400K again, and only after the launch ⚠ (§ 11.6). The platform shortens most dispatchers first |
| One weekday progress note per project | Oct 6 | One note for all of them |
| Two safety reviews, then the PM's word | Oct 10, Dec 6 | A second look at the fix, then the PM only if it fails |
| "Keep" on the merge rule | Dec 16 | One narrow exception, the line above |

**Kept as they are:** the December 6 rule that a rare problem waits, the limit of three finds per session (December 4), and the stop after a third problem in one place (December 16).

**Deleted as each replacement lands:** `auto` mode, the launcher that runs on every merge and its two scheduled tasks, `scripts/dispatch/fresh.ts` with its test (871 lines) once the parts R6 needs have moved out, and the three failing morning reports.

## 6. Requirements

**No decision card.** R1 is already ruled. R3 and R4 are team calls. R2 changes the October 8 limit and R5 the October 6 note, so merging those two is the PM's yes to that.

- **R1 · The simulator check stops holding merges.** The checks that hold a merge are one named list in code ⚠ (§ 11.5), read by the merge check and by the stuck session finder (`scripts/dispatch/stall.ts`, which today misreads 28 of 135 merged changes as failed). A check marked "reported, not gating" never holds, finished or not. A name the list does not know holds. One exception to the November 21 ruling: a change to native iPhone code still waits for the app to compile, because nothing else compiles it. That means splitting the build from the test flow, so only the build can hold. If no machine arrives within an hour, it comes to the PM with that reason. ⚠ (§ 11.5) The same row stops a cancelled test run from reporting a failure (§ 3.8): one word in the CI file, and the line of the test that pins it. *Done when:* ten merges in a row land without waiting for it, and one native change does wait.
- **R2 · Dispatch never refuses a go because of its own size.** It launches first and hands over after, and the number goes back to 400K, where it stood until October 8. ⚠ (§ 11.6) The 150K limit was set to save cost, because every wake sends the whole session again. It saves nothing now: a fresh replacement holds 279K before its first brief. A dispatcher the PM opens is shortened by the platform at about 367K, so it will rarely reach the limit, and reads its place back from its status updates each time. One opened by another session is left alone until about 784K, so the number still matters there. The size is counted from the session's own record, not the meter, and a size it cannot read never stops a go. *Done when:* a dispatcher past 150K launches a row the PM named and starts no replacement first, and one that has just been shortened launches the next row correctly.
- **R3 · No session sits silent.** A session waiting on a tap for ten minutes, or one that dies, reaches the PM's phone. Dispatch cannot be the one to raise it, because dispatch can be the one that is stuck. The first choice is a repo hook in the stuck session itself: the docs say a hook can run when a permission prompt appears ([hooks](https://code.claude.com/docs/en/hooks.md)), but they do not promise it for cloud sessions, so this row starts by proving it on one frozen session. One way out worth trying first is Linear, whose API can set a reminder for its own user and which every session can already reach. If neither works, a small scheduled check does the looking. The same row removes the live cause by narrowing the production guard ⚠ (§ 11.5): a plain read of a session's own saved results no longer asks. Writes, and anything that can reach the guard's own files, still ask. Our rules say no agent changes that guard on its own, so this part gets a safety review and the PM's yes to the exact change. Editing it raises a tap by design, so it is built while the PM is at the desk. *Done when:* one build session and one dispatcher are frozen on purpose and both alerts arrive, and a dispatcher reads its own saved results with no prompt. ([CUL-3229](https://linear.app/projectnyx/issue/CUL-3229), which today relies on the dispatcher.)
- **R4 · Dispatch asks for a merge once, by number, with the reason.** The same message says why each change is held and ends on one question naming them. "Merge 1819 when it's green" counts once the reasons are on screen; a new push or a new reason needs it again, as today. A missing review is run, not asked about. Every merge records who said the word ([CUL-3230](https://linear.app/projectnyx/issue/CUL-3230)). *Done when:* ten held changes in a row land on one message each.
- **R5 · One short daily note across all projects.** What merged, what needs the PM, what is still unproven on a phone. This changes one thing the PM asked for on October 6, a weekday note per project. Three of those have failed every morning since November because their sessions went idle and lost the command, so the new one runs on its own. It arrives as a phone notice and one Linear post, and the October 6 email stops unless the PM wants it back. *Done when:* it has arrived five mornings in a row.

**Needs decision 1.**

- **R6 · One go.** `go project`, offered at kickoff as the reply to type, launches every core row on the page when what it waits on has merged. No second word. A core row added later needs a word, as today. A ping launches, and a project's first run is no longer held to one row.
  - **The proof.** The go is the PM's own typed message, read back from the record each time ⚠ (§ 11.5), so it survives a change of dispatcher and nothing a session says can stand in for it. Today's check for `auto` rows cannot be reused. It accepts only the word `auto`, only from a computer, and only in a session opened by typing `/dispatch <name>`; at least three of these five opened with a plain sentence. R6 accepts `go project` from phone or computer, ties it to the project by the brief it answers, and works when typed in a session that took over from another.
  - **The hours.** 7 AM to 10 PM until R3 has held for a week, then nights. If no session has reported for 90 minutes while work is running, dispatch checks once and does not repeat. CLAUDE.md allows that by day; nights need it changed.
  - **The end.** Database changes, server secrets, sharing, and research or design rows still stop. It ends the day the app goes public, and is asked again then.
  - *Done when:* on a real project, three sessions in a row start with no word typed between them, and one go typed on a phone and one typed after a handover both launch the next row. (Absorbs [CUL-3227](https://linear.app/projectnyx/issue/CUL-3227).)
- **R7 · An answer typed in dispatch counts** for the session that asked, when dispatch showed the exact question. Dispatch does not pass the answer on. It sends a pointer to the PM's typed message, and the session reads that message itself and checks that its own question has not changed since. This matters because the relay guard (October 7) blocks any note that says what the PM answered; it was run to check, a bare pointer passes, and it stays as it is. Plans and questions only: a database change is still typed where it runs. ([CUL-3228](https://linear.app/projectnyx/issue/CUL-3228) proposed plans only; this adds questions.) It starts by proving one session can read a message typed in another; the tool exists and has not been tried for this. *Done when:* one plan and one question have been answered that way without opening the session.

**Needs decision 2.**

- **R8 · The core goes first.** When a core row and a fix need the same file, the core row goes, unless someone other than the PM can hit the problem today. Then the fix goes first, as now. Unless production settings prove otherwise, assume someone can. A safety fix in code that has reached nobody else may wait behind the core, but it is tied to that release, the way a hidden feature's is today, so the release cannot go out without it. "As much as possible" means core rows. When only finds are left, dispatch says the core is done and offers the phone check. *Done when:* on one project no fix that could wait started while a core row was ready, and dispatch said the core was done without being asked.
- **R9 · One try at breaking it, one wave of fixes.** The day the core lands, dispatch puts it on the phone with a short script and runs one agent pass over the finished feature. The finds are sorted that day, not at the weekly run.
  - **The wave** is up to five, plus every find on **the harm list** ⚠ (§ 11.5): it hides, weakens or delays a warning, loses or corrupts an owner's data, puts a wrong fact in front of an owner or a vet, or shows data to the wrong person. A find nobody has sorted counts as on the list until someone reads it.
  - **Rare problems still wait.** ⚠ (§ 11.5) The December 6 rule comes first ([CUL-2996](https://linear.app/projectnyx/issue/CUL-2996)). A find that needs two phones, exact timing, a storage failure or a wrong clock, and that we did not cause, is set aside with its safety label kept. It does not join the wave or hold the project open. It still holds any switch it is tied to.
  - **Filling it.** ⚠ (§ 11.5) Grooming v2 ([#1850](https://github.com/danieljmarkii/project-nyx/pull/1850)) sorts finds into three homes. The five come from its first, "Before we ship". If more than five land there, the PM sees the whole list and picks; the rest move to its fix pack. A find on the harm list keeps its label and joins the wave.
  - **What a fix turns up** ⚠ (§ 11.5) goes through the same sort and does not reopen the wave, unless the fix caused it. If it is on the harm list, it is fixed on its own, straight away, and the project stays open until it lands.
  - *Done when:* one project ships with one wave, plus any harm fixes listed by name.

**Needs decision 3.**

- **R10 · A second look at the fix.** When the last allowed review fails and the session fixes the point, one fresh reviewer reads only that fix and the case that broke it. A pass lets the change merge itself. A fail, or anything left that is on the harm list, comes to the PM with the reviewer's one sentence. One such look per change. This needs code: the merge gate holds the safety reviewer on any third pass today, passed or not. The fixes already merged unread are read first, before any row here (§ 8). *Done when:* two weeks pass with no merge on a failed review that nobody rechecked.

**Every row.**

- **R11 · Proof, and deletion.** A workflow change stays open until a real project has used it, with the session named on the issue. Anything unused after 14 days is deleted, except a safety net (an alert, a pause or a hold). Those are set off on purpose once a month instead. `dispatch.md` ends smaller than its 89,718 bytes today.

## 7. Decisions

**1 · One go per project** ⚠ (ruled, § 11.1)
- **Deciding:** whether one typed `go project` lets dispatch launch the rest of that project by itself.
- **Options:** (a) **Yes, 7 AM to 10 PM first, nights once a frozen session can reach your phone. Recommended:** launching is the word you give most predictably, and the 34 hour freeze is the reason to wait on nights. (b) Yes, day and night from the start. (c) Keep picking each row.
- **What you get:** about 13 of 38 hours back on a project like Visit summary, nearly all of it from lifting the 30 question limit. On one like Links, about 1 of 37 in the daytime, or 3 with nights.
- **What you give up:** pieces start while you are away, and more questions can pile up while a project runs. It spends the week's allowance sooner, not more of it.
- **Consequence:** lifts five rules, the first five rows of the table in § 5.3: you pick every piece; a new project starts with one; a ping starts only what you named; an answer counts only in the session that asked; and nothing that brings you a question starts while more than 30 wait. That last one stays for starting a new project. ⚠ (§ 11.5) When nights start, two more go: nothing launches from 10 PM to 7 AM (October 2), and no check is set overnight (July 25). On November 21 you approved one go per project ([CUL-2888](https://linear.app/projectnyx/issue/CUL-2888)); it never ran because dispatch did not offer it and it asked for a second word. Lifting the 30 question limit inside a running project, and letting an answer count in another session, are new. It ends the day the app goes public, and you are asked again then.
- **Forecast:** 2 rows.

**2 · Core first, one try at breaking it, one wave, ship** ⚠ (ruled, § 11.1)
- **Deciding:** what happens to a problem found while the core is being built.
- **Options:** (a) **It waits, then one wave of up to five plus everything on the harm list. Recommended:** ⚠ (§ 11.5) after the first round, each round on Links found about as many problems as it fixed, so a second wave mostly buys a third. (b) The same with two waves. On December 10 you floated one or two, before the phone check. (c) As today.
- **What you give up:** on Links, the wave would have held about 12 of the 53 fixes. ⚠ (§ 11.5) Up to 17 more carried a safety label, and any real one keeps the project open until it is fixed. The rest, at least 24, would have waited until after ship or never been done. A missed warning or lost data that only your own account can hit can wait for the wave.
- **Not affected:** a problem someone other than you can hit today never waits. Five is my judgment; nobody publishes a proven number. ⚠ (§ 11.5)
- **Consequence:** replaces "live includes the PM's own account" and the rule that each fix outside the core needs its own pick (both October 11). Keeps the December 6 rule that a rare problem waits, the limit of three finds per session (December 4), and the stop after a third problem in one place (December 16). Builds on your December 23 ruling and on grooming v2, which has to merge first.
- **Forecast:** 1 row.

**3 · A second look replaces your word** ⚠ (ruled, § 11.1)
- **Deciding:** who checks a fix made after a failed review.
- **Options:** (a) **A fresh reviewer reads only the fix. A pass merges itself, a fail comes to you. Recommended:** nobody reads it today. (b) The same, and you still type merge. (c) As today.
- **What you give up:** a bad fix that fools both reviewers lands without you, and server code is live the moment it merges. Anything left on the harm list comes to you even after a pass.
- **Consequence:** changes three rulings: two reviews at most (October 10), failed reviews go to you (December 6), and "Keep" on the merge rule (December 16), as one narrow exception. At least 20 of the last 135 changes would have had this one extra, short review. ⚠ (§ 11.5) **Dissent:** the November retro said to add no more review passes. This one replaces a word that carried no information, which is why it is worth the exception.
- **Forecast:** 1 row.

## 8. Order, pilot and targets

1. **Read the 20 or more fixes that merged unread, server ones first.** ⚠ (§ 11.5) This needs no decision, no code and no rule change. It starts when the PM says "read them". The PM hears only about one that fails.
2. **Only the PM can do these.**
   - Cut the phone build ([CUL-2863](https://linear.app/projectnyx/issue/CUL-2863)).
   - Save the Expo token ([CUL-2873](https://linear.app/projectnyx/issue/CUL-2873)). It unlocks the piece that sends merged work to the phone by itself. That piece is planned in another project, is not built, and is not one of the eight rows here. Until it lands, each phone check takes commands typed by the PM.
   - Merge grooming v2.
   - Turn on GitHub's protection for main, which has none today ([CUL-1491](https://linear.app/projectnyx/issue/CUL-1491)).
   - Approve the corrected privacy wording ([CUL-1769](https://linear.app/projectnyx/issue/CUL-1769)), once a session has added the few lines it still needs. The draft has waited since October 11.
   - Say off to five scheduled tasks that deliver nothing: three weekday progress notes (Clinical voice, Vet report v2, App Store 1.2.0) and the launcher's two.
3. **Try it today with nothing built.** ⚠ (§ 11.5) The Weight session is waiting on the PM now (§ 3.10). In "Dispatch, Weight logging from the plus", reply `1, and past the limit for this whole project. go 02 once 01 lands`. The option it offers covers one launch only, so the reply has to lift the limit for the second piece as well. If the second piece does not start when the first merges, type `go 02` there. The replacement session can be closed.
4. **Rows 1 to 4:** ⚠ (§ 11.5) R1 with R2 (both remove a stop that protects nothing), R3, R4, R5.
5. **Rows 5 and 6:** R6, R7. Then **Record** runs as the first real project under one go.
6. **Rows 7 and 8:** R8 with R9, then R10.

**Forecast: 8 rows.** They share files, so they run one after another, and each changes the rules, so each needs the PM's merge.

**The smaller version:** steps 1 and 2, plus rows 1 and 2 (R1, R2, R3). On a project like Links that returns about 17 of the 37 hours and needs only the PM's merges. One of them changes the October 8 number. The three decisions are for the overnight waits, the endless fixes and the unread reviews.

| Measure | Now | Target |
|---|---|---|
| Approvals typed on a project like Links | 74 | under 20 |
| Core, start to finish, on a project like Links | 37 h | about 20 h |
| Merged on a failed review nobody rechecked | at least 20 in two weeks | 0 |
| Fix sessions before a project ships | 43 | one wave |
| Core built to tried on a phone | nothing sets a limit | 2 days |
| Time before the PM was told a session was frozen | 34 hours | ten minutes, or an hour if it comes down to a scheduled check |

Questions and changes of direction are not counted. Fewer of those would be a bad sign.

## 9. Considered and left out

- **Dispatch waking on a timer.** The ping covers 111 of 117. One check after 90 quiet minutes covers the rest.
- **Full tests on the combined code before every landing.** Two good changes broke main together once in 135 merges, below the bar of 1 in 50 set for reopening a merge queue. Nine minutes each would cost more than it saves. Reopen at 1 in 50.
- **Loosening the paperwork rules.** Ruled "Keep" eight days ago. Count first. The first one to look at then: a session's own notes file counts as a change after review.
- **Dropping the limit of three finds per session.** An earlier draft deleted it. It landed December 16 and has not been measured yet, and the same file holds the stop after a third problem in one place. Both stay.
- **Nights from day one.** Adds hours only where a project waits on nothing else, and a freeze at night is the one nobody sees.
- **An agent that approves on the PM's behalf.** It would hide the stamp, not remove it.

## 10. Corrections and limits

**What the review changed in the first draft.** The slot figures were wrong twice before the ones in § 3.1. "Sixteen of 26 merge words landed nothing" overstated it; both counts agree only on § 3.2's version. 17 of 50 holds were paperwork, not 27 of 57. The biggest saving is the simulator check, not the merge word. A claim that a passing third review already opens the merge gate was wrong for the safety reviewer; the gate was run to settle it.

**What the last three reviewers changed.** The go in R6 was going to be proven the way `auto` rows are, and that check would have refused it. The harm list had lost wrong or corrupted data, and the December 6 rule on rare problems. The stop list left out holds that § 3.9 keeps. A safety fix in unreleased code could have waited with nothing holding the release. The first "try it today" would have been refused on its second piece. The Expo token was said to do by itself what still has to be built.

**What is not verified.** Whether a hook runs when a cloud session hits a permission prompt (R3), and whether one session can read a message typed in another (R7): each row starts by trying it. The Expo build list cannot be read from a session, so a newer phone build cut by hand would change § 3.7. The Visit summary call has not been tried live. Who typed each merge is not recorded, so self merge counts are estimates. Waiting times are rebuilt from transcripts and check times.

**What the frozen reviewers leave open.** Four stopped before a verdict: platform facts, the standing go in code, the safety replay, and word counts. The main session checked the claims used here directly. The standing go's code path has had one read, so R6's plan should start with a second.

## 11. Round 2, December 24 to 26: rulings, what is built, and corrections

Everything above is round 1 as published. Where a claim above changed, it keeps its words and points here.

### 11.1 What the PM said, and what it settled

> "One go per project. Love it. Let's pull the trigger. Core first then wave. Love the concept. But I'd say.. let's not cap at a hard number. Five might work for a small to medium project. But five might not work for a larger one. Maybe that's something like.. a percentage. Not sure. But that's at least my feedback. Second reviewer replaces my look. I'll defer to you on that one!"

| Decision | Ruled | By |
|---|---|---|
| 1 · One go per project | **(a), built now.** § 11.4 | PM, December 24 |
| 2 · Core first, one try at breaking it, one wave, ship | **The shape is ruled, the size is not.** § 11.2 proposes one that grows with the project | PM, December 24 |
| 3 · Who checks a fix after a failed review | **(a), a fresh reviewer.** § 11.3 has the evidence | Team call, December 24. The PM deferred it |

### 11.2 How big the wave gets

The PM was right about five, and round 1 had a bigger hole beside it. "Up to five, plus every find on the harm list" was never five, because the harm list had no limit. On Vet report v2 the same words would have held 134 to 159 fixes; on App Store 1.2.0, 43 to 46.

So the size was worked out again from the last 17 projects that built a core: 824 finds filed while those cores were being built, each read by two separate readers who did not see each other's answers.

**1. One question decides who gets in.** Would an ordinary owner or vet run into this, weekly or now and then, on what this project ships? It is the same question for a harm find and for any other. For a hidden warning, lost data or a leak, it asks whether the thing would *happen* in ordinary use, not whether anyone would notice.

**2. The size is two thirds of the core, rounded up, and never fewer than three** (PM, December 28: "B"; the rounding and the minimum are dispatch's reading of it). Six pieces make a wave of four; ten make seven; fifteen make ten; twenty four make sixteen. So a project never costs more than about one and two thirds times its plan before it ships, plus any harm past the size.

**3. It is a line, not a cut.** Under it, everything that passes goes in and nobody is asked. Past it, dispatch starts the most serious ones and asks once about the rest. Harm that passes the question always goes in. If harm alone passes the line, the core is not done, and dispatch says that instead of calling it a wave. ⚠ (§ 11.10)

**What stays out, and where it goes:**

| A find that | Goes |
|---|---|
| could do harm, but only when something unusual happens (two phones, exact timing, a failed disk, a wrong clock) | Keeps its safety label, is never closed, and is named once at go live for the PM's yes |
| is about another part of the app | `/sweep`, harm first ⚠ (§ 11.10) |
| is anything else | The new grooming's homes, a fix pack or `Not now` ([#1850](https://github.com/danieljmarkii/project-nyx/pull/1850), merged December 26) |
| turns up while the wave is being fixed | Through the same question. It does not reopen the wave unless a fix caused it |

**On 17 real projects.** Finds that pass, as a range where the two readers differed:

| Project | Core pieces | Half | Finds that pass | Of those, harm |
|---|---|---|---|---|
| Out of beta | 3 | 3 | 0 to 1 | 0 to 1 |
| Completion card | 4 | 3 | 0 | 0 |
| Colour fills and links | 5 | 3 | 2 | 0 |
| Mixed meals | 6 | 3 | **8 to 9** | 2 |
| Vet visits: after the visit | 6 | 3 | 1 to 2 | 1 to 2 |
| Clinical voice | 7 | 4 | **5 to 7** | 4 to 5 |
| Delight | 7 | 4 | 0 | 0 |
| Vet contacts | 8 | 4 | **6** | 5 |
| Every iPhone | 10 | 5 | 5 to **8** | 0 |
| Engines v3 | 12 | 6 | 6 | 5 |
| Vet visits: the visit can be corrected | 12 | 6 | 5 to 6 | 4 to 5 |
| Visit summary | 13 | 7 | **11 to 12** | 8 to 9 |
| App Store 1.2.0 | 14 | 7 | 4 | 2 |
| Design system, one kit | 15 | 8 | 2 to 5 | 1 |
| Links | 15 | 8 | 5 | 2 to 3 |
| The FAB, round 2 | 19 | 10 | 0 | 0 |
| Vet report v2 | 24 | 12 | **97 to 119** | 70 to 91 |

- **Eleven or twelve of the 17 would never have asked at half; at two thirds, as ruled, twelve to fourteen.** Bold is where dispatch would have asked once at half. A flat five would have fitted 9 to 12, and it fails on the bigger projects, which is what the PM said.
- **Harm is what pushes a project over.** Counting only the finds that are not harm, half the core is enough on 14 or 15 of the 17.
- **Links, in plain terms.** 48 finds were filed while its core was being built, and 40 of them shipped. Five pass: a clip of something not logged yet can land on the latest log; a message can sit over the "call your vet" line for a few seconds; removing a log does not say its videos and links go too; the log screen does not mention the link it is carrying; and Home can fold away a meal that has a video on it.

**The newest case is Weight,** which finished on December 26, after the 17 were counted. It had two core pieces and five fixes found along the way. Its second core piece could have started when the first merged, at 10:24 AM on December 24. It started almost 28 hours later, because two of those fixes went first. Two more readers put the five through the same question, mixed in with 20 finds the first readers had judged, and matched them on all 20. Three of the five pass: each would happen in ordinary use, and could hide a weight loss or replace a weight somebody typed. Two wait, because they need two weights saved at almost the same moment. Three is exactly the room a project of two pieces gets.

**Limits.** Fix sessions were running in the middle of those cores, and fixes make finds, so a real wave should be smaller early and may be larger at the end. The two readers agreed on 91 to 98% of their answers. 126 serious finds that nobody would notice were read a second time for how often they really happen; that changed one project, Vet report v2. "Half" is our judgment. It fits the past; it is not proven to be best.

**Ruled December 28, option (b)** ([CUL-3386](https://linear.app/projectnyx/issue/CUL-3386)). The brief as it was asked:

**2 · How big the wave gets**
- **Deciding:** how many fixes go out between a finished core and shipping before dispatch stops and asks.
- **Options:** (a) **Half the core, rounded up, never fewer than three. Recommended:** it grows with the project, 11 or 12 of the last 17 would never have asked, and it holds a project to about one and a half times its plan. (b) Two thirds. Fits one or two more projects, and each wave runs longer. (c) No size; the question alone decides. Vet report v2 would have run about 100 fixes with no stop.
- **Consequence:** replaces "up to five plus the harm list" in § 6 R9 and § 7. It narrows round 1's harm list and keeps the December 6 rule that a rare problem waits ([CUL-2996](https://linear.app/projectnyx/issue/CUL-2996)). R8 and R9 are built once this is ruled. The new grooming has merged, and its *Before we ship* list asks the same question, so the wave is drawn from there.
- **Forecast:** 1 row, as before.

### 11.3 The second look, tried on 34 real fixes

Decision 3 was ours to call, so we tried it before calling it. 34 merged changes had a last recorded review reading FAIL, and for at least 20 of them nobody had read the fix again. A fresh reviewer read only each fix and the case that broke it. Every fail then went to a second reviewer told to disprove it. One of the 34 is the guard on production writes, which no agent may work on, so the session that wrote this read it.

**20 hold. 9 fail, and all 9 survived the attempt to disprove them.** The other 5 turned up something true that is not about the fix. So the second look catches a real problem in about one fix in four ⚠ (§ 11.10), and a typed merge could have caught none of them. It cost about 83,000 tokens a fix, the second reviewer included.

**The call: (a).** A pass merges itself. A fail, or anything left on the harm list, comes to the PM with the reviewer's one sentence. One such look per change. It changes three rulings: two reviews at most (October 10), a failed review waits for the PM (December 6), and "Keep" on the merge rule (December 16), as one narrow exception.

**Then it was run on this build's own fixes** (§ 11.4), and it earned its place at once. Six fresh readers found 58 faults, a second reviewer could disprove none of them, and 32 were made by the fixes themselves. A typed merge would have let every one through.

**What would reverse it:** two weeks of looks that catch nothing, or one pass that lets a fault reach an owner.

The nine, who meets each one, and where each is filed are on [CUL-3367](https://linear.app/projectnyx/issue/CUL-3367). § 8 step 1 is done with this.

### 11.4 What is built

R1, R2 and R6 are in [#1852](https://github.com/danieljmarkii/project-nyx/pull/1852). It changes the merge check's own files, so it waits for the PM's merge, and that one merge turns one go on. `dispatch.md` was rewritten with them and is smaller than it was, as R11 asks.

| Row | Built as § 6 says, except |
|---|---|
| **R1** | A check's name decides, so there is no list to keep: one ending "(reported, not gating)" never holds, any other does. The compile is read inside the simulator's run, not split out of it. A Mac is asked for three times, about 45 minutes, before it comes to the PM. And the simulator runs at a different moment, below |
| **R2** | The PM can type "stay" to keep the same chat past 400K ⚠ (§ 11.6) |
| **R6** | How the script reads what the PM types, and what a page says, is stricter than § 6 asked. Both are below |

**The simulator now runs after a merge, not before it.** Holding nothing was not enough. GitHub tells a waiting session its checks are done only when every one of them is, and the simulator is always last. On the last 130 merged changes the checks that count took nine minutes, and waiting for the rest took about half an hour more, or over an hour more for one in ten. So a pull request runs it only when native iPhone code, or the simulator's own setup, changed. Every other change gets it on `main` after the merge, and dispatch names a red one to the PM. It is cheaper too: of 16 recent runs, the 11 that got a Mac all built the app from nothing, because a saved copy is shared only from `main`. What is left is the layout pictures. They ran on 52 of the 130 and finished about ten minutes after the checks that count.

This moves the check ruled on November 21 ([CUL-2854](https://linear.app/projectnyx/issue/CUL-2854)). It still reports and still blocks nothing.

**What one go covers.** Every row on the offer the PM answered, under the name it had there. A row added later, renamed, left out, rolled back, or whose session ended with nothing to show needs `go <row>`.

**What still comes to the PM.** Of 552 rows on the 33 project pages we have, 72 start and then wait for a yes: 61 are database changes, and 11 touch a server secret, sharing, a production write or something nobody can undo. Another 93 are research or design, and end with something to react to. A merge the rules hold comes to the PM as before.

**What pauses it.** The list in § 5.2, plus anything the script could not read. A pause says why, once, and lifts when its cause does. The forecast it checks is the line on the project's own page. 21 of the 33 pages have one, nothing had ever read it, and four projects still under way are already past theirs. The offer says so, and `go project` is the yes to the new number.

**How it reads what the PM types.** By a closed list of forms: `go project`, `go 07 13`, `skip 07`, `pause`, `merge 1704` and their like. 86 of the PM's 185 real messages to dispatch are in one. Anything else is read by dispatch itself, and while a go is live nothing starts until it has said what the message meant. In doubt, it is a pause. Against 296 replies that a careful reader had scored one by one, it misread none.

**How it reads a page.** The same way. 95 of 120 real lines about order read as written. One that does not holds every start on its page until dispatch has put it in the set form, with the same meaning, and the offer says when it will. 23 of the 33 pages print an offer as they stand. Seven have no *Done means* line, so nothing says which pieces the project needs, and three need a line or a number put right by dispatch first.

**What a restart keeps.** Found while building this: when the machine under a session restarts, the session's own record goes back to its last shortening, and of everything typed since, only the last message returns. So dispatch's posted updates are its memory. One is due whenever they no longer match what it knows, and whatever starts work is dated by the platform's own copy of the PM's message.

**Calls made on the way.** Merging the pull request is the yes to all of them.

| The call | What it replaces |
|---|---|
| The 30 question limit is a line on a new project's offer, and holds nothing | § 7 kept it as a limit on starting a new project |
| Dispatch may add a build note's missing lines from its own issue, and put a rule it cannot read in the set form, meaning unchanged | Stopping to ask |
| Research and design rows wait for the PM's word before they merge | CLAUDE.md's "it merges once finished" |
| What kind of work a row is comes from its note. Where only a lane or a stray word says research, dispatch settles it first | 55 of the 552 rows hung on one stray word, "spec" most often. By our reading 46 of those are builds that would have started as research |
| The yes before building is asked for five kinds of work, whether the go or a pick starts the row | Any of a list of verbs in the note, which stopped 91 of the 552 rows for a word alone |
| A draft pull request no longer counts as waiting on the PM | It used up one of three places |
| Dispatch looks at least once a day while a go has something left to start | It slept until something woke it, so a piece freed from outside its project waited for the next unrelated wake. A look on a quiet day costs about $2.40. In a replayed week on Record it added two, both on the weekend |
| A session sitting idle on failed checks, or on a conflict with `main`, gets one note with the facts, and dispatch looks again 20 minutes later. Checks that never finish are the PM's after two hours | Only a green pull request got a note, so the others sat unseen |
| A paused project's list is printed once | Printing it at every wake |
| 7 AM to 10 PM, and a row that comes free at night starts in the morning | Nights follow R3, as ruled |
| A session's plan names its files as bare paths and its reviewers by name | A plan with no set shape. 17 of 50 held merges were paperwork (§ 3.9), and on Weight, December 24 to 26, it held one of seven merges by itself and had a part in three more. The merge check's rules are unchanged, with two reading faults fixed: it skipped a file for a word in the file's own name, and it took the title "Plan, revised after review" for a review nobody had named |

**Deleted:** `auto`, the second word, and `scripts/dispatch/fresh.ts` with its test (871 lines). The launcher's two scheduled tasks now stop at once when they fire. They stay on until the PM says off.

**Proof before the merge.** Two rounds of fresh reviewers tried to make it start something the PM never asked for, lose a pause, or sit silent. The first, on the first build, brought 61 findings and is why that build was replaced. The second found 72 faults in the rebuilt one. Someone else tried to disprove each: 54 held in full, 18 in part, none fell. The second look then found 58 more in the fixes (§ 11.3). All are fixed, or named in the pull request as left. Every rule has a test that fails when the rule is taken out: 3,748 deliberate breakages, all caught. ⚠ (§ 11.6)

The finished code was then run over the PM's 185 real messages, the 33 real pages, a simulated week on Record four times over, and 120 random histories of a project. In the plain week one go merged 21 of 24 pieces, and the PM typed six messages, 24 words in all. None of it started a piece nobody had asked for, and none of it went silent.

**The rest of the build** is a project of its own, [Workflow v3: one go per project](https://linear.app/projectnyx/project/workflow-v3-one-go-per-project-41ebd70c883b): seven rows, written in the form dispatch reads, so it can run on one go itself.

**One half of R3 is already in.** On December 26 the PM asked another session how to end the permission prompts, and typed "Build the looser guard". That session counted 87 prompts in five days. 85 came from this one guard, none of them was a problem, and sessions waited 76 hours on them between them, the longest for 24. The change ([CUL-3388](https://linear.app/projectnyx/issue/CUL-3388)) had its own reviews and the PM merged it the same day, in [#1863](https://github.com/danieljmarkii/project-nyx/pull/1863). The row here is now the alert alone.

**The 150K rule, once more.** On the evening of December 26 *Opening*, a project of three rows, went through three dispatcher chats in under two hours. The first had read 328K when the rule made it hand over, and the second was at 314K eighteen minutes after it took over. Five minutes after the second handed over, the PM typed "Go 02" in it and nothing started. The row began six minutes later, once they had typed it again in the third chat, behind the word "stay", and they waived the limit for that project. This build would not have handed over at 328K. A word typed in a chat the project has left is now passed on to the one that runs it, and "stay" keeps a chat past 400K. ⚠ (§ 11.6)

**Proof still owed.** R11 holds this open until a real project has used it. **Record** is that project. R1 needs ten merges in a row that do not wait and one native change that does; R2, a dispatcher past 150K that launches what the PM named ⚠ (§ 11.6); R6, three starts in a row with nothing typed between.

### 11.5 Corrections to round 1

Each claim keeps its words above, with a ⚠ pointing here.

| Where | It said | Now |
|---|---|---|
| Header | Round 1, nothing built or ruled | Decisions 1 and 3 are ruled, and rows R1, R2 and R6 are built |
| § 3.6 | 14 planned rows on Links | 15, counting the one that carries [CUL-3232](https://linear.app/projectnyx/issue/CUL-3232) |
| § 3.6, § 7 | "a wave of up to five plus every safety labelled fix would have held about 12" | § 11.2 replaces that wave. With a size of half the core, Links has room for eight and five pass |
| § 4, § 7 | "Five is our judgment" | Half the core is our judgment now, checked against 17 projects |
| § 5.1, § 6 R9, § 7 | "up to five, plus every find on the harm list" | Never a limit of five: the harm list had no ceiling. § 11.2 |
| § 5.3, § 7 | The 30 question limit stays for starting a new project | It speaks on the offer and holds nothing |
| § 6 R1 | "one named list in code", and an hour for a machine | The check's own name decides, and it is three tries, about 45 minutes |
| § 6 R6 | The go is "read back from the record each time" | From the platform's copy. A session's own record does not survive a restart whole |
| § 6 R3 | Two parts, the alert and a narrower guard | The alert alone. The guard was loosened further than R3 asked, on the PM's word, in [CUL-3388](https://linear.app/projectnyx/issue/CUL-3388) |
| § 6 R9 | Four parts: the wave, rare problems, filling it, what a fix turns up | § 11.2 replaces all four |
| § 7 decision 3 | "At least 20 of the last 135 changes" would have had the look | 34 had a failed last review. All 34 have now been read |
| § 8 step 1 | Read the fixes that merged unread | Done, § 11.3 |
| § 8 step 3 | Try it on Weight today | Overtaken. The PM merged its first piece at 10:24 AM on December 24 and the project carried on |
| § 8 steps 4 to 6 | R1 with R2, R3, R4, R5, then R6 and R7 | R1, R2 and R6 came first, because the PM said go. Next R10, because one fix in four fails and one go means more merges. Then R8 with R9 once the size is ruled, before Record's core is done. Then R3, which opens the nights, R7, R4 and R5 |

### 11.6 December 27: one chat per project

Before merging, the PM asked whether dispatch should hand over at all, "either at 400 or 150". *Opening* "was a tiny project, and we created 3 dispatchers… Does the quality of dispatch truly degrade?"

**No, and dispatch no longer hands over.** It keeps its project to the end, whatever its size. The limit, the hand over and the word "stay" are out of the build.

| The question | What the record shows |
|---|---|
| Does a fuller chat do worse? | Not at the sizes chats reach now. Readers who were not told how full a chat was marked every slip in four of them (Visit summary, Delight, Links, Loose ends): 62 in 2,416 turns. Per 100 turns that is 2.0 under 150K tokens, 2.7 up to 200K, 2.6 up to 250K, 2.9 up to 300K and 2.4 above. Someone else tried to disprove each slip: 56 held, six held in part |
| Does an older chat do worse? | It did better. 4.5 slips per 100 turns before its first shortening, 2.5 after one or two, 2.1 after three or more |
| How bad were the slips? | 52 of the 62 cost nothing. Eight cost the PM a message or some time and two delayed work. None started or merged the wrong thing. One merge turned `main` red, because a check was not run first |
| Does the platform's own shortening lose anything? | 19 were read. 17 went on cleanly, two slipped a little, and no promise, queued row or ruling was lost |
| Did a hand over help? | 16 were read, on eight projects. Eight went smoothly. The others cost the PM a step (three), delayed work (two), confused them (two) or refused their go (one). None shows the new chat doing better, though the new chat's own work could be read for only seven |

**Why the limit existed.** The first, 400K ([CUL-1615](https://linear.app/projectnyx/issue/CUL-1615), October 6), came out of a review that found dispatch's notes drifting. That review said they drifted with a shortening and without one. The second, 150K ([CUL-1681](https://linear.app/projectnyx/issue/CUL-1681), October 8), was to save cost. In October and November a fresh chat answered a real need: chats grew past 460K, one reached 845K, and the PM asked for a new one eight times. Since December the platform shortens a chat the PM opened at about 367K, down to about 130K, and it carries on. Every hand over since November 22 was the rule's alone. On Weight the new dispatcher held 279K before its first brief (§ 3.10), so handing over left a fuller chat than a shortening does.

**One line replaces it.** After a shortening the platform gives a session back only the start of a command's text: the first 5,000 tokens by [its documentation](https://code.claude.com/docs/en/skills), 60,000 characters where we measured it, which is about two thirds of `dispatch.md`. What one go covers, who may merge and how an update is written are all in the rest, and after 16 of the 19 shortenings dispatch never opened the file again. So `plan` now opens with `Read again:` and the line to read from, and the morning update asks for the same. It compares the file, line by line, with what the chat was given since its last shortening, so an outline, a cut preview or the last page alone does not clear it. The file's own first lines say it too, for a chat that merges or posts before it runs `plan`.

**A fresh chat is still the PM's to open:** type `/dispatch <project>` in a new one, then `take over`. Only that word moves a project, or a chat that is archived or failed. The old one stays open until the rows it started have landed, because they report there.

**What it replaces.** The 400K of October 6 and the 150K of October 8; the second half of R2 in § 6; "stay" in § 11.4; and the rule from [CUL-1503](https://linear.app/projectnyx/issue/CUL-1503) that a dispatcher two days silent can be replaced without asking. R2 is now one sentence: dispatch never refuses a go because of its own size, and never starts a second dispatcher.

**What others found.**

- [Anthropic](https://www.anthropic.com/engineering/harness-design-long-running-apps) (March 24) dropped fresh starts from one long running build when a newer model stopped needing them, and ran it as one session.
- [Amp](https://ampcode.com/news/neo) (May 6) took its hand off feature out. It says there are valid uses, but not enough to be worth "the complexity introduced by many small, connected threads".
- [A November study](https://arxiv.org/html/2610.31778v2) moved the size at which a chat is shortened from 160K to 380K. For the two models with the largest memory, it "does not measurably affect the task performance".
- Two studies say what a shortening does lose, which is rules. In that one the first summary dropped about a third of one test's rules on average, and more each time. In [the other](https://arxiv.org/html/2606.22528) rule breaking went from 0% to 30% after one shortening, and back to 0% when the rule was put back. That is the case for `Read again:`.
- On the other side, [Cursor](https://cursor.com/blog/scaling-agents) (January 14) wrote "We still need periodic fresh starts to combat drift and tunnel vision", about agents left to write code on their own. And [a May study](https://arxiv.org/abs/2605.12366) found models watching for a dangerous step miss it two to 30 times more often after 800K tokens. Our chats no longer get there.

**Limits.** Four chats, most of it under 367K. In the last stretch of 13 older chats, mostly at 400K to 850K, one reader who was not told the size found 19 slips in 329 turns. The hand over rule itself made seven of them. The other 12 come to 3.6 per 100, a little above December's, in other months and under other rules. The platform leaves a chat that another session opened alone until about 784K, and only hand overs made those. We found no published test of a chat that only hands out work.

**What the review changed.** Two readers attacked this change and a third tried to disprove them. Of 11 findings ten held and one held in part. None was called a blocker, and all are handled:

- The reminder's first version went quiet once the file's last rule had been mentioned anywhere. It now checks every line.
- Two days of silence no longer frees a project. Over a quiet weekend that could leave two chats, each sure it ran the project.
- A chat the project has left no longer posts or mails the morning update. It is told to turn its own routine off.
- A hand over written under the old rules is cleared by the next update, so a project the PM takes back stays back.
- `take over` tells the PM to keep the old chat open until its rows have landed.

**Left as it is.** A merge typed right after a shortening, before `plan` has run, rests on the file's first lines alone. The merge check runs either way.

**Run again on that day's code:** 3,966 tests in dispatch's 24 suites, 3,770 deliberate breakages with a test catching every one, the four simulated weeks and the 120 random histories, all with the results of § 11.4.

**Proof in use (R2).** Record runs from start to finish in one chat, and after its first shortening dispatch reads the rest of its rules before it acts.

**What would reverse it.** A chat past its third shortening that starts or merges the wrong thing, or drops something it had promised.

### 11.7 December 28: tried on this project's own page

The PM asked whether `go project` can run Workflow v3, the project this review left behind. A dry run on its page, with GitHub's and Linear's own facts and nothing written, said yes and listed six of its seven rows. PR-03 was missing, and nothing said so.

**Why.** The looser guard of December 26 ([CUL-3388](https://linear.app/projectnyx/issue/CUL-3388)) was filed as a sub-issue of PR-03's issue and merged by itself. Dispatch took any merge that names a sub-issue as the row's own. The rule is from October 6 ([CUL-1615](https://linear.app/projectnyx/issue/CUL-1615)), when the PM still picked each row by hand. Under one go the rows after it start on that answer.

**What it would have done.** Of 480 rows on 34 run orders, six have a part that merged by itself. Four are finished and their own issue is closed. The other two are open with their main work to do: PR-03 here, and PR-06b on the next round of Links, the go live. ⚠ (§ 11.8) On Links that also left PR-06c free to start first, the row that deletes the `links` flag from production. Its database change would still have waited for the PM's typed number.

**The rule now.** A part that has merged stands for the whole once the whole is closed ⚠ (§ 11.8), or where the row's own Issue cell names that part, as `CUL-1217 (CUL-1568)` did on Out of beta in October. That page is one of the tests, and it caught the first version of this fix, which would have built that row twice. Otherwise the row is what is left, and it says which parts have merged so that its session looks there first. ⚠ (§ 11.8) Replayed on all 480 rows, four change: those two, and the two that wait on them.

**The go, simulated on this page.** `go project` covers all seven rows. PR-01 and PR-03 start at once, PR-02 waits for the PM's answer on the size of the wave, and the rest follow what they name.

**What can still go wrong.** A row finished through a part, with its own issue left open and nothing in its cell, starts a session on finished work. That is seen at once, and costs one session.

**Run again on the final code:** 3,974 tests in the 24 suites, and twelve new deliberate breakages, each caught by one of them.

### 11.8 December 28: the last fixes, read by others

Tests and a replay had checked the last fixes to [#1852](https://github.com/danieljmarkii/project-nyx/pull/1852), and nobody but their author had read them. The PM asked for that read. Eleven fresh readers took them in small parts, and five more tried to disprove what came back.

**What came back.** 85 findings: 67 held, 17 held in part, one fell. The checkers added eight. The fixes had made 36 of them, had left 34 open, and 15 were there before. Most need a page or a minute that is rare. None changes what `go project` does on Workflow v3 or Record as those pages stand.

| What was wrong | What it could do |
|---|---|
| The parent of a row was read only when typed bare, and every page writes it as a link: 50 of 52 rows lost theirs | The stop that brings a project past its forecast back to the PM counted none of them |
| A part that merged could still stand for the whole: once the whole was closed for any reason, when the page said the part was out, or where one row holds two issues | A row nobody built read as finished, and the next one started |
| § 11.7 had dropped two stops: a part's pull request closed unmerged, and a part's merge taken back | The row started again, and nothing said why |
| Eleven ways a page says in its own words that a row waits were read as nothing | The row started |
| In a chat that holds two projects, a number could count for the wrong one, and a word already set aside could count a run later | A row started, or stopped, on words meant for another |
| Nothing asked for the reads that say whose move a pull request is | The weekday update could say "On you: nothing" over a merge that waited for the PM |
| The list the PM reads before typing `merge` stopped at 20 lines and did not say so | A failed review, printed last, dropped off it |
| The simulator's note asked for an old run again while a newer one was already going | Every session that merged was told to do it |

**What § 11.7 got wrong.**

- Half of its rule is gone. A part that merged stands for the whole only where the row's own Issue cell names that part. A whole that is closed with only a part merged is no longer taken as built: dispatch says so and puts its line on the page right, and what waits for it stays held until then.
- The three parts of Links PR-06b were all done on December 18. What is left of it is the PM's own step, sending the version to Apple. Holding PR-06c until then is still right.
- Nothing told a session which part had merged. Now its prompt does.

**What having no hand over had left open.** Every new chat used to start from a fresh copy of the repository, so a fix to dispatch reached a running project with the next hand over. One chat now runs a project to its end, on dispatch as it was when that chat began, and nothing said so. What a dispatch chat runs has changed on 15 days since November 21, and Workflow v3 is a project about dispatch itself. So the script now asks `main` for a newer dispatch too, and starts nothing until the chat has taken it in. A chat that began before this lands has no such check, and has to be told once.

**These fixes were read too.** Each round of fixes to dispatch has bred faults of its own, so three fresh readers took this round's, and three more tried to disprove what came back. 19 findings: 15 held, four held in part, none fell, and the checkers added nine. The four that mattered:

- A project that splits one piece into three pull requests in a week, as our rules ask, set off the alarm for a third follow up. Its last piece stopped, and the Board said nothing was needed.
- A finished piece could start a second time when the pull request that built it also named a part of another piece. A piece under **Not now** could start when a row with no number stood between it and that title.
- A database change started beside the page was shown to the PM as an ordinary merge.
- One of the corrections was itself unsafe, and its checker caught it: a piece whose second half was still open would have read as finished. What tells the two apart now is what the part was filed as, and when. A find filed after its piece had merged is a later find. Anything else is what was left to build.

**And what that changed was read once more.** Three new readers and three checkers: 11 findings, nine held, two held in part, none fell, and the checkers added four. One comes up now and then, and the rest need a page we have not had. The three that mattered:

- With a newer dispatch waiting on `main`, the morning update could say "On you: nothing" for a project that waited for the PM to pick a row. The morning after the first public version ships, nine of our 34 pages would have lost that question, and five would have said nothing at all.
- A piece the PM had canceled, with a part of it already merged, was to be opened again. It would then have started.
- One of the corrections was unsafe again, and a checker caught it again: where the second half of a piece is taken back by hand, the page's tick for its first half let the next piece start. It is held now, as it was before, and dispatch is told what to write once the first half is all of it: `✓ #903 (#904 undone)`.

Ten are fixed, and so is what the checkers added. One is left, last in the list below. Two looks a pull request is our limit, so nobody but their author has read these last fixes. Each has a test that failed before it, and a deliberate breakage of each is caught.

**Left as they are.** The first three happen without a word, and we have seen none of them. The rest stop and say so, at the cost of a message or a day.

- After a page is renumbered, `skip 08` stays on the number, so it holds the new PR-08. The row the PM took out asks for its own go under its new number, and that line now gives its title then and now.
- Under two bold lines in a row, only the last one says what the table is. A table under **Not now** and then a second title is live.
- A piece merged in two halves by hand under its own number, whose issue nobody closed, starts once more after a go. That session finds nothing left and closes the issue. Asking first wherever a part has merged, tried, stopped a live piece.
- A `skip` the PM took back in words the script cannot read comes back once the row has started. `go 03` clears it.
- "Lead", a ruling's date, "not yet" or "paused" in a page's own words can hold a row or a rule that needs no hold. Dispatch rewords it. Letting a ruling's date pass, tried, lost a real stop.
- `main` still broken at the look 90 minutes on: the next look is the morning's, unless a merge wakes dispatch sooner.
- A plan that says it changes no RLS is still held for the privacy review. Loosening that one needs a safety review and the PM's yes. So is a plan that only mentions an audit, or what a design review found, beside a review the check knows.
- One merge that names two pieces' whole issues counts for neither. None of 103 real ones does it, and dispatch is told.
- On a checkout with only the newest 50 commits, a merge that was taken back can be dated up to a day late, and holds its piece that much longer.
- A plan that says "the review" outside its Reviews part waits for the PM's `merge`. In twelve days of December that cost three typed merges at most. Letting it by would also let "merge only when the vet has done the review" by. Workflow v3's PR-05 reworks that ask.

### 11.9 December 28: the core first, then one wave (PR-02)

R8 and R9 are built (`scripts/dispatch/wave.ts`). Four things came out of trying it on the real Links board, page and dates.

- **Going live is not part of the core.** Links' path ends with the device pass, going live and removing the switch. Counted as core, the wave would have opened after the project had shipped. So the core is what comes before that step, 14 rows on Links. Dispatch reads the step from the rows' titles, and a line on the page, `Ships at (row): 13`, says it for certain. Until something certain names that step, nothing starts past an open find, and dispatch is told to write the line.
- **Some finds cannot wait.** Five of the finds on Links each held a core row back, and three of those five were harm. "Harm waits for the core" would have left the row and the fix waiting on each other. Those go first.
- **Live no longer counts the PM's own account**, for a project's own finds, when production shows that account alone and the find holds its go-live. Anything not read still counts as live.
- **Harm that ordinary use does not meet is set aside only on a reader's quote** from the find itself, keeps its label, and the project does not ship until the PM has said yes to it by number.

On Links, at every one of the moments something moved, no fix that could wait started or was offered while a core row was left. The wave then opened with the five finds § 11.2 names. Which finds pass was the two readers' answer, handed in as a grooming run would: the replay proves the order and the size, not the judgment. Over the 17 projects, dispatch asks on three to five, and only Vet report v2 is told its core is not done.

**What the review found.** The first safety pass failed the build: in five ways the go-live could pass an open find. A fix sent out before the try made the try's own finds count as late; an old "skip" read as the PM's yes; a harm find with no tag stopped counting as harm once it was sorted; a late regression held nothing; and a go-live titled "Turn it on" was not seen as one. The second pass found four more: a find that a row after the go-live was to fix, a go-live with a title no list foresaw, work placed after the go-live, and a fix that was rolled back. So titles are no longer trusted. A row whose issue a production switch names is the go-live whatever else the page says, and where nothing says it for certain, no row starts while a find is open until the page has the line. The second look at that fix failed too: it had held only the last rows, and four more ways past remained. That is why the hold now covers every row. Each is closed, with a test that fails when the fix is taken out. Nobody has read that last correction: a second fix gets no second look, so it is the PM's.

### 11.10 December 31: Record, the first whole project on one go

Record: Patterns and History ran on the finished workflow from 3:36 PM on December 28, when the PM typed `go project`. This reads it up to 11:50 AM on December 31, at the PM's ask, before the phone check and the launch. The launch result is therefore **pending**. The dispatcher is `session_01RLToCYjkv4iFq5EGvgeDmN`, one chat throughout. The issue is [CUL-3227](https://linear.app/projectnyx/issue/CUL-3227).

**The verdict: building works, stopping does not.** 20 core pieces were built in 21 and a half hours. Then 98 fixes followed in under three days, most of them to other parts of the app, and by dispatch's own count the core never stayed "done". Keep one go. The PM's answer to the finish is below: what matters is how fast the finds move.

**The three numbers this was opened to measure**

| | Pilot 1, Correct the visit | Pilot 2, Visit summary | Record | Target |
|---|---|---|---|---|
| Messages the PM typed, per merged change | 4.6 | 1.3 to 1.6 | **about 1.2** | 1.5 |
| Checks green to merged, median | 2.2 h | 24 min | **5 min** | under 30 min |
| Checks green to merged, over an hour | 19 of 27 | 11 of 43 | 10 of 118 | |
| A core piece free to start until it started, median | not measured | not measured | **19 min**, longest 74 | |

- **The 118** are 20 core pieces and 98 fixes. The dispatcher took 110 typed messages: 50 merges, 22 answers, 16 goes, 5 database changes and 17 others. 53 came from the phone, and 16 were a suggested reply sent as it stood. Words typed in the sessions themselves are an estimate, about 30: 17 changes took their merge word there, and four of those sessions read whole held seven messages. Eight others, picked at random, held none.
- **Five of the ten long waits were one night each.** The change was ready after the PM had stopped for the day, and waited 7 to 10 hours for the word `merge`. No change that could merge itself waited more than 19 minutes.
- **The wait to start** is over the 17 core pieces that waited on another. Eight started within ten minutes of the merge that freed them. The long ones waited for a free place among the sessions already running. For scale, a piece of Weight waited 28 hours (§ 11.2).

**Against § 8's targets**

| Target | Record |
|---|---|
| Core from 37 hours to about 20 | **Met.** 21 and a half hours, for 20 pieces against Links' 15 |
| Typed approvals on a project the size of Links, from 74 to under 20 | **Missed.** 39 typed in dispatch before the core was built, 110 in all |
| Fixes before shipping, from 43 to one wave | **Missed.** 98. The wave was sized at 12 |
| Core built to on a phone, two days | **Missed so far.** Built December 29, 1:03 PM. No phone build yet |
| Merged on a failed review nobody read again, from 20 or more to 0 | **Nearly met.** 72 of the 74 whose last review failed had the fix read again. #1925 and #1966 did not |

**Each line of *Done when***

| Line | Answer | Where |
|---|---|---|
| Ten merges in a row without the simulator | **Yes** | All 118. None had a simulator run on it, and no check that counts was unfinished at any merge |
| One native change that did wait | **Not yet** | No native change has merged since the rule did ([#1852](https://github.com/danieljmarkii/project-nyx/pull/1852)) |
| One chat from start to finish | **Yes** | The dispatcher above, through 77 shortenings |
| After a shortening, it read its rules before anything else | **No, 64 of 77** | In 12 it first wrote to Linear or sent a session a note; in one it did nothing that counts. None of the 12 launched, merged or changed the database first |
| Three starts in a row, no word between | **Yes** | December 30, 7:38 to 7:41 AM: [CUL-3510](https://linear.app/projectnyx/issue/CUL-3510), [CUL-3520](https://linear.app/projectnyx/issue/CUL-3520), [CUL-3528](https://linear.app/projectnyx/issue/CUL-3528). The PM's last word was the night before |
| A go typed on a phone launched the next piece | **Yes** | `go CUL-3611`, December 31, 7:03 AM. It started two minutes later as `session_01RLToCbu65WGNo3yEeJMgHJ` |
| A go typed in a chat that took the project over | **Not yet** | Nothing was taken over. § 11.6 made that rare on purpose |
| A plan and a question answered in dispatch, the asker carried on unopened | **Yes** | Plan: ask 4325, [CUL-3520](https://linear.app/projectnyx/issue/CUL-3520), `session_01RLToCZvCkcGCq3NmoivKTN`, where nothing was ever typed. Question: ask 1784, [CUL-3474](https://linear.app/projectnyx/issue/CUL-3474), `session_01RLToCYKJjqLCqpWZ78oWHg`, which built and pushed the answer 17 minutes before anything was typed there |
| Ten held changes in a row, one ask each, each saying who said the word | **Yes for ten in a row, not for all** | 97 of 121 merges since [#1874](https://github.com/danieljmarkii/project-nyx/pull/1874) carry the PM's word, 16 the session's own. Eight carry no record: #1890, #1905, #1929, #1934, #1959, #1974, #1983, #1994 |
| The daily note, five weekday mornings | **Three of five** | December 29, 30 and 31, each at 7:47 AM. The last is January 4. Every one says "Pull requests not read" |
| Anything unused for 14 days is deleted | **Not yet** | The rows merged December 28, so the first honest look is January 11. The take over path and the native wait are safety nets and stay |

**Why it did not stop.** Four things fed each other.

1. **Fixing made most of the finds.** 149 were filed on Record. 31 came before the core was built and 118 after, about one and a quarter for every change that merged.
2. **Most of it was not Record's.** 66 of the 98 fixes touched no Record file. They were in Ask, Home, the Signal and Get ready for a visit. § 11.2 sends a find about another part of the app to `/sweep`. Dispatch counted them as Record's.
3. **Harm has no ceiling.** Dispatch says "past the 12 a wave holds, so this is no wave: the core is not done", and then sends them all. It said so from December 29 on. § 11.2 had seen this shape once, on Vet report v2. The sentence that was meant to stop a project only described it.
4. **Because the core never stayed "done", the step after it kept moving.** Dispatch called it done twice and took it back both times. It first offered the phone build on December 30, 21 hours after the last core piece, and a day later was saying to hold it for one more fix. Dispatch saw the problem and asked, twice, for a rule to let rare finds wait. The second ask stood in 38 of its messages in eleven hours, under other asks, and was never answered.

None of this says the fixes were wrong. Many hid or softened a "call your vet" that owners can meet today. They were real work for the app, filed under the wrong project and holding the wrong launch.

**The PM's word on a held merge has stopped deciding anything.** 95 of 118 merges needed it, 81%, against about half on pilot 2. The PM named 85 of them in 50 messages, never said no, and nothing from the run was closed unmerged. Three things held them:

| Why the PM was asked | Merges |
|---|---|
| The second look failed | 57 |
| The second look passed, with something on the harm list left over (13) or a file the gate always holds (1) | 14 |
| Every review passed, and the change touched something else the gate always holds, such as a test that guards a rule | 22 |
| A failed review with no second look | 2 |

§ 11.3 expected about three looks in four to pass. **15 of 73 did, and one of those merged itself.** The gate stops on any harm left over, and does not ask whether the change caused it or `main` already had it. On a part of the app this closely read, something is always left over. How many of the 71 left the app worse off than `main` is counted below.

**What worked, and should stay.** One go, one chat, launches with no second word, the simulator off the path, one ask naming several merges by number, and answers typed in dispatch. No rollback, and no launch or merge the PM had not covered.

**Smaller faults**, one issue for all of them:

- *Needs you* and "On you" list sessions that finished days ago. Dispatch itself told the PM to ignore the line.
- The alert for a frozen session could not be set when Linear was slow, many times over. A session did sit on a permission prompt on December 29.
- Four asks were printed only in a command's output, so the PM could not see or answer them from dispatch until the session was told.
- A change can merge without the line that says who said the word.
- After a shortening, nothing makes dispatch read its rules before it writes.

**What the PM ruled, December 31**

**1 · What holds a launch: speed, not the count.** Asked whether a launch should wait only for the project's own faults, the PM said it depends on the project, and that Record felt smooth because its fixes moved. "Typically what I get most annoyed about is when workflow logs like.. 50 'found along the way' issues and then those issues move super slowly… If we find issues along the way and those issues move quickly.. I'm all for hardening that experience." The record agrees:

| Finds made during the project | Visit summary | Links | Record |
|---|---|---|---|
| Filed | 62 | 76 | 148 |
| Filed to fixed, median of those fixed | 5.8 h | 12.8 h | **4.9 h** |
| Fixed within a day, of all filed | 65% | 49% | **76%** |

So the count no longer decides anything by itself. Dispatch watches how fast finds close and speaks up when they slow, and it offers the phone build the hour the core lands, whatever is still open. This sets aside the recommendation this section first made, and § 11.2's "the core is not done". The issue is [CUL-3704](https://linear.app/projectnyx/issue/CUL-3704).

**2 · Merging: "let's remove my dependency on merging where it makes sense to do so."** The five minute median owes a lot to the PM being there. "I was pretty on top of this project", and the nights waited 7 to 10 hours. Before changing the gate, the 71 merges held after a second look were read again, from what each description says it left behind:

| What it left, against `main` the day it merged | Merges |
|---|---|
| Nothing worse | 13 |
| Worse only on the loud side, or in looks | 25 |
| Quieter, in a rare case | 13 |
| Quieter, in ordinary use | 8 |
| The description does not say | 12 |

A plain "let them through" would have been wrong at least 21 times. In 44 of the 71 the reviewer that failed the change never read the last fix. So the rule needs both halves: **a change merges itself when the reviewer has read the exact code that merges and it leaves nothing quieter than today.** Everything else asks as now, and so do database changes, spec edits, guard tests and the gate's own files.

- **12 of the 95 asks could go** as those merges stood.
- **Up to 17 more go** if their last fix is read once more and holds, so at most 12 to 29: the gate's other rules were not replayed. That costs one more read each.
- 7 more were otherwise clear and held only because they touched a guard test. Guard tests protect the warnings, so this rule alone leaves them with the PM.
- 7 of the 22 where every review had passed touched no migration, spec, guard test or script. Why each was held was not traced, and it is the first thing to find out.

That is a smaller saving than the ruling hoped for, so the PM asked for half of all merges and ruled **"yes on all 4"** the same day:

| Change | Asks it could free on Record |
|---|---|
| Nothing quieter than today merges itself | 12, and up to 17 more with one more read |
| A quieter or unclear leftover is fixed and read again, up to twice more, before the PM is asked | up to 33 |
| A guard test change merges itself when a reviewer shows it weakens nothing | up to 13 |
| The gate stops holding over paperwork it misreads | up to 7 |

Record had 15 of 118 merge with no word from the PM. If half of each "up to" comes through it would have been about 53%; with the first 12 alone, 23%. The aim is measured, never a quota. It unseats the cap of two adversarial passes (October 10), one second look a change (§ 11.3) and, for the third, "a guard always holds". Database changes, spec edits, the gate's own files and anything still open after the extra rounds stay with the PM. The parent issue is [CUL-3705](https://linear.app/projectnyx/issue/CUL-3705).

**3 · What Record waits for:** nothing. The PM is cutting the build next.

**Limits.** One project, one PM, three days. The 71 were judged from their own descriptions, one reader each, and no code was opened; several calls were close. Finds include nights, and on Links a weekend. Record was on for the PM's account alone, so no owner has tested any of it. "Touched no Record file" is a match on file names. What was said aloud or read on screen is not in any record.

**Still owed, and when:** the native wait (the next native change), the five mornings (January 4), what is unused (January 11), and the launch.
