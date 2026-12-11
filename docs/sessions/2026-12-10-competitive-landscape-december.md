# Competitive landscape, December 2026: the pass, the claims check, and a snapshot the next pass can diff

**Date:** 2026-12-10
**One thing:** P1 L1 — The strategy kernel: a brief earns its recommendations only if each one answers the diagnosis · check: pending
**One thing (re-ask):** P2 L1 — Reversibility (from 2026-10-14, asked again on today's D3: once the app is submitted, which is harder to undo, the subtitle or a line of copy inside the app, and why) · check: pending

Shipped via #1727. A DISCOVERY session on [CUL-3105](https://linear.app/projectnyx/issue/CUL-3105): the fourth competitive pass, two months after October's. No app code, no schema, no deploy, no database write.

## What the PM asked for

Review how these passes usually run, suggest changes for this one, and start it. Three format questions went back to the PM (a hands-on phone pass, a living claims register, what goes public while the repository is public). None was answered during the session, so the pass ran on the team's recommendation for each, and each is logged as a team call or carried to the decision round.

## What changed in how the pass ran

1. **Our own claims were executed, not read.** October's "where we win" rows were written from the code. This time an audit ran each "may say" sentence through the real modules, and an isolated adversarial reviewer then attacked each with a counterexample. 15 sentences: 8 held, 6 narrowed, 1 broke.
2. **Every market lane got its own verifier.** Six sweeps and a browser walk each had a second agent re-fetch the load-bearing rows and try to refute them. A completeness critic then read all of it for contradictions between lanes (30, each with a value to print) and for gaps.
3. **The critic closed three gaps nobody had asked for:** owners' own words (1,271 store reviews), pet insurers' apps (11), and the paper and spreadsheet incumbent.
4. **A snapshot replaced hand searching.** `scripts/competitive/` reads Apple's public search interface, writes a dated snapshot of a watchlist (175 listings, 29 terms), and diffs two of them. October ran out of search budget mid-run and lost the script behind its shelf count.

## What it found

The brief is `docs/culprit-competitive-landscape-2026-12.md`; its page is https://claude.ai/artifact/T1KWtCCxJr5KQVmBtFV8nT. In short:

- **We did not ship.** 527 commits since October, and an outside owner can still install nothing. Every "where we win" row is conditional on a listing existing.
- **The wedge shelf barely moved.** Four products market a diet-trial object; none has a rating or a written review. Nobody combines the trial object, protein-level food identity, a stated statistical design and a free report.
- **Three differentiators lost the word "only":** showing which days were logged, free logging with no pet limit, and confirmed document facts feeding a chart.
- **A live safety gap.** A model writes the sentence on three Signal card types behind a word list. Our own validator accepted "she may just be choosy about it, which is common and usually passes on its own" on a card that can sit beside a cat's call-today card. Filed as [CUL-3112](https://linear.app/projectnyx/issue/CUL-3112), `Live harm`.
- **The kept subtitle is already three people apps' subtitle,** word for word.
- **The incumbent is a note.** Owners name an Apple note, post-its and a spreadsheet as what they used before, and the vet is the commonest reason they give for logging.

## The falsification attempts

On our own claims (the adversarial reviewer, re-run by the main session):

- "A photo read never gives an all-clear": tried a model response that escalates itself ("worth a call") while its prose calms ("a typical hairball … usually nothing serious"). The verdict held; the prose reached the card unscreened. Narrowed to a sentence about the verdict only. Noted on [CUL-2211](https://linear.app/projectnyx/issue/CUL-2211).
- "Culprit flags a day of eating little that same day": tried a brand-new cat with one rated meal a day. Silent until about 49 hours. Narrowed to "once Culprit has a few days of ratings". Noted on [CUL-2394](https://linear.app/projectnyx/issue/CUL-2394).
- "Where an AI photo read is quoted, it is labelled": tried a report with a food name and protein read from a label photo. Both printed unlabelled. The sentence broke and was rewritten around symptom photos. Filed as [CUL-3114](https://linear.app/projectnyx/issue/CUL-3114).
- "Every food pattern is tested or labelled 'Not confirmed'": tried a 116-day window with a staple that vomits every third day before a clean trial. Held, with no counterexample found.
- "Never prints 'no off-diet foods logged'": no surface prints it. Ask's validator accepted the sentence, so the claim names three surfaces instead of all of them. Noted on [CUL-1689](https://linear.app/projectnyx/issue/CUL-1689).

On the market: the verifiers refuted or narrowed rows in every lane. The ones that changed the brief: a "trial object on Google Play" that was a diary, a modal price that did not reproduce, and search ranks that moved within hours and differ between the web and the search interface. No rank and no modal price is printed.

One adversarial pass was used of the two the rule allows.

## What broke along the way

- The container restarted mid-run and several agents sat on permission prompts nobody could answer. They were restarted with narrower briefs.
- The facts sheet handed to the first wave was wrong about the licence, the count of deployed functions and the count of flags. The audit of our own state corrected all three from the live system.
- The first keyword harvest died on a refused request. It was rerun, then replaced by the full snapshot.
- The critic found the snapshot tool printed nothing for an app with exactly one review, because the feed sends an object and not a list. The parsing moved into the pure half as `reviewRows`, with three tests, each killed by a mutation before it was kept.
- A placeholder issue number was written into the brief before the decision issue existed. Replaced once the real one was filed.

## Team calls (logged on the issue)

- The brief is committed as October's was, with security specifics left out because the repository is public.
- The evidence is distilled into one committed file, `docs/research/2026-12-competitive-evidence.md`. The nine lane reports, eight verifier reports and the probe scripts are attached to the issue in Linear and not committed.
- Three "only" claims were narrowed, and no search rank or modal price is printed.
- The subtitle finding went onto the issue that already holds that ruling, not into a new one.
- `docs/claims-register.md` is drafted and marked unratified. It binds nothing until the PM rules.

## What waits on the PM

One round, [CUL-3113](https://linear.app/projectnyx/issue/CUL-3113): who writes the sentence on Signal cards (D1), "Blood: None visible" from one photo (D2), the subtitle (D3), and whether the claims register and a monthly snapshot diff become standing (D4). D2 and D3 are drawn side by side on the page. Section 14 of the brief lists 11 corrections to earlier documents; none is written in.

The phone pass is scripted (`docs/research/2026-12-competitive-evidence.md` §6) and waits on [CUL-1777](https://linear.app/projectnyx/issue/CUL-1777). Nothing has been installed in four passes.

## Not done, and why

- **No rival was installed.** Every rival capability in the brief is listing text, a help page, a demo or store art.
- **No scheduled task was created.** A monthly diff is D4's to rule on.
- **The probes assert nothing.** They printed what the real modules returned and a reviewer read it. A fix for anything they found needs an asserting test.
- **Keyword popularity is still unmeasured,** and trademark registers and other countries' stores were not read.
- **Rivals' store screenshots (261 MB) were not kept.**

## Persona sign-off

Product Owner ✓ (one decision round, finds filed by class) · Data Scientist ✓ (counterexamples above) · Dr. Chen ✓ (D1, D2 and the report labelling find) · Trust & Safety ✓ (public repository, no row-level owner data read, no account identifiers in any report) · Engineer ✓ (the snapshot tool: 12 tests, mutation-proven) · Designer N/A (no product surface changed; two options drawn for the decision round) · QA ✓ (acceptance criteria in the PR body).

## Teach

### The strategy kernel (P1, L1)

A strategy has three parts that must fit together. A diagnosis says what is actually going on. A guiding policy says the approach you will take to it. Coherent actions are the specific moves that carry the policy out. A list of good ideas with no diagnosis under it is a wish list, however sensible each idea is.

**Like:** a doctor. "You have a chest infection" is the diagnosis, "clear it and rest the lungs" is the policy, and the prescription and the week off are the actions. A prescription with no diagnosis behind it is guessing.

**In today's work:** `docs/culprit-competitive-landscape-2026-12.md:349`

```
2. **Ship.** Every position in §7 is hypothetical until a listing exists. Put guideline 2.5.19 and the privacy policy text on the submission checklist.
```

The second sentence is the diagnosis, in the brief's own words: nothing we win counts yet, because nobody can install the app. The first word is the policy. The third sentence, and the list around it, are the actions.

**Why it matters to you as PM:** when a brief hands you five recommendations, ask which diagnosis each one answers; one that answers none is there because it is easy, and it competes with the ones that matter.

**Check:** the brief also recommends changing the subtitle before submission. Which sentence of diagnosis does that action answer, and what would have to be true for it to be the wrong action?
