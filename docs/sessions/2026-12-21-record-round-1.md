# Record, round 1: three ways to join Patterns and History

**Date:** 2026-12-21

**Outcome:** shipped via #1841, an exploratory mock round, `docs/culprit-record-mockups.html`, on [CUL-3316](https://linear.app/projectnyx/issue/CUL-3316). Artifact: https://claude.ai/artifact/Pqca7RHtvcEp98JKUWUszr (private to the PM). The four rulings it needs are in Linear on the `Waiting on PM` label.

## What the PM ruled

- History becomes **Record**, holding the Patterns dashboard and History together. This answers the tabs question of the Dec 6 Home round for that one tab. Care is not ruled.
- The Trends / Entries switcher drawn on Dec 6 is rejected.
- Record is opened to see if she's getting better, to check recent days and to find an entry. Vet prep was offered and not picked.
- AI in scope: a written summary, named chapters, notes on the chart. Asking questions of the record was offered and not picked.
- Look: same colours and fonts, new layouts, charts and motion.

## What was drawn

- **One page (team's pick):** the chart is the scroll bar for the entries; a thread runs from the playhead into the list's spine; six views share one chart and filter the list with it.
- **Zoom:** one square per day morphs from chapters to weeks to a week's entries.
- **Pull up:** the entries as a sheet with three stops over the Patterns cards.
- All three share the written summary (each number opens its entries), four chapters, four chart notes, search that draws its matches on the chart, and the shipped tab bar motion with three icon options.

## Worth knowing next time

- **The committed copy has placeholder clock times.** The repo is public and the page carries 1,657 entries. Dates, order, counts, foods and medicines are real; the times are an even spread. The artifact has the real ones: read the page from there before republishing, never publish the committed copy over it.
- Every day's counts were reconciled against the database before drawing (221 logged days, no mismatch), and each figure in the AI text was recomputed from the page's own data.
- Bringing the summary back unseats the Design v2 GA ruling of 2026-10-05 that nothing on Patterns calls a model. The guardrails in `docs/nyx-analytics-dashboard-requirements.md` §7 still bind.
- Not drawn: two pets, largest text, 320pt, a running trial, the bowl line, the daily look's rows, the detail screens. Round 2 owes them, plus homes for timing and top foods if One page wins.

## DoD

- Interactions driven in Chromium at 360, 390, 768 and 1440: no page errors, no sideways overflow. Not checked on a phone or in Safari.
- tests: N/A, no app code.
- Designer ✓ (principles 3, 5, 8, 9) · Data Scientist ✓ (counts reconciled) · Dr. Chen lens ✓ (no chapter title or note reads a quiet stretch as good; food and medicine notes each say they are not proof) · Trust & Safety ✓ (times withheld from the public copy).
