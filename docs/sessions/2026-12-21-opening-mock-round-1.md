# The opening, mock rounds 1 and 2: what the app shows from launch to Home

**Date:** 2026-12-21

**Outcome:** shipped via #1840 ([CUL-3305](https://linear.app/projectnyx/issue/CUL-3305)). A design round: one mock page, no app code.

## What the PM asked for

Invest in the opening screen, try motion again after past tries "felt wrong or off", consider holding it for a few seconds, and get the most out of the design and motion agents.

## What was found about today

- **Two different logos.** A scratch prebuild shows iOS draws the splash image at 100pt, so its moon is 64pt wide and upright. The Landing's is 114pt wide and tilted. It nearly doubles, turns and hops in one frame.
- **A signed in owner passes through the Landing** on every cold start, then Home pushes in from the right, unfinished, with the pet last.
- **Signed out, the moon jumps about 140pt** when the buttons mount.

Sizes are measured. The replay's timings are estimates from the code; nothing was filmed on a phone.

## How the round was run

- Five specialists worked apart: a product designer, a title designer, a motion designer, an engineer (feasibility) and a researcher (platform rules, app reviews). One shared stage drew every idea as a pure function of time, so each could be played, slowed, scrubbed and photographed.
- All three designers found, alone, that the bite out of the moon is the pet.
- The lead direction joined the title designer's story to the product designer's dawn.
- Three critics with no stake then judged the frames: an awards juror, an animation supervisor who measured every frame, and a simulated owner read. A fourth checked the revised version and the page cold.

## What changed because of the critics

- **The cat now ducks before the photo appears.** The first version faded a drawn silhouette into the photo. It only lined up because the photo was painted to match; a real photo showed four ears.
- **She peeks over the moon's edge** instead of filling it, which moved the drawing away from GitHub's logo.
- **Her face stays above the dusk veil** as she lands. It used to wash out for about half a second.
- **The dog is a different drawing.** The cold check read the folded ears as a bat, and the main owner has a dog. It now comes up nose first in profile.
- **The teal dot falls with the bite and goes out**, so nothing hangs under her chin.
- **The ear swings** instead of hinging, the rise travels with the night, and the short version no longer flashes.

## Open, for the PM

Four calls, drawn on the page and posted on the issue: which opening, how often the long one plays, one line added to Principle 9, and whether to try it on a phone before building.

## Known limits

- No phone has played it. Feel, smoothness and brightness in a dark room are unproven.
- Both animals want an illustrator. The redrawn dog and the final cat have had no fresh reader.
- The owner read is simulated. Its strongest warning, an owner whose pet has just died, rests on [CUL-1684](https://linear.app/projectnyx/issue/CUL-1684) landing first.
- Any opening needs Home ready from the phone's own storage first ([CUL-303](https://linear.app/projectnyx/issue/CUL-303), [CUL-721](https://linear.app/projectnyx/issue/CUL-721), the pet's photo, and a ruling on the Signal's first paint).

## Round 2, the same day: The night folds away

**The PM's reaction to round 1:** "looking great", with one objection: the logo mixed in with the dog and cat is "misaligned w/ the branding". They liked *Left behind* and *The night folds into the button*, freed the logo and the whorl for redesign, and asked how confident we are that we can execute, since "we've sort of had this idea in the past and sort of butchered the execution".

**We should have caught the brand point.** `docs/culprit-icon-brand-direction.md` has kept paw, ears and tail out of the primary mark since 2026-07-08, and round 1 recommended ears growing out of it.

**What round 2 is.** One proposal, the two liked openings joined. A thin moon fills into the exact app icon and draws into the dot, the night folds into the + button edged with one crescent of moonlight, and the dot is left behind and lands under Home. Only the icon's colours are used.

- **Ruled out on the way:** a moon lying on its back (reads as a smile or a bowl), lavender bands (not brand colours), three nested bands, a full size copy of the icon closing round the dot, the word Culprit in a daily opening, a new app icon (two redraws, no gain at icon size).
- **The eye:** a cold critic read the banded version as an eyeball (cream, indigo iris, dark pupil), which would have repeated the PM's complaint. Two fixes still read as an eye to fresh readers who were not told what to look for. The cause is general: inside the icon the bite is the colour of the background, but over a light Home it shows as a disc, so a ring round it or a dot near its centre makes a pupil. The final version keeps the crescent thin and open and gets the dot out of the night early. The last blind reader saw a giant crescent moon, no eye in the fold, and scored it 8 out of 10 for belonging to the icon.
- **One moon:** the opening uses the app icon's upright moon. The tilted one in `CulpritMark` would follow.
- **Measured on the final frames:** pieces change only transform and opacity. The last frame is pixel identical to Home and both lengths share a first frame. Worst brightness step per 33ms is 9.9% long and 13.3% short, against 32.5% for today's opening.
- **Position fix:** the + is centred at (341, 752) and the tab dot at (49, 826) on a 393 by 852 phone, from `lib/fanBudget.ts` and `NyxTabBar.tsx`. Round 1 drew both too high.

**The confidence question, from the record.** An engineer agent read the history and built an earlier cut of round 2 as a real React Native component. It matched the mock in a browser; no phone has run it.

- The July ring pulse animated an SVG group, which iOS does not move on the native driver, so tests passed on a frozen drawing (#325, #341). Then its loop stuttered, restarted from JavaScript every 2.6s (#420). It was retired 16 days after the first build (#478).
- Sign off on a real phone is recorded for the + turn (#926) and the meal card (#1142), and not for the tab bar motion (#1756, #1761) or most other autumn motion.
- Judgement, not measurement: 88% that it runs smoothly, 75% that it opens onto a finished Home once Home's data is kept on the phone (near zero today), 30% that it feels right on the first phone build and about 75% by the third. Multiplied, about two in three that the motion lands and about even that all of it ships as drawn.

**Ruled (PM, 2026-12-23):** "I think this looks good." The three calls were not answered one by one, so each takes its recommendation, open to a veto: try it on a phone first, no name in the daily opening, the long one once a day in daytime. The requirements are filed as their own issue for a separate session: [CUL-3345](https://linear.app/projectnyx/issue/CUL-3345), a hidden test screen over the real Home. Nothing is built in the app. Watch on the phone: the handover from the small moon to the big one, which can look like a cut in stills, and the dot crossing Home's text as it falls.

**For the build:** [CUL-303](https://linear.app/projectnyx/issue/CUL-303) was cancelled as stale on 2026-12-12 and needs reopening if this goes ahead. The app's own + and tab dot must hide and take over at the end. The night's sky is clipped to a circle in the mock; a baked round image avoids that on iOS.
