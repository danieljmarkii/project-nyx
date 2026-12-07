# The dispatch gate reads the page's common shapes, and says what it read

**Date:** 2026-12-06 · **Issue:** CUL-3041 · **Outcome:** shipped via #1676 (the merge is the PM's: gate files, and no review passed)
**One thing:** G5 L1 — Protection: a check that runs on your branch joined with today's main, so it can fail when main moved and you changed nothing · check: pending

The PM asked for `/dispatch Visit summary` on Workflow v2, as the second pilot. The preflight said "not agent ready" for all 17 rows and a project go confirmed none. The PM ruled: fix the gate first, and make it not break on a small formatting change.

**What was wrong**

- The page opens its build notes `**PR-01 · title.**`. The parser read only `**PR-NN:**`, so no note was read, and the output said "no `Done when` line", the same words as a note that truly lacks one.
- Any note citing "Spec §7.1" read as DISCOVERY, so a build row could never be auto.

**What ships**

- The titled bold lead is a note marker. A lead naming two rows reaches both and tangles both.
- A row named in a shape no marker reads prints as unread, with the line.
- A note may declare `Mode: BUILD` or `Mode: DISCOVERY` as its own sentence. BUILD loses to a What or lane that names a spec, mock, brief, research or discovery. The field is not read from a fence, a quote or a line two rows share.
- Every withheld row prints the word and sentence it was held on.

**What did not ship, and the lesson**

Two versions tried to guess which words only cite a document and which "shared" is only code. The adversarial review failed both, each time on quiet holes in the guesses (pass 1: four; pass 2: five). At the two pass cap the guesses were removed, not patched: with no `Mode:` line the gate reads exactly as `main` does. A differential over 497 inputs (every fixture row, both reviews' counterexamples) found none quieter than `main` without a declared BUILD. The durable shape: a field the PM types beats a rule that infers, and an inference that can only hold is safe where one that can release is not.

**Residuals, all loud:** `**PR-03/04**` gives its line to the first row only; a reversed range holds its rows without a clear reason; a What like "Round 6" with no mode word reads BUILD, as on `main`; `fresh.ts` does not check a tangled note at launch (on `main` already).

**Visit summary, with the fix and the proposed page edits:** 0 open rulings; a project go confirms auto on PR-04, 07, 08a, 08b, 11, 12, 15 and 16. PR-01 stays a pick ("One shared helper" holds it, and it guards privileged storage reads). Rulings O1 (pictures) and O2 (approve) are recorded on their issues; O3 waits for the PM's documents.

**Also:** `main` moved mid session and the instruction byte budget went 54 B over on the merged tree; wording in `.claude/commands/dispatch.md` was trimmed.
