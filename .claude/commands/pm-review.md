---
description: Dispatch the pm-feature-review subagent — a fresh, un-anchored product walkthrough of a built feature (wedge / nine principles / Pets > $ / voice), reported in the PM QA-note taxonomy. Pairs with the device pass; doesn't replace it.
---

# /pm-review — First-pass product review of a built feature

## Steps

1. **Scope the feature.** From `$ARGUMENTS`, identify the feature and its surfaces. If only a name is given, Glob/Grep for the screens + components + its `docs/nyx-*-requirements.md`. If PR numbers are given, gather their changed files. If the PM attached screenshots/renders, pass those through — the visual matters.

2. **Dispatch the `pm-feature-review` subagent**, handing it: the feature name, the surface files/PRs it should walk, any screenshots, and the relevant requirements doc. Let it run isolated — do **not** pre-explain what each screen "means"; the un-anchored read is the whole point.

3. **Relay its structured output** to the PM (the broken / works-but-confusing / design-gaps / missing / PM-decisions / backlog taxonomy + per-flow verdict). Don't re-litigate its findings; surface them.

4. **Offer to act on the tail:**
   - File the **📋 backlog candidates** into **Linear** (team Culprit, via `linear.sh issue create`) — per the Backlog Protocol, capture immediately, don't batch.
   - Add the **❓ PM decisions** to `docs/open-questions.md`.
   - Tee up the **🐞 broken** items for a fixes branch (or hand to `/code-review` for correctness depth).

## Rules

- Its output pairs with the human device pass, never replaces it. Surface any flow it marked INSUFFICIENT (needs a screenshot / device check).
- Product **scope** decisions (new features the review surfaces) are the PM's call — route them to Open Questions, never silently expand scope (same discipline as the backlog-groomer).

$ARGUMENTS
