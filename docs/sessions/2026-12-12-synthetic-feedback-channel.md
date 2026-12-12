# Synthetic owners as a standing feedback channel: the evidence since October, protocol v1.1 and `/panel`

**Date:** 2026-12-12
**One thing:** P4 L2 — A leading indicator earns trust only once its predictions are written down and scored against the real thing: the panel ledger · check: pending
**One thing (re-ask):** P4 L2 (2026-12-11, the kill criterion that ships with the feature) · check: pending, asked again in this session's close

A DISCOVERY session on [CUL-3163](https://linear.app/projectnyx/issue/CUL-3163), filed and claimed this session. Outcome: shipped via #1742, held for the PM. No app code, no schema, no deploy, no database write.

## What the PM asked for

Spin up simulated owners who use the app in different ways and learn what the first real owners will say: what they will love and hate, and what they will ask for. First research the best practice, print a quick brief, and turn the idea into a reusable feedback channel, ideally a skill, that can run on one feature or on the whole app.

## What was already here

The request reads as a new idea; the repo had half of it. The October brief (`docs/research/2026-10-synthetic-user-testing.md`), the protocol (`docs/synthetic-testing-protocol.md` v1.0) and two run panels (consent, store page) already exist, with panels 3 and 4 still Todo. That work is a launch gate: fixed targets, run once, misreadings only. The new ask is different on two counts: a standing channel, and what owners *want*. So this session wrote a delta, not a second brief on the same ground.

## What ran

- Four research lanes on what changed since October and on the three new asks (liking, requests, behaviour over time): sixteen sources, thirteen fetched and read, three known from search excerpts, each marked in the brief.
- A re-read of both run panels for what went wrong with the method.
- Four probes of what a subagent already knows before it is told anything, the last on the new `panel-seat` type.
- A probe of the public App Store review feed from this container.
- A full run of `scripts/web-capture`: signal step, web build, capture.
- One dry run of one seat on six real captures, on a stand-in agent.

## What it found

The brief is `docs/research/2026-12-synthetic-feedback-channel.md`.

- **Simulated liking is a coin flip.** Across 78 real preference tasks simulated users matched the real favourite 53% of the time, and richer personas did not help (Kuric 2026). Stated and done come apart even inside a simulation: about 98% of simulated owners called an offer a good deal and about 51% said they would subscribe, in a study with no human comparison (Zhu 2026).
- **Simulated requests keep the obvious and lose the tail.** The best model in one benchmark covered under half of what real people raised; another study saw fifty real labels collapse to a dozen (ConsumerSimBench 2026; NN/g 2026).
- **What helps is real text at both ends.** Seats built on real reviews reached a 0.60 correlation with held-out reviews (Choi 2026); the more of a persona the model writes itself, the more biased the result (Li 2025).
- **Measured here:** a `general-purpose` subagent carries the whole manual and both safety invariants, so it cannot play a first-time owner; an `omitClaudeMd` agent does not. The review feed answers from this container (50 reviews a page, ten pages). The real app builds and photographs here: 68 screens at 390 points, none unsettled, which supersedes the October brief's §2.5 for layout.
- **The dry run** returned nine items from one seat. Four were the staging's fault (a one-dog card on a four-pet account; the wrong screen staged for a task). Two matched what real owners already ask rivals for. One is checkable in code. None is a finding of record.

## What was built

- `docs/research/2026-12-synthetic-feedback-channel.md` (🧊) and its row in `docs/research/README.md`.
- `docs/synthetic-testing-protocol.md` v1.0 → **v1.1, proposed**: Part 2, the standing channel. What it may report (Misread, Stop, Gap, Met; never liking, ratings or shares), trust levels L0 to L3, four modes (`voice`, `<surface>`, `week`, `score`), seats built on real owner words, the round's steps, and a ledger that turns every verified finding into a prediction a real owner can prove right or wrong. Part 1 gains two card rules from panels 1 and 2 and the seat agent rule.
- `.claude/commands/panel.md`: the `/panel` command, a thin router to the protocol.
- `.claude/agents/panel-seat.md`: the naive participant, no manual, Read tool only.
- `CLAUDE.md`: one sentence naming `/panel` beside `/design-critique`.

## Not done, said plainly

- **No panel of record ran.** A round needs pre-registration and the PM's pick of target and spend.
- **`panel-seat` has been probed, not yet used in a round.** The agent type loaded only after the worker restarted. The probe shows no manual, no skill list, no persona and no safety principle; it does see three memory note titles and the repository's name. The one dry run of a seat ran earlier, on an `Explore` stand-in.
- **`docs/owner-voice.md` and `docs/panel-ledger.md` do not exist yet.** The first `/panel voice` run and the first v1.1 round create them.
- Three sources (SSR, Verbalized Sampling, Mixed Subjects) were read as search excerpts only; the Synthetic Data Standard's definitions sit behind a form and were not read.

## Team calls

- **Team call** (Product Owner lens): a new brief and a Part 2 on the existing protocol, never a second protocol file. Option not taken: a standalone `nyx-panel-requirements.md`, which would have split one method across two docs.
- **Team call** (Dir. of Engineering lens): `/panel` is a command plus an agent, with the method in `docs/`, because the instruction budget had under 2 KB of room. Option not taken: a skill holding the method, which would have needed about 10 KB of deletions elsewhere.

## Decisions for the PM

Five briefs, posted on the issue: what the channel may claim (recommended: problems only, never liking); whether `/panel voice` runs first (yes); whether the method is scored once on a rival before it is trusted here (yes); the first simulated round's target (one surface round as a shakedown, the week round left to run once as panel 4); and whether protocol v1.1 merges as written.

## Definition of Done

- Acceptance (the issue's four asks): research brief ✓ · quick brief printed in session ✓ · reusable channel as a command ✓ · decision briefs ✓.
- Anti-pattern scan ✓ (docs and instruction files only). Types and lint: N/A, no TypeScript touched.
- Tests: `npx jest guards` → 101 suites, 2,298 tests pass, the instruction budget guard among them. No new logic: `tests: N/A — docs, a command and an agent definition` (Engineer ✓).
- Secrets: none.
- Personas: Data Scientist ✓ (no shares, no rates, N of M only; the ledger) · Designer ✓ (seats read real pixels; glance pass) · Trust & Safety ✓ (raw owner quotes stay out of the repo, paraphrase only; nothing about the PM sent to a third party) · Dr. Chen ✓ (a clinical or safety finding follows `clinical-guardrails` whatever the count) · Product Owner ✓ (Gaps go to the PM as one list, never filed as features) · QA N/A.
- Adversarial review: N/A, no clinical or statistical logic shipped. The method's own falsification is its ledger.
- Future-self: yes, if `/panel score` is actually run after launch. A channel that is never scored is theatre, and the protocol says to drop a mode whose counts do not earn its cost.
- PM action items: the five briefs, on [CUL-3163](https://linear.app/projectnyx/issue/CUL-3163) under `Waiting on PM`.

## Along the way

- `.claude/commands/handoff.md` told a session to hand the PM deploy steps, against the rule that a session never does. Removed.
- Duplicate sentences trimmed from `handoff.md`, `pm-review.md` and `design-critique.md` to pay the instruction budget for the two new files.
