# 2026-12-28 · An answer typed in dispatch counts for the session that asked (Workflow v3 PR-04)

**Date:** 2026-12-28

**One thing:** D3 L1 — Reading a test: a refusal is only proven by its reason · check: pending

**Outcome:** shipped via #1872 ([CUL-3228](https://linear.app/projectnyx/issue/CUL-3228)). A session that needs a plan go or a ruling prints its question as a block with a four digit number. Dispatch shows the block, the PM types `answer 4812 go` in dispatch, and the session reads that message itself. The rules and the blind spots are at the top of `scripts/dispatch/answer.ts`.

**Proved first.** One session can read a message typed in another. Read from this session: the offer dispatch printed, and two messages the PM typed there, one on the phone and one on the web. The platform's stamp of who typed it comes back with each.

## Choices made on the way

| The call | The option not taken |
|---|---|
| The question carries a number made from its exact text, and the PM types that number | `answer 04 go`, by row. Two projects can each have a PR-04 open in one chat, and a row's number says nothing about which wording was read |
| The session that asked decides, from the platform's copies | Dispatch decides and says so. That is the relay the October 7 guard exists to stop |
| Any other form of words answers nothing | Dispatch reads "yes, the second one" for the session. That puts dispatch's reading in place of the PM's word |
| A merge or an apply is refused inside an answer, and an ask for one is not made | Reading `answer 4812 merge` as the typed merge |
| A plan go for a database change row can be answered in dispatch, and its `apply` cannot | Holding both. The plan writes a file and runs nothing |

## What the readers broke

Three reads, and none found anything but the PM's typed message that could count. Each found ways the PM's own words could be lost around it: a stop typed inside an answer, a question that changed after it was shown, a correction typed after the note went out, a question nobody could see whole. All are fixed. **The last read failed the fix it was given**, and the repair of that has been read by no reviewer: its own counterexamples were replayed on it, each came out right, and each new check has a mutant that dies.

## What to watch

The done line needs one plan and one question answered this way for real, and no session was started with the new rules before this merged. The next plan or ruling that stops a dispatched session is the test.

## Teach

### One thing — Reading a test: a refusal is only proven by its reason (D3, L1)
A test that checks "this was refused" can pass for the wrong cause. If a fake message is refused because its date is broken, the test never learned whether the fake itself would be caught. So each test here checks the sentence that says why.

**Like:** a door that will not open. It may be locked, or it may be stuck. Only one of those keeps a thief out.

**In today's work:** `scripts/dispatch/answer.test.ts`
`['a message another session sent', { inbound_origin: 'send_message' }, 'the answer was not typed (send_message)'],`
Three parts: what is being tried, the one thing that makes it a fake, and the exact reason the check must give.

**Why it matters to you as PM:** this check is what lets a word typed in one chat count in another, so "it said no" is not enough. You want to know it said no to the fake.

**Check:** someone changes the check so that every answer is refused, real ones too. Do the tests of the fakes still pass, and which test tells you something is wrong?
