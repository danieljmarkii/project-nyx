---
description: Run a synthetic owner panel: real owner reviews first, then simulated owners on the real screens, every finding verified and logged as a prediction. Modes: `<surface>`, `week`, `voice`, `score`. Finds misreads, gaps and reasons to stop; never predicts liking.
---

# /panel: synthetic owners, on demand

The method is `docs/synthetic-testing-protocol.md` §1 and Part 2. Read both first; this file only routes.

1. Claim a DISCOVERY issue, one per round, naming the mode, the seats and the agent count.
2. Pre-register in the round's doc and push it before any run.
3. Seats run as `panel-seat` agents, never `general-purpose`. The verifier is a separate agent with the code.
4. Report N of M runs. File only verified defects in shipped code; Gaps go to the PM as one list. Append every verified finding to the ledger.

$ARGUMENTS
