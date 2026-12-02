# Correct the visit PR-10: a visit logged by mistake can be deleted

**Date:** 2026-12-02
**One thing:** T2 L1 — The sync queue: a delete is a mark that travels, and what depends on it waits for it to land · check: pending

Shipped via the PR for CUL-2826 (its body is the record of what changed and the Definition of Done). Row 10 of the Correct the visit project. Dispatched and plan gated: the PM typed "Go" on the plan. This record exists because the row carries Teach: yes.

## What shipped

- **One writer.** `lib/visitDelete.ts` marks the visit deleted, unties its courses, trials and documents, and releases its booking to *Waiting on you* with its questions and the visit's notes (O3). Any *talked about* answer is taken back, before the mark and again after it.
- **One confirm.** ⋯ → *Delete this visit*, at most four sentences, loss first. No Undo, because a deleted visit cannot be restored (migration 124).
- **The order of the sends.** The booking's release waits until the visit's deletion has reached the server, because migration 125 refuses the release while the visit is live there.
- **Two phones.** A deletion from another phone beats an unsent edit here; the edit is dropped and the sync banner says so. A stale booking from the other phone never ties the booking back to the deleted visit (a stopgap; the server guard is CUL-2968).
- **The guard.** Every read of a visit now either leaves deleted visits out or is a counted exemption with its reason, and nothing may remove a visit row outright.

## What the reviews changed

The privacy pass caught that "deleted for good" overclaimed: a deleted visit's notes and photos are kept until the account is deleted, so the confirm says "lost for good", the spec's own word. The adversarial pass found a second phone's stale booking could re-link the booking to the deleted visit, and that a delete the server refuses could leave Home quiet for up to a week (CUL-2969, for the PM).

### One thing — The sync queue: a delete is a mark that travels (T2, L1)
Deleting a visit does not erase it. The phone marks the row as deleted, and that mark is sent to the server like any other change, so your other phones learn it too. Anything that depended on the visit, like its booking, has to wait until the mark has arrived, or the server sees the booking let go of a visit it still thinks is real, and refuses.

**Like:** cancelling a hotel booking. The hotel has to have processed the cancellation before it will let the restaurant reservation that was tied to your room move to another guest.

**In today's work:** `lib/syncQueue.ts`
```
WHERE gate_rv.id = vet_appointments.released_from_visit_id
  AND gate_rv.synced = 0)
```
"Hold this booking while the visit it was released from still has an unsent change (its deletion)."

**Why it matters to you as PM:** every "delete" you rule on is really two writes in a race, so the order they reach the server is part of the design, not an implementation detail.

**Check:** You delete a visit on the train with no signal, then the booking's change and the visit's deletion both wait. When the signal comes back, which one has to reach the server first, and what would the owner see if it went the other way?
