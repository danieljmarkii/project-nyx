# The ruling sheet: the runbook

**What it is (CUL-2878, D5 of CUL-2854, ruled 2026-11-21).** One page that lists every single kept ruling waiting on the PM, each with its options and the team's recommendation. A tap on it counts as the PM's ruling. On a never-list row (kept: stakes, `scripts/kept/kept.ts`) nothing is preselected and a ruling takes two taps: choose, then confirm. Design rounds and taste calls never reach it; they need a mock and a conversation. The page keeps the agreement rate with the recommendation by class, which PR-26 reads.

**The files.** The page is `docs/ruling-sheet.html` (its tap rules are the `<script id="sheet-logic">` block, tested by `scripts/rulings/page.test.ts`). The session side is `scripts/rulings/sheet.ts` with its shell `cli.ts`; `sheet.test.ts` holds the fixture sitting, and `mutants.ts` proves each check by breaking it.

**Its one URL.** The page is published once, private, on the PM's word typed in the session that publishes it, with `capabilities: {db: {rules: [{path: "rows", read: "view", write: "admin"}, {path: "taps", read: "view", write: "admin"}]}, user: {}}`. Every later sitting reuses that URL (`Artifact({action: "list"})` recovers it). Republishing the page keeps its data.

## A sitting

1. **Read the queue.** List the `Waiting on PM` label (team Culprit) and, for each issue, its comments. Save them as `IssueRead[]` (`{id, title, labels, url, comments: [{id, parentId, createdAt, body}]}`), keeping each comment's body exact.
2. **Build the rows.** `node --experimental-strip-types scripts/rulings/cli.ts rows queue.json > rows.json`. It keeps one row per issue whose newest top-level brief holds one `**Deciding:**` and two to four `- (a)` options, at most one marked `**Recommended:**`. Everything else is in `skipped`, with why. Read the skipped list once: an issue that should be a row is fixed on the issue (write its brief), never forced onto the sheet.
3. **Seed the page.** Read the `rows` and `taps` collections first. With `ArtifactData` `batch` (50 writes a call, each existing doc pinned with `if_version`): `set` each row as `rows/<CUL-NNN>`; `delete` each row whose issue left the queue; `delete` each tap already applied. A tap the PM made on a row whose brief has since changed stays; the apply step refuses it and the row asks again.
4. **The PM rules** on the page, on a phone, in one sitting.
5. **Dry run.** Read both collections with `ArtifactData` `list` and `out_dir`, then `node --experimental-strip-types scripts/rulings/cli.ts plan <out>/rows <out>/taps`. It prints each write (one comment quoting the tap, and the `Waiting on PM` label removed), each refused tap and why, each untapped row, and the agreement by class. Exit 1 means some tap was refused.
6. **Show the PM the list in the session**, every write and every refusal, before writing anything. No tapped ruling is applied without that.
7. **Apply.** Re-read every issue about to be written (the issue and its comments, saved as in step 1) and run `cli.ts fresh <fresh.json> <taps>`. Apply only its writes: it rebuilds each row from that read, so a brief edited or replaced since seeding, an issue no longer on the label or no longer a single ruling, or a stored row whose flags were edited is refused, and the two-tap rule comes from the fresh read. For each write: read the issue's comments, and post the printed comment with `linear.sh comment` only if none already holds its `marker` line (a rerun after a sitting that died halfway never posts a ruling twice). Then `linear.sh issue update --remove-label "Waiting on PM"`. Then `ArtifactData` `update` that tap with `appliedAt`, pinned with `if_version` to the version the dry run read. A pin that fails means the PM changed the tap since: stop, run the dry run again, and show the PM the new list. A write that fails leaves its tap unapplied; say so and carry on.
8. **Read back** each issue written: the comment is there and the label is gone. Refused taps are named to the PM; their rows stay for the next sitting.

## What the apply step refuses

Every tap is checked again before it is written, because anyone with edit access can write a tap or republish the page: no option; an option the brief does not offer; no readable time; a brief that changed after the tap (a tap is bound to the brief's comment id and a hash of its text, so an edit in place counts); on any row but a scope row, a row missing its flags included, no confirming tap or a confirm not after the choice; two taps for one issue; a tap with no row. A refusal writes nothing and errs loud: the ruling is asked again.

## Stated blind spots

- A brief written in another shape is skipped, never guessed at: no `**Deciding:**`, more than one, fewer than two or more than four options, an option after the list ended, two recommendations, or no recommendation where the brief names no conflict, options not lettered (a) to (d) in order, or after the list a heading-led section that recommends or names a second ruling, question or decision. Two loud over-skips are known: a bold `**Why:**` line inside an option ends the list early, and a Consequence line saying "recommended (b):" reads as a second ruling. Either keeps a brief off the sheet; it never puts a wrong one on.
- A row whose issue has a newer top-level comment than its brief carries a "read the issue first" tag: the newest comment wins, and the sheet cannot read a deferral written in prose.
- The kept list reads words, so a brief that names no file reads as unread surface and is held to two taps. On today's queue every row is a never-list row; that is the loud direction, by design.
- The page cannot prove who tapped. `write: "admin"` limits taps to the owner and Editors; the sheet is shared with nobody else.
