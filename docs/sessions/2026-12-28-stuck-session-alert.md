# 2026-12-28 · A stuck session reaches the phone (Workflow v3 PR-03)

**Date:** 2026-12-28

**Outcome:** shipped via #1868 ([CUL-3229](https://linear.app/projectnyx/issue/CUL-3229)). A cloud session that waits on a tap or a question, stops on an error, or goes silent mid turn sets off a Linear reminder on the PM's phone. The dispatcher half of the test is still to do.

## What was unknown, and what it turned out to be

| Question | Answer | How |
|---|---|---|
| Does a hook run in a cloud session when a permission prompt appears? | Yes, `PermissionRequest`, for a prompt and for a question | This session's own prompts, 03:10 to 03:24 UTC |
| Can a hook reach the phone? | Yes, through Linear's `issueReminder`, which shows the issue's title | A question left open at 03:23:58; reminder due 03:31:58; the PM answered "Phone buzzed" at 03:32:50 |
| Does it still arrive if the session is dead? | It should: Linear holds the timer. A reminder fired with nothing in the session touching it. No session was killed to prove it | Throwaway issue |
| Can it be called off? | Yes, by trashing the issue | Throwaway issue |

## What was decided

- **Set the alert before it is needed.** A dead session cannot send anything, so the reminder is always armed and a live session keeps pushing it back.
- **One issue per session, in Canceled.** The notice shows an issue's title, so each session needs its own. Canceled keeps it off every board and planner.
- **The command never leaves the session.** The title carries the tool and its short description. A command line can hold a key.

## What the review caught

Both passes failed, and each find would have been silent. A denied prompt held the one alert slot and muted everything after it. A lost answer from Linear left the alert in the trash while the session believed it was set. Each has a test now. The fixes to the second pass were checked by those tests, not by a third read.

## Teach

**One thing:** T5 L1 — Work the device must not do itself: an alarm has to live outside the thing it watches · check: pending

### One thing — Why some work runs on a server (T5, L1)
Some jobs cannot be trusted to the machine they are about. If a session is the one that raises the alarm, a dead session raises none. So the timer is kept by Linear, a server that carries on whatever happens here, and the session's only job is to keep saying "not yet".

**Like:** a hiker who tells a friend "call for help if you have not heard from me by six." The hiker does not carry the alarm. Silence sets it off.

**In today's work:** `.claude/hooks/stuckAlert.ts`, in `alertFor`
`if (s.running) return { mark: 'running', headline: 'Went silent', due: now + SILENT_MS };`
While the session works, ask for a "Went silent" notice 45 minutes from now. Each push moves that time later.

**Why it matters to you as PM:** any promise that has to hold when the phone is off, such as a reminder or the vet report, has to be kept somewhere other than the phone.

**Check:** Linear is down for an hour, and a session dies ten minutes into that hour. Its last push was just before the outage. Do you hear about it, and when?
