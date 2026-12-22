# Local saves take turns on the phone's database

**Date:** 2026-12-21
**One thing:** T1 L1 — Local-first: the phone's database takes one paired save at a time, so the second waits instead of knocking the first out · check: pending

**Outcome:** shipped via #1839 ([CUL-2955](https://linear.app/projectnyx/issue/CUL-2955)).

## What was wrong

Saves that write two rows together open a transaction on the one connection. A second one that started while the first was open was refused, and expo-sqlite answers a refused start with a ROLLBACK, which ended the first one. Its earlier rows were undone and its later ones kept. A meal could half save; a course could save, say it had not, and be entered twice.

## What shipped

- **One line in `lib/db.ts` (`queueTransactions`)**: first in, first out, on the connection where no caller can miss it. With nothing open a save begins in the same tick, as before.
- **A 5 second ceiling**: past it the waiting save writes nothing and throws `TransactionBusyError`. A transaction opened inside another's task meets the same ceiling, so it fails loudly and never hangs.
- **Sign-out**: a save still waiting when a wipe begins is refused. The write fence checks at the call, so a save called just before the sign-out had already passed it and would have landed after the wipe.
- **A stuck transaction is ended after 30 seconds** (`watchForStuck`), an addition to the approved plan. With a line, nothing rolled one back by accident any more, so every later single-row log would have read as saved inside it. Six looks, 5 seconds apart in a chain, so an app frozen in the background does not end a healthy save on return. One that comes back to life can no longer commit or undo the next save, and a sign-out still waits for it with the fence up.
- **Two workarounds removed**: `withOwnTransactionAsync` (CUL-3057), and `runOwingCheck`'s fallback with its in-memory marker retry (CUL-3198). Both existed only because a start could be refused.

## Checked before building

All 24 places that open a transaction, and every helper their bodies call: none opens a second one inside, and none waits on the network or a sync queue.

## Not done

- A single plain write issued while a transaction is open still runs inside it, and is lost if that transaction fails for its own reason. True before this change; the collision that caused most of those rollbacks is gone.

## Reviews

At 243816105. Code review: PASS on pass 2. Pass 1 found that a revived stuck transaction could commit or undo the next save. Privacy: PASS on pass 3. Pass 2 found that a sign-out had stopped waiting for a transaction the 30 second rule had ended. Adversarial: **FAIL on pass 2 of 2**, on residuals that all need a transaction open past 30 seconds, which nothing in the app is known to cause:

- Single-row logs made during those 30 seconds read as saved and are lost. Worse than before only when another paired save would have opened sooner.
- A healthy save that really ran past 30 seconds would be rolled back, and its later rows could still land.
- A start that reaches the database over 30 seconds late leaves a transaction nobody owns.

Against that, the everyday overlap is fixed: before, a cough logged during a sync that a vomit log collided with said "saved" and was lost. Accepting the residuals is the PM's ruling.

## Teach

### One thing — Local-first: one paired save at a time (T1, L1)

Every log lands on the phone's own database before it touches the network. Some logs are two rows that only make sense together, such as a meal and its event, so the phone wraps them in a transaction: both land or neither does. The database allows one open transaction at a time, and until today a second one arriving early did not wait. Its failed start cancelled the first.

**Like:** a single fitting room with no queue. The next customer tries the door, finds it locked, and the shop's rule is to clear the room. Now there is a line.

**In today's work:** `lib/db.ts`, `queueTransactions`

`transactionLine.push(place);` puts each save at the back of the line. It starts only when it reaches the front.

**Why it matters to you as PM:** "It said it couldn't save, so I entered it again" is how one course became two on the vet report. The bug was in who waits for whom, not in the medication screen.

**Check:** a sync is halfway through its paired write when an owner logs a meal, and then the sync's write fails. What happens to the meal?
