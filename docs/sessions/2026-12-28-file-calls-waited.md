# 2026-12-28 · A chosen video saves: every file copy is waited for

**Date:** 2026-12-28

**One thing:** D3 L1 — Reading a test: a stand-in kinder than the phone can only tell you what you hoped · check: pending

**Outcome:** shipped via #1880 ([CUL-3372](https://linear.app/projectnyx/issue/CUL-3372)). A video chosen for a log saves, and a vet paper opened on a second phone opens again.

## What happened

The PM chose a video for the December 14 vomit log and the app said "That video didn't save here." The log was on the server and healthy, and no account had a single saved clip.

The file library made copy and move finish later in version 56, and write in version 58. The app still treated them as finished at once. The save looked for its copy before it had landed, found nothing, and gave up. With a stand-in that copies late, 3 of 3 saves failed; with the copy waited for, 3 of 3 passed.

## What shipped

| Where | Change |
|---|---|
| Phone clips | The long video copy is waited for. A sign-out during it stops the save before a frame is drawn, and leaves no file |
| Photos, vet papers, the report PDF, the share token, the widget, the capture inbox | The finish-now form of each call, because the code around them relies on nothing happening in between |
| Vet papers already recorded wrongly | A path with no file reads as not on this phone, so the page is fetched and saved again |
| Tests | The stand-ins finish late, as a phone does. Dropping the one wait now turns 177 tests red; before, all 188 clip tests passed over code that could not save a clip |
| Guard | `guards/fileCallsWaited.test.ts` fails the build on a file call nobody waits for. It reads the list of such calls off the library's own types |

## What was built and taken back out

A paper opened on a second phone and then renamed or deleted there left a change that failed 25 times and was given up on. I built a repair for those stuck changes. Three reviews broke it, each time a different way:

1. A phone that was offline still used up its tries.
2. Letting go of every stuck change would let an old rename undo a deletion made since on another phone.
3. Letting go of deletions only would let an old deletion wipe out later work on that paper.

It was more than the issue asked for, and it needs to read the server before it sends anything. It left this change, `lib/sync.ts` is what `main` has, and [CUL-3427](https://linear.app/projectnyx/issue/CUL-3427) holds the design, the three breaks and the commits.

## Left

- **The device check is the PM's:** a video saves and plays on a phone.
- [CUL-3427](https://linear.app/projectnyx/issue/CUL-3427): stuck deletions of vet papers.
- [CUL-3424](https://linear.app/projectnyx/issue/CUL-3424): after an app update, an unsent photo may be looked for in the old folder. Not seen on a phone yet.
- [CUL-3295](https://linear.app/projectnyx/issue/CUL-3295): two rarer sign-out moments around a clip save, added as a comment.
- The PM's own phone log was never read; the cause was reproduced in tests.
