# The short sheet: a weight, logged over the page you're on

**Date:** 2026-12-25
**One thing:** T2 L1 — The sync queue: a weight is saved when the phone has it, so an Undo has to wait its turn behind the save on the way to the server · check: pending

**Outcome:** shipped via #1856 ([CUL-3352](https://linear.app/projectnyx/issue/CUL-3352)).

## What shipped

- Weight opens as a short sheet from the plus, *More events*, the profile card and the Patterns card. The full screen stays for the widget's log button.
- The sheet has the number, where the last one came from, the time, and the save. *Change* swaps the number pad for a date wheel in the same sheet.
- *At the vet* offers the time of a visit booked for today, once that time has passed.
- A number a long way from the last one gets a line asking for a check. It never stops the save. The full screen has it too.
- After a save, the sheet shows Undo and *See it in History*, then closes by itself.
- Both screens now use one save. It is done once the weight is on the phone; it used to wait for the server.
- The profile and Patterns cards show the new weight at once.

## What the checks found

- **Two weights logged *At the vet* tied.** The vet report could keep the wrong one and hide a loss. The later entry now sorts last. An edit can still make a tie: [CUL-3378](https://linear.app/projectnyx/issue/CUL-3378).
- **Four ways to lose what the owner meant,** all fixed: closing while the save was landing, a slow server write arriving after Undo, the new History button cancelling an Undo, and a typed profile weight that Undo didn't bring back.
- **On `main` already,** an older weigh in can replace a typed profile weight: [CUL-3379](https://linear.app/projectnyx/issue/CUL-3379).
- **Through the sheet, a weight was celebrated,** in gold. A weight is never good or bad news here, so it is calm.
- **At the largest text on a 320pt phone,** the close button, *Change* and the History button ran off the edge. They fit now, measured on the web build.

## Decided here

The team calls are on the issue: the History button's wording waits for Record's switch, *At the vet* waits for its time to pass, and the saved line stays 5 seconds.

Nothing here has been seen on a phone yet. The number pad, the wheel and VoiceOver wait for the next cut's sitting.

## Teach

### One thing — Saved here first, sent after (T2, L1)

When you log a weight, the phone writes it down and says *Saved*. Sending it to the server happens a moment later, in the background. That makes the save instant, but it means two messages about one weight can be on their way at once: "her weight is 81" and then "take that back". If the second arrives first, the server has nothing to take back, and then the wrong 81 lands and stays.

**Like:** posting a letter, then posting a second one that says to ignore the first. It only works if they arrive in order, so you hold the second until the first is delivered.

**In today's work:** `lib/weight.ts`

`if (saveInFlight) void saveInFlight.then(sendReconcile);`: "if the save is still on its way, send the take back only after it gets there."

**Why it matters to you as PM:** "instant" and "undo" are each easy alone. Together they need a rule about order, which is why a small Undo button can take real work.

**Check:** you log 81 by mistake with no signal, tap Undo, and get signal back an hour later. What should the profile on your partner's phone say, and what would go wrong if the two messages were sent in the wrong order?
