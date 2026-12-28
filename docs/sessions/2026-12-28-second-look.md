# 2026-12-28 · A second look at a fix (Workflow v3 PR-01)

**Date:** 2026-12-28

**One thing:** P4 L1 — An early sign and a late one: what would tell us the second look works before an owner finds out · check: pending

**Outcome:** shipped via #PRNUM ([CUL-3385](https://linear.app/projectnyx/issue/CUL-3385)). When a change's last allowed review fails, one fresh reviewer reads the fix. A pass with nothing left on the harm list merges on the ordinary gate. A fail, or anything left, comes to the PM with the reviewer's one sentence.

## The rule as built

A look has a line of its own in the PR body, so it can never be mistaken for a third full review:

`Second look: <agent> · PASS|FAIL · fix <from>..<to> · harm left: none|<n>`

A PASS answers one failed review, and only when all of these hold:

| Condition | Why |
|---|---|
| It is the only look in the body | One a change. A second look at a second fix is the loop the two pass limit was written to stop |
| The failed agent's passes are used up | With a full pass left, that pass reads more than a look does |
| The fix starts at the commit the failed pass read, and changes something | Otherwise part of the fix went unread, or there was none |
| Only tests moved after it | The same rule a passing review lives by |
| Nothing is left on the harm list | The ruling's own words |

It opens nothing else. The workflow's own files, migrations, guards and the plan's file list hold as they did.

## The 34 fixes, replayed

Each of the 34 from the December review went through the built rule with its own commits, body and plan, and the verdict its fresh reader gave it then.

REPLAY

## What the review caught

REVIEW

### One thing — An early sign and a late one (P4, L1)
Some measures tell you what already went wrong, and some tell you while there is still time. The late one for this rule is a fault that reaches an owner after a look passed it. The early one is how many looks find something. If two weeks of looks find nothing, the reviewer is either not needed or not really reading, and we know it before anyone is hurt.

**Like:** a smoke alarm against a fire report. You want to learn from the first.

**In today's work:** the issue's own line, `What would reverse it: two weeks of looks that catch nothing, or one pass that lets a fault reach an owner.`
The first half is the early sign. The second half is the late one.

**Why it matters to you as PM:** a ruling that names only its late sign can only be reversed after the damage.

**Check:** two weeks from now, 12 looks have run and all 12 passed. No owner has reported a fault. Is the second look working?
