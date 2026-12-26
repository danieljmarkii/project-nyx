# Competitive landscape, December 2026

**Date:** 2026-12-23 · **Issue:** [CUL-3346](https://linear.app/projectnyx/issue/CUL-3346) · **Page:** [Competitive landscape, December 2026](https://claude.ai/artifact/MGXMYanHnJtZTB6GiR9wt2)
**Frozen.** Printed from the run's data file by `scripts/competitive/landscape-cli.ts`; change the data, not this file.

> **Starting a kickoff session?** Take one card below and paste its prompt. Everything it needs is in the card or in the files it names.

**Fix our own warnings, then close the gaps.** The most important find is ours, not a rival's: Home stops warning while a pet is still unwell. After that, we have most of what pet trackers offer, and what is missing is mostly written down and waiting. The ideas worth borrowing come from outside pets, and most need no new AI.

**The last cards, graded.** No earlier cards to grade.

---

## The cards

| Card | What | Kind | Size | Decisions |
|---|---|---|---|---|
| [CR-8](#cr-8-keep-a-warning-up-while-the-pet-is-still-unwell) | Keep a warning up while the pet is still unwell | Our own app | 3 PRs. No AI and no new data. | 1 |
| [CR-1](#cr-1-ask-one-good-question-when-the-answer-exists) | Ask one good question, when the answer exists | Adjacent | 1 to 2 PRs. No AI, no new data. | 1 |
| [CR-2](#cr-2-repair-the-visit-summary-then-test-it-on-three-real-visits) | Repair the visit summary, then test it on three real visits | Quick win | 1 PR, then your documents. | 0 |
| [CR-3](#cr-3-send-the-family-the-list-of-foods-the-pet-can-eat) | Send the family the list of foods the pet can eat | Quick win | 1 PR. | 1 |
| [CR-4](#cr-4-keep-the-vets-call-us-if-line-awake) | Keep the vet's "call us if" line awake | Adjacent | 3 PRs, after CR-2. | 2 |
| [CR-5](#cr-5-turn-messy-notes-into-draft-entries) | Turn messy notes into draft entries | AI | About 5 PRs. | 1 |
| [CR-6](#cr-6-interview-the-owner-before-the-visit) | Interview the owner before the visit | AI | 2 PRs for the first version. | 1 |
| [CR-7](#cr-7-tell-people-they-can-correct-the-ai) | Tell people they can correct the AI | Quick win | One line of copy. No code. | 0 |

## Your calls

**Do we fix our own warnings before any new idea?**
- **Deciding:** What the next session works on.
- **Recommended:** Yes. Card CR-8 first, then switch on the stronger vomit check. ⚠ §V.5 Home goes quiet on a pet that is still unwell. That matters more than anything a rival has.
- No. Start a borrowed idea now. The app has few owners today, so the risk is small until launch.
- **After:** Yes: it takes my pick on both issues, hold the warning and turn the check on. 4 PRs in all. ⚠ §V.5

**Which card goes after that?**
- **Deciding:** The next kickoff once the warnings are fixed.
- **Recommended:** CR-1, one good question. No AI and no new data. It answers a real gap in the trial and nobody we found does it.
- CR-2, the visit summary. One fix brings back a finished feature, but it needs three to five of your own visit papers.
- **After:** The other cards wait here. The next run asks about any still open after 30 days.

**Are vaccine dates in or out?**
- **Deciding:** Whether we close a gap that 50 of 104 trackers have closed. Only 7 of our 20 closest rivals have, so it can wait behind reminders and sharing.
- **Recommended:** In, as one date on the file, after medicine reminders. It reuses the same reminder and adds one field. Not a vaccine section.
- Out. It keeps us on diet and symptoms, and the gap stays.
- **After:** In: it joins the reminders brief you already have waiting. About 2 PRs.

### CR-8: Keep a warning up while the pet is still unwell

**Our own app** · [CUL-3349](https://linear.app/projectnyx/issue/CUL-3349)

|  |  |
|---|---|
| Moment | Jordan has logged loose stool every day for two weeks. On day 14 the warning disappears and Home says "No pattern right now". The dog is no better. |
| Who has it | We did not run rivals' warnings, so this is not a claim about them. It is our own promise, tested. |
| What we saw | Cornell's vet school: "If loose stool lasts more than two days, call the vet." ([undated](https://www.vet.cornell.edu/departments-centers-and-institutes/riney-canine-health-center/canine-health-topics/diarrhea))<br>VCA Animal Hospitals: if liquid or semi liquid stools persist for more than two days, consult your vet. ([undated](https://vcahospitals.com/know-your-pet/diarrhea-in-dogs)) |
| What owners say | No review asks for this, because an owner cannot see a warning that is missing. It breaks the one promise the app is built on. |
| What we have | Vomiting already has it: you ruled that a vomiting warning never softens because the week moved on. Loose stool, itching, skin and half eaten meals do not. Low energy is never read at all. Shown by: supabase/functions/generate-signal/detection.ts, CUL-1272, CUL-3349. |
| Smallest version | Once a warning has shown, hold it at the same strength until the pet has had a clear stretch of logged days without the sign. |
| Later | Read low energy and sneezing. Show the line that says meals need a rating before eating can be watched. |
| Size | 3 PRs. No AI and no new data. |
| Never | say or hint that the pet got better when a warning ends<br>raise a warning from a single log<br>count days with nothing logged as clear days |
| Riskiest guess | A held warning could nag an owner whose vet already knows. |
| Test it first | Replay Nyx's own record and the made up pets in the test set. Count the extra days a card stays up, and how many fall after a visit. |
| Your decisions | How long is a clear stretch? Recommended: seven logged days, the same week the warning already uses. |
| Done when | Given loose stool every day for 24 days, a warning shows every day from the first one on, never softer.<br>Given half eaten meals for 30 days, the warning stays up.<br>Given seven clear logged days, the warning ends and says nothing about getting better. |
| How sure we are | High on the gap: run twice, by two readers, with every switch off and on. Not seen on a phone. The right length of a clear stretch is a vet's call. |

**Kickoff prompt**

```text
Mode: DISCOVERY. Card CR-8: Keep a warning up while the pet is still unwell.
Read first: docs/nyx-chronicity-signal-requirements.md, .claude/skills/clinical-guardrails/SKILL.md, CUL-3349.
The owner's problem: Jordan has logged loose stool every day for two weeks. On day 14 the warning disappears and Home says "No pattern right now". The dog is no better.
What we have: Vomiting already has it: you ruled that a vomiting warning never softens because the week moved on. Loose stool, itching, skin and half eaten meals do not. Low energy is never read at all.
Smallest version: Once a warning has shown, hold it at the same strength until the pet has had a clear stretch of logged days without the sign.
Not decided: How long is a clear stretch? Recommended: seven logged days, the same week the warning already uses.
Never: say or hint that the pet got better when a warning ends; raise a warning from a single log; count days with nothing logged as clear days.
Riskiest guess: A held warning could nag an owner whose vet already knows. Test it first: Replay Nyx's own record and the made up pets in the test set. Count the extra days a card stays up, and how many fall after a visit.
Done when: Given loose stool every day for 24 days, a warning shows every day from the first one on, never softer. Given half eaten meals for 30 days, the warning stays up. Given seven clear logged days, the warning ends and says nothing about getting better.
Deliver: A short spec with the rule, then the build in its own PRs with an adversarial review. Size: 3 PRs. No AI and no new data.
Evidence: docs/culprit-competitive-landscape-2026-12-23.md, card CR-8. Check any rival claim again before relying on it.
```

### CR-1: Ask one good question, when the answer exists

**Adjacent**

|  |  |
|---|---|
| Moment | Day 23 of the trial. The dog steals a piece of chicken and Jordan logs it. Nobody tells them an itch can take two weeks to show, so they watch for a day and relax. |
| Who has it | We found none that keeps a watch open after a slip, or says how long a reaction can take. Two watch a planned new food: PetRoot during a food switch, and PawTrial's paid plan during reintroduction. How we looked: A word search of 368 store listings and our watchlist, ten store searches and four web searches. |
| What we saw | A baby food log checks in one hour after a meal and again the next morning, and keeps a 14 day window open for each new allergen. Version 2.7.2, November 21. ([2026-11-21](https://apps.apple.com/us/app/id1445346223))<br>Abbott's Libre Assist predicts what a meal will do, then checks what really happened three hours later. It needs a sensor on the body. June 3. ([2026-06-03](https://www.abbott.com/en-us/corpnewsroom/diabetes-care/how-does-libre-assist-work)) |
| What owners say | No review asks for this by name, so the need is our inference. What we can measure: of 98 meals logged in the last 30 days, one got an eating rating, and our eating alerts depend on those ratings. |
| What we have | The waiting times (14 days for dogs, 7 for cats) are already in lib/dietTrial.ts and on the vet report. No owner screen shows them. Shown by: lib/dietTrial.ts (CHALLENGE_WINDOW_DAYS). |
| What changes for a pet | The owner answers for a patient who cannot speak. "Nothing I noticed" must never read as "safe". |
| Smallest version | After a slip is logged, one line and a soft band on the trial timeline: "Itch from a food can take up to two weeks to show in dogs. We will keep this open until January 6." |
| Later | One question inside the band. Then the same idea for the fact missing after a vomit: "Did Nyx finish dinner last night?" |
| Size | 1 to 2 PRs. No AI, no new data. |
| Never | Say the trial survived a slip<br>Ask every day, or go over one nudge a day<br>Use the skin numbers for vomiting |
| Riskiest guess | That owners will answer. |
| Test it first | Replay your own record and list the question each day would have asked. Go if you call at least 8 in 10 worth answering. |
| Your decisions | Start with itch only, and leave vomiting until a vet gives us wording? Recommended: yes. |
| Done when | Given a slip on day 23, the timeline shows a band to day 37 for a dog and day 30 for a cat.<br>Given nothing is logged in the band, it closes by saying what was logged, never that all is well. |
| How sure we are | The waiting times come from a published study of 315 dogs and 72 cats. Demand is unproven. |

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
Done when: Given a slip on day 23, the timeline shows a band to day 37 for a dog and day 30 for a cat. Given nothing is logged in the band, it closes by saying what was logged, never that all is well.
Deliver: a short spec and one mock round. Size: 1 to 2 PRs. No AI, no new data.
Evidence: docs/culprit-competitive-landscape-2026-12-23.md, card CR-1. Check any rival claim again before relying on it.
```

### CR-2: Repair the visit summary, then test it on three real visits

**Quick win** · [CUL-1783](https://linear.app/projectnyx/issue/CUL-1783)

|  |  |
|---|---|
| Moment | Home from the vet with a crumpled discharge sheet, and no idea which line matters tonight. |
| Who has it | Built and switched off. As written, every real summary would very likely fail. |
| What we saw | WagWatch scans a pill bottle, a vaccine record or a vet receipt into a draft. Version 2.5.1, December 23. ([2026-12-23](https://apps.apple.com/us/app/id6787262395)) |
| What owners say | 24 of 104 trackers read vet documents, and 14 of the 43 newest. 6 reviews praise an app for explaining what the vet meant. Small, but the feature is already paid for. |
| What we have | The code asks the model for its answer in a way that model rejects, so it returns an error. Found by reading the code against the model's documentation, not by a live call. Shown by: supabase/functions/summarize-visit/model.ts, CUL-3030. |
| What changes for a pet | The app prints only the vet's own words, never a judgement. |
| Smallest version | Fix the one call, then run three to five of your own visits and check each line against the paper. |
| Later | Card CR-4. |
| Size | 1 PR, then your documents. |
| Never | Show a summary that dropped a "call us if" line<br>Put real names in the repo, which is public |
| Riskiest guess | That it reads real paperwork well enough. |
| Test it first | Your own three to five visits. Every "call us if" line must survive. |
| Your decisions | None. |
| Done when | Given a real discharge sheet, the function returns a summary instead of an error.<br>Given a "call us if" line on the page, it appears word for word. |
| How sure we are | High on the fault, unproven on quality. |

**Kickoff prompt**

```text
Mode: BUILD. Card CR-2: Repair the visit summary, then test it on three real visits.
Read first: supabase/functions/summarize-visit/model.ts, docs/nyx-visit-summary-requirements.md, CUL-1783, CUL-3030.
The owner's problem: Home from the vet with a crumpled discharge sheet, and no idea which line matters tonight.
What we have: The code asks the model for its answer in a way that model rejects, so it returns an error. Found by reading the code against the model's documentation, not by a live call.
Smallest version: Fix the one call, then run three to five of your own visits and check each line against the paper.
Never: Show a summary that dropped a "call us if" line; Put real names in the repo, which is public.
Riskiest guess: That it reads real paperwork well enough. Test it first: Your own three to five visits. Every "call us if" line must survive.
Done when: Given a real discharge sheet, the function returns a summary instead of an error. Given a "call us if" line on the page, it appears word for word.
Deliver: the fix, then a dated accuracy note. Size: 1 PR, then your documents.
Evidence: docs/culprit-competitive-landscape-2026-12-23.md, card CR-2. Check any rival claim again before relying on it.
```

### CR-3: Send the family the list of foods the pet can eat

**Quick win** · [CUL-1293](https://linear.app/projectnyx/issue/CUL-1293)

|  |  |
|---|---|
| Moment | Grandma is about to give Mochi a biscuit. The answer is in Jordan's phone, in another room. |
| Who has it | Handing off to a sitter is moving: Tend & Mend shipped it on December 21. |
| What we saw | A baby food log tells parents to "give relatives a do-not-feed sheet before the big day". ([2026-11-21](https://apps.apple.com/us/app/id1445346223)) |
| What owners say | 23 reviews praise apps that let a sitter or walker see what to do. |
| What we have | The trial screen already holds the list. The idea is filed and nothing blocks it any more. Shown by: lib/trialFoodsScreen.ts, CUL-1293. |
| What changes for a pet | Food names only. No symptoms, no health details. |
| Smallest version | A share button on the trial's food list that sends plain text. |
| Later | Real household sharing, once ruled. |
| Size | 1 PR. |
| Never | Create a public link<br>Call a food "safe"<br>Include anything about symptoms |
| Riskiest guess | That the list is still right when someone reads it. |
| Test it first | Send your own to one person who feeds your pets and see what they ask. |
| Your decisions | Date the list and say it can change? Recommended: yes. |
| Done when | Given a trial with foods listed, sharing sends the names and today's date as text.<br>Given no trial, there is nothing to share and no button. |
| How sure we are | High. It is small and easy to undo. |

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
Done when: Given a trial with foods listed, sharing sends the names and today's date as text. Given no trial, there is nothing to share and no button.
Deliver: code and a draft PR. Size: 1 PR.
Evidence: docs/culprit-competitive-landscape-2026-12-23.md, card CR-3. Check any rival claim again before relying on it.
```

### CR-4: Keep the vet's "call us if" line awake

**Adjacent**

|  |  |
|---|---|
| Moment | The vet said to call if she vomits more than twice in a day. Three weeks later, at 2am, nobody remembers the number. |
| Who has it | Three small breathing apps hold a vet's limit for breathing. We found none for vomiting, itch or a trial. How we looked: A word search of 368 store listings and our watchlist, then store and web searches. |
| What we saw | Asthma action plans: a clinician sets the threshold on a calm day. England's health guidance lets the NHS use seven digital versions while evidence is gathered. May 5. ([2026-05-05](https://www.nice.org.uk/guidance/htg778/chapter/1-Recommendations))<br>PawBeat: "Your vet's plan, not ours", instructions kept word for word. ([2026-12-22](https://apps.apple.com/us/app/id6782558499)) |
| What owners say | No review asks for it directly. 4 say the clinic forgets what was agreed. |
| What we have | The visit summary already pulls out every "when to call" line, word for word. It stops there. Shown by: docs/nyx-visit-summary-requirements.md. |
| What changes for a pet | The app counts only what the owner logs, so it can miss an episode nobody wrote down. |
| Smallest version | The owner confirms one line. When the log crosses it, the vet's sentence comes back with the clinic's number. |
| Later | More than one line. Lines that cannot be counted stay as words. |
| Size | 3 PRs, after CR-2. |
| Never | Say anything while under the line, because silence must not read as fine<br>Let a looser vet line hold back our own safety alert |
| Riskiest guess | That we read the vet's number correctly. |
| Test it first | Pull the "call us if" lines from your own documents and count how many could be checked by a log. |
| Your decisions | Which lines can be watched: counts only? Recommended: yes.<br>Does it wait for the summary to pass its test? Recommended: yes. |
| Done when | Given a confirmed line of two a day, the third vomit shows the vet's sentence.<br>Given two, the app says nothing about the line. |
| How sure we are | The idea is proven in asthma. Nothing shows it for pets. |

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
Done when: Given a confirmed line of two a day, the third vomit shows the vet's sentence. Given two, the app says nothing about the line.
Deliver: a spec, after CR-2 passes. Size: 3 PRs, after CR-2.
Evidence: docs/culprit-competitive-landscape-2026-12-23.md, card CR-4. Check any rival claim again before relying on it.
```

### CR-5: Turn messy notes into draft entries

**AI** · [CUL-2162](https://linear.app/projectnyx/issue/CUL-2162)

|  |  |
|---|---|
| Moment | 9pm, catching up: "Half her breakfast, threw up around 2, pill at 6." Or three weeks of notes on the fridge. |
| Who has it | Pawsitive turns one sentence into several logs. It has 3 ratings. |
| What we saw | Huckleberry, a baby tracker, logs several activities from one sentence. Updated August 2025. ([2025-08-14](https://huckleberrycare.com/blog/huckleberry-ai-chat))<br>Google Health takes a meal as a photo or a chat. October 12. ([2026-10-12](https://blog.google/products-and-platforms/products/google-health/fitbit-google-health-updates/)) |
| What owners say | Of 44 owners who said what they used before, 16 said paper and 7 a spreadsheet. Almost none ask for voice, so start with typing and pasting. |
| What we have | Label reading only. A discovery on this has been in review since October, and our event spec lists it as something we do not do. Shown by: CUL-2162, docs/nyx-siri-logging-requirements.md. |
| What changes for a pet | A skipped day in the notes is unknown, never a good day. |
| Smallest version | Paste or type a note, get draft entries, tap the ones that are right. |
| Later | A photo of a handwritten page. Then the notes a new owner arrives with, so day one starts with a history. |
| Size | About 5 PRs. |
| Never | Save anything without a tap<br>Drop a symptom it could not place: show it back<br>Soften "ate half" |
| Riskiest guess | That checking a draft is quicker than tapping it in. |
| Test it first | 100 made up notes plus your own, run offline. No lost symptom, no invented entry. Costs well under a dollar. |
| Your decisions | Reopen the rule that says we do not parse text? Recommended: yes, for drafts the owner confirms. |
| Done when | Given "threw up around 2", a vomit draft appears at 2pm marked approximate.<br>Given a phrase it cannot place, the phrase is shown back unchanged. |
| How sure we are | The pattern is proven for babies. The demand from pet owners looks small. |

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
Done when: Given "threw up around 2", a vomit draft appears at 2pm marked approximate. Given a phrase it cannot place, the phrase is shown back unchanged.
Deliver: the offline test first, then a spec. Size: About 5 PRs.
Evidence: docs/culprit-competitive-landscape-2026-12-23.md, card CR-5. Check any rival claim again before relying on it.
```

### CR-6: Interview the owner before the visit

**AI**

|  |  |
|---|---|
| Moment | Three days before the appointment. The record says she vomited nine times. It does not say whether she is drinking more, and the vet will ask. |
| Who has it | Digitail's paid clinic intake shapes its questions by the pet's history at that clinic. We found none that starts from the owner's own log and asks only what it leaves out. How we looked: Two web searches and a store search, plus Digitail's own help pages. |
| What we saw | Google researchers, October: 73.8% of people guided through visit prep felt ready, against 57.0% with a plain chatbot. That is among the 460 conversations with a survey answer, and it is not yet peer reviewed. ([2026-10-30](https://arxiv.org/abs/2610.41437)) |
| What owners say | 54 of 2,034 reviews praise taking the record to the vet. |
| What we have | The Get ready screen lists what to bring up. It does not ask anything. Shown by: lib/getReady.ts. |
| What changes for a pet | It gathers and never advises. In one hospital, a chatbot before the visit shifted prescriptions and lowered satisfaction. |
| Smallest version | Five plain questions chosen by code from holes in the record. The owner's words print unchanged. No AI in this version. |
| Later | AI orders the questions and sorts the answers. |
| Size | 2 PRs for the first version. |
| Never | Suggest a test, a drug or a cause<br>Rewrite what the owner said |
| Riskiest guess | That the vet finds it useful. |
| Test it first | Do it by hand for your next real visit. Show the vet both reports, unlabelled, and ask which they want. |
| Your decisions | Is five questions the ceiling? Recommended: yes. |
| Done when | Given a visit in three days and no drinking answer on record, that question is asked.<br>Given the owner skips it, the report says it was not answered. |
| How sure we are | The best evidence of any AI idea here, though it comes from the tool's own makers and from people, not pets. |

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
Done when: Given a visit in three days and no drinking answer on record, that question is asked. Given the owner skips it, the report says it was not answered.
Deliver: five questions for one real visit, then a spec. Size: 2 PRs for the first version.
Evidence: docs/culprit-competitive-landscape-2026-12-23.md, card CR-6. Check any rival claim again before relying on it.
```

### CR-7: Tell people they can correct the AI

**Quick win**

|  |  |
|---|---|
| Moment | The litter box blames the wrong cat, and there is no way to fix it. |
| Who has it | A steady complaint about devices that log by themselves. |
| What we saw | Reviews of Petivity and Whisker, 2022 to 2026. ([undated](https://apps.apple.com/us/app/id1500596230)) |
| What owners say | 27 reviews say a device got the event wrong. 20 say an entry could not be corrected. |
| What we have | Owners can already correct what the vomit and stool reads say. We have never mentioned it on the store page. Shown by: components/event/VomitFieldsEditor.tsx, docs/store-listing-copy.md. |
| What changes for a pet | Nothing. |
| Smallest version | One line in the store listing and on the site: "If the AI gets it wrong, you can fix it." |
| Size | One line of copy. No code. |
| Never | Claim accuracy we have not measured |
| Riskiest guess | That it reassures more than it worries. |
| Test it first | Include it in the next store page panel. |
| Your decisions | None. |
| Done when | Given the store listing, the line appears and matches what the app does.<br>Given a vomit or stool read in the app, the owner can change what it saw. |
| How sure we are | High. |

**Kickoff prompt**

```text
Mode: BUILD. Card CR-7: Tell people they can correct the AI.
Read first: docs/store-listing-copy.md, docs/owner-voice.md, components/event/VomitFieldsEditor.tsx.
The owner's problem: The litter box blames the wrong cat, and there is no way to fix it.
What we have: Owners can already correct what the vomit and stool reads say. We have never mentioned it on the store page.
Smallest version: One line in the store listing and on the site: "If the AI gets it wrong, you can fix it."
Never: Claim accuracy we have not measured.
Riskiest guess: That it reassures more than it worries. Test it first: Include it in the next store page panel.
Done when: Given the store listing, the line appears and matches what the app does. Given a vomit or stool read in the app, the owner can change what it saw.
Deliver: the line, in the listing copy. Size: One line of copy. No code.
Evidence: docs/culprit-competitive-landscape-2026-12-23.md, card CR-7. Check any rival claim again before relying on it.
```

---

## Our own app, checked against what we say

**Home goes quiet while the pet is still unwell.** The same treatment we give rivals. A researcher ran our app against our own claims and tried to catch us out. The findings that touch a warning were then run a second time. Nothing here was tried on a phone.

| Verdict | What | Proof | Where | Next |
|---|---|---|---|---|
| It is broken | A dog with loose stool every day gets a warning, then Home goes quiet for over a week while nothing has improved. | Ran the real Home logic day by day for a new owner. Days 9 to 13: a warning. Days 14 to 21: "No pattern right now. That isn't an all-clear." From day 22: a softer warning. Itching and skin trouble do the same. Switching on every unreleased rule changes nothing. | `supabase/functions/generate-signal/detection.ts:5488` | Card CR-8. [CUL-3349](https://linear.app/projectnyx/issue/CUL-3349) |
| It is broken | A pet that leaves half of every meal is flagged for about two weeks, then Home goes quiet. | Ten days of finished meals, then half of every meal. A cat is told to call the vet on days 11 to 23, then nothing on days 24 to 40. Poor eating becomes the pet's normal, so the check stops seeing it. | `supabase/functions/generate-signal/detection.ts:4909` | Card CR-8. [CUL-3349](https://linear.app/projectnyx/issue/CUL-3349) |
| It is broken | Ten vomits in one day gets "worth booking a vet visit soon", not a call. ⚠ §V.5 | Ran 4, 6 and 10 vomits inside nine hours for a cat and a dog. Home gave the same soft line each time. Our own stronger check answers "call now" for all of them. It is built, and on for one account. | `supabase/functions/generate-signal/phrasing.ts:269` | Rule the switch. [CUL-3350](https://linear.app/projectnyx/issue/CUL-3350) |
| We say it and it is not true | We say the repeat vomiting check works with no photo. Without one, it waits until the owner opens that entry. | Read the save path and ran its tests: a log with no photo starts no check. Three vomits in six hours left Home saying "No pattern right now". Not tried on a phone. The same switch fixes it. | `lib/simpleEvent.ts:145` | Rule the switch. [CUL-3350](https://linear.app/projectnyx/issue/CUL-3350) |
| It is broken | Low energy logged every day for a month is never mentioned on Home. | Ran 32 days in a row for a dog and a cat: no card on any day. Home never reads low energy or sneezing, though both are in the log. The vet report does count low energy. | `supabase/functions/generate-signal/detection.ts:181` | Part of card CR-8. [CUL-3349](https://linear.app/projectnyx/issue/CUL-3349) |
| It is broken | An owner who logs meals in two taps can never get an eating warning, and nothing tells them. | The two tap log saves no rating, and the check needs ratings. The app writes a line that explains this. No screen shows it. | `hooks/useSignal.ts:29` | Show the line that is already written. [CUL-3349](https://linear.app/projectnyx/issue/CUL-3349) |
| It is broken | A warning in the Americas can say "on 8 of the last 7 days". | Ran loose stool logged at 8am and 9pm in Los Angeles. Days are counted in UTC, not the owner's time zone. It makes the warning louder, never quieter, ⚠ §V.6 but it costs trust. | `supabase/functions/generate-signal/detection.ts:5326` | Count the owner's own days, in the same fix as the report. [CUL-336](https://linear.app/projectnyx/issue/CUL-336) |
| We say it and it is not true | The first sample a new owner sees says "Vomiting is down 60%". The app can never say that. | Put the sentence through our own wording check: refused, because percentages are banned on these cards. | `components/onboarding/ValuePreview.tsx:95` | Swap in a sentence the app does write. [CUL-1686](https://linear.app/projectnyx/issue/CUL-1686) |
| We say it and it is not true | The store page says each pet keeps its own foods. The Foods tab shows one shared list. | Ran the food list for a home with a cat and a dog. Both foods show whichever pet is picked. The quick log is right. | `docs/store-listing-copy.md:76` | Say "its own recent foods". [CUL-560](https://linear.app/projectnyx/issue/CUL-560) |
| It is true and we never say it | A cat that stops eating gets a "call your vet today" about 24 hours after her last good meal. | Ran a cat that ate well and then refused, one that only picked at food, and one with a two week gap in the log. The warning came at 24 to 26 hours. | `supabase/functions/generate-signal/detection.ts:4724` | Keep it off the store page until the half eaten meals gap is closed. |
| It is true and we never say it | The vet report says how complete the log is and what it could not rule out. | Ran reports on messy records. One printed "Meals logged on 21 of 35 days" and "not enough to stand on its own". | `supabase/functions/generate-report/render.ts:13286` | Add one line to the store page. Part of card CR-7. |
| It holds | Diet trial slips are caught and dated, even on a patchy log. | Ran a 35 day rabbit trial with a two week gap and two chicken treats. The report named both treats on the right days and refused to call the empty weeks clean. | `supabase/functions/generate-report/render.ts:3673` | Nothing to fix. |
| It holds | Daily vomiting never goes quiet, and silence is never read as getting better. | Vomiting every day kept a card up on every day tested, and reached "worth a call to your vet today" on day 3. All 172 account deletion tests pass. | `supabase/functions/generate-signal/detection.ts:5935` | Nothing to fix. |

## Table stakes, counted

Culprit has 11 of the 14 most common features in full. ⚠ §V.3 The trackers are our watchlist, which leans toward small new apps, and a listing that says nothing counts as no, so these are floors.

| Feature | All 104 | 18 most rated | 43 newest | 20 closest | Culprit |
|---|---|---|---|---|---|
| Trends and charts | 77 (74%) | 15 | 29 | 18 | Have it |
| Medicine log | 73 (70%) | 13 | 32 | 18 | Have it ⚠ §V.3 |
| Symptom log | 72 (69%) | 13 | 27 | 20 | Have it |
| More than one pet | 69 (66%) | 10 | 28 | 16 | Have it |
| Report or summary for the vet | 69 (66%) | 11 | 27 | 17 | Have it |
| Any reminder | 68 (65%) | 12 | 29 | 15 | Have it |
| Weight | 64 (62%) | 12 | 29 | 12 | Have it |
| Medicine and care reminders | 58 (56%) | 12 | 23 | 12 | Vet visits only |
| Meal log | 56 (54%) | 10 | 25 | 18 | Have it |
| Any AI | 50 (48%) | 9 | 18 | 4 | Have it |
| Vaccine records | 50 (48%) | 11 | 20 | 7 | A file, no dates |
| Shared with family or sitter | 48 (46%) | 11 | 20 | 13 | Missing |
| Vet appointments | 47 (45%) | 9 | 21 | 7 | Have it |
| Stool log | 45 (43%) | 8 | 19 | 16 | Have it |

Less common overall, but high among the newest or the most rated:

| Feature | All 104 | 18 most rated | 43 newest | 20 closest | Culprit |
|---|---|---|---|---|---|
| Photos on entries | 40 (38%) | 6 | 18 | 9 | Have it |
| PDF export | 39 (38%) | 5 | 18 | 12 | Have it |
| Works offline or with no account | 34 (33%) | 0 | 24 | 5 | Works offline ⚠ §V.4 |
| Core tracking free | 30 (29%) | 4 | 18 | 8 | Have it |
| Reads vet documents | 24 (23%) | 5 | 14 | 2 | Built, off |
| Data export | 21 (20%) | 2 | 15 | 5 | Planned |

### Where we fall short

| Feature | What owners say | Where we are | Next |
|---|---|---|---|
| Medicine and care reminders | Reminders are praised in 135 of 2,034 reviews. 29 complain of reminders that misfire. | Waiting on your ruling since October 13. The scheduler already exists: vet visit reminders use it. ⚠ §V.8 | Rule the reminders brief. [CUL-1902](https://linear.app/projectnyx/issue/CUL-1902) |
| Vaccine records | Having records to hand is the most praised need: 164 of 2,034 reviews, visits and documents included. | The app can hold the certificate but not the date. No earlier pass named this gap and no issue exists. | Your third call, above. |
| Shared with family or sitter | Praised in 88 reviews. 22 complain that a second person cannot get in. | Two specs written. Ten rulings waiting. ⚠ §V.7 | Rule the round. [CUL-1935](https://linear.app/projectnyx/issue/CUL-1935) |
| Data export | 33 reviews lost their data. 13 could not get the record out. | Every ruling made on December 11. None of its 15 PRs has started. | Start it. The first two PRs need nothing from you. |
| Reads vet documents | 6 reviews praise an app for explaining what the vet meant. | Built and switched off, with a fault in the one call that matters. | Card CR-2. |

## AI: what we use

**Eight AI features written, two used in the last 30 days.** ⚠ §V.1 We underuse AI, but the gap is what we have switched on and where we point it. Almost all of it describes the record. Almost none helps an owner make one: of 98 meals logged in the last 30 days, one got an eating rating. Counts are from our own database on December 23, with one active household, so zero means untested, not unwanted.

| Feature | Last 30 days | In all | Where it stands |
|---|---|---|---|
| Wording on Signal cards | 159 | 1,138 | Live ⚠ §V.1 |
| Vomit photo read | 6 | 138 | Live ⚠ §V.2 |
| Ask | 0 | 50 | Two accounts. Last message October 11 |
| Food label read | 0 | 13 | Live. Last used November 7 |
| Medicine label read | 0 | 1 | Live. Last used November 22 |
| Stool photo read | 0 | 0 | Live. Never used |
| Visit summary | 0 | 0 | Built, switched off |
| AI opening on the vet report | 0 | 0 | Built, never run |

### AI we keep saying no to

- **A chatbot that says "it is fine".** In a trial of 1,298 people, those using AI to judge symptoms did no better than those without it.
- **One health score.** It can look fine while a cat stops eating.
- **Pain or mood from one photo.** CatsMe already sells it. One photo must never reassure.
- **A forecast of the next episode.** A quiet guess delays a call to the vet.
- **Streaks.** They break on the pet's worst day and reward not logging it.

## What moved

Of 173 listings compared with 2026-12-10: 55 shipped a new version, 11 rewrote the description, 2 disappeared, 0 appeared, 0 changed the download price.

- **Dec 21.** Tend & Mend rewrote its dog app: hand off to a sitter by link with no app to install, foods and proteins to watch, and warning signs always free. It is the closest listing to ours. [Tend & Mend: Canine](https://apps.apple.com/us/app/id6761289493)
- **Dec 18.** Tails, a dog walking app, rewrote its listing around a health score built from walks and stool. It now names weight, medicine reminders, family sync, Apple Watch and widgets too. Several had shipped earlier, and it still leads with walks. [Tails](https://apps.apple.com/us/app/id6751291846)
- **Dec 14.** Purina switched its AI assistant off: "Turned off access to Petivity Assistant as we work on updates." No reason given. [Petivity](https://apps.apple.com/us/app/id1500596230)
- **Dec 12.** PetRoot cut its price to $5.99 a month and made recall alerts for saved foods free. [PetRoot](https://apps.apple.com/us/app/id6793643416)
- **This month.** Owners are turning on two device apps. The 12 newest Petlibro ratings all give one star, for a slow app that loads an advert first. Furbo's 10 newest average 2.9, and several ask to switch its AI chat off. [Furbo reviews](https://apps.apple.com/us/app/id999707163)
- **Nov 14 to Dec 18.** VitusVet became VetHero. All ten US reviews since give one or two stars, and eight say records or pet details are gone. The company has said nothing we could find. It is the best argument yet for shipping data export. [VitusVet](https://apps.apple.com/us/app/id955252538)
- **Since June.** PawBeat, a rival we had missed. Built for heart and breathing disease, with three ratings, but it keeps the vet's instructions word for word, saves night sounds for the owner to sort, and charts joint scores against injections. [PawBeat](https://apps.apple.com/us/app/id6782558499)

## Next in line

- **Days since the shot.** Lines up itch by injection cycle, so fading relief is not blamed on food. [Source](https://apps.apple.com/us/app/id6499510249) Shotsy, 36,290 ratings, does it for people. PawBeat already does it for joint injections. We found none for itch.
- **Did it stay down?.** One question after an anti nausea tablet. [Source](https://apps.apple.com/us/app/id6764532400) Postdrome shows whether a migraine medicine seems to work. Asking is our idea.
- **Same spot, same angle.** A weekly skin photo lined up over last week's. [Source](https://apps.apple.com/us/app/id6755881207) Skin Tracker, released in April.
- **The overnight listener.** A phone by the bed catches the 4am retching nobody saw. The bold bet: it needs a sound test first. [Source](https://apps.apple.com/us/app/id6782558499) PawBeat keeps any sound that stands out and the owner says which were coughs. Petcube and Furbo cameras already alert on vomiting.

## How sure we are

A skeptic attacked 18 claims: 9 held, 9 had to be narrowed and none broke. What was narrowed appears here in its corrected words.

- **The skeptic read a sample.** It attacks the claims a decision would lean on. Lines it did not attack rest on one reader. "We found none" means we searched, not that none exists.
- **Our own app was run, not used.** The findings that touch a warning were run twice, by two readers, on the real code. Nothing was tried on a phone.
- **No one used a rival.** Everything about rivals is from listings, reviews and release notes. Listings overstate.
- **Reviews are not votes.** 2,034 reviews from rivals' owners. They show what people say, not how many want it.
- **The 20 closest rivals are our pick.** Trackers that link food to symptoms or run a trial, then the most rated that log meals, stool and symptoms. Name any you would swap.

| Claim attacked | Verdict | Why |
|---|---|---|
| No pet app keeps a watch open after a diet slip or a new food, or says how long a reaction can take. | narrowed | PetRoot checks in on stool and appetite during a planned food switch, and PawTrial's paid plan records each reintroduction. The slip half stood up. |
| No pet app checks the log against the vet's own "call us if" limit for vomiting, itch or a trial. Two breathing apps do it for breathing. | narrowed | Three breathing apps do, not two: Pet Resting Respiratory Rate launched on November 30. None found for vomiting, itch or a trial. |
| No pet app or clinic tool asks the owner only what their record leaves out before a visit. | narrowed | Digitail's paid clinic intake shapes its questions by the pet's history at that clinic. Nothing found starts from the owner's own home log. |
| No pet app lines up itch by days since an injection. Zoetis gives owners a paper chart. | narrowed | True for itch. PawBeat already does it for joints ("Day 24 of this cycle"), and Zoetis also has an app that logs itch. |
| No pet app listens overnight for vomiting. PawBeat does it for coughs. | narrowed | None found by sound. Petcube and Furbo cameras already alert on vomiting. PawBeat keeps any sound that stands out and the owner says which were coughs. |
| Log: Baby Solid Food & Allergy asks one hour after a new food and the next morning, with a 14 day window. | narrowed | The check ins follow any meal. The 14 day window is for allergens only. |
| Libre Assist predicts what a meal will do, then checks what really happened three hours later. | holds | Abbott's own page says so. It needs the person to be wearing a sensor. |
| Postdrome asks whether the migraine medicine worked. | narrowed | It tells the user whether it seems to be working. No sign that it asks. |
| England's health guidance lets the NHS use seven digital asthma plans while evidence is gathered. | holds | The guidance names all seven, for three years. |
| Pawsitive turns one sentence into several log entries, and has 3 ratings. | holds | Its listing says so, with a quick check before anything is saved. |
| Huckleberry logs several baby activities from one sentence. | holds | Its page shows a working example. |
| In a study of 866 conversations, 73.8% of those guided through visit prep felt ready, against 57.0% with a plain chatbot. | narrowed | The figures are right but come from the 460 conversations with a survey answer. The tool's makers ran the study and it is not yet peer reviewed. |
| WagWatch scans a pill bottle, a vaccine record or a vet receipt into a draft. | holds | Its listing says so. One a month is free. |
| In a trial of 1,298 people, those using AI to judge symptoms did no better than those without it. | holds | The paper says so. They judged written cases, not their own symptoms. |
| VitusVet became VetHero, and all ten US reviews since give one or two stars. | holds | All ten were pulled. Eight say records or pet details are gone. |
| Purina switched off Petivity's AI assistant and gave no reason. | holds | The release note says so. The listing still advertises it. |
| Tend & Mend hands off to a sitter by link, with no app or account. | holds | The release note and the listing both say so. |
| Tails rewrote its listing from a walk tracker into a health tracker in December. | narrowed | The rewrite is real, but stool logging was there before, Apple Watch and weight shipped in November, and it still leads with walks. |

## Evidence

- [Adjacent products scan](research/2026-12-adjacent-products-scan.md)
- [AI features scan](research/2026-12-ai-features-scan.md)
- [How others run competitive research](research/2026-12-competitive-practice.md)
- [The pilot this run grew from](culprit-competitive-pilot-2026-12.md)

## How the counting works

Definitions, by feature: `reminders_care` reminds the owner about medication, vaccines, preventives, refills or appointments; `reminders_any` any reminder or notification the owner can set or receive about pet care (includes feeding, walks); `medication` log or schedule medication; `vaccines` store vaccine records; `weight` record weight; `meal_log` record meals, food or feedings as entries; `symptom_log` record symptoms, incidents or health observations (including vomiting, itching); `stool_log` record stool, poop or potty events; `sharing` more than one person can use or see the same pet's record (family, sitter, partner); `multi_pet` more than one pet; `vet_share` a report, summary, PDF or link the owner can give a vet; `pdf` PDF export; `data_export` CSV, JSON, spreadsheet or full data export (not only a PDF report); `photo_attach` attach photos to entries, records or a journal; `video_attach` attach video to entries or records; `ai_any` any AI feature; `ai_chat` owner can chat with or ask an AI; `ai_photo` AI reads a photo of the pet, its waste, skin, or food label; `doc_reader` reads or imports a vet document, record, invoice or lab result into data (not mere storage); `doc_store` stores documents or records as files; `voice` log by voice or dictation; `siri` Siri, Shortcuts or App Intents; `widget` home or lock screen widget; `watch` Apple Watch; `live_activity` Live Activity or Dynamic Island; `trends` charts, trends or patterns over time; `food_link` relates food or ingredients to symptoms or reactions; `diet_trial` a structured elimination or food trial; `food_scan` scans a food label or barcode; `toxic` toxic food, plant or safe-food lookup; `appointments` records or schedules vet appointments; `qol` mood, energy, wellness or quality-of-life score the owner records or sees; `expenses` tracks pet spending; `on_device` says data stays on device, works offline, or needs no account; `free_core` says core tracking is free with no subscription; `dark_mode` dark mode.

## §V · Corrected 2026-12-24

Added by hand after the next run ([CUL-3363](https://linear.app/projectnyx/issue/CUL-3363)) checked our own numbers again. Nothing above was reworded: each line below is marked ⚠ where it stands. Do not print this file from its data again, because that drops this section.

1. **Wording on Signal cards, 159 and 1,138.** These count rebuilds of Home, not AI sentences. We ran all 14 kinds of card. 13 are never sent to the AI, and for the one that is, the reply is thrown away every time. A few cards from before December 11 may have carried one. So of the two AI features "used in the last 30 days", only the photo read is certain, and since December 11 it is the only one.
2. **Vomit photo read, 6 and 138.** These count entries. 1 and 122 of them had a photo to read.
3. **Medicine log, "Have it".** Only for daily medicines. The form offers one to four times a day, or as needed, and a monthly tablet given on time reads "3% given" on day 30. We have 10 of the 14 most common features in full, not 11.
4. **Works offline.** Only while the app is still open. Opened fresh with no signal, it never reaches a place to log.
5. **The stronger vomit check.** The run was ten vomits in nine hours, and ten spread over a whole day are not "call now". The same switch also turns on a quieter rule for stool photos, which an October 2 ruling keeps off until one more check is built. So it waits for that check ([CUL-3369](https://linear.app/projectnyx/issue/CUL-3369)) and for the count of calls ([CUL-1439](https://linear.app/projectnyx/issue/CUL-1439)). That makes it 3 PRs, not 1.
6. **"On 8 of the last 7 days".** "Louder, never quieter" was wrong in one narrow case, and "UTC, not the owner's time zone" was only part of the cause. We ran loose stool on four separate days in Los Angeles, and Home dropped from "worth booking a vet visit soon" to "worth a word with your vet" 20 hours early. Itching, scratching and skin trouble do the same. Vomiting does not. And every time zone can print "8 of the last 7 days", because the app's week is 168 hours and touches eight dates, so counting on the owner's clock alone would not cure it. It is filed as a live fault ([CUL-336](https://linear.app/projectnyx/issue/CUL-336)).
7. **Shared with family or sitter, "Ten rulings waiting".** Nine. The tenth was the price, ruled on November 29: all sharing is free for good. The December 24 brief said ten as well, until December 25.
8. **Medicine and care reminders, "The scheduler already exists".** Vet visit reminders have a scheduler of their own, and it carries nothing else. Medicine reminders would copy its pattern, not run on it, so they are a build of about 3 PRs. The December 24 brief made the same mistake until December 25.
