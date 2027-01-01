# 2027-01-01 · A fix quietly undone no longer passes the re-read check (Workflow v3, CUL-3716)

**Date:** 2027-01-01
**One thing:** D1 L1 — Reading a diff: it compares lines, not meaning, so the same words on two lines look new · check: pending

**Outcome:** shipped via #2004 ([CUL-3716](https://linear.app/projectnyx/issue/CUL-3716)). When a failed fix is read again, the merge check asks whether the new round changed any code, and whether what failed is back. It used to read files line by line. It now reads them as code as well, and the louder of the two answers stands.

## What was wrong

The fourth read of #1999 left four ways round. Each rule before it had closed one way and left a narrower one, because all of them worked on lines of text.

| Way round | Why lines missed it |
|---|---|
| A note holding `lib/*.ts` counted as a fix, and hid the code under it | `/*` was taken for the start of a comment |
| A reworded comment counted as a fix once `main` was merged in | Comments were cut from pieces of a diff, where half a comment looks like code |
| The failed words came back on two lines | No single line matched |
| A safety check was taken out again, its neighbours reworded | Only the pair of neighbours was compared |

## What it does now

- TypeScript's own parser splits a file into its words and signs, so comments and line breaks drop out and what strings say stays. Other languages get one pass that knows their strings.
- Over a merge, a file `main` edited too is no fix, whatever changed in it.
- What failed is looked for as a run of words, wherever the lines break.
- Something counts as a fix only when both readings see it. Something counts as back when either does.

## What it costs

More asks. Over 245 real runs of three commits to one file, the old check held 9 and the new one holds 27. These were ordinary edits with nothing failed in them, so most of the extra 18 are likely false alarms, though nobody read them one by one. Each costs the PM one typed word, and only on a second or third round. Nothing the old check held gets past the new one.

The first version took 107 seconds on a wide branch. It read every other file again for each line it asked about. That was fixed before review. A very wide branch (60 files, every line rewritten) takes about 15 seconds, against 2 before.

## What review changed

The first build replaced the line by line reading. Its reader made up 6,121 cases and ran the old and new checks on each. The new one let through 256 that the old one held. The commonest: a fix puts `if (ok)` in front of a failed line, and the next round takes it off again. The failed line stands whole inside the longer one, so the new reading thought it had never left.

So the old reading stayed and the new one went beside it. A second reader found nothing that got past the new check and not the old one. It did find all four ways still open in some other form, the plainest being a safety check taken out again after its own fix had changed the line beside it. The plain forms were closed too. The rarer ones are listed in the header of `selfMerge.ts`, and the nearest to ordinary is a safety check that goes while the line beside it gains a word. All of them are open on `main` as well. The fix for merges took code away: three attempts to work out whose change was whose had each been got round, so a file `main` edited is now no fix.

A third, fresh reader then read only that fix and passed it: nothing quieter than `main`.

On 18,301 made up cases since, the new check let through nothing the old one held, and held about one in seven that the old one let through.

## Teach

### One thing — A diff compares lines, not meaning (D1, L1)

When GitHub shows you a change, it has compared two versions line by line. A red line was there before, a green line is there now. It does not know what the lines say. Move one word to the next line and it shows red and green, though nothing changed.

**Like:** comparing two printings of a book page by page. Use bigger type and every page differs, though the story is the same.

**In today's work:** `guards/mergeCheck.test.ts`, the test named "split over two lines"
`tell(a,`
`  'monitor at home');`
This is one instruction on two lines. The version that failed review had it on one line. To a line by line check, the failed one was gone and two new lines had appeared.

**Why it matters to you as PM:** a big red and green diff can change nothing, and a small one can bring back what you rejected. Ask what it does now, never how many lines it touched.

**Check:** a pull request shows 400 changed lines, and its author says it only tidied the layout. What would you ask for before believing it?
