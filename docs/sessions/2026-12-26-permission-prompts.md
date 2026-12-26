# Permission prompts: where they came from, and the guard that stopped asking

**Date:** 2026-12-26

**Outcome:** shipped via #PRNUM ([CUL-3388](https://linear.app/projectnyx/issue/CUL-3388)). A shell command no longer raises a permission prompt.

## What the PM asked for

Review the last 50 or so permission prompts and get rid of as many as possible, ideally all. "I literally always just hit allow."

## What the prompts were

27 sessions, 2026-12-21 21:54 to 12-26 14:30 UTC, read from their transcripts.

| Source | Prompts |
|---|---|
| The production guard, on a shell command | 85 |
| The production guard, on a database read it did not know | 1 |
| `apply_migration` 134, as designed | 1 |
| Linear or Supabase connector settings | 0 |

- None of the 85 was a write to the guard. 81 were allowed, 4 were never answered, none was denied.
- The waits add up to 76 hours across overlapping sessions. Nine were over an hour; the longest was 24.
- The Linear prompts are gone from this sample. The change to `linear.sh` is holding.

## What was decided

- The first proposal was to refuse instead of ask: 0 prompts, but 71 of the 85 commands blocked. The PM turned it down: "I want you to still have access to anything you need to have access too. I just don't want to have to give you permission."
- The version built lets the command run. It refuses only when a command names the guard's own files and is not a proven read. On the same 85: 81 run, 4 are refused, none asks.
- Approving everything automatically was not proposed as a fix. It would also have passed production database changes.

## What it gives up

The guard reads the paths a command spells. It no longer stops one the command builds or carries in a variable or a loop, code that walks the folder, or a link or script made elsewhere. Of the 97 hand-written attack rows that used to ask, 15 now run for that reason; with the ones the reviews added, 22 stay in the test table as `gap.runs`. The PM was shown 56 and said yes.

## What came up in the build

- Refusing `git add` on the guard's files would have left an approved edit impossible to commit by name, so staging and committing run.
- A slow hook is an open one: if it runs out of time, the command goes ahead. The first build took 72 seconds on 9 KB. The path lookup now starts at the root and stops at the first missing folder, and is capped.

## What the reviews caught

Two isolated reviewers read the first version and both failed it on the same hole: `cp settings.local.json .claude/` ran, though its twin `mv` was refused. One plain command could have switched the guard off. They also got past it with `cd -P`, `/bin/rm`, an edit of whatever a search of `.claude` found, and a glob from inside the folder, and one built a 9 KB command that held it for 72 seconds.

The second version failed too. It tried to be clever about which `.claude` a command meant: it followed each `cd`, so that filling a scratch copy would still run, and every rule for that opened a new way in (`cd /missing; rm -rf .claude`, a copy with a flag after its target, a folder named `.claude` copied onto the project).

The third version stopped being clever. A relative path is tried from every folder in the command, and every doubt is a refusal. It is shorter, and it costs one more recorded command (4 refused, not 3). **The lesson: once a wrong refusal costs a retry and not a person's tap, the guard can afford to be blunt.**

- The adversarial reviewer is capped at two passes, so it has not read the third version. Its 204 saved attacks were run again: 183 refused, 3 harmless, and 18 that get through by the indirect routes the PM accepted.
- The privacy reviewer did read it, and failed it on four routes with the path spelled out (`wget -qP .claude`, a call spread over lines). Its five line patch closed them and is in.
- The code reviewer found a bug this session had added: a line ending in an escaped pipe hid the `rm` on the next line.
- That pointed at a whole class, so the last check was a fuzz: random commands judged by the guard, then run in real bash. The first fuzz found nothing, and only because its random generator repeated itself; run on the copy with the known bug, it missed that too. Repaired, it found the known bug and a second one that is on `main` today (a quote inside a `# comment` hides the next line). Final version: 1.2 million commands, none through.

**The second lesson: a check that finds nothing has to be shown a known fault first.**

## Next

- The merge needs the PM's typed `merge`, since this edits the guard. A session already running keeps the old guard until it restarts.
- Watch the next day's sessions for a shell prompt, and for a session that gets stuck on a refusal. The replay cannot show how well a session recovers.
- The phone alert for a stuck session is still to build, on its own issue.
