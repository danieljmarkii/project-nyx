# Record's language on the food page and Home, round 1

**Date:** 2026-12-22

**Outcome:** shipped via #1846 on [CUL-3344](https://linear.app/projectnyx/issue/CUL-3344): one mock round, `docs/culprit-record-language-mockups.html`. Artifact: https://claude.ai/artifact/8NwzoExbB5cwxe1fyuoYcU (private to the PM). Three decisions wait on the PM, drawn at the end of the page. No app code.

## The ask

The PM chose "set the bar for the design of the app" for Record, then asked what the rest of the app should take from it. The answer was five ideas, and the PM picked the two screens to test them on: "Draw food page & Home".

1. A page tells a story before it offers a form.
2. A number opens what it counts.
3. Time follows the pet's life ("since her visit"), not the calendar.
4. Fewer boxes; words and charts straight on the page.
5. Serif for what Culprit writes, sans for what the owner logged.

Staying in Record: the draggable chart, the icon row, the AI summary. Logging gains no step.

## What was drawn

Each screen as it is today beside the new one, both on Nyx's record up to Dec 21.

- **The food page:** the sentence, the week chart, the days, how much she ate, her chapters, the facts. Today's form sits behind Edit. Harder cases: a treat she refused, a food not logged since July, one just added, one two pets share.
- **Home:** the warning, the sentence, the last two weeks hour by hour, the daily question, then today and yesterday on Record's thread. Harder cases: a morning with nothing logged, a trial running while another pet needs a call, a pet who isn't eating, the second day.
- **The three decisions:** what the food page opens on (story, or today's form with one line), what leads Home (what needs attention, or the day), and whether this Home replaces the five from [CUL-3007](https://linear.app/projectnyx/issue/CUL-3007).

## Worth knowing next time

- **Today's Home cannot show Nyx's weight warning.** The server writes the `weight_loss` finding, but `lib/signalTitle.ts` has no title for it, so `SignalZone` filters it out. Already tracked on [CUL-1414](https://linear.app/projectnyx/issue/CUL-1414) and [CUL-1946](https://linear.app/projectnyx/issue/CUL-1946); Record adds it through [CUL-3333](https://linear.app/projectnyx/issue/CUL-3333).
- **The committed copy has placeholder clock times**, the same ones as the committed Record mock. The artifact has the real ones. Never publish the committed copy over it.
- The data is the Record round's snapshot. One meal was logged later on Dec 21, so the page says 118 meals since the visit and the database says 119.
- `.brief p` and `.brief b` from the Record page's chrome recolour text inside a phone placed in a brief. Scope them to direct children when reusing that CSS.

## DoD

- Every button on the page driven in Chromium at 1280, and the page loaded at 390, 700 and 1280: no page errors, no sideways overflow. Not checked on a phone or in Safari.
- tests: N/A, a mock and a record, no logic. The theme guard is the one that reads mocks.
- Designer ✓ (principles 1, 3, 5, 8, 9) · Data Scientist ✓ (per food entries and marks matched to the database by day) · Dr. Chen lens ✓ (refusals never fold or soften, an unmarked meal is never counted as finished, counts carry days logged) · Trust & Safety ✓ (0 of 221 days in the public copy match the real times).
