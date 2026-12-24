# Weight gets its own row in the plus menu, and the number starts empty

**Date:** 2026-12-24
**One thing:** T1 L1 — Local-first: the last weight under the field comes from the phone's own copy, so it is there with no signal · check: pending

**Outcome:** shipped via #PRNUM ([CUL-3351](https://linear.app/projectnyx/issue/CUL-3351)).

## What shipped

- *Weight* sits between *More events* and *Stool* in the plus menu. Nothing below it moved. Holding the plus and sliding to it opens the log and never writes.
- The weight screen opens with an empty field. It used to open with the last number typed in, so saving it untouched recorded a weight nobody took.
- One line under the field says where the last number came from: the last weigh in and its day, else the weight typed at setup, else that this is the first. It stays blank until the phone has read the record, when the read fails, and when a weigh in's number hasn't reached this phone yet.
- The example number in the field is gone, so the one number on screen is the pet's own.
- This screen says *lb*. The card after a save still says *lbs*; that is PR-02's.

## What the row costs

The menu has a height budget, and the oldest food leaves first. The spec's table holds when one of the three foods has a name that takes two lines. With three short names, a 375 by 667 phone with two pets keeps all three. Outside the table, at the accessibility text sizes, a food leaves one size sooner, and a few phones that just fitted their doors now scroll them. No plan drops a door or the pet's name.

## Decided here

The line that questions a number far from the last one ships with PR-02, whose brief and criterion own it (team call, logged on the issue).

## What the reviews found

- **On `main` already, and filed:** a weight typed with a decimal comma saves without its decimals, so 8,9 becomes 8. It can hide a loss ([CUL-3370](https://linear.app/projectnyx/issue/CUL-3370)).
- **Fixed here:** the unsynced weigh in, the example number, and three tests that could not fail for the reason they named.
- The rest is one parked comment on the issue.

## Teach

### One thing — The phone reads its own copy first (T1, L1)

Every log is written to a small database on the phone before anything goes over the internet, and screens read from that same copy. The cloud gets it a moment later. So the app can answer "what did she weigh last?" in a basement with no signal.

**Like:** a notebook in your bag that you copy into the office file when you get back. You check the notebook, because it is with you.

**In today's work:** `lib/weight.ts`

`const row = await db.getFirstAsync<...>(LATEST_WEIGHING_QUERY, [petId]);`: "ask the database on this phone for this pet's newest weigh in." Nothing on that line touches the internet.

**Why it matters to you as PM:** a promise like "works offline" is free for anything read from the phone's copy, and costs real work for anything that is not.

**Check:** you log a weight on your phone on a plane, and your partner opens the weight screen on theirs before you land. What does their screen say she weighed last, and why?
