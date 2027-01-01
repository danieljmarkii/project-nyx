# 2027-01-01 · A new guard test merges itself once a reader passes it (Workflow v3 PR-11)

**Date:** 2027-01-01
**One thing:** D4 L1 — Guards: a guard is only as strong as the list it lets past, so one more line can make it weaker · check: pending

**Outcome:** shipped via #2002 ([CUL-3709](https://linear.app/projectnyx/issue/CUL-3709)). A guard test merges itself when it is new, or when its comments alone changed, and `adversarial-reviewer` has read the commit that merges. Everything else about a guard still waits for the PM.

## What it frees

One of Record's 118 merges, #1875. The issue hoped for up to 13. 21 merges touched a guard: three of those guards were new, and two of the three were also held for other reasons. The other 18 changed what the guard already had, or sat over privacy, the gate or the database.

## How the rule got smaller

| Version | What it let in | What review found |
|---|---|---|
| 1 | A new case in an old guard, unless it did something on a list of harmful things | The list was short: a case could run the old one's search pattern and move where it starts |
| 2 | The same, if it did only things on a list of harmless ones | The list was walked round by giving a method another name. And of 76 past changes to these guards, none was a clean added case |
| 3 | Nothing added to an old guard | In a guard that draws a screen, one kind of comment changes what runs |
| As built | The same, and a changed guard that draws always holds | Nothing. 1,360 random edits, none opened |

Two rounds went into making an allowance safe before anyone counted how often it would be used. Counting first would have saved both.

## Teach

### One thing — A guard is only as strong as what it lets past (D4, L1)

A guard is a test that reads the app's own code and fails when it finds something forbidden. Most guards also carry a short list of places that are allowed to break the rule. So a change that adds one line to a guard can go either way: a new check makes it stronger, and a new name on that list makes it weaker.

**Like:** a door with a guest list. Hiring a second doorman makes the door safer. Adding a name to the list does not, and both look like "one more line".

**In today's work:** `guards/signalLastWord.test.ts:31`
`'hooks/useBehindWarnings.ts': 1, // its warnings, which the strip draws from any row`
This line names one file and says how many times it may read the saved Signal. Each name added is one more place the guard will not question.

**Why it matters to you as PM:** "it only added lines" sounds safe, and it is the reason this rule was first drawn too wide. Ask what the line lets past.

**Check:** a pull request adds one file name to a guard and changes nothing else, and every test is green. Why does the green tell you nothing about whether that was safe?
