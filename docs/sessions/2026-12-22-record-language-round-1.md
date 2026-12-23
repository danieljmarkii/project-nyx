# Record's language, then Noticed as one box

**Date:** 2026-12-22 and 23

**Outcome:** shipped via #1846 on [CUL-3344](https://linear.app/projectnyx/issue/CUL-3344): one mock round, `docs/culprit-record-language-mockups.html`. Artifact: https://claude.ai/artifact/8NwzoExbB5cwxe1fyuoYcU (private to the PM). The PM took none of its options. A second round followed on [CUL-3347](https://linear.app/projectnyx/issue/CUL-3347): `docs/culprit-noticed-mockups.html`, artifact https://claude.ai/artifact/Kr1xAkJ5K3CSamkfxFGREC (private to the PM). Two decisions wait on it. No app code.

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

## The PM's reaction, Dec 23

The food page is "a nice design", but Record already holds all of it, so it is not pursued, and neither Home direction was picked. The PM raised three things instead: weight in the plus menu, vet visits as a tab, and taking Noticed further. They lean toward the last.

## Round 2: Noticed as one box

- **The case for it.** Nyx has 21 Noticed answers since September with a note on none, and 71 notes on other entries. Eight are about her ear and no screen has ever put them together.
- **The box.** Type anything or tap a word. Words the phone knows light up and bring their chip forward ("playful" finds Lively, "not as playful" finds Off). Save writes the note first. AI then offers what it missed, one tap each. Notes on the same thing come back as a dated page in the owner's words, in Record and on the vet report.
- **The mock's phone is live.** It takes any sentence. A word list reads it, or Claude does if the viewer turns that on.
- **Decisions:** the shape on Home (box first is our pick) and how far it goes (all three steps). Steps 2 and 3 wait on [CUL-3323](https://linear.app/projectnyx/issue/CUL-3323) question 2.
- **It builds on** [CUL-2162](https://linear.app/projectnyx/issue/CUL-2162), the October composer round, and keeps every safety rule that round's critique held. The PM's last word there, that it did not feel AI forward, had gone unanswered.
- **Weight:** our answer is yes, on the first plus menu now, and the profile card goes once Record's Weight view ships. [CUL-288](https://linear.app/projectnyx/issue/CUL-288) asked for this and was closed in October's cleanup.
- **Vet visits:** our answer is a Care tab (visits, medicines, files, questions to ask), the one [CUL-3007](https://linear.app/projectnyx/issue/CUL-3007) proposed, in its own round.

## Worth knowing next time

- **Don't draw a screen that restates what Record holds.** That is what sank round 1.

- **Today's Home cannot show Nyx's weight warning.** The server writes the `weight_loss` finding, but `lib/signalTitle.ts` has no title for it, so `SignalZone` filters it out. Already tracked on [CUL-1414](https://linear.app/projectnyx/issue/CUL-1414) and [CUL-1946](https://linear.app/projectnyx/issue/CUL-1946); Record adds it through [CUL-3333](https://linear.app/projectnyx/issue/CUL-3333).
- **The committed copy has placeholder clock times**, the same ones as the committed Record mock. The artifact has the real ones. Never publish the committed copy over it.
- The data is the Record round's snapshot. One meal was logged later on Dec 21, so the page says 118 meals since the visit and the database says 119.
- `.brief p` and `.brief b` from the Record page's chrome recolour text inside a phone placed in a brief. Scope them to direct children when reusing that CSS.

## DoD

**Round 2:** all eight examples and four typed sentences driven in Chromium, the Claude read tested against a stand in that returned bad keys and a failure, page loaded at 360, 390, 720 and 1280 with no errors and no sideways overflow. The live Claude read has not been run for real. Not checked on a phone or in Safari. No real note text or clock time is in the public copy. Designer ✓ (principles 1, 3, 5, 8) · Dr. Chen lens ✓ (tried "No vomiting today", offers nothing; a refused meal stays red; the call line comes from the app's fixed words) · Trust & Safety ✓ (the report cue stays at the field).

**Round 1:**

- Every button on the page driven in Chromium at 1280, and the page loaded at 390, 700 and 1280: no page errors, no sideways overflow. Not checked on a phone or in Safari.
- tests: N/A, a mock and a record, no logic. The theme guard is the one that reads mocks.
- Designer ✓ (principles 1, 3, 5, 8, 9) · Data Scientist ✓ (per food entries and marks matched to the database by day) · Dr. Chen lens ✓ (refusals never fold or soften, an unmarked meal is never counted as finished, counts carry days logged) · Trust & Safety ✓ (0 of 221 days in the public copy match the real times).
