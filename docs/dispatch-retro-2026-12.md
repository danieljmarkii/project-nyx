# /dispatch review, December 2026: one go, core first, and what your yes was standing in for

**Date:** 2026-12-24 · **Issue:** [CUL-3367](https://linear.app/projectnyx/issue/CUL-3367) · **Status:** 🧊 dated record (correct it additively, never in place)
**Round:** 1 of the research and requirements. Findings and a proposal; nothing here is built or ruled.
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

**On Links, the core did come first, and there was no place to stop.** 14 planned rows, 74 issues found, 53 shipped. Round by round, shipped: 17, 9, 7, 9, 5, 3, 3. The first round was found while building the core, the second while fixing the first. After the first round, each one found about as many problems as it fixed. 31 of the 43 fix sessions started after the core had landed.

**Our own rules had already set many of them aside.** 25 of the 53 were parked, with no safety label and nothing waiting on them, when they were launched. They went out because "launch as much as possible" reaches parked finds too. Of the 27 found in round three or later, 12 were caused by an earlier fix. The other 15 were older problems a reviewer happened to notice.

**What waiting costs.** The first round was 17 of the 53. From it, a wave of up to five plus every safety labelled fix would have held about 12, so about 41 would have waited. Seventeen of those 41 carried a safety label: eight live harm, mostly VoiceOver cutting off a "worth a call" line, and nine privacy. So Links would have shipped with between 12 and 29 of its 53 fixes. A parked safety issue has waited a median of 11.5 days. So a limit alone is not safe; § 6 R9 says which finds are never counted against it.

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
- No source gives a number at which to stop. Five is our judgment.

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
| **Fix** | One list, one wave: up to five, plus every find on the harm list (§ 6 R9) | Picks from the list, once |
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
| While more than 30 questions wait on the PM, dispatch holds back any piece that brings another | Nov 21 (the limit itself Oct 2) | Limits starting a new project, never a piece inside a started one |
| Approval never travels between sessions | Oct 6 | An answer typed in dispatch counts when dispatch showed the exact question. A database change is still typed where it runs |
| Nothing launches from 10 PM to 7 AM, and no check is set overnight | Oct 2, Jul 25 | Lifted once R3 has held for a week |
| Live includes the PM's own account, and code waiting for the next build | Oct 11 | Live means someone else can hit it. Assume so unless production settings prove otherwise. A database change already applied always counts |
| A fix outside the core needs its own pick, and never queues | Oct 11 | One pick off one list covers the whole wave |
| Dispatch hands over at 150K tokens, before anything else | Oct 8 | 400K again, and only after the launch. The platform shortens most dispatchers first |
| One weekday progress note per project | Oct 6 | One note for all of them |
| Two safety reviews, then the PM's word | Oct 10, Dec 6 | A second look at the fix, then the PM only if it fails |
| "Keep" on the merge rule | Dec 16 | One narrow exception, the line above |

**Kept as they are:** the December 6 rule that a rare problem waits, the limit of three finds per session (December 4), and the stop after a third problem in one place (December 16).

**Deleted as each replacement lands:** `auto` mode, the launcher that runs on every merge and its two scheduled tasks, `scripts/dispatch/fresh.ts` with its test (871 lines) once the parts R6 needs have moved out, and the three failing morning reports.

## 6. Requirements

**No decision card.** R1 is already ruled. R3 and R4 are team calls. R2 changes the October 8 limit and R5 the October 6 note, so merging those two is the PM's yes to that.

- **R1 · The simulator check stops holding merges.** The checks that hold a merge are one named list in code, read by the merge check and by the stuck session finder (`scripts/dispatch/stall.ts`, which today misreads 28 of 135 merged changes as failed). A check marked "reported, not gating" never holds, finished or not. A name the list does not know holds. One exception to the November 21 ruling: a change to native iPhone code still waits for the app to compile, because nothing else compiles it. That means splitting the build from the test flow, so only the build can hold. If no machine arrives within an hour, it comes to the PM with that reason. The same row stops a cancelled test run from reporting a failure (§ 3.8): one word in the CI file, and the line of the test that pins it. *Done when:* ten merges in a row land without waiting for it, and one native change does wait.
- **R2 · Dispatch never refuses a go because of its own size.** It launches first and hands over after, and the number goes back to 400K, where it stood until October 8. The 150K limit was set to save cost, because every wake sends the whole session again. It saves nothing now: a fresh replacement holds 279K before its first brief. A dispatcher the PM opens is shortened by the platform at about 367K, so it will rarely reach the limit, and reads its place back from its status updates each time. One opened by another session is left alone until about 784K, so the number still matters there. The size is counted from the session's own record, not the meter, and a size it cannot read never stops a go. *Done when:* a dispatcher past 150K launches a row the PM named and starts no replacement first, and one that has just been shortened launches the next row correctly.
- **R3 · No session sits silent.** A session waiting on a tap for ten minutes, or one that dies, reaches the PM's phone. Dispatch cannot be the one to raise it, because dispatch can be the one that is stuck. The first choice is a repo hook in the stuck session itself: the docs say a hook can run when a permission prompt appears ([hooks](https://code.claude.com/docs/en/hooks.md)), but they do not promise it for cloud sessions, so this row starts by proving it on one frozen session. One way out worth trying first is Linear, whose API can set a reminder for its own user and which every session can already reach. If neither works, a small scheduled check does the looking. The same row removes the live cause by narrowing the production guard: a plain read of a session's own saved results no longer asks. Writes, and anything that can reach the guard's own files, still ask. Our rules say no agent changes that guard on its own, so this part gets a safety review and the PM's yes to the exact change. Editing it raises a tap by design, so it is built while the PM is at the desk. *Done when:* one build session and one dispatcher are frozen on purpose and both alerts arrive, and a dispatcher reads its own saved results with no prompt. ([CUL-3229](https://linear.app/projectnyx/issue/CUL-3229), which today relies on the dispatcher.)
- **R4 · Dispatch asks for a merge once, by number, with the reason.** The same message says why each change is held and ends on one question naming them. "Merge 1819 when it's green" counts once the reasons are on screen; a new push or a new reason needs it again, as today. A missing review is run, not asked about. Every merge records who said the word ([CUL-3230](https://linear.app/projectnyx/issue/CUL-3230)). *Done when:* ten held changes in a row land on one message each.
- **R5 · One short daily note across all projects.** What merged, what needs the PM, what is still unproven on a phone. This changes one thing the PM asked for on October 6, a weekday note per project. Three of those have failed every morning since November because their sessions went idle and lost the command, so the new one runs on its own. It arrives as a phone notice and one Linear post, and the October 6 email stops unless the PM wants it back. *Done when:* it has arrived five mornings in a row.

**Needs decision 1.**

- **R6 · One go.** `go project`, offered at kickoff as the reply to type, launches every core row on the page when what it waits on has merged. No second word. A core row added later needs a word, as today. A ping launches, and a project's first run is no longer held to one row.
  - **The proof.** The go is the PM's own typed message, read back from the record each time, so it survives a change of dispatcher and nothing a session says can stand in for it. Today's check for `auto` rows cannot be reused. It accepts only the word `auto`, only from a computer, and only in a session opened by typing `/dispatch <name>`; at least three of these five opened with a plain sentence. R6 accepts `go project` from phone or computer, ties it to the project by the brief it answers, and works when typed in a session that took over from another.
  - **The hours.** 7 AM to 10 PM until R3 has held for a week, then nights. If no session has reported for 90 minutes while work is running, dispatch checks once and does not repeat. CLAUDE.md allows that by day; nights need it changed.
  - **The end.** Database changes, server secrets, sharing, and research or design rows still stop. It ends the day the app goes public, and is asked again then.
  - *Done when:* on a real project, three sessions in a row start with no word typed between them, and one go typed on a phone and one typed after a handover both launch the next row. (Absorbs [CUL-3227](https://linear.app/projectnyx/issue/CUL-3227).)
- **R7 · An answer typed in dispatch counts** for the session that asked, when dispatch showed the exact question. Dispatch does not pass the answer on. It sends a pointer to the PM's typed message, and the session reads that message itself and checks that its own question has not changed since. This matters because the relay guard (October 7) blocks any note that says what the PM answered; it was run to check, a bare pointer passes, and it stays as it is. Plans and questions only: a database change is still typed where it runs. ([CUL-3228](https://linear.app/projectnyx/issue/CUL-3228) proposed plans only; this adds questions.) It starts by proving one session can read a message typed in another; the tool exists and has not been tried for this. *Done when:* one plan and one question have been answered that way without opening the session.

**Needs decision 2.**

- **R8 · The core goes first.** When a core row and a fix need the same file, the core row goes, unless someone other than the PM can hit the problem today. Then the fix goes first, as now. Unless production settings prove otherwise, assume someone can. A safety fix in code that has reached nobody else may wait behind the core, but it is tied to that release, the way a hidden feature's is today, so the release cannot go out without it. "As much as possible" means core rows. When only finds are left, dispatch says the core is done and offers the phone check. *Done when:* on one project no fix that could wait started while a core row was ready, and dispatch said the core was done without being asked.
- **R9 · One try at breaking it, one wave of fixes.** The day the core lands, dispatch puts it on the phone with a short script and runs one agent pass over the finished feature. The finds are sorted that day, not at the weekly run.
  - **The wave** is up to five, plus every find on **the harm list**: it hides, weakens or delays a warning, loses or corrupts an owner's data, puts a wrong fact in front of an owner or a vet, or shows data to the wrong person. A find nobody has sorted counts as on the list until someone reads it.
  - **Rare problems still wait.** The December 6 rule comes first ([CUL-2996](https://linear.app/projectnyx/issue/CUL-2996)). A find that needs two phones, exact timing, a storage failure or a wrong clock, and that we did not cause, is set aside with its safety label kept. It does not join the wave or hold the project open. It still holds any switch it is tied to.
  - **Filling it.** Grooming v2 ([#1850](https://github.com/danieljmarkii/project-nyx/pull/1850)) sorts finds into three homes. The five come from its first, "Before we ship". If more than five land there, the PM sees the whole list and picks; the rest move to its fix pack. A find on the harm list keeps its label and joins the wave.
  - **What a fix turns up** goes through the same sort and does not reopen the wave, unless the fix caused it. If it is on the harm list, it is fixed on its own, straight away, and the project stays open until it lands.
  - *Done when:* one project ships with one wave, plus any harm fixes listed by name.

**Needs decision 3.**

- **R10 · A second look at the fix.** When the last allowed review fails and the session fixes the point, one fresh reviewer reads only that fix and the case that broke it. A pass lets the change merge itself. A fail, or anything left that is on the harm list, comes to the PM with the reviewer's one sentence. One such look per change. This needs code: the merge gate holds the safety reviewer on any third pass today, passed or not. The fixes already merged unread are read first, before any row here (§ 8). *Done when:* two weeks pass with no merge on a failed review that nobody rechecked.

**Every row.**

- **R11 · Proof, and deletion.** A workflow change stays open until a real project has used it, with the session named on the issue. Anything unused after 14 days is deleted, except a safety net (an alert, a pause or a hold). Those are set off on purpose once a month instead. `dispatch.md` ends smaller than its 89,718 bytes today.

## 7. Decisions

**1 · One go per project**
- **Deciding:** whether one typed `go project` lets dispatch launch the rest of that project by itself.
- **Options:** (a) **Yes, 7 AM to 10 PM first, nights once a frozen session can reach your phone. Recommended:** launching is the word you give most predictably, and the 34 hour freeze is the reason to wait on nights. (b) Yes, day and night from the start. (c) Keep picking each row.
- **What you get:** about 13 of 38 hours back on a project like Visit summary, nearly all of it from lifting the 30 question limit. On one like Links, about 1 of 37 in the daytime, or 3 with nights.
- **What you give up:** pieces start while you are away, and more questions can pile up while a project runs. It spends the week's allowance sooner, not more of it.
- **Consequence:** lifts five rules, the first five rows of the table in § 5.3: you pick every piece; a new project starts with one; a ping starts only what you named; an answer counts only in the session that asked; and nothing that brings you a question starts while more than 30 wait. That last one stays for starting a new project. When nights start, two more go: nothing launches from 10 PM to 7 AM (October 2), and no check is set overnight (July 25). On November 21 you approved one go per project ([CUL-2888](https://linear.app/projectnyx/issue/CUL-2888)); it never ran because dispatch did not offer it and it asked for a second word. Lifting the 30 question limit inside a running project, and letting an answer count in another session, are new. It ends the day the app goes public, and you are asked again then.
- **Forecast:** 2 rows.

**2 · Core first, one try at breaking it, one wave, ship**
- **Deciding:** what happens to a problem found while the core is being built.
- **Options:** (a) **It waits, then one wave of up to five plus everything on the harm list. Recommended:** after the first round, each round on Links found about as many problems as it fixed, so a second wave mostly buys a third. (b) The same with two waves. On December 10 you floated one or two, before the phone check. (c) As today.
- **What you give up:** on Links, the wave would have held about 12 of the 53 fixes. Up to 17 more carried a safety label, and any real one keeps the project open until it is fixed. The rest, at least 24, would have waited until after ship or never been done. A missed warning or lost data that only your own account can hit can wait for the wave.
- **Not affected:** a problem someone other than you can hit today never waits. Five is my judgment; nobody publishes a proven number.
- **Consequence:** replaces "live includes the PM's own account" and the rule that each fix outside the core needs its own pick (both October 11). Keeps the December 6 rule that a rare problem waits, the limit of three finds per session (December 4), and the stop after a third problem in one place (December 16). Builds on your December 23 ruling and on grooming v2, which has to merge first.
- **Forecast:** 1 row.

**3 · A second look replaces your word**
- **Deciding:** who checks a fix made after a failed review.
- **Options:** (a) **A fresh reviewer reads only the fix. A pass merges itself, a fail comes to you. Recommended:** nobody reads it today. (b) The same, and you still type merge. (c) As today.
- **What you give up:** a bad fix that fools both reviewers lands without you, and server code is live the moment it merges. Anything left on the harm list comes to you even after a pass.
- **Consequence:** changes three rulings: two reviews at most (October 10), failed reviews go to you (December 6), and "Keep" on the merge rule (December 16), as one narrow exception. At least 20 of the last 135 changes would have had this one extra, short review. **Dissent:** the November retro said to add no more review passes. This one replaces a word that carried no information, which is why it is worth the exception.
- **Forecast:** 1 row.

## 8. Order, pilot and targets

1. **Read the 20 or more fixes that merged unread, server ones first.** This needs no decision, no code and no rule change. It starts when the PM says "read them". The PM hears only about one that fails.
2. **Only the PM can do these.**
   - Cut the phone build ([CUL-2863](https://linear.app/projectnyx/issue/CUL-2863)).
   - Save the Expo token ([CUL-2873](https://linear.app/projectnyx/issue/CUL-2873)). It unlocks the piece that sends merged work to the phone by itself. That piece is planned in another project, is not built, and is not one of the eight rows here. Until it lands, each phone check takes commands typed by the PM.
   - Merge grooming v2.
   - Turn on GitHub's protection for main, which has none today ([CUL-1491](https://linear.app/projectnyx/issue/CUL-1491)).
   - Approve the corrected privacy wording ([CUL-1769](https://linear.app/projectnyx/issue/CUL-1769)), once a session has added the few lines it still needs. The draft has waited since October 11.
   - Say off to five scheduled tasks that deliver nothing: three weekday progress notes (Clinical voice, Vet report v2, App Store 1.2.0) and the launcher's two.
3. **Try it today with nothing built.** The Weight session is waiting on the PM now (§ 3.10). In "Dispatch, Weight logging from the plus", reply `1, and past the limit for this whole project. go 02 once 01 lands`. The option it offers covers one launch only, so the reply has to lift the limit for the second piece as well. If the second piece does not start when the first merges, type `go 02` there. The replacement session can be closed.
4. **Rows 1 to 4:** R1 with R2 (both remove a stop that protects nothing), R3, R4, R5.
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
