# Linear writes leave the connector: `scripts/linear/linear.sh`

**Date:** 2026-12-21
**One thing:** S4 L2 — A secret can be used by a program that never holds it: the proxy adds the Linear key on the way out · check: pending

**Outcome:** shipped via #1828 ([CUL-2909](https://linear.app/projectnyx/issue/CUL-2909)).

## What the PM asked for

A proactive end to the Linear permission prompts, not another bug report. The connector's "Always allow" had reverted five times since 2026-11-25, and the 12-19 revert left five dispatched children stalled overnight.

## What was found

- Every stalled write carried `decision_reason_rule_source: mcpServerPolicy`: the claude.ai connector's own per-tool setting. Claude Code's docs say a repo allow rule does not skip that prompt.
- No session can read or reset the setting, so "check it at session start and fix it" is not possible.
- The reverts have several triggers, none ours: Linear renamed its tools (`save_issue` → `CreateIssue`), the connector sometimes attaches under an opaque id, and Supabase's settings flipped in the same weeks.
- `.claude/settings.json` and every command file still named the old `save_*` tools, which no longer exist.

## What shipped

- **`scripts/linear/`**: a command over Linear's GraphQL API for the writes sessions make (comment, comment-delete, issue create and update with labels, relations and `--unrelate`, project page update with exact replaces and `--if-updated-at`, project post). Every lookup runs before the first mutation. 20 tests; the nothing-written property is mutation-proven.
- **The allow rule** `Bash(scripts/linear/linear.sh *)`, so the repo's own list governs every write.
- **The instructions**: `/dispatch`, `/wrap`, `/kickoff`, `/pm-review`, the groomer, the ruling sheet and CLAUDE.md name the script; `rollback.ts`, the weekly groom, sweep and dispatch print its commands.
- **`guards/linearWrites.test.ts`**: reds when an instruction file or a script names a connector write, when the manual's rule is trimmed, or when the allow rule goes.
- **The key**: a personal Linear API key saved by the PM as a network secret for `api.linear.app` on the cloud environment `Network Access`. The proxy adds it; it is in no file, chat or process.

## What broke along the way

- **`Bearer`.** The credential card saves an `Authorization` secret with a `Bearer` prefix, and Linear refuses a personal key sent that way. The PM replaced the secret with the prefix blank (the dialog needs the key value again to save). First live write followed: a comment and a state write on CUL-2909, no prompt.
- **Review pass 1 (code-reviewer): NEEDS-WORK.** The key reached curl's argv and a thrown error's text on the `LINEAR_API_KEY` path; `/dispatch` named a summary write and multi-op page edits the script lacked; four scripts outside the guard's scan still printed connector writes; `--priority constructor` passed through an inherited property. All fixed with tests; the request now goes to curl as a config on stdin.
- **The byte ceilings.** The always-read set was at its limit, so the rule and the register row were paid for with trims.

## Not done

- The `PermissionRequest` hook test: the connector was on Always allow all session, so there was no prompt to test a hook against. The script makes it optional.
- The proof that matters is the next `/dispatch`: its children should claim, comment and close with no Linear prompt.
