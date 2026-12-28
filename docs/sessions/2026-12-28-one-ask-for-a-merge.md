# 2026-12-28 · One ask for a merge, and a record of who said the word (Workflow v3 PR-05)

**Date:** 2026-12-28

**One thing:** G1 L1 — A commit has a name made from what is in it, so a yes can be tied to exactly one · check: pending

**Outcome:** shipped via #1874 ([CUL-3230](https://linear.app/projectnyx/issue/CUL-3230)). When a change is held, the session asks once, while its checks still run: one message with every reason, ending on one question that names each change by number. The PM's word stands until the commit or a reason moves. Before it merges, the session writes one line in the pull request saying who said the word, and the weekly numbers read that line. The rules and the blind spots are at the top of `scripts/steward/mergeAsk.ts`.

## Choices made on the way

| The call | The option not taken |
|---|---|
| Each ask carries a code made from the commit and the reasons, and printing it again shows whether the word still stands | A file of asks. A session that moves to a new machine loses it |
| "When it's green" is part of a yes. Any other condition is asked about | Reading conditions. "When the vet has read it" is one no script can check |
| The record is a line in the description, tied to the commit that merged | A comment. The merge check and the numbers already read the description |
| A record for any other commit counts as none | Counting it. A yes to an earlier version would then stand for a later one |
| What is held today stays held | Easing the paperwork holds. The PM ruled Keep on December 16 |

## What December showed

195 merges from December 7 to 28 were read again at the commit each one merged. Under today's rule 159 are held. 109 of those are one message with one question. In the other 50 the session had something of its own to put right first: a review nobody had run (20), a review of an earlier commit (21), a verdict line in the wrong form (14), a failed review with a pass left, some with more than one.

The replay changed the script twice. Eleven of the held ones came from sessions that never posted a plan, and the first version would have sent them to fetch one for ever. And one change was held over 79 files of one kind, a line each; files held for one reason are now one line.

The PM's own words from ten of those merges were read back, and all ten counted. "Merge whatever can be merged" still does not: it names nothing.

## What the reader broke

The first code review failed it. "Merge all, skip the last one" was read as a yes to all, and a change that no longer fits with `main` could still be recorded as merged by the gate. Now a word that leaves something out is always asked about, and nothing is recorded for a change the check did not clear. The second read failed it too: dispatch's own manual still described the old way of asking, and a failed review with a pass left still went to the PM. Both are fixed, dispatch's manual once PR-06 had merged and freed the file.

## What to watch

The done line needs ten held changes in a row, live. The replay is not that: the next ten held merges are. Every merge before this one has no record, so the numbers start from here.

## Teach

### One thing — A commit has a name made from what is in it (G1, L1)
A commit is a saved snapshot of the whole project. Its name is worked out from the contents, so changing one letter anywhere gives a new commit with a new name. That makes the name a safe thing to tie a yes to: it can only ever mean the version you were shown.

**Like:** a wax seal on a letter. Open it to change one word and the seal is broken, so your signature on the outside no longer vouches for what is in it.

**In today's work:** `scripts/steward/mergeAsk.ts`
`if (!m || !head || m[3] !== head) return undefined;`
In words: if the line saying "the PM said merge" names a different commit from the one that merged, treat it as if nobody had said it.

**Why it matters to you as PM:** this is why a new push asks for your word again, even when the change is one line.

**Check:** you type `merge 1819`, and before it merges the session fixes a typo in a comment and pushes. Does your word still count, and what would you expect to see next?
