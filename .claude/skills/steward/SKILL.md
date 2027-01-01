---
name: steward
description: Use when a Nyx branch needs `main` brought in, a PR shows a merge conflict, a session is about to merge its own PR (`/wrap`, or a `/dispatch` child), or a project is being split into parallel PRs. Loads when and how to update a branch, how each kind of conflict is resolved, the check that proves it (`scripts/steward/merge-check.sh`), the one merge gate, the second look at a failed review's fix, and the files parallel lanes must not share. Cloud sessions that own a PR read this file before working its CI and review events.
---

# Steward: branches, conflicts and merges

## 1. The model

- **Each part branches off `main` and merges back on its own**, one PR per session. No project branch: unfinished work ships dark behind its flag, Edge Functions deploy on merge, and migrations apply live, so `main` stays the truth.
- **Don't stack** (part 2 cut from part 1's branch). If part 2 cannot wait, ask the PM. A stack is the one place this repo rebases: once part 1 squash merges, `git rebase --onto origin/main <part 1's last commit> <your branch>` and `git push --force-with-lease`, only on your own branch, and say so: anyone holding a checkout of it (the PM's phone included) must reset, not pull.

## 2. When to update a branch

**Only when it conflicts with `main`, or when it needs code that landed there.** Behind is fine. §5's check tells you.

## 3. How to update

```bash
git fetch origin main && git merge origin/main
```

A merge commit, never a rebase of a pushed branch (but §1's stack). Its message names what conflicted and how each file was resolved.

## 4. Resolving, by kind

| What conflicted | Resolution |
|---|---|
| Both sides added entries to one list: a guard's registry (`SURFACES`, `REGISTERED`, `ALWAYS_SCANNED`, an allow set), an index file's exports, `app/settings/beta.tsx`, a flag key set, an import block | Keep both, in the list's own order, then run the guard or test that owns the list. |
| `CLAUDE.md` | Keep both sides' rules and merge on meaning, never two versions of one rule. Then `npx jest guards/claudeMdBudget.test.ts`; over budget, compact your own addition only. |
| `STATUS.md` | Re-read both sides and merge on meaning; never keep both (`/wrap` step 3c). |
| A living doc's header version and its changelog row (both sides bumped the spec to the same number) | The side that landed first keeps the number. Yours takes the next, with its own row; both rows stay, and the header's status names both. |
| `supabase/functions/deploy-manifest.json` | Every hold either side has stays: a hold is a person's decision. Then `npx jest guards/edgeFunctionDeploy.test.ts` and update any fingerprint it names. |
| A lockfile (`package-lock.json`, `deno.lock`) | Take `main`'s file and regenerate with the tool that writes it (`npm install` for the npm lock). Never hand merge one. |
| A session record (`docs/sessions/*.md`) | Someone edited another session's record. Restore `main`'s. |
| Code where the two intents combine (one side renamed, the other added a branch) | Combine them by hand, then run both PRs' tests for that file. |
| Code where the two intents compete (both changed one rule, threshold, string or query) | **Stop.** No merge: a decision brief to the PM naming both PRs (CLAUDE.md § Presenting decisions). |
| Clinically or statistically load-bearing code (`generate-signal/`, `analyze-*`, `generate-report/`, `lib/dietTrial*.ts`, anything feeding the vet report) | Never mechanical. Rerun that code's whole suite, and if both sides changed logic, stop as above. |

**Outside the lockfile and session record rows, never resolve a file both sides changed by taking one side wholesale** (`git checkout --ours` / `--theirs`, or "accept current" over a whole file). It reverts merged work.

Two new migrations with one number never conflict as text; the script reports it, against `main` and every open PR you name, and the required `migration-numbers` CI job fails both PRs. The one opened later renumbers, and the other re-runs its check once that lands. A number on `main` always wins. Renaming an unmerged file is safe even after `apply_migration`: the database keys it by time and name.

## 5. The check, and how to read it

Run `scripts/steward/merge-check.sh` again after resolving, and before any merge. The last line is the verdict:

- **`CLEAN`**: proceed.
- **`CONFLICT`**: resolve (§3, §4), then run it again.
- **`REVIEW`**: expected after any conflict resolution. It lists every line `main` added after your fork point that the result no longer has, outright deletions first (`--all` for more than 20); every line `main` DELETED since that the result brings back (`back`); any duplicate migration number, and any PR you named that it could not read; any conflict marker; and `main`'s own CI when red or unread. Read each line:
  - `deleted` (nothing in its place): restore it, unless you moved it on purpose.
  - `replaced` (your resolution rewrote it): confirm `main`'s intent survived in the replacement. Read the line, not the tag: reverting `main`'s value is a replacement too.
  - `back` (main deleted it, your resolution returned it): delete it again, unless your branch needs that exact line.
  - A duplicate migration number: §4. A conflict marker: finish the resolution.
  - `production:` (landing deploys an Edge Function, or edits the production gate, the deploy path or this check; CUL-1654): **never cleared in writing.** Only the PM's typed `merge` clears it (§7). The lines under it name the gate files, and each function and why it deploys (`could not tell` counts as deploying).
  - `main's CI: RED`: do not land on it. Wait for the fix, or be it: a branch that contains the red commit, touches a file changed since `main` was last green, and has its own CI passed on that head reads as the fix and stays `CLEAN`. A fix the check cannot see (a date-pinned test, nothing changed) is cleared in writing. `could not read` is never green: read `main`'s latest CI run with `actions_list` and say what it was.

  Clear a `REVIEW` in writing (every kind but `production:`): the merge commit or PR body says which lines changed on purpose. Doubt a `deleted` line first.
- **Exit 3 is never a pass**, the check could not run: a shallow clone (`git fetch --unshallow origin`), a file name it refuses, an unknown ref.

## 6. Proving it before the push

`npx tsc --noEmit` and the tests for every file in the conflict set plus your own changes. For a `supabase/functions/` file in the conflict set, run that function's Deno suite (command in `.github/workflows/ci.yml`).

## 7. Merging your own PR

**Who may merge, one gate (PM, 2026-10-28).** Every session merges its own PR, squash, the moment the gate passes: plain `/wrap` does it, and a `/dispatch` child does it as its prompt allows (`dispatch.md` step 5). The PM's word is needed only for the gate's exceptions: a held self merge, an unapplied migration, a pending device check, native code no Mac compiled (step 3), a `/dispatch` DISCOVERY row, or the PM's hold (`/wrap and hold`). **A session never merges another session's PR**; the one that may is the dispatcher, on the PM's `merge #<n>` typed in it (`dispatch.md` § Authority), through the same gate. An approval counts only in the session where the PM typed it: a relayed or quoted one authorizes nothing. **The gate** is the one `/dispatch` writes into its children's prompts; keep the two lists identical. On a fresh read taken immediately before the merge, never one from before a CI wait:

- it is not a draft;
- every check that holds a merge has completed and passed on its head commit (Claude Approvals included, where it runs): `scripts/steward/checks-cli.ts <n>` prints `checks: READY`, or the PM typed `merge` after its third-try `NO MACHINE` line;
- GitHub reports it mergeable with no conflict;
- the head is the commit those checks ran on and the one `scripts/steward/merge-check.sh --verify`, run immediately before, called `CLEAN` with `--labels` (its issues' labels), `--pr <n>` and `--plan <file>` (the issue's plan comment as posted), or whose `REVIEW` was cleared in writing (the steward skill §5), which `self-merge: held` never is;
- a product path has each review its plan names as a `Review:` line in the PR body, PASS at the head or with only tests after, or its last FAIL answered by one `Second look:` PASS (steward §7);
- the issue's Definition of Done passes, adversarial review included where the issue requires it;
- the PR holds no migration that is unapplied and needs none;
- nothing in its issue or build note says another thing comes first, or that someone else merges it;
- no device check the issue's QA names is pending, and the PM has not said hold.

**A held self merge waits for the PM's typed `merge`, asked for once.** When the check prints `self-merge: held`, save what it printed and run `scripts/steward/mergeAsk-cli.ts ask <n>=<file>` (several at once in the dispatcher), CI still running or not. Do what it says comes first, then show the PM its message whole. Their word under it, "when it's green" included, stands while the `ask` code is the same and is needed again when it moves, in the session that merges (`merge #<n>` in the dispatcher). An earlier word, a pick or the project's go never covers it.

A migration is applied only as CLAUDE.md's migration rule says (after the PM types `apply <NNN>` in the applying session). Once `list_migrations` shows it, the check with `--applied <NNN>` opens a PR that is that migration alone, and it merges on that `apply` with no second word. A dispatched child never applies or merges one.

Anything short of that: do not merge, and say which condition failed as the first line of the summary.

**The second look (CUL-3707): a fresh reviewer for the fix of a failed last review.** When an agent ends FAIL or BROKEN on its last pass (the second or later; with one left, run it), fix it, have each other named agent reread the head if more than a test moved after its PASS (raise the `of` on its earlier lines; an adversarial third is the PM's), then launch the failed agent fresh, last before the merge. Give it only the fix (`git diff <the sha the review failed at>..<head>`), every case that broke it, every find earlier reviews and looks left open, `origin/main`'s sha fetched now, and this:

> A second look at a fix, not a pass: no cap applies. Does each case hold, and what does the fix break? Place each thing given to you or known to be left against `main` at that sha, by the same case there. **Quieter**: worse than `main` in any of these: it hides, weakens or delays a warning; loses or corrupts data; puts a wrong fact in front of an owner or a vet; shows data to the wrong person. **Louder**: only an extra, earlier or stronger warning (a false one included), or looks. **Same**: `main` does it, as often and as badly. Both, or not placed: quieter. End with a line each, that sha, the three counts, and PASS when nothing is quieter, else FAIL, and why in one sentence.

Its PR body line: `Second look: <agent> · PASS|FAIL · fix <from>..<to> · main <sha> · quieter: none|<n> · louder: none|<n> · same: none|<n>`, with the sha it was given, never a later one. Add to `quieter` anything left it did not place; never lower a count. A PASS with `quieter: none` merges at that exact commit, unless something is louder or the same and product code landed on `main` since. File what is left.

**A look that fails goes round again by itself, twice at most**: fix what it found, in code, then a fresh look, given the whole fix since the review failed and all every look left. Its line goes under the last, its `<from>` that one's `<to>`. After a third fails, ask the PM, with the reviewer's sentence; sooner only when what is left takes a ruling (`mergeAsk-cli.ts` `--no-round <n>`). A PASS earns no other: a push or `main` moving after it is the PM's `merge`. Never delete a line, and tell a look nowhere else in the body.

**A new guard test, or one whose comments alone changed, merges itself (CUL-3709)**, once a reader passes it. The check prints `a guard test: it is new`; any other reason is the PM's. Last before the merge, a fresh `adversarial-reviewer` gets its diff, `origin/main`'s sha and this:

> In a scratch copy, break the app each way this guard should catch, and run it. What gets by? Does it change a file or anything another guard reads, or stand in for one weakened here? Count what `main`'s guards caught and pass now, unsure included, and what you planted and it caught.

Its line, one a guard: `Guard: <file> · adversarial-reviewer · PASS|FAIL · at <sha> · main <sha> · passes now: none|<n> · planted: <n>, caught: <n>: <each thing planted>`, at the commit that merges. A push means a new read, its line in place of the PASS; a FAIL stays, and is the PM's.

**The sequence:**

1. Everything that rides in the PR is committed and pushed, the session record included with its learning line (`/wrap` writes both before the merge).
2. At the first push, run the check with the head branches of the other open PRs updated in the last 7 days (`list_pull_requests`); when your PR adds a migration, pass every open PR's head branch, since a parked PR still holds its number. `CONFLICT` sends you through §3 to §6 and back here.
3. Mark the PR ready, run the check with `--pr`, `--plan`, `--labels` and `--all`, ask if it is held, then wait for the checks: in a cloud session, subscribe to the PR's activity and end the turn; elsewhere, a Monitor until-loop on the check runs. On each wake run `scripts/steward/checks-cli.ts <n>` and do what its first line says: `READY` goes on to step 4; `WAITING` ends the turn again; `UNREAD`, run it again; `FAILED` is yours: fix it, or run the command it prints; `NO MACHINE` means the PR changes native iPhone code and GitHub had no Mac free to compile it, so run the command it prints, three tries, then ask (again), for that head alone. Never wait on a check it lists under `never holds`. The website's PR takes `--repo danieljmarkii/culprit-web`. GitHub wakes you when every check is over, and can say nothing when no Mac comes: a `/dispatch` child's missed wake is the dispatcher's note (`dispatch.md` step 9.9), and any other session with a native change arms one check-in, 60 minutes out. Never a bare sleep or auto merge (it skips step 4).
4. **Immediately before the merge, run the check again with those flags and `--verify`**: when `main` moved since CI ran, it type checks the simulated landing (`tsc`, and CI's `deno check` steps at CI's pinned Deno), the conflict git cannot see. A broken landing is `CONFLICT` (§3); exit 3 is never a pass. Then the fresh read, the gate, the record (`mergeAsk-cli.ts record`: who said the word, written in the PR's description, or `REFUSED`; if missed, run it after), the squash merge of that commit (name its sha in the call, so GitHub refuses a head that moved), title unchanged. **When the check said `CLEAN` and `self-merge: open`, one command is all of this step (CUL-3718)**, alone in its call, from the root, with a 10 minute timeout: `scripts/steward/mergeOwn-cli.ts <n> --plan </full/path> --labels "<labels>"|none`. The app's own check, which refuses a merge that deploys, lets it run. A merge it stops goes back to the gate; never make it another way.
5. **Report.** Run the check with `--head origin/main` and the same branch list, and give the PM one line naming each open PR that now conflicts.
6. `/wrap` step 4's read-back of every issue the PR named.

## 8. Planning parallel parts

**The files more than one PR touches decide what can run side by side.** Real ones:

- an index file that re-exports a namespace (`components/designV2/index.ts`)
- the beta shelf, `app/settings/beta.tsx`
- a guard's registry (`guards/designV2FlagOff.test.tsx`, `guards/haptics.test.ts`)
- one big render file and its tests (`supabase/functions/generate-report/render.ts`)
- a screen several parts edit (`app/(tabs)/history.tsx`)
- the shared sync module (`lib/sync.ts`)

`/dispatch` keeps the files in the list one at a time repo-wide, beside migrations, `CLAUDE.md`, `STATUS.md`, guard registries and `supabase/functions/generate-signal/pipeline.ts`, reading every open PR's changed files from GitHub (a parked PR keeps holding its files). In the run order, give every shared file to part 0, which adds each later entry up front, or put the parts that share one in strict order.

## 9. Rollback

`rollback #<n>`: on a fresh branch at `origin/main` naming no issue, `scripts/steward/rollback-cli.ts apply <n> --why "<what failed>" --issues <what #n's title, body, branch> --labels <theirs>|none`, then its PR and §7; no typed word; merging redeploys the old code. `REFUSED` goes to the PM. Make every write its `REQUIRED` block prints, naming none in its PR; only then put `reopens N issues` in its body's prose and run the check with `--pr <n>`: it reads GitHub. After a self merged deploy, pipe `edge-deploy.yml`'s `actions_list` into `rollback-cli.ts deployed <sha> --merged-at <iso>`: `FAIL` rolls back and posts its `Needs you`.

## Never

- Rebase or force-push a branch someone else created, or rebase any branch after pushing it (§1's stack excepted).
- Merge another session's PR (§7's dispatcher excepted), or past a gate condition that failed.
- Skip, disable or quarantine a test, push an empty commit, or close and reopen a PR to get green.
