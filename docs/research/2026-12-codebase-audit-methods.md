# How teams audit a codebase, and what changes when agents do it

**Date:** 2026-12-14 · **Status:** 🧊 frozen point-in-time brief · **Issue:** CUL-3187
**Informs:** the `/audit` routine (`.claude/commands/audit.md`, `scripts/audit/`, `.claude/workflows/codebase-audit.js`).

This is evidence, not a decision. It records what four parallel web research reads and one local measurement pass found on 2026-12-14. The design that came out of it lives in the routine's own files.

**How to read the source marks.** *(read)* means a research agent fetched and read the page. *(snippet)* means it was seen only in search results. *(vendor)* means the author sells a product in the space. No claim here was taken from model memory. Reddit was closed to the search tool on the day, so there is no Reddit evidence in this brief.

---

## 1. What the repo measured on the day

Measured on `main`, 2026-12-14, by this session.

| Fact | Value |
|---|---|
| Source lines (`app`, `components`, `hooks`, `store`, `lib`, `constants`, `supabase/functions`, `widgets`; tests excluded) | about 335,000 |
| Test lines, same folders | about 340,000 in 1,125 test files |
| Source files over 1,000 lines | 59 |
| Largest file | `supabase/functions/generate-report/render.ts`, 13,671 lines |
| Most changed source files, all time | `generate-report/render.ts` (97 commits), `lib/sync.ts` (95, 6,433 lines), `generate-report/report.ts` (86, 8,844 lines), `app/log.tsx` (86), `app/(tabs)/profile.tsx` (85) |
| Commits | 1,729 since 2026-05-15 |
| Migrations | 131 |
| Linter, dead code tool, duplication tool configured | none |
| Exact duplication, source only (`jscpd`, 12 lines and 120 tokens minimum, tests excluded) | 25 clones, 817 lines, 0.41% |
| Unused files, exports and types (`knip`, zero config) | 87 files, 715 exports, 803 types, all untriaged; most of the 87 files are script entry points the tool was not told about |
| CI, green run, mean of the last 25 | 8.3 minutes |
| Instruction set headroom under `guards/claudeMdBudget.test.ts` | 5 bytes |

Both scanners ran with no repo configuration. `knip` needs `typescript` supplied to `npx` beside it.

---

## 2. Classic audit method

- **There is no standard.** Every published checklist is one consultancy's own. The areas they share: architecture fit, test confidence, CI and release, where debt sits, dependencies and licences, security, performance headroom. *(read: madewithlove, vendor)*
- **A practitioner's order of work:** ask people first ("what is the one area you are afraid to touch?"), then form a thesis from the manifest, schema and routes, then run tools in a fixed order: security, dependencies, size and complexity, data model, git history, tests. *(read: Piechowski)*
- **The deliverable that gets acted on is one page:** fix this week, fix this quarter, do not worry about it. An exhaustive list "puts the burden of prioritization back on" the reader. *(read: Piechowski)*
- **Agree what success means before starting,** and treat the output as "a plan and not its execution". *(read: thoughtbot)*
- **Hotspots.** A hotspot is the overlap of change frequency and complexity (lines of code is an accepted stand-in). "Complexity is only a problem when we need to deal with it." Change coupling is files that change in the same commit; coupling under 30% is ignored and thresholds need tuning per product. *(read: Tornhill, ACCU; code-maat README)*
- **Limits of hotspots, from practitioners:** lockfiles and generated files dominate raw churn, steady feature growth looks like instability, and squash merges change what a commit means. "A quick gut check to know which files to look at first, not a metric." *(read: Hacker News thread)*
- **Limit of all code metrics:** Google tested 117 candidate metrics; together they explained under 1% of the variance in the debt engineers reported. Their survey asks which debt *hindered* you, not which exists. *(read: Google technical debt paper)*
- **Session inference:** with squash merges and one AI author, ownership maps and bus factor carry no signal here, and coupling is measured per PR.

### Prioritising debt

- **Interest is paid only when code is modified.** "Crufty but stable areas of code can be left alone." *(read: Fowler)*
- **The same rule in numbers:** fix only when the cost of leaving it exceeds the cost of fixing it, weighted by the probability the component changes. *(read: SQALE via InfoQ)*
- **The business test:** "will this fix raise productivity and deliver business value right now? If I can't [say], then I don't pay it down." Large rewrites "fail or drag on much more often than they succeeded." *(read: Franco, Pragmatic Engineer)*
- **The exception:** rarely changed code with safety, security or availability exposure. *(weak source, consistent with GDS and Piechowski)*
- **A systematic review found no consensus on prioritisation factors.** *(read: arXiv 1904.12538)*

### Stopping regrowth

- **Fitness functions:** automated checks in the pipeline that measure distance from an architectural aim. *(read: Thoughtworks)*
- **Count ratchets:** a committed count of a banned pattern that fails when it rises or falls. Admitted weakness: it prevents growth and does not by itself remove anything. *(read: qntm)* Notion uses per-file allowed counts that decrement on fix, errors only, because warnings are ignored. *(read: Notion)*
- **Native support:** ESLint bulk suppressions, dependency-cruiser `--baseline` with shrink only mode, `knip --max-issues`. *(read)*

---

## 3. Audits run by agents

### Structures in use

- **Slice fan out:** a grep pre-filter, slices of five to eight files from one directory, each agent writing findings to its own file, then a second tier reading about twelve finding files each for cross-cutting patterns. 809 files in 29 minutes, with no verification step. *(read: lachiejames)*
- **Auditors plus refuters:** a 250,000 line audit ended with seven auditors and four agents told to disprove them. Fresh agents verifying from source alone confirmed 78%, partly confirmed 12% and invalidated 8%. *(read: bchtitihi)*
- **One refuter per major claim:** two of six "major" findings were refuted. *(read: ji_ai)*
- **Anthropic's reviewers** work on diffs, not whole repositories: parallel finders, a verification pass, a confidence threshold. *(read: claude.com, vendor, self-reported accuracy)*
- **A published debt audit skill** requires a "looks bad but is actually fine" section and bans rewrite recommendations. *(read: pyshine)*

### Failure modes, with the reported fix

| Failure | Evidence | Reported fix |
|---|---|---|
| Invented facts and counts | a library "not present" was in 11 files; 889 foreign keys reported, 15 real, surviving four rounds *(read: bchtitihi)* | file and line on every finding; grep before claiming; tools count, agents do not |
| Sampling | at 50 files per agent, agents skip files that "look fine" *(read: lachiejames)* | small slices; findings on disk |
| Not reproducible | three agents on one PR: 18% of comments raised by all three, 41% by one *(read: kenimo49)* | verification; treat a single agent's finding as a lead |
| Noise that adds code | repeated review rounds add defensive code *(read: Hacker News)* | a persisted won't fix list the next run reads |
| A verifier that agrees | a fresh model shares the finder's prior *(read: gde03)* | bias it to refute; hand it the claim and the code, not the reasoning; "confirmed" needs a tool artifact |
| Silent agent death | agents report with zero tool calls, or print instead of writing *(read: __declspec)* | a write or block contract; a tool use check |

Static analysis followed by model triage removed 94 to 98% of false positives on 433 alarms. *(snippet: arXiv 2601.18844)*

### Debt in code written by agents

- Duplicate blocks up 81% since 2023, refactored ("moved") lines down from 21% to 3.8%, error masking constructs up 47%. *(read: GitClear 2026, vendor, correlational)*
- Agents add mocks in 36% of test commits against 26% for people. *(snippet: arXiv 2602.00409)*
- Recurring patterns from practitioner posts: near duplicate helpers, guards for impossible inputs, type detours through `unknown`, tests that feed only valid input, placeholder subsystems left wired in, debug harnesses in shipping code, an 8,500 line file. *(read: builder.io, maximsaplin, ericmjl)*
- Nothing was found on abandoned feature flags.

### Scale, and the agent as a reader of the code

- Grep only agents degrade past about 400,000 lines; refactors complete partially. *(read: Sourcegraph, vendor)*
- "Agent legibility is the goal": short instruction files, lint errors that carry their own remediation, background agents opening small refactor PRs. *(read: OpenAI, harness engineering)*
- Each code health point was associated with 3.5 to 6.1% lower token cost for agent review, largely explained by file size. Observational. *(read: arXiv 2610.21914, vendor affiliated)*
- Agents break unhealthy code more often when refactoring it. *(read: arXiv 2601.02200)*
- Cleaner code gave the same pass rate with 7 to 8% fewer tokens. *(read: arXiv 2605.20049, vendor)*
- Nobody publishes tokens per change or time to fix as a tracked health number.

### Turning findings into work

- Characterization tests first; never let the agent rewrite a failing one; about 300 lines and three files per change. *(read: nazar_boyko)*
- Beware merging "coincidental duplication". *(read: SonarSource, vendor)*
- Dead code in order: files, then dependencies, then exports, one type per commit. *(read: knip docs)*
- Acceptance is "what new guarantee the program gained", not a warning that went away. *(read: builder.io)*

---

## 4. What a user can feel, and what code alone can show

- **Store thresholds:** Google Play flags a 1.09% user perceived crash rate and a 0.47% ANR rate. Apple targets a first frame within 400 ms and calls 250 ms of main thread delay a hang. Expo suggests cold start under 1.5 s at P90. *(read: Android vitals, WWDC 2019, Expo)*
- **Over 40% of unresolved App Review issues** fall under Guideline 2.1: crashes, placeholders, incompleteness. *(read: Apple)*
- **React Native case studies with causes visible in code:** Shopify (inline requires off, unvirtualised lists, screens waiting on every query), Coinbase (re-renders from a global context). *(read)*
- **Error handling is where the worst failures live.** In 198 studied failures of distributed systems, 92% of the catastrophic ones came from mishandled non-fatal errors, about 35% from trivial patterns such as empty or log only handlers. *(read: Yuan et al., OSDI 2014)* GitLab found about 70% of its `.catch` callbacks discarded the error. *(read)*
- **Sync:** classify failures as temporary or permanent, cap retries per item, key idempotency per operation, keep a dead letter state. Trello's team notes that last writer wins can erase unsynced edits. *(read: Atlassian, Android offline first guide)* No canonical sync correctness checklist exists.
- **The honest limit:** development mode numbers "measure your machine"; real figures need real devices or production telemetry. *(read: Expo)* A static audit finds causes and risks, not magnitudes.
- **Weak evidence, stated:** crash to rating and crash to uninstall figures are vendor surveys that contradict each other. No rigorous study linking startup time to retention was found.

| Dimension | A user feels it as | Assessable from code alone |
|---|---|---|
| Cold start | waiting on the splash screen | partly: causes, not numbers |
| Jank | stuttery scrolling | partly |
| Crashes and hangs | the app closes or freezes | partly: risk paths only |
| App and update size | slow install, data use | yes, by scripted bundle analysis |
| Swallowed errors | "it said saved, but it is gone" | yes |
| Offline and sync loss | lost entries | partly: logic yes, races need kill tests |
| Accessibility | unlabelled or unreadable screens | partly |
| Cloud and model cost, latency | slow reports | partly: patterns yes, spend needs billing data |
| Cost to change | slower fixes, more regressions | partly: file size and test time yes, outcomes no |

### What a good finding carries

- Internal audit's five parts: criteria, condition, cause, effect, recommendation. *(read: IIA)*
- Two axes per finding (severity and difficulty), a step by step scenario, a short term and a long term fix. *(read: Trail of Bits)*
- A one page summary led by the key findings; findings that share a root cause merged; the long tail in an appendix. *(read: IIA toolkit)* No source gives a number of findings to lead with.

---

## 5. Tool chain for this stack, verified 2026-12-14

| Job | Tool | Notes |
|---|---|---|
| Unused files, exports, dependencies | Knip (plugins for Expo, Expo Router, React Native, Jest, Supabase; none for Deno) | `depcheck` archived 2025, `ts-prune` stale, `unimported` deprecated. Expect false positives on `lib/` modules used only by Edge Functions, on `scripts/**/*.deno.ts`, and on the extra Jest configs |
| Duplication | jscpd | no authoritative threshold; scan tests separately |
| Cycles, hooks, floating promises, with no linter adopted | Oxlint, one binary, no config | type aware mode runs on the TypeScript 7 port; expect config friction |
| Cognitive complexity | Biome `noExcessiveCognitiveComplexity` | |
| Layering, orphans | dependency-cruiser, `--init oneshot` | `madge` is stale |
| Expo health | `expo install --check`, `expo-doctor` | |
| Bundle | `EXPO_ATLAS=true npx expo export`, then `expo-atlas` | the output inlines `EXPO_PUBLIC_` values |
| React Compiler readiness | `react-compiler-healthcheck` | the repo has not opted in |
| Database | Supabase advisors (CLI or MCP `get_advisors`), `supabase inspect db outliers` | `unused_index` is noise on a low traffic database |
| Tests | `jest --json` sorted by duration; `--randomize` for order dependence; Stryker only scoped and incremental | no norm exists for test to code ratio |
| Dependencies | `npm audit --omit=dev`, osv-scanner | never `npm audit fix --force` |
| Secrets | gitleaks, or TruffleHog with verified results only | |

Not applicable today: FlashList, Reanimated and expo-image are not dependencies. Squashing the migration history is not advised: the squash drops data changes, cron jobs and bucket rows.

One fetched page (Expo's React Compiler guide) carried embedded text addressed to agents. It was not acted on.

---

## 6. Where sources disagree

- **Metrics or judgement:** Tornhill treats hotspots as a prioritisation device; Google found metrics barely predict felt debt.
- **A separate debt list or the normal tracker:** SEI says separate; GDS says the normal tracker.
- **Whether ratchets reduce debt:** Notion reports steady one way progress; qntm says a ratchet only prevents growth.
- **Capacity rules:** Shopify reports a 25% rule working; Quizlet reports quarterly debt sprints failing.

---

## Sources

Classic method: madewithlove.com/guides/technical-due-diligence-checklist · piechowski.io/post/how-i-audit-a-legacy-rails-codebase · thoughtbot.com/blog/the-human-side-of-a-code-audit · kenkantzer.com/learnings-from-5-years-of-tech-startup-code-audits · accu.org/journals/overload/21/117/tornhill_1835 · github.com/adamtornhill/code-maat · codescene.com/blog/change-coupling-visualize-the-cost-of-change · news.ycombinator.com/item?id=47687273 · jimmyhmiller.com/pdfs/google-tech-debt.pdf · martinfowler.com/bliki/TechnicalDebt.html · martinfowler.com/bliki/TechnicalDebtQuadrant.html · infoq.com/articles/no-more-technical-debt · newsletter.pragmaticengineer.com/p/paying-down-tech-debt · gds-way.digital.cabinet-office.gov.uk/standards/technical-debt.html · arxiv.org/pdf/1904.12538 · thoughtworks.com/insights/articles/fitness-function-driven-development · qntm.org/ratchet · notion.com/blog/how-we-evolved-our-code-notions-ratcheting-system-using-custom-eslint-rules · eslint.org/blog/2025/04/introducing-bulk-suppressions · sei.cmu.edu/blog/5-recommendations-to-help-your-organization-manage-technical-debt

Agent run audits: dev.to/lachiejames/fan-out-auditing-making-ai-coding-agents-actually-read-your-entire-codebase-31ba · dev.to/bchtitihi/how-i-audited-250k-lines-of-legacy-code-with-11-ai-agents-in-one-week-4mfe · dev.to/ji_ai/11-claude-agents-audited-my-kit-2-major-bugs-were-fake-1jic · claude.com/plugins/code-review · claude.com/blog/code-review · pyshine.com/Tech-Debt-Skill-AI-Powered-Technical-Debt-Audit · github.com/peteromallet/desloppify · dev.to/kenimo49/i-asked-3-claude-code-sub-agents-to-review-the-same-pr-they-disagreed-on-41-of-the-comments-2m57 · news.ycombinator.com/item?id=50739728 · dev.to/gde03/why-ai-code-review-hallucinates-and-the-two-gates-that-fix-it-1778 · dev.to/__declspec/your-ai-subagents-are-lying-to-you-4-silent-failure-modes-oc4 · arxiv.org/pdf/2601.18844 · gitclear.com/the_ai_code_quality_maintainability_gap · arxiv.org/abs/2603.28592 · arxiv.org/abs/2602.00409 · builder.io/blog/de-slop-ai-generated-codebase · dev.to/maximsaplin/debloating-the-ai-grown-codebase-2om · ericmjl.github.io/blog/2026/3/29/undoing-ai-vibe-coded-slop-with-ai · metr.org/blog/2026-02-24-uplift-update · claude.com/blog/how-claude-code-works-in-large-codebases-best-practices-and-where-to-start · sourcegraph.com/blog/why-coding-agents-fail-large-codebases.md · openai.com/index/harness-engineering · arxiv.org/html/2602.11988 · arxiv.org/html/2605.20049 · arxiv.org/abs/2610.21914 · arxiv.org/abs/2601.02200 · factory.com/news/agent-readiness · dev.to/nazar_boyko/how-to-use-ai-safely-in-legacy-codebases-1cgc · sonarsource.com/blog/the-refactor-you-could-never-afford · knip.dev/guides/adopt-gradually

User impact: developer.android.com/topic/performance/vitals · developer.apple.com/videos/play/wwdc2019/423 · expo.dev/articles/app-performance-and-reliability/catch-performance-regressions · developer.apple.com/distribute/app-review · shopify.engineering/improving-shopify-app-s-performance · discord.com/blog/supercharging-discord-mobile-our-journey-to-a-faster-app · coinbase.com/blog/optimizing-react-native · usenix.org/conference/osdi14/technical-sessions/presentation/yuan · typescript-eslint.io/rules/no-floating-promises · gitlab.com/gitlab-org/gitlab/-/issues/394700 · atlassian.com/blog/atlassian-engineering/sync-failure-handling · developer.android.com/topic/architecture/data-layer/offline-first · newsletter.getdx.com/p/measuring-and-managing-tech-debt · blog.pragmaticengineer.com/tech-debt · shopify.engineering/technical-debt-25-percent-rule · linear.app/now/zero-bugs-policy · arxiv.org/abs/2203.04374 · internalauditor.theiia.org/en/articles/2023/february/the-five-attributes-approach · trailofbits.com/anatomy-of-a-report

Tool chain: knip.dev/reference/plugins/expo-router · knip.dev/reference/plugins/supabase · github.com/depcheck/depcheck · github.com/kucherenko/jscpd · oxc.rs/docs/guide/usage/linter/type-aware.html · biomejs.dev/linter · github.com/sverweij/dependency-cruiser · docs.expo.dev/guides/analyzing-bundles · docs.expo.dev/guides/react-compiler · callstack.com/ebook/the-ultimate-guide-to-react-native-optimization · supabase.com/docs/reference/cli/supabase-db-advisors · github.com/supabase/splinter · supabase.com/docs/guides/functions/limits · jestjs.io/docs/cli · stryker-mutator.io/docs/stryker-js/incremental · google.github.io/osv-scanner/usage · github.com/gitleaks/gitleaks · github.com/trufflesecurity/trufflehog
