# 2027-01-01 · Seven merges held over paperwork (Workflow v3 PR-10)

**Date:** 2027-01-01
**One thing:** P1 L1 — The strategy kernel: seven merges with one name had three causes, and the name was wrong for six of them · check: pending

**Outcome:** shipped via #2001 ([CUL-3708](https://linear.app/projectnyx/issue/CUL-3708)). Each of the seven has its reason written, and the merge gate no longer misreads the one it misread.

## The trace

| | Why it waited | What would free one like it |
|---|---|---|
| #1912, #1916, #1948 | The gate said open. The app's automatic permission check refused the session's merge call, and the PM typed the word | The permission check, which is outside the gate |
| #1949 | A later plan comment said "The approach and the reviewers did not change." The gate read a review it could not place | This change |
| #1938 | Two app files moved after its last review | One more read of the final commit |
| #1962, #1978 | They change the privacy policy | Nothing. Those stay the PM's |

**The replay could not show this alone.** It said #1912, #1916 and #1948 open, and guessed at an earlier plan or a batch. Only the three sessions' own transcripts show the refused calls. They also show that #1949 waited for a second reason: its session had deleted and reposted its plan, checked itself against the first one, and asked because that one left out a test helper.

## The rule

The sentence asks for nothing when the text opens on the plan itself, that first comment names its reviewers, the sentence is the last paragraph, and nothing in the text speaks of a person, a sign-off or a merge.

It took three versions, because the sentence points at something outside itself:

1. **The sentence alone.** The first adversarial pass passed only the later comment, which named one of two reviewers, and the merge opened with the other never run.
2. **An earlier comment must name reviewers, beside a list of words for people.** The second pass put an amended comment in place of the plan, and wrote "waiting on the PM", which the list had missed. A list of people is never finished.
3. **As built.** Nothing may follow the sentence, only the first plan counts, and any word about a merge holds.

What is left: a plan that asks for a person in words this misses and never mentions its merge ("Nick reads the copy.") opens with the note, as it does without it. No pattern in the gate places a person.

## Teach

### One thing — The diagnosis comes before the fix (P1, L1)

A strategy starts with a diagnosis: one plain statement of what is really wrong. Everything after it is only as good as that statement. These seven merges were grouped as "paperwork", which was a guess at the cause made from what they had in common. Traced one at a time, one was paperwork, three were stopped by a different system, and three were stopped correctly.

**Like:** seven people in a waiting room with a headache. One bottle of pills for "the headache group" helps the one who needed it and hides what the other six have.

**In today's work:** `scripts/steward/selfMerge-record.test.ts`, the test named `#%i was never held here`
`expect([row(pr).before.verdict, judge(row(pr), 'today').verdict]).toEqual(['open', 'open']);`
In plain words: for #1912, #1916 and #1948, the gate said open on the day and says open now. Loosening the gate could never have freed them.

**Why it matters to you as PM:** this piece was sized at up to seven fewer asks. It is one, and the larger share sits in the permission check, where nobody was looking.

**Check:** Suppose we had skipped the trace and simply loosened the gate until all seven opened. Which of the seven would have gone in that should have waited for you, and how many of the three refused ones would it have helped?
