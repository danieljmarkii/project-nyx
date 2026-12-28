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
| It is the only look in the body, on its one line, and nothing else in the body names one | One a change. A second look at a second fix is the loop the two pass limit was written to stop |
| The failed agent's passes are used up | With a full pass left, that pass reads more than a look does |
| The fix starts at the commit the failed pass read, and the branch itself changed a file that is no test and no session record | Otherwise part of the fix went unread, or there was none |
| Only tests moved after it | The same rule a passing review lives by |
| Nothing is left on the harm list, finds from earlier reviews included | The ruling's own words |

It opens nothing else. The workflow's own files, migrations, guards and the plan's file list hold as they did.

## The 34 fixes, replayed

Each of the 34 from the December review went through the built rule with its own commits, body and plan, and the verdict its fresh reader gave it then.

| What the fresh reader said in December | Fixes | Under the rule |
|---|---|---|
| The fix is wrong | 9 | All 9 come to the PM. Two of them, #1718 and #1803, are held by the look alone |
| Something else true turned up | 5 | All 5 come to the PM |
| The fix holds | 20 | The look answers the failed review on 17. 6 would merge themselves |

The three good fixes it does not answer: #1789 had a full pass left, and #1817 and #1839 changed no code after the failed review, so there was nothing to read. The other 11 it answers wait for older reasons: a plan with no reviews or files named the way today's gate reads them, a guard, or a gate file. The 6 count the other named reviews as having read the final commit, which the skill now asks for. On the PR bodies exactly as they were written, 2 would.

## What the review caught

Both full passes failed, and then so did the look on their fix. Every find could have let a change merge itself in silence.

- **Pass 1:** a failed look was ignored on changes that need no review; one told in another form was skipped; a "fix" of only a test, a session record or a merge of `main` counted; and harm an earlier review had left open was never counted.
- **Pass 2:** moving code to a new file took it off the list that stops a rollback; a push after a passed look went unread on open paths; a failed look under a heading was skipped.
- **The look:** a failed look under a bold line or a list item was still skipped. Two rounds had listed the forms it could hide in and each list missed some. So no form is listed now: any line that names a second look, other than the one exact line, holds the merge. Over the last 400 PRs, 5 would have had to reword a sentence.

Nobody has read that last correction. Under the rule itself, a second fix gets no second look, so it is the PM's.

### One thing — An early sign and a late one (P4, L1)
Some measures tell you what already went wrong, and some tell you while there is still time. The late one for this rule is a fault that reaches an owner after a look passed it. The early one is how many looks find something. If two weeks of looks find nothing, the reviewer is either not needed or not really reading, and we know it before anyone is hurt.

**Like:** a smoke alarm against a fire report. You want to learn from the first.

**In today's work:** the issue's own line, `What would reverse it: two weeks of looks that catch nothing, or one pass that lets a fault reach an owner.`
The first half is the early sign. The second half is the late one.

**Why it matters to you as PM:** a ruling that names only its late sign can only be reversed after the damage.

**Check:** two weeks from now, 12 looks have run and all 12 passed. No owner has reported a fault. Is the second look working?
