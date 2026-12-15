# Codebase audit: the research, then the `/audit` command

**Date:** 2026-12-14
**One thing:** P3 L1 — Debt costs interest only where the work keeps going, so the audit ranks by change, not by mess · check: pending

Interactive session for [CUL-3187](https://linear.app/projectnyx/issue/CUL-3187), DISCOVERY then BUILD. The PM asked for a routine in the family of grooming, quick wins and `/sweep`: technical lenses read the whole codebase and say where it can be made more efficient, what to refactor and where the debt is, research first. Shipped via #1763 as [CUL-3192](https://linear.app/projectnyx/issue/CUL-3192), the first of two sub-issues. The first run and its retro are [CUL-3193](https://linear.app/projectnyx/issue/CUL-3193), a separate session by the PM's ruling.

## What shipped

- **The research brief**, `docs/research/2026-12-codebase-audit-methods.md` 🧊. Four isolated research lanes (the classic audit, agent-run audits, the tool chain for this stack, what users feel), each source marked read, snippet or vendor, plus this repo measured the same day. Evidence only; the decisions are the command's.
- **`scripts/audit/`**, the rules as code. `hotspots.ts` ranks files by recent changes times size and finds files that change together. `findings.ts` says what a finding must hold, ranks by payoff over effort, keeps a ledger of what was ruled and drafts one suggested issue per class. `report.ts` renders the page. `cli.ts` and `collect.sh` run the tools and build the evidence pack. 37 tests.
- **`.claude/workflows/codebase-audit.js`**, the orchestration: lenses read small slices from one measured pack, a refuter per lens sees only the claim and the code, a synthesis groups survivors into classes, a completeness critic names up to four gaps, and those are read and refuted too.
- **`.claude/commands/audit.md`**, the ritual: claim, measure, seat, run, the lead's pass, the page, stop for the PM's word, PR.

## The four rulings (PM, 2026-12-14)

1. **Rank by payoff over effort.** No audience goes first; each finding still names who feels it. The team had recommended owners and vets first.
2. **A report plus suggested issues, never a project.** A project is a separate ask.
3. **Production reads: advisors, query statistics and function timings, read only.** Never a table row.
4. **The first run is a full baseline**, in its own session.

## Team calls made in the build

Each is the Dir. of Engineering lens's, logged on [CUL-3192](https://linear.app/projectnyx/issue/CUL-3192).

- **Harm leads, above payoff over effort.** A finding that can lose data, quiet a warning or leak sits in its own section at the top and is the PM's to rule. Ruling 1 orders everything else. The option not taken: rank harm by the same ratio as the rest, which would let a cheap tidy outrank a costly safety fix.
- **No health score.** The brief's strongest negative result: Google's 117 candidate metrics together explained under 1% of the debt its engineers reported. The page prints counts with their change since the last run and no composite.
- **Suggested issues are drafted, never filed, until the PM types `file`.** One per class, only from confirmed findings, and a class already in Linear becomes a ledger entry and not a second issue.
- **A confirmed finding needs a tool's output.** A refuter's opinion alone is "plausible". A missing verdict is "unverified", never "refuted".
- **Performance read from code is always marked as read**, with the device check that would measure it. A code-only audit finds causes, never magnitudes.
- **No line for `/audit` in CLAUDE.md.** That file sits exactly on its byte ceiling, and the command's own description makes it discoverable.

## What the pack already says

`collect.sh` and `cli.ts pack` ran for real against `main` at `d6b1d17d5`. These are counts, not findings; nothing has been read by a lens or refuted.

- 335,550 source lines in 972 files; 59 source files over 1,000 lines. `supabase/functions/generate-report/render.ts` is 13,672 lines and changed 64 times in 90 days, the top hotspot by a wide margin. Then `report.ts`, `generate-signal/detection.ts`, `lib/sync.ts`, `lib/vetVisits.ts`.
- 1,518 unused exports and types, 4 files nothing imports, 0.4% duplication, 0 import cycles, 42 hook dependency warnings.
- 63 discarded promises, 3 empty catches, 8 `as any`, 938 console calls.
- 19 vulnerabilities in production dependencies (2 critical, 7 high) by `npm audit`. Unread: most `npm audit` hits in an Expo app sit in build tooling, so the first run decides which reach the phone.
- 12 PRs touched more than 30 files and are left out of the coupling count, as the method prescribes.
- Not measured yet: slow tests and the Supabase advisors.

## Proof

- `npx tsc --noEmit` clean. Full `npm test`: 972 suites, green after the fix below.
- **Mutation proof, nine breaks, each turned a test red and green again on restore:** the refuter shown the reader's evidence; harm no longer leading; an invented file passing validation; a confirmed finding with no tool output standing; the ledger ignored; the agent count off by one; a missing verdict read as confirmed; owners ranked first; a wide changeset kept in coupling.
- The workflow runs in the tests against a fake `agent`, so its plumbing is covered: one reader per slice, the refuter prompt never carries the reader's evidence, an unread file is logged, the reported agent count equals the calls made.
- **Not proven: a real run.** No agent has read this codebase through the workflow. That is [CUL-3193](https://linear.app/projectnyx/issue/CUL-3193), and the retro there is the first evidence of what the routine gets wrong.

## The instruction budget

The command is 3,808 bytes and the instruction set had 5 bytes of headroom under its ceiling. Paid by moving thirteen measured accounts out of the groomer skill, word for word, into `docs/engineering-lessons.md` §P-21: the incident and the numbers behind each rule. The skill keeps every rule, its enforcement and a pointer. Two restated clauses were dropped where the rule stands in full a few lines away (clause 1's "attachment plus a second signal" inside step 2, and the kept list's contents inside "Why this exists"). The four guards that read the skill stay green. No ceiling moved.

## Along the way

- Two tests in `components/log/SimpleEventConfirm.test.tsx` (from #1760) failed whenever they ran within three hours of local midnight: they move the clock three hours on and compared a line that starts "Today", which correctly becomes "Yesterday". CI on `main` was green only because its runs fell outside that window. The tests now leave the day word out of what must not move. Proven by removing the guard they protect: both still go red.

## Persona lines

Dir. of Engineering ✓ (rules as tested code, no new dependency, tools run through `npx` at pinned majors) · Data Scientist ✓ (no composite score; "not measured" never prints as zero; basis marked measured or read) · Trust & Safety ✓ (the one production query is committed, selects statement text and timings only, and keeps only the statement kinds whose constants the statistics view strips, checked in a local Postgres; agents never call Supabase) · QA ✓ (mutation proof above) · Product Owner ✓ (class issues, the ledger, Linear dedupe before filing) · Designer, Dr. Chen, Jordan, Sam N/A (no owner or vet surface).

Future self: yes in twelve months, on one condition. The ledger and the vitals file are what make run two cheaper than run one; if runs stop being recorded there the routine decays into a one-off report. The command's step 5 and 6 write both.

## Teach

### One thing — debt costs interest only where the work keeps going (P3, L1)

Think of a messy garage and a messy kitchen. The garage can stay messy for years at no cost, because nobody cooks in it. The kitchen costs you every single day. Code is the same: a tangled file nobody touches costs nothing, and a tangled file changed every week taxes every change. So the audit does not rank by how messy a file is. It ranks by mess multiplied by traffic.

The real line, from `scripts/audit/hotspots.ts`:

```ts
.map((s) => ({ ...s, score: s.revsRecent * s.loc }))
```

`revsRecent` is how many times the file changed in the last 90 days (traffic). `loc` is its length in lines (a rough stand-in for mess). Multiply them and the report file, 13,672 lines and 64 changes, lands first, while a longer file nobody has touched since summer scores zero. This is opportunity cost: an hour spent tidying the garage is an hour not spent on the kitchen.

**Check:** a 6,000 line file was last changed in June. A 900 line file changed 40 times this quarter. Which one does the audit put first, and why?
