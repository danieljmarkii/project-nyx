# Record, rounds 1 to 3, the requirements and the project: joining Patterns and History

**Date:** 2026-12-21 and 2026-12-22

**Outcome:** shipped via #1841 on [CUL-3316](https://linear.app/projectnyx/issue/CUL-3316): the build ready mock (`docs/culprit-record-mockups.html`, round 3), the requirements (`docs/nyx-record-requirements.md` v1.0) and three new `linear.sh` commands. The Linear project *Record: Patterns and History on one page* holds 20 rows. Artifact: https://claude.ai/artifact/Pqca7RHtvcEp98JKUWUszr (private to the PM). Three questions wait on the PM, on [CUL-3323](https://linear.app/projectnyx/issue/CUL-3323).

## Round 1: what the PM ruled

- History becomes **Record**, holding the Patterns dashboard and History together. This answers the tabs question of the Dec 6 Home round for that one tab. Care is not ruled.
- The Trends / Entries switcher drawn on Dec 6 is rejected.
- Record is opened to see if she's getting better, to check recent days and to find an entry. Vet prep was offered and not picked.
- AI in scope: a written summary, named chapters, notes on the chart. Asking questions of the record was offered and not picked.
- Look: same colours and fonts, new layouts, charts and motion.

## Round 1: what was drawn

- **One page (team's pick):** the chart is the scroll bar for the entries; a thread runs from the playhead into the list's spine; six views share one chart and filter the list with it.
- **Zoom:** one square per day morphs from chapters to weeks to a week's entries.
- **Pull up:** the entries as a sheet with three stops over the Patterns cards.
- All three share the written summary (each number opens its entries), four chapters, four chart notes, search that draws its matches on the chart, and the shipped tab bar motion with three icon options.

## Worth knowing next time

- **The committed copy has placeholder clock times.** The repo is public and the page carries 1,657 entries. Dates, order, counts, foods and medicines are real; the times are an even spread. The artifact has the real ones: read the page from there before republishing, never publish the committed copy over it.
- Every day's counts were reconciled against the database before drawing (221 logged days, no mismatch), and each figure in the AI text was recomputed from the page's own data.
- Bringing the summary back unseats the Design v2 GA ruling of 2026-10-05 that nothing on Patterns calls a model. The guardrails in `docs/nyx-analytics-dashboard-requirements.md` §7 still bind.
- Not drawn: two pets, largest text, 320pt, a running trial, the bowl line, the daily look's rows, the detail screens. Round 2 owes them, plus homes for timing and top foods if One page wins.

## Round 2 (Dec 22): One page alone

The PM loved the tappable icons, the slider and the bigger text, and asked whether entries open, whether Noticed shows, and whether the icons scale. The next mock had to be clean, with no round 1 in it.

- **Entries open.** Each row pushes the detail screen, plus two new things: "Around it" (what was logged just before and after) and arrows to the earlier and later entry of the same kind. No real health photo was pulled into the page; stand ins say so.
- **Noticed has an icon and a view.** One line per word marked, one dot per day marked. Looks are still never counted, and a blank day is never called a miss.
- **Notes show in rows and search**, but only when they say more than the label (38 of 71). [CUL-848](https://linear.app/projectnyx/issue/CUL-848) gates building it.
- **It scales by scrolling.** A symptom earns an icon after three entries, or one in the last two weeks; order never shuffles. All gives each further symptom its own lane. Shown on Biscuit, a made up dog with eleven icons.
- **Timing and top foods have a home:** cards at the head of each view.
- The text sizes are the app's own 15 and 13; History today is 13 and 11.

**The committed copy** also replaces note text and keeps only the two AI reads the page opens. The artifact has the real ones.

## Round 3 (Dec 22): build ready

The PM reacted to round 2 with love and answered both questions: AI may read notes, and the written summary is worth attempting, to be killed if it isn't valuable.

- **Added:** the page with and without AI, a warning strip in fixed words, go to a date, a count line under the chart, and every missing case (new pet, loading, failed, offline, trial, long record, two pets, 320pt, largest text).
- **Two older rulings turned up that the round 2 questions had not named.** Oct 7 (CUL-1630): no model writes a summary for a pet with a safety warning, which is Nyx today. Nov 29 (CUL-848): Ask stops reading notes. Both are asked again by name on CUL-3323, and both stand until answered. The lesson: search the issue behind a question for rulings before asking it.

## The requirements and the project

- Two switches, so the page goes live without waiting on the AI and the AI can be removed without touching the page.
- 11 of 20 rows need no answer. The planner (`scripts/dispatch/cli.ts plan`) reads the page and offers PR-02, PR-01 and PR-10 first.
- **Phrasing matters to the planner:** a note that says *shared* or *column* is read as a privileged verb or a migration. The page's words were changed, not the script.
- `linear.sh` could not make a project, so it gained `project create`, `project milestone` and `project link`, each writing nothing when a lookup fails.

## DoD

- Interactions driven in Chromium at 360, 390, 768 and 1440: no page errors, no sideways overflow, both rounds. Not checked on a phone or in Safari.
- tests: `scripts/linear` and every suite in `guards/` pass; no app code.
- Designer ✓ (principles 3, 5, 8, 9) · Data Scientist ✓ (counts reconciled) · Dr. Chen lens ✓ (no chapter title or note reads a quiet stretch as good; food and medicine notes each say they are not proof) · Trust & Safety ✓ (times, note text and reads withheld from the public copy).
