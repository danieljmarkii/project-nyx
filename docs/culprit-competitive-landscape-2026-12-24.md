# Competitive landscape, December 24, 2026

**Date:** 2026-12-24 · **Issue:** [CUL-3363](https://linear.app/projectnyx/issue/CUL-3363) · **Page:** [Competitive landscape, December 24, 2026](https://claude.ai/artifact/GFb3kfUv2xs261JQ4BPRR7)
**Frozen.** Printed from the run's data file by `scripts/competitive/landscape-cli.ts`; change the data, not this file.

> **Starting a kickoff session?** Take one card below and paste its prompt. Everything it needs is in the card or in the files it names.

**Our app leaves too much unsaid.** Rivals barely moved in a day, so this run turned on our own app. None of the nine faults the last run found is fixed yet, and it found more. Home can say "No pattern right now" when a warning failed to load. Signing out on one phone signs out the other. 5 of the 13 foods on our own trials have no ingredient list on file, and the trial's list of foods never says so. Each of the five cards makes the app say, or ask, one thing it stays quiet about today.

**The last cards, graded.** 8 cards so far: 0 ruled, 0 started, 0 shipped.

---

## The cards

| Card | What | Kind | Size | Decisions |
|---|---|---|---|---|
| [CR-9](#cr-9-say-which-trial-food-nobody-has-read) | Say which trial food nobody has read | Our own app | 1 to 2 PRs. No AI and no new data. | 2 |
| [CR-10](#cr-10-let-a-medicine-be-weekly-or-monthly) | Let a medicine be weekly or monthly | Table stakes | 2 to 3 PRs, one of them a small database change. No AI. | 1 |
| [CR-11](#cr-11-ask-what-else-the-pet-ate-on-a-trial-day) | Ask what else the pet ate on a trial day | Adjacent | 1 to 2 PRs. No AI and no new data. | 1 |
| [CR-12](#cr-12-show-the-record-is-saved-and-how-to-get-back-in) | Show the record is saved, and how to get back in | Adjacent | 1 to 2 PRs, once a bug that can lose an entry is fixed. No AI. | 0 |
| [CR-13](#cr-13-ask-for-three-full-days-before-the-recheck-then-stop) | Ask for three full days before the recheck, then stop | Adjacent | About 2 PRs. No database change if the yes stays on the phone. | 1 |

## Your calls

**Do we fix our own faults before any new idea?**
- **Deciding:** What the next sessions work on. Six faults keep something from an owner or a vet. A warning that failed to load reads as "No pattern right now". The vet report never says that nobody read a treat's label. Warnings stop while the pet is still unwell. Ten vomits in nine hours says "soon". Signing out ends every phone, and loses what another had not sent. With two pets, the other one's warning is softer, and a second one is never mentioned.
- **Recommended:** Yes, all six. Forecast: 11 PRs, and the first release waits for them. The first two need nothing from you, and the rest go my way, below.
- No, start a card first. The app has few owners today, so the risk is small until launch.
- **After:** What a yes rules. A warning stays up until seven logged days pass without the sign. One about eating stays until the owner marks a meal as eaten, offered as one tap on the warning. Low energy and sneezing, which get no warning of their own today, would. That changes your rulings of November 2 and November 29, where an eating warning looks back only a few days. A warning can then outlast the problem by a week or more. The stronger vomit check goes on for every owner, after the two pieces you asked for in October are built and you have tried it on your phone. Sign out ends only the phone in your hand. With two pets, each Home repeats the other pet's warning word for word and says when there is a second one, which goes further than your November 7 ruling.

**How should the app ask about eating?**
- **Deciding:** Every eating warning needs to know how much was eaten, and 1 of the last 99 meals says. Those 99 are from the one home that logs every day.
- **Recommended:** Let "Didn't eat" ask one question: has she eaten a meal since this time yesterday? The question is already built for a cat that vomits. A weekly one, replayed on our own log, missed a bad day that this one catches.
- Keep "Didn't eat" as it is. Cheapest. But it adds a second meal to the log, and a shared bowl gets no honest answer.
- Add an eating word to the daily look. One tap. But it undoes your October 2 ruling that a daily look never feeds a warning.
- **After:** Forecast: 5 PRs, one of them a database change. A first mock has waited for you since October 10 ([CUL-1756](https://linear.app/projectnyx/issue/CUL-1756)). A "No" for a cat counts toward "call your vet today", "A little" counts toward the three day rule, and no answer quiets a warning. The meal card stops asking after every meal, as you ruled on October 9, and an owner can still open a meal and add it. It changes our September rule that eating is recorded only on a meal. Owners get it once the stronger vomit check and the weight warning are on for everyone. One repair comes first: today a "No" gets a quieter screen than a "Not sure".

**Do we build medicine reminders now, and whose phone rings?**
- **Deciding:** Whether we close one of our biggest gaps. 61 of 107 trackers remind owners about medicine or other care, and at least 40 of those name medicine. Ours reminds them about vet visits.
- **Recommended:** Yes, for one person per medicine, off until they turn it on. Forecast: 3 PRs, built the way our vet visit reminders are. Only one phone rings, so nobody gives a dose twice.
- Yes, on any phone in the home that turns it on. Forecast: 4 PRs, the design in October's mock. It says to check the app first when two people give it, but two phones can still ring for one dose.
- Not now. 29 reviews complain of reminders that misfire, 7 of them about trackers owners keep themselves. And an owner may lean on one that never rings.
- **After:** Our August rule kept medicine reminders out until they had a safety design of their own. October's mock drafts one, still waits for your ruling, and says two phones ringing for one dose must be settled first. One person per medicine settles it for now. This would go ahead of the other medicine rulings still waiting for you there. It gives the planned time and never says "give it", "missed" or "late", and it stops at the last planned dose. With the first option, a medicine someone else gives too has no reminder yet. The reminder names the pet, as a vet visit reminder already does, and its switch stays on one phone. Both go past August rules: a pet's name only when the owner asks for it, and settings that follow the login. Yes also changes our promise in Settings that the lock screen never shows what's in the record. One disagreement is yours. Dr. Chen would name the medicine there, because two bottles due at 8 get mixed up. I would start with the name off, with a switch for it, and show a count when two are due, which is Dr. Chen's second choice. Either goes past an August rule: no names and no counts on the lock screen.

### CR-9: Say which trial food nobody has read

**Our own app**

|  |  |
|---|---|
| Moment | Week one of a duck trial. The vet allows one duck chew a day, and Jordan photographs the front of the bag. The back lists chicken. The app never says that nobody read it, and eight weeks later the trial proves nothing. |
| Who has it | FitFido now guides the owner to the right part of the bag when it scans a label. We found none that tells an owner a trial food's label was never read. How we looked: A word search of the 179 store listings we watch, for unread, missing or unverified ingredients and labels. Listings only. |
| What we saw | FitFido 4.18: "Label scanning guided to the right part of the bag". ([2026-12-23](https://apps.apple.com/us/app/id6760243353))<br>A review of 18 studies: tests found an ingredient the label did not name in 33 to 83% of the limited ingredient foods sold for trials. ([2018-01-22](https://pubmed.ncbi.nlm.nih.gov/29357847/)) |
| What owners say | No review we read asks for it. The need is in our own record: 5 of the 13 foods on our trials have no ingredient list on file. All 5 were fed, three of them five times or more. |
| What we have | The Foods tab says "ingredient list not read" beside a food once it knows one of its proteins. When it knows none it says nothing, on purpose, so an old list does not turn into a wall of scolding. The trial's list of what the pet can eat shows only a date. The trial card can say the main food has not been read, without saying which food. About a treat the vet allowed it says nothing. We ran a duck chew known only from its front, and the owner saw no note at all. Shown by: components/food/ProteinDisclosure.tsx:91, lib/trialFoodsScreen.ts:178, lib/trialContaminant.ts, [CUL-3366](https://linear.app/projectnyx/issue/CUL-3366). |
| Smallest version | On "What Mochi can eat", a packaged food with no ingredient list on file says so, in the words the Foods tab already uses, and opens its page so the owner can photograph the list. That includes a food with no known protein, because this list is short and the trial depends on it. Treats the vet allowed get the same line. The camera's first line, "Only the front is needed", stops promising more than it can do. |
| Later | Name the food in the trial card's own note, so the owner knows which bag to pick up. |
| Size | 1 to 2 PRs. No AI and no new data. |
| Never | call a food safe because its list was read, since labels are often wrong<br>question what the vet allowed<br>block a food or a meal<br>ask for the label of home cooked or human food |
| Riskiest guess | That an owner will not photograph the back of a bag that is already open. |
| Test it first | Photograph the unread trial foods still in your kitchen. Go if most read on the first try. |
| Your decisions | May a row carry a second fact? The spec allows one, the date the food joined the trial. Recommended: yes, because an unread label matters more than the date.<br>Say it for treats the vet allowed? Recommended: yes, as a fact about the label, never about the vet's choice. |
| Done when | Given a trial food known only from the front of its pack, its row on the list of what the pet can eat says the ingredient list was not read.<br>Given a food whose list was read, its row says nothing new, and no screen calls it safe.<br>Given home cooked or human food, its row stays quiet. |
| How sure we are | High on the gap: run on the real code with made up foods. Low on how many owners it reaches, because the count is from our own trials. |

**Kickoff prompt**

```text
Mode: BUILD. Card CR-9: Say which trial food nobody has read.
Read first: docs/nyx-food-library-trial-awareness-requirements.md, docs/nyx-diet-trial-requirements.md, lib/trialFoodsScreen.ts, lib/protein.ts, components/food/ProteinDisclosure.tsx, .claude/skills/clinical-guardrails/SKILL.md, [CUL-3366](https://linear.app/projectnyx/issue/CUL-3366).
The owner's problem: Week one of a duck trial. The vet allows one duck chew a day, and Jordan photographs the front of the bag. The back lists chicken. The app never says that nobody read it, and eight weeks later the trial proves nothing.
What we have: The Foods tab says "ingredient list not read" beside a food once it knows one of its proteins. When it knows none it says nothing, on purpose, so an old list does not turn into a wall of scolding. The trial's list of what the pet can eat shows only a date. The trial card can say the main food has not been read, without saying which food. About a treat the vet allowed it says nothing. We ran a duck chew known only from its front, and the owner saw no note at all.
Smallest version: On "What Mochi can eat", a packaged food with no ingredient list on file says so, in the words the Foods tab already uses, and opens its page so the owner can photograph the list. That includes a food with no known protein, because this list is short and the trial depends on it. Treats the vet allowed get the same line. The camera's first line, "Only the front is needed", stops promising more than it can do.
Not decided: May a row carry a second fact? The spec allows one, the date the food joined the trial. Recommended: yes, because an unread label matters more than the date. Say it for treats the vet allowed? Recommended: yes, as a fact about the label, never about the vet's choice.
Never: call a food safe because its list was read, since labels are often wrong; question what the vet allowed; block a food or a meal; ask for the label of home cooked or human food.
Riskiest guess: That an owner will not photograph the back of a bag that is already open. Test it first: Photograph the unread trial foods still in your kitchen. Go if most read on the first try.
Done when: Given a trial food known only from the front of its pack, its row on the list of what the pet can eat says the ingredient list was not read. Given a food whose list was read, its row says nothing new, and no screen calls it safe. Given home cooked or human food, its row stays quiet.
Deliver: A mock of the row before and after, the spec edit for your yes, then code and a draft PR. Size: 1 to 2 PRs. No AI and no new data.
Evidence: docs/culprit-competitive-landscape-2026-12-24.md, card CR-9. Check any rival claim again before relying on it.
```

### CR-10: Let a medicine be weekly or monthly

**Table stakes**

|  |  |
|---|---|
| Moment | Day 30 of a diet trial for itching. The vet asks when the flea tablet was given. Jordan opens the app and the card says "3% given · 1 of 30 doses". The tablet was given on time. |
| Who has it | 9 of 107 trackers name a schedule that is not daily, DogCat (964 ratings) among them. 76 of 107 keep a medicine log. How we looked: A word search of the 107 listings, so 9 is the least it can be. |
| What we saw | SavvyPet: "Create daily, every-other-day, weekly, or monthly schedules." ([2026-10-05](https://apps.apple.com/us/app/id6809627818))<br>DogCat: "monthly flea, tick and heartworm prevention" sits beside pills and insulin. ([2026-12-17](https://apps.apple.com/us/app/id1551003273))<br>A vet school's trial handout: "it is very important for your pet to continue to receive heartworm and other preventatives during the diet trial". ([2022-04-01](https://bpb-us-e1.wpmucdn.com/sites.tufts.edu/dist/2/7922/files/2022/04/Elimination-diet-handout-final.pdf)) |
| What owners say | 6 of 493 reviews at six trackers name a monthly medicine. Few ask for the schedule itself, so this stands on the trial: the vet wants the monthly dose to go on, in a kind that is not flavored. |
| What we have | The form offers one to four times a day, or as needed. We ran a monthly tablet entered as once a day. The card reads "100% given" on day 1 and "3% given" on day 30, and the vet report counts 29 days with no dose. The report already knows how to say every other day or once a week. No form can enter either, and a month has no name anywhere. Shown by: components/profile/AddMedicationModal.tsx:88, lib/medications.ts, supabase/functions/generate-report/render.ts. |
| Smallest version | Add every other day, once a week and once a month. The card then says when the last dose was given and drops the percentage. The vet report names a month too, and stops counting the days between doses as missing. |
| Later | A reminder for it, if your third call is a yes. |
| Size | 2 to 3 PRs, one of them a small database change. No AI. |
| Never | call a dose late or overdue<br>suggest skipping a preventive during a trial<br>promise to remind<br>call a trial clean because no flavored tablet was logged |
| Riskiest guess | That owners will not log a monthly tablet here at all. None of the five medicine courses in our own database is one. |
| Test it first | Enter one real monthly tablet, dated when it was given. Go if you could date it without looking it up, and you would want your vet to see that card. |
| Your decisions | A month needs a new column, because today it can only be stored as 0.03 doses a day, which fits any gap from 29 to 40 days. Recommended: yes, one column, in its own PR first. |
| Done when | Given a monthly tablet logged on day 1, the card on day 30 says when it was given and shows no percentage.<br>Given a weekly medicine, the vet report names the schedule and counts nothing missing on the days between doses.<br>Every daily medicine reads exactly as it does today. |
| How sure we are | High on the gap: the real functions were run. Medium on demand, because few reviews ask. |

**Kickoff prompt**

```text
Mode: BUILD. Card CR-10: Let a medicine be weekly or monthly.
Read first: docs/nyx-medication-dose-duration-requirements.md, docs/nyx-med-history-requirements.md, .claude/rules/migrations.md, components/profile/AddMedicationModal.tsx, lib/medications.ts, [CUL-3168](https://linear.app/projectnyx/issue/CUL-3168).
The owner's problem: Day 30 of a diet trial for itching. The vet asks when the flea tablet was given. Jordan opens the app and the card says "3% given · 1 of 30 doses". The tablet was given on time.
What we have: The form offers one to four times a day, or as needed. We ran a monthly tablet entered as once a day. The card reads "100% given" on day 1 and "3% given" on day 30, and the vet report counts 29 days with no dose. The report already knows how to say every other day or once a week. No form can enter either, and a month has no name anywhere.
Smallest version: Add every other day, once a week and once a month. The card then says when the last dose was given and drops the percentage. The vet report names a month too, and stops counting the days between doses as missing.
Not decided: A month needs a new column, because today it can only be stored as 0.03 doses a day, which fits any gap from 29 to 40 days. Recommended: yes, one column, in its own PR first.
Never: call a dose late or overdue; suggest skipping a preventive during a trial; promise to remind; call a trial clean because no flavored tablet was logged.
Riskiest guess: That owners will not log a monthly tablet here at all. None of the five medicine courses in our own database is one. Test it first: Enter one real monthly tablet, dated when it was given. Go if you could date it without looking it up, and you would want your vet to see that card.
Done when: Given a monthly tablet logged on day 1, the card on day 30 says when it was given and shows no percentage. Given a weekly medicine, the vet report names the schedule and counts nothing missing on the days between doses. Every daily medicine reads exactly as it does today.
Deliver: The column in its own PR, then the form, the card and the report with tests. Size: 2 to 3 PRs, one of them a small database change. No AI.
Evidence: docs/culprit-competitive-landscape-2026-12-24.md, card CR-10. Check any rival claim again before relying on it.
```

### CR-11: Ask what else the pet ate on a trial day

**Adjacent**

|  |  |
|---|---|
| Moment | Day 20 of a duck trial, nine in the evening. Every meal is logged. The chew a visitor handed over at noon is not, and by the recheck nobody will remember it. |
| Who has it | We found none that asks on the day. PawTrial and Pawbably let an owner log a slip they already know about. How we looked: A word search of the 179 store listings we watch, for accidents, slips, off diet and "anything else". Listings only. |
| What we saw | People recalling a day's food on their own named 80% of what they had eaten, and 83% with an interviewer. Extras were left out more often than main foods. ([2014-07](https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pmc&id=4144101))<br>A US food survey gives forgotten foods a step of their own. It turned something up in 65 to 70% of first interviews. ([2012-05-03](https://www.blaiseusers.org/2012/ppt/02d.pdf))<br>A 2019 vet paper: "no research has been conducted to determine whether elimination trials and provocation tests are being properly implemented by pet owners". ([2019](https://pubmed.ncbi.nlm.nih.gov/30872849/)) |
| What owners say | No review asks for it. On our own trials something off the list was logged on roughly 10 of 113 days, and those are only the ones somebody logged. |
| What we have | We ask twice, and never on a quiet evening. The page that gets an owner ready for a recheck asks weeks after the chew. A vomit entry asks "Could Mochi have eaten something off her duck trial?", which only one account has so far. The trial card counts slips somebody logged and never asks about the rest. Shown by: lib/trialRecheck.ts:97, lib/intakeQuestion.ts:139, lib/dietTrialCard.ts. |
| What changes for a pet | People are asked what they ate themselves. A pet is fed by several hands, so the question has to cover what other people gave, and "not sure" has to be an answer. |
| Smallest version | On a trial evening, once meals are logged and no extra is, the trial card asks one line: "Anything else today?" Taps for a treat, a chew, a pill pocket, table food, and someone else fed them. Two evenings a week at most, on the screen, never a notification. |
| Later | A yes starts card CR-1, which asks about a reaction when one could show. |
| Size | 1 to 2 PRs. No AI and no new data. |
| Never | read no answer as a clean day<br>ask every evening<br>write an entry nobody tapped<br>sound as if someone broke the trial |
| Riskiest guess | That the answer is almost always no, and the question becomes one more thing to dismiss. |
| Test it first | Ask it out loud at home for seven evenings. Go if it turns up two things the log missed. |
| Your decisions | How often may it ask? Recommended: two evenings a week, because a question that comes every day stops being read. |
| Done when | The seven evening test is written up with a go or a stop.<br>A short spec says when the line shows, what each tap saves, and what the vet report may say about evenings nobody answered.<br>A mock shows the trial card with and without the line. |
| How sure we are | Medium. The evidence is about people recalling their own food, and the pet version is our guess. High that nothing in our app asks on an evening when nothing went wrong. |

**Kickoff prompt**

```text
Mode: DISCOVERY. Card CR-11: Ask what else the pet ate on a trial day.
Read first: docs/nyx-diet-trial-requirements.md, docs/nyx-design-principles-v1_0.md, lib/trialRecheck.ts, lib/intakeQuestion.ts, components/event/IntakeQuestion.tsx, lib/dietTrialCard.ts, .claude/skills/clinical-guardrails/SKILL.md, [CUL-3117](https://linear.app/projectnyx/issue/CUL-3117).
The owner's problem: Day 20 of a duck trial, nine in the evening. Every meal is logged. The chew a visitor handed over at noon is not, and by the recheck nobody will remember it.
What we have: We ask twice, and never on a quiet evening. The page that gets an owner ready for a recheck asks weeks after the chew. A vomit entry asks "Could Mochi have eaten something off her duck trial?", which only one account has so far. The trial card counts slips somebody logged and never asks about the rest.
Smallest version: On a trial evening, once meals are logged and no extra is, the trial card asks one line: "Anything else today?" Taps for a treat, a chew, a pill pocket, table food, and someone else fed them. Two evenings a week at most, on the screen, never a notification.
Not decided: How often may it ask? Recommended: two evenings a week, because a question that comes every day stops being read.
Never: read no answer as a clean day; ask every evening; write an entry nobody tapped; sound as if someone broke the trial.
Riskiest guess: That the answer is almost always no, and the question becomes one more thing to dismiss. Test it first: Ask it out loud at home for seven evenings. Go if it turns up two things the log missed.
Done when: The seven evening test is written up with a go or a stop. A short spec says when the line shows, what each tap saves, and what the vet report may say about evenings nobody answered. A mock shows the trial card with and without the line.
Deliver: The seven evening test, then a short spec and a mock, posted to the issue. Size: 1 to 2 PRs. No AI and no new data.
Evidence: docs/culprit-competitive-landscape-2026-12-24.md, card CR-11. Check any rival claim again before relying on it.
```

### CR-12: Show the record is saved, and how to get back in

**Adjacent**

|  |  |
|---|---|
| Moment | Jordan's new phone arrives tomorrow. Seven months of the pet's record are on the old one, and nothing in the app says whether they will follow. |
| Who has it | Critter Chart offers to restore on a new phone, and BreathPet says restoring is free. Uchinoko Kiroku shows the time of its last sync. We found none that says how many entries are saved. How we looked: Word searches of all 394 store listings read by then, and two web searches. Listings only. |
| What we saw | Daylio, a mood diary, shows the date of the last backup and a list of recent ones to bring back. ([2025-01-20](https://daylio.net/faq/docs/daylio-faq/backup/how-to-backup-and-restore/))<br>Critter Chart: "Delete the app or switch phones and Critter Chart offers to restore." ([2026-10-24](https://apps.apple.com/us/app/id6818260801))<br>A baby food diary: "Backup reminders by time or number of entries". ([2026-11-21](https://apps.apple.com/us/app/id1445346223)) |
| What owners say | Lost data is named in 33 of 2,034 reviews, and in 7 of the 612 about trackers owners keep themselves. It is tenth on the list, behind bugs, logins and price. |
| What we have | Every entry that reached our server comes back on a new phone. We ran it with 2,600 made up ones. Videos kept on the old phone do not. No screen says any of this. The app speaks about saving only after a log, or when something is stuck. Shown by: lib/sync.ts:5877, components/ui/SyncBanner.tsx, app/settings.tsx, [CUL-3312](https://linear.app/projectnyx/issue/CUL-3312). |
| What changes for a pet | These apps talk about backups. Ours has none to make, so the page states a fact, how many entries our server holds, and asks for nothing. |
| Smallest version | One row at the top of the You page: how many entries our server confirms, since when, and when the last one was saved. If any are waiting, how many and why. Under it: "Sign in on any phone and they come back. Videos kept on this phone stay on it." |
| Later | The same line on the sign in page after a sign out, and on the store page. |
| Size | 1 to 2 PRs, once a bug that can lose an entry is fixed. No AI. |
| Never | show a number the server has not confirmed<br>say saved while anything is waiting<br>say everything comes back while anything does not<br>charge for getting back in |
| Riskiest guess | That the number is wrong once. A wrong number is worse than none. |
| Test it first | Compare the phone's count with the server's every day for a week, on your own record. Go if they match every time. |
| Your decisions | None. |
| Done when | Given every entry has been sent, the row shows the server's count and when the last one was saved.<br>Given two entries waiting, the row says two are waiting and never says saved.<br>Given a new phone, the count after sign in matches the old phone's. |
| How sure we are | High that entries come back: the real download code was run. Medium on want, because lost data is a complaint about rivals and nobody has asked us. |

**Kickoff prompt**

```text
Mode: BUILD. Card CR-12: Show the record is saved, and how to get back in.
Read first: docs/nyx-settings-requirements.md, .claude/skills/supabase-sync/SKILL.md, lib/sync.ts, app/settings.tsx, [CUL-3312](https://linear.app/projectnyx/issue/CUL-3312) (it has to land first).
The owner's problem: Jordan's new phone arrives tomorrow. Seven months of the pet's record are on the old one, and nothing in the app says whether they will follow.
What we have: Every entry that reached our server comes back on a new phone. We ran it with 2,600 made up ones. Videos kept on the old phone do not. No screen says any of this. The app speaks about saving only after a log, or when something is stuck.
Smallest version: One row at the top of the You page: how many entries our server confirms, since when, and when the last one was saved. If any are waiting, how many and why. Under it: "Sign in on any phone and they come back. Videos kept on this phone stay on it."
Never: show a number the server has not confirmed; say saved while anything is waiting; say everything comes back while anything does not; charge for getting back in.
Riskiest guess: That the number is wrong once. A wrong number is worse than none. Test it first: Compare the phone's count with the server's every day for a week, on your own record. Go if they match every time.
Done when: Given every entry has been sent, the row shows the server's count and when the last one was saved. Given two entries waiting, the row says two are waiting and never says saved. Given a new phone, the count after sign in matches the old phone's.
Deliver: A mock of the row in its three states, then code and a draft PR. First check every kind of thing we save against what a new phone brings back. Size: 1 to 2 PRs, once a bug that can lose an entry is fixed. No AI.
Evidence: docs/culprit-competitive-landscape-2026-12-24.md, card CR-12. Check any rival claim again before relying on it.
```

### CR-13: Ask for three full days before the recheck, then stop

**Adjacent**

|  |  |
|---|---|
| Moment | The trial ends on Sunday. The log holds every meal and almost no word on how much was eaten. On Thursday the app asks for three full days, one tap a meal, and on Sunday it stops asking. |
| Who has it | None found. PetHubble, Pawtio and Little Paws gather what is already logged. How we looked: A word search of all 403 store listings read by then, and two web searches. Listings only. |
| What we saw | A bladder clinic study of 264 people: three days of a diary explained at least 94% of the variation in four. ([2014-08](https://pubmed.ncbi.nlm.nih.gov/24647230/))<br>In a diabetes trial, 75.5% of those who charted three full days had a treatment change recommended at the first monthly visit, against 28.0% of the rest. 483 people. ([2011-02](https://pubmed.ncbi.nlm.nih.gov/21270183/))<br>A vet school teaches students to have the owner "keep a diet log for 3-7 days if more information is needed". ([undated](https://books.lib.uoguelph.ca/vetm3430/chapter/obtaining-a-diet-history-introduction/)) |
| What owners say | Meals that say how much was eaten fell from 76 in 100 in June to 1 in 100 now. You ruled in October that the app stops asking every time and asks on purpose instead. This is the second half. |
| What we have | Home shows a booked visit five days before. A notice three days before says a few minutes "leaves time to weigh, log or call ahead". Neither asks for anything in particular. The meal card already takes the amount in one tap. Shown by: lib/vetVisits.ts, lib/vetReminders.ts:243, components/ui/MealCompletionCard.tsx. |
| What changes for a pet | People fill these diaries in about themselves. An owner is watching a bowl, sometimes a shared one, so "could not tell" has to count as an answer. |
| Smallest version | A few days before a booked visit, or before the trial's end day, one question: three full days before the recheck? A yes means each meal asks how much was eaten until then, and then it stops. A no means nothing more is said. |
| Later | The same three days at the start of a trial, so the vet compares like with like. |
| Size | About 2 PRs. No database change if the yes stays on the phone. |
| Never | offer it while a warning is up<br>read three good days as all clear<br>compare them with the lighter weeks before<br>ask twice, chase or charge |
| Riskiest guess | That three rated days change nothing a vet would do. |
| Test it first | Show a vet the same report twice, with and without three rated days. Go if the answer differs. |
| Your decisions | Offer it before the trial's end day as well as a booked visit? Recommended: yes, because only 2 of the 5 visits ever booked were booked three days ahead. |
| Done when | The vet test is written up with a go or a stop.<br>A short spec says when it is offered, when it stays quiet, and what the vet report prints about the three days.<br>A mock shows the offer, the three days and the end. |
| How sure we are | Low to medium. The strongest study trained its patients, and they were people with diabetes. On our own log, three days landed within 10 points of the month around them in 51 of 75 tries, so they are a rough read of a month. |

**Kickoff prompt**

```text
Mode: DISCOVERY. Card CR-13: Ask for three full days before the recheck, then stop.
Read first: docs/nyx-vet-reminder-requirements.md, docs/nyx-diet-trial-requirements.md, lib/vetReminders.ts, .claude/skills/clinical-guardrails/SKILL.md, [CUL-1753](https://linear.app/projectnyx/issue/CUL-1753).
The owner's problem: The trial ends on Sunday. The log holds every meal and almost no word on how much was eaten. On Thursday the app asks for three full days, one tap a meal, and on Sunday it stops asking.
What we have: Home shows a booked visit five days before. A notice three days before says a few minutes "leaves time to weigh, log or call ahead". Neither asks for anything in particular. The meal card already takes the amount in one tap.
Smallest version: A few days before a booked visit, or before the trial's end day, one question: three full days before the recheck? A yes means each meal asks how much was eaten until then, and then it stops. A no means nothing more is said.
Not decided: Offer it before the trial's end day as well as a booked visit? Recommended: yes, because only 2 of the 5 visits ever booked were booked three days ahead.
Never: offer it while a warning is up; read three good days as all clear; compare them with the lighter weeks before; ask twice, chase or charge.
Riskiest guess: That three rated days change nothing a vet would do. Test it first: Show a vet the same report twice, with and without three rated days. Go if the answer differs.
Done when: The vet test is written up with a go or a stop. A short spec says when it is offered, when it stays quiet, and what the vet report prints about the three days. A mock shows the offer, the three days and the end.
Deliver: The vet test with two printed reports, then a short spec and a mock, posted to the issue. Size: About 2 PRs. No database change if the yes stays on the phone.
Evidence: docs/culprit-competitive-landscape-2026-12-24.md, card CR-13. Check any rival claim again before relying on it.
```

---

## Our own app, checked against what we say

**Home can look calm when it could not read the record.** The same treatment we give rivals, for the second time. One researcher ran our app against our own claims, a skeptic attacked what came back, and I checked what touches a warning in the code. Nothing here was tried on a phone. The nine faults the last run found are all still here too, in one row below.

| Verdict | What | Proof | Where | Next |
|---|---|---|---|---|
| It is broken | When a warning fails to load, Home says "No pattern right now", the same words it uses when nothing is wrong. | Drew the real Home with a failing read. A cat that had refused every meal for three days kept only a small "Call your vet today" link. A dog that vomited five days in a row kept only "When to call the vet". | `hooks/useSignal.ts:238` | Filed. 1 PR, and nothing for you to rule. Part of your first call. [CUL-3364](https://linear.app/projectnyx/issue/CUL-3364) |
| It is broken | Signing out on one phone signs out every phone on that login. Anything another phone had not sent is erased without a word. | Read every sign out in the code, then ran our own clean up on a phone holding one unsent entry: 1 before, 0 after. The sign in page then guesses that the password was changed. | `app/settings.tsx:159` | Filed. Part of your first call. [CUL-3365](https://linear.app/projectnyx/issue/CUL-3365) |
| It is broken | The vet report lists an allowed treat by its one known protein, and never says that nobody read its label. | Printed a report with a chew known only from the front of its pack. The list says "Venison" and stops. A note in our own code says an unread label must say so. | `supabase/functions/generate-report/trial.ts:1565` | Filed. 1 PR, and nothing for you to rule. Part of your first call. [CUL-3366](https://linear.app/projectnyx/issue/CUL-3366) |
| It is broken | An eating warning can vanish, or never come, because nobody rated a meal. | Two weeks with no ratings, then half eaten meals: no card on any of the next 14 days, cat or dog. And "call your vet today" comes down 72 hours after a cat's last refused meal, 48 to 72 for a dog, with nobody saying the pet ate. You ruled in November that it looks back only a few days. | `supabase/functions/generate-signal/detection.ts:2861` | Part of your first call. [CUL-3349](https://linear.app/projectnyx/issue/CUL-3349) |
| It is broken | None of the nine faults the last run found is fixed yet. | One day passed and nothing has merged. Six are in your first call. Loose stool, itching or half eaten meals that carry on go quiet. Low energy every day never gets a mention. A meal logged in two taps can never bring a warning, and nothing says so. Ten vomits in nine hours says "soon", and a vomit with no photo waits to be opened. The other three are a count that can read "8 of the last 7 days" and in one narrow case softens the ask by a step, the "How it works" page's "Vomiting is down 60%", and a store line that says each pet keeps its own foods. | `docs/culprit-competitive-landscape-2026-12-23.md` | The other three are filed, as [CUL-336](https://linear.app/projectnyx/issue/CUL-336), [CUL-1686](https://linear.app/projectnyx/issue/CUL-1686) and [CUL-560](https://linear.app/projectnyx/issue/CUL-560). The count needs nothing from you. The two lines of wording need a yes. |
| It is broken | The switch for the stronger vomit check also turns on a quieter rule for stool photos, before the check you asked for is built. | Ran both rules on made up pets: a dog with two vomits in ten hours, a kitten, a cat with no birthday on file, and a cat that vomits every day. Switch off, each normal looking stool still says call. Switch on, none does, while the vomits themselves say "call today". Only one account has the switch. | `supabase/functions/analyze-stool/index.ts:664` | Filed. It lands before the switch goes on for everyone. Part of your first call. [CUL-3369](https://linear.app/projectnyx/issue/CUL-3369) |
| It is broken | With two pets, the line about the other one is softer than that pet's own warning. | A dog that refused everything for three days reads "worth a call to your vet today" on his own Home, and "worth a look" on the cat's. | `lib/signalCopy.ts:2979` | Repeat the pet's own words. Part of your first call. [CUL-1792](https://linear.app/projectnyx/issue/CUL-1792) |
| It is broken | A pet can lose a fifth of its weight and Home never says so. | Ran a pet falling from 5.0 to 4.0 kg over four months. Patterns says "Down 2.2 lbs (20%)" and nothing about a vet. With the new weight rule switched on, Home drew an empty card. | `components/home/SignalZone.tsx:678` | You ruled on October 30 that Home should show it. That card is 1 PR, starting with a small mock. Two rule fixes from October and a test run come before the warning is on for everyone. [CUL-1414](https://linear.app/projectnyx/issue/CUL-1414) |
| It is broken | Mark a food as always out and its ratings stop counting, even "Refused". Nothing on the switch says so. | Ten refused days on a bowl left out brought no card on any day. The same ratings on a normal food tell a cat's owner to call the vet on the first day. The vet report still lists the refusals. Not counting them was a September ruling. | `components/food/AlwaysAvailableCard.tsx:152` | Say it beside the switch, whatever you rule on the bowl. [CUL-2207](https://linear.app/projectnyx/issue/CUL-2207) |
| We say it and it is not true | Our terms say the app works offline for logging. That holds only while the app is still open. | Ran the sign in library with no signal. Soon after last use the app opens with no pet loaded. Later it sits on the welcome page, with no buttons for more than three minutes. | `docs/legal/terms-of-service.md:58` | Make it true, or change the sentence. [CUL-303](https://linear.app/projectnyx/issue/CUL-303) |
| We say it and it is not true | A new record says "Every log goes into Mochi's vet report." What an owner types under Other never does. | Printed the report in all three layouts. Words typed under Other and notes on ordinary meals were missing each time. The report does tell the vet that some entries were left out. | `lib/signalCopy.ts:393` | Tell the owner when they send it, as you ruled in September. [CUL-1033](https://linear.app/projectnyx/issue/CUL-1033) |
| We say it and it is not true | The AI permission page says we send the pet's name so Home can describe patterns in a sentence. No AI sentence reaches Home. | Ran all 14 kinds of card. 13 are never sent. The vomiting count is sent, and the reply is thrown away every time. | `constants/aiConsentCopy.ts:87` | Stop sending it, then correct the page and the privacy policy. [CUL-1769](https://linear.app/projectnyx/issue/CUL-1769) |
| We say it and it is not true | Our notes for Apple's reviewer say the widget is off and the evening notice is the only one. | Ran our own tests. Every account gets a working widget, and a booked visit can set two reminders once the owner turns them on. | `docs/app-review-notes.md:56` | Correct both lines before the first submission. [CUL-560](https://linear.app/projectnyx/issue/CUL-560) |
| We say it and it is not true | Patterns can say a food is "100% finished" on five rated meals out of 59. | Drew the real card for a made up month. Nothing on it says how many meals the number rests on. | `lib/analytics.ts:100` | Print the count beside the number. [CUL-2204](https://linear.app/projectnyx/issue/CUL-2204) |
| It is true and we never say it | Sign in on a new phone and the record comes back. | Ran the real download onto an empty phone. All 2,600 made up entries came back. Videos kept on the old phone did not. An owner's "My vet knows" still shows on Home, but the phone's own copy of it does not come back. Only one account has one so far. | `lib/sync.ts:5877` | Card CR-12. |
| It is true and we never say it | The words of every warning on Home are fixed. No AI writes them. | From the same run of all 14 cards. One card does rest on what AI saw in a photo. | `supabase/functions/generate-signal/phrasing.ts:992` | Say it on the AI page once the sentence above is corrected. |
| It is true and we never say it | The app charts weight, and our store page draft never mentions it. | 67 of 107 rivals name weight. We searched our draft for the word and found nothing. | `docs/store-listing-copy.md` | Add it in the next copy pass. [CUL-560](https://linear.app/projectnyx/issue/CUL-560) |
| It holds | A cat that refuses food gets "call your vet today" the same evening, even with no good meal rated for a month. | Ran it with every unreleased rule off, then on. After 55 days with no ratings, the vet report still leads with the refusals. | `supabase/functions/generate-signal/detection.ts:4724` | Nothing to fix. |
| It holds | A trial with two weeks missing is told honestly. | Ran a 56 day trial with days 21 to 34 empty. The trial page says "Meals logged on 20 of 34 days." and Home says the diet check is incomplete. | `lib/dietTrialCard.ts:1712` | Nothing to fix. A planned break could stand on it, under Next in line. |

## Table stakes, counted

Culprit has 10 of the 14 most common features in full. The trackers are our watchlist, which leans toward small new apps, and a listing that says nothing counts as no, so these are floors.

| Feature | All 107 | 18 most rated | 45 newest | 20 closest | Culprit |
|---|---|---|---|---|---|
| Trends and charts | 80 (75%) | 15 | 31 | 18 | Have it |
| Medicine log | 76 (71%) | 13 | 34 | 18 | Daily medicines only |
| Symptom log | 75 (70%) | 13 | 29 | 20 | Have it |
| More than one pet | 72 (67%) | 10 | 30 | 16 | Have it |
| Any reminder | 71 (66%) | 12 | 31 | 15 | Have it |
| Report or summary for the vet | 71 (66%) | 11 | 28 | 17 | Have it |
| Weight | 67 (63%) | 12 | 31 | 12 | Have it |
| Medicine and care reminders | 61 (57%) | 12 | 25 | 12 | Vet visits only |
| Meal log | 57 (53%) | 10 | 26 | 18 | Have it |
| Vaccine records | 51 (48%) | 11 | 21 | 7 | A file, no dates |
| Any AI | 50 (47%) | 9 | 18 | 4 | Have it |
| Shared with family or sitter | 49 (46%) | 11 | 21 | 13 | Missing |
| Vet appointments | 48 (45%) | 9 | 22 | 7 | Have it |
| Stool log | 45 (42%) | 8 | 19 | 16 | Have it |

Less common overall, but high among the newest or the most rated:

| Feature | All 107 | 18 most rated | 45 newest | 20 closest | Culprit |
|---|---|---|---|---|---|
| PDF export | 41 (38%) | 5 | 19 | 12 | Have it |
| Photos on entries | 41 (38%) | 6 | 19 | 9 | Have it |
| Keeps vet documents | 37 (35%) | 7 | 18 | 3 | Have it |
| Works offline or with no account | 37 (35%) | 0 | 26 | 5 | Only while the app is open |
| Core tracking free | 32 (30%) | 4 | 19 | 8 | Have it |
| Reads vet documents | 24 (22%) | 5 | 14 | 2 | Built, off |
| Data export | 23 (21%) | 2 | 16 | 5 | Planned |

### Where we fall short

| Feature | What owners say | Where we are | Next |
|---|---|---|---|
| Medicine and care reminders | Praised in 135 of 2,034 reviews, and in 69 of the 612 about trackers owners keep themselves. 29 complain of reminders that misfire. | Vet visits only. The brief has waited since October 13. | Your third call, above. [CUL-1902](https://linear.app/projectnyx/issue/CUL-1902) |
| Medicine log | 6 of 493 reviews at six trackers name a monthly medicine. | One to four times a day, or as needed. A monthly tablet given on time ends up reading "3% given". | Card CR-10. |
| Shared with family or sitter | Praised in 87 of the 612, but 67 of those come from two apps sold on sharing. Elsewhere it is 20 of 354. | Not built. A spec is drafted, and nine of its ten briefs wait for you. | Rule that round. Partners first and no roles: none of the 78 reviews we could read asks for them. [CUL-1935](https://linear.app/projectnyx/issue/CUL-1935) |
| Data export | 33 of 2,034 lost their data. 13 could not get the record out. | Ruled on December 11. None of its 15 PRs has started. | Start it. The first two need nothing from you. [CUL-3143](https://linear.app/projectnyx/issue/CUL-3143) |
| Vaccine records | Named in 25 of 407 reviews at DogLog, DogCat and DogNote, 22 of them at DogCat. | The app can hold the certificate but not the date. | Still your call from the last run. My pick is in, as one date on the file, after reminders. |
| Works offline or with no account | Few bring it up. Two want a tracker that works offline, and three one star DogLog reviews left over having to log in. | Ours logs offline while it is still open. Opened fresh with no signal, it never reaches a place to log. | Make it true, or change the sentence in our terms. [CUL-303](https://linear.app/projectnyx/issue/CUL-303) |
| Reads vet documents | 6 reviews praise an app for explaining what the vet meant. | Built and switched off, with a fault in the one call that matters. | Card CR-2, from the last run. It waits for your yes. [CUL-1783](https://linear.app/projectnyx/issue/CUL-1783) |

## AI: what we use

**No new AI this time. Ours has a date on it.** The photo model we call today is promised only until February 17, 2027, and testing the next one fairly needs a second API key from you. The one new idea here failed on our own numbers. Counts are from our own database on December 24, with one active household, so zero means untested, not unwanted.

| Feature | Last 30 days | In all | Where it stands |
|---|---|---|---|
| Wording on Signal cards | 160 | 1,141 | On, but no AI sentence reaches Home. This counts rebuilds of the page |
| Vomit photo read | 1 | 122 | Live. Another 16 entries had no photo to read |
| Ask | 0 | 50 | Two accounts. Last message October 11 |
| Food label read | 0 | 13 | Live. Last used November 7 |
| Medicine label read | 0 | 1 | Live. Last used November 22 |
| Stool photo read | 0 | 0 | Live. Never used |
| Visit summary | 0 | 0 | Built, switched off |
| AI opening on the vet report | 0 | 0 | Built, never run |

### AI we keep saying no to

- **A second photo of an unclear vomit.** New this time, and tested on our own log. Of 23 reads that came back unsure, only 7 had a photo at all, so a better photo would rarely help.
- **A chatbot that says "it is fine".** In a trial of 1,298 people, those using AI to judge symptoms did no better than those without it.
- **One health score.** It can look fine while a cat stops eating.
- **Pain or mood from one photo.** CatsMe already sells it. One photo must never reassure.
- **A forecast of the next episode.** A quiet guess delays a call to the vet.
- **Streaks.** They break on the pet's worst day and reward not logging it.

## What moved

Of 172 listings compared with 2026-12-23: 4 shipped a new version, 1 rewrote the description, 0 disappeared, 0 appeared, 0 changed the download price.

- **From January 1.** An app that asks is told the age group of new Apple accounts in California, on iOS 27.3 or later. Apple updated the page on December 23. [Apple's page](https://developer.apple.com/support/age-assurance/) Whether ours ships in the first release or right after is still your choice ([CUL-1883](https://linear.app/projectnyx/issue/CUL-1883)).
- **By January 12.** Apple added two questions to the age rating form, and every app has to answer: does it share someone's location, and is it for dating. For us both look like a plain no. [Apple's notice](https://developer.apple.com/news/?id=yxkh08us) Yours to fill in, in the declarations sitting ([CUL-558](https://linear.app/projectnyx/issue/CUL-558)).
- **By February 17.** The photo model we call today is promised until then. No switch off date has been announced, and notice is at least 60 days. [The maker's page](https://platform.claude.com/docs/en/about-claude/model-deprecations) Comparing models on our own photos first needs a second API key, with its own small spend cap, kept on your computer ([CUL-1132](https://linear.app/projectnyx/issue/CUL-1132)).
- **Dec 23.** PetPill, a rival we had missed. When one person logs a dose, "everyone else's reminder goes quiet". That is reminders and sharing in one move, and both have waited for you since October. Sharing is paid. 11 ratings. [PetPill](https://apps.apple.com/us/app/id6760020801)
- **Dec 21.** The sitter link Tend & Mend gave its dog app reached its cat app the same day. The sitter gets the tasks and a note, and installs nothing. It is the nearest thing to card CR-3. [Cat Food & Vomit Tracker](https://apps.apple.com/us/app/id6760874055)
- **Dec 20.** PetDiary now takes a meal from its leftovers: "the app works out what was eaten". You parked our version of that question on October 9. No ratings yet. [PetDiary](https://apps.apple.com/us/app/id6770299811)
- **Dec 11.** Dr. Meow, an AI photo app for cats, remembers a finding and picks it up again at the next photo. It is the nearest thing to card CR-1 we have seen. [Dr. Meow](https://apps.apple.com/us/app/id6782707242)

## Next in line

- **A planned break in a trial.** One tap says the next week is a break. Those days stay unknown in the record, but unknown on purpose. [Source](https://apps.apple.com/us/app/id1482581097) Bearable, 6,974 ratings, sells it: "pause tracking after a rough week without guilt". A paused trial has been an open question of ours since July.
- **A bag that lasts too long.** If a bag usually lasts 18 days and this one is on day 26, the pet may be eating less. [Source](https://apps.apple.com/us/app/id6802189189) The weakest of the lot. Pawlio forecasts when a bag runs out, for shopping. First check whether your own bags run out evenly.

## How sure we are

A skeptic attacked 26 claims: 8 held, 16 had to be narrowed and 2 broke. What broke is not on this page. What was narrowed appears here in its corrected words.

- **What the last run had wrong.** It counted 1,138 AI sentences on Home, which were rebuilds of the page. It counted 138 vomit photos read, and 16 of those entries had no photo. It marked our medicine log and working offline as things we have, and we have half of each. Those are four of eight, and all eight are at the foot of its brief.
- **Two ideas were tested and dropped.** A weekly question about eating, and a second photo for an unclear vomit. Both failed on our own log, so neither is a card.
- **What the totals count.** 179 is the listings on our watchlist, and 394 and 403 are every listing this run had read when that search ran. 2,034 is every review we have coded. 612 leaves out seven clinic and AI vet apps, and 354 also leaves out DogLog and DogNote.
- **One day passed.** This run compares with December 23. Little moved because little time did, and nothing in our own app has changed since.
- **The skeptic read a sample.** It attacks the claims a decision would lean on. Lines it did not attack rest on one reader. It read 25 claims. The 26th in the table, about our widest gap, got past it, and a fact check found it on December 25. "We found none" means we searched, not that none exists.
- **Our own app was run, not used.** On the real code, with made up pets. Nothing was tried on a phone, and the sign out was not tried on two.
- **Our own counts are one household.** They show what happens in a home that logs every day. They cannot show how many homes are like it.
- **No one used a rival.** Everything about rivals is from listings, reviews and release notes. Listings overstate.
- **Reviews are not votes.** The same 2,034 reviews as last time. They show what people say, not how many want it.
- **The 20 closest rivals are our pick.** The list did not change this time. PetPill is the one to consider adding. Name any you would swap.

| Claim attacked | Verdict | Why |
|---|---|---|
| No pet app asks for a few fuller days of logging before a visit. | holds | 403 listings and two web searches. PetHubble, Pawtio and Little Paws only gather what is already logged. |
| Pet apps count the bag for shopping, never as a sign that a pet is eating less. | holds | Read the listings of Pawlio, Amaeru and Pet Menu, and searched 403 others. |
| With two pets, the line about the other one is softer than that pet's own warning. | holds | Drawn with the real Home and the real banner. It was chosen in November, not missed. |
| A phone signed out from elsewhere loses what it had not sent, and nothing says so. | holds | Ran the clean up on one unsent entry. For a password reset we accepted this in writing. For a plain sign out we never did. |
| Patterns prints "100% finished" on five rated meals of 59. | holds | Drew the real card. The floor is four rated meals in a calendar month. |
| Our notes for Apple's reviewer are out of date in two places. | holds | Read against the code: the widget since October 15, the visit reminders since November 13. |
| Reminders are praised in 135 of 2,034 reviews, and in 69 of 612 at trackers owners keep themselves. | holds | Recounted. 42 of the 135 are PetDesk, a clinic's app. |
| At one New Zealand practice, 39 of 132 owners missed a dose and 91 of 151 gave the medicine alone. | holds | Opened the paper. The top hardship was a pet that resisted, and it never says how many forgot. |
| Sharing is the most praised thing at trackers owners keep: 87 of 612 reviews. | narrowed | 67 of the 87 come from DogLog and DogNote, two apps sold on sharing. Elsewhere it is 20 of 354, seventh. |
| Owners mark feeder apps down when a second phone logs out the first. | narrowed | True at Petlibro, in 10 of 72 coded reviews. Petivity's owners mostly complain of one login per home. |
| Owners want a reminder and the entry it is about to be one tap. | narrowed | Four reviews say so, all at DogNote, none since March 2025. |
| Many trackers state an AI chat, a wellness score or expenses, and almost no owner asks for them. | narrowed | One 11pets owner does want to track appetite and energy. |
| Nobody wants an app that keeps everything on the phone with no account. | broken | Three one star DogLog reviews left over the login, and two owners ask for a tracker that works offline. |
| Reminders are our widest gap. | broken | Found on December 25. 61 of 107 counts every kind of care reminder, and at least 40 of those listings name medicine. Sharing is at 49 of 107, and we have none of it. |
| No pet app shows when the record was last saved. | narrowed | Uchinoko Kiroku shows the time of its last sync. None found says how many entries are saved. |
| Visible, Oura, Huckleberry and Apple Health brought nothing new. | narrowed | Apple Health was not checked, and the window is one day. |
| After two weeks with no ratings, no eating warning can fire. | narrowed | Only a slow drop goes unseen. A refused meal still brings the card. |
| A failed read takes the warning off Home. | narrowed | A small vet link stays, and an app that is already open keeps its card. |
| "Call your vet today" takes itself down by mistake. | narrowed | It does come down, but by a rule we chose and wrote down. |
| A pet that loses a fifth of its weight is never flagged. | narrowed | True on Home. With the new weight rule on, the vet report does print a flag. |
| Refusals of a bowl left out all day disappear. | narrowed | They raise no warning, but the vet report still lists them. |
| The answer to "Has she eaten?" changes nothing on Home. | narrowed | Where the question is on, a "No" can raise the vomit read to a call, and Home shows that call. |
| Opened with no signal, the app is stuck for 26 seconds. | narrowed | Longer. The buttons came after about three and a half minutes. Within an hour of last use it opens, with no pet loaded. |
| The vet report drops what an owner types under Other, silently. | narrowed | It does tell the vet that some entries were left out and are in the app. |
| Nothing AI wrote or saw reaches Home. | narrowed | The words are fixed, but one card rests on what AI saw in a photo. |
| Lost data is what owners of rival apps complain about most. | narrowed | It is tenth: 33 of 2,034, against 205 for bugs and 201 for logins. |

## Evidence

- [The last run, December 23](culprit-competitive-landscape-2026-12-23.md)
- [Adjacent products scan](research/2026-12-adjacent-products-scan.md)
- [AI features scan](research/2026-12-ai-features-scan.md)
- [How others run competitive research](research/2026-12-competitive-practice.md)
- [What owners say, collected](owner-voice.md)

## How the counting works

Definitions, by feature: `reminders_care` reminds the owner about medication, vaccines, preventives, refills or appointments; `reminders_any` any reminder or notification the owner can set or receive about pet care (includes feeding, walks); `medication` log or schedule medication; `vaccines` store vaccine records; `weight` record weight; `meal_log` record meals, food or feedings as entries; `symptom_log` record symptoms, incidents or health observations (including vomiting, itching); `stool_log` record stool, poop or potty events; `sharing` more than one person can use or see the same pet's record (family, sitter, partner); `multi_pet` more than one pet; `vet_share` a report, summary, PDF or link the owner can give a vet; `pdf` PDF export; `data_export` CSV, JSON, spreadsheet or full data export (not only a PDF report); `photo_attach` attach photos to entries, records or a journal; `video_attach` attach video to entries or records; `ai_any` any AI feature; `ai_chat` owner can chat with or ask an AI; `ai_photo` AI reads a photo of the pet, its waste, skin, or food label; `doc_reader` reads or imports a vet document, record, invoice or lab result into data (not mere storage); `doc_store` stores documents or records as files; `voice` log by voice or dictation; `siri` Siri, Shortcuts or App Intents; `widget` home or lock screen widget; `watch` Apple Watch; `live_activity` Live Activity or Dynamic Island; `trends` charts, trends or patterns over time; `food_link` relates food or ingredients to symptoms or reactions; `diet_trial` a structured elimination or food trial; `food_scan` scans a food label or barcode; `toxic` toxic food, plant or safe-food lookup; `appointments` records or schedules vet appointments; `qol` mood, energy, wellness or quality-of-life score the owner records or sees; `expenses` tracks pet spending; `on_device` says data stays on device, works offline, or needs no account; `free_core` says core tracking is free with no subscription; `dark_mode` dark mode.
