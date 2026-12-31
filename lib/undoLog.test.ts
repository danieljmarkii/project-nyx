// CUL-612 — what a reversal actually writes. The store's contract around it (the
// latch, the staleness check, the removal dwell) is momentStore.test.ts's subject;
// this suite is about the write itself and the things it must NOT do.
//
// CUL-641 widened the subject: this is now the shared reversal behind Undo AND both
// Remove surfaces, so what it settles it settles for all three.
//
// CUL-642 widened it again: the reversal now also re-arms the Signal regen, so what
// this suite pins includes the cache following the record. The RACE that re-arming
// closes (an Undo at t=4.8s beside its own log's regen at t=5.0s) is not testable
// here — it is a property of two real modules composed — and lives in
// lib/signalRegenRace.test.ts against the real debounce.

jest.mock('./db', () => ({
  softDeleteEvent: jest.fn(async () => {}),
  getEventPetId: jest.fn(async () => 'pet-1'),
  getEventById: jest.fn(async () => ({ id: 'ev-1' })),
}));
jest.mock('./signal', () => ({ triggerSignalRegenDebounced: jest.fn() }));
jest.mock('./sync', () => ({
  syncPendingEvents: jest.fn(async () => {}),
  syncPendingAttachments: jest.fn(async () => {}),
}));
jest.mock('./attachments', () => ({ queueRemovedLogPhotosForPurge: jest.fn(async () => {}) }));
jest.mock('./weight', () => ({ reconcileWeightSnapshotAfterDelete: jest.fn(async () => null) }));

import { getEventById, getEventPetId, softDeleteEvent } from './db';
import { triggerSignalRegenDebounced } from './signal';
import { syncPendingAttachments, syncPendingEvents } from './sync';
import { queueRemovedLogPhotosForPurge } from './attachments';
import { reconcileWeightSnapshotAfterDelete } from './weight';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { reverseLoggedEvent } from './undoLog';
import { useRecordChangeStore } from '../store/recordChangeStore';

describe('reverseLoggedEvent', () => {
  beforeEach(() => {
    (softDeleteEvent as jest.Mock).mockClear().mockImplementation(async () => {});
    (syncPendingEvents as jest.Mock).mockClear().mockResolvedValue(undefined);
    (reconcileWeightSnapshotAfterDelete as jest.Mock).mockClear().mockResolvedValue(null);
    (getEventPetId as jest.Mock).mockClear().mockResolvedValue('pet-1');
    (triggerSignalRegenDebounced as jest.Mock).mockClear();
  });

  // CUL-1947 (adversarial pass 2): the soft delete can land and its floor marker then
  // throw, skipping the regen trigger that re-reads Home's gap warning. The local record
  // tick re-reads it anyway, and the failure still reaches the caller.
  it('a removal that throws still bumps the record tick, and still throws', async () => {
    const { useSyncStore } = require('../store/syncStore');
    useSyncStore.setState({ recordTick: 0 });
    (softDeleteEvent as jest.Mock).mockRejectedValueOnce(new Error('marker insert failed'));
    await expect(reverseLoggedEvent('ev-1')).rejects.toThrow('marker insert failed');
    expect(triggerSignalRegenDebounced).not.toHaveBeenCalled();
    expect(useSyncStore.getState().recordTick).toBe(1);
  });

  // CUL-3653: the kept vomiting warning follows a removal, once it has landed and not before.
  it('takes the vomit out of a kept warning, and not when the removal fails', async () => {
    const memory = jest.requireActual('./gapWarningMemory') as typeof import('./gapWarningMemory');
    const ids = () => memory.keptGapAnswer('pet-1')?.rows?.vomits.map((e) => e.id);
    memory.keepGapAnswer('pet-1', { vomits: [{ id: 'ev-1', ms: 1, confidence: null }, { id: 'ev-2', ms: 2, confidence: null }], logs: [{ id: 'ev-1', ms: 1 }, { id: 'ev-2', ms: 2 }] }, memory.beginGapRead());
    (softDeleteEvent as jest.Mock).mockRejectedValueOnce(new Error('disk full'));
    await expect(reverseLoggedEvent('ev-1')).rejects.toThrow('disk full');
    expect(ids()).toEqual(['ev-1', 'ev-2']);
    await reverseLoggedEvent('ev-1');
    expect(ids()).toEqual(['ev-2']);
    // It threw and cannot be read back: the warning stays. It threw and is gone: it follows.
    (softDeleteEvent as jest.Mock).mockRejectedValue(new Error('links'));
    (getEventById as jest.Mock).mockRejectedValueOnce(new Error('locked')).mockResolvedValueOnce(null);
    await expect(reverseLoggedEvent('ev-2')).rejects.toThrow('links');
    expect(ids()).toEqual(['ev-2']);
    await expect(reverseLoggedEvent('ev-2')).rejects.toThrow('links');
    expect(ids()).toEqual([]);
    memory.clearGapWarnings();
  });

  it('soft-deletes the event and queues the tombstone', async () => {
    await reverseLoggedEvent('ev-1');
    expect(softDeleteEvent).toHaveBeenCalledWith('ev-1');
    expect(syncPendingEvents).toHaveBeenCalled();
  });

  // The two negative guarantees, checked against the module's EXECUTABLE body
  // rather than its prose. A regex over a file that documents its own rules would
  // pass on the comments alone, so both comment forms are stripped first.
  function body(): string {
    const src = require('fs').readFileSync(require('path').join(__dirname, 'undoLog.ts'), 'utf8');
    return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  }

  it('is a SOFT delete — the house rule, and the only reason children ride along', () => {
    // The guard that matters is negative: nothing here may reach for a hard delete,
    // and no child table may be touched by name. meals / weight_checks /
    // medication_administrations / event_attachments all disappear through the
    // parent's deleted_at, and every read path filters on it. A second delete path
    // that enumerated children would be a second definition of "gone" — and only
    // one of the two could stay right.
    expect(body()).not.toMatch(/\bDELETE\b/);
    expect(body()).not.toMatch(/medication_administrations|event_attachments|weight_checks|\bmeals\b/);
  });

  it('does not write an adherence — Undo is a reversal, never a path to an affirmative', () => {
    // B-156 G1: an unanswered dose card lands `unconfirmed`, never `given`. Undo
    // must be able to REMOVE a dose and nothing else; the moment this module can
    // also write adherence, "reversal only" stops being true by construction. The
    // import list is the real gate — a write needs something imported to do it.
    const imports = body().match(/^import[\s\S]*?;$/gm) ?? [];
    // HV-10 (CUL-1167) added `noteRemoval`: an event id and a time held in memory for a
    // few seconds so the list the owner returns to can fold the row away. It writes no
    // record, and the next test's closure walk holds it to that.
    // CUL-1665 added the record's change counter: a data-free number in memory that
    // tells subscribed surfaces to re-read. It writes no record either.
    // Engines v3 PR-28b (CUL-1436) added `writeOwingFloorCheck`: the soft delete runs inside
    // it so a re-check marker shares its transaction. The marker asks the server to re-floor
    // the reads around the deleted log; it writes no adherence and no event field.
    // CUL-639 added `syncPendingAttachments` and `queueRemovedLogPhotosForPurge`: on the
    // completion card's Undo only (`purgePhotos`), the undone log's photo is put back in
    // the queue, whose purge deletes it from the server (PM ruling (a)). That is a real
    // widening, a hard delete reached from a reversal, and it is bounded on purpose: it
    // touches only the photo of the event just removed, never a record row, and every
    // other caller passes no flag. Its tests are below ("an undone log's photo").
    // CUL-1947 added the sync store's record tick, on the failure path only: a data-free
    // counter that re-reads Home's gap warning when the delete landed and its floor marker
    // then threw. It writes no record.
    // CUL-2087 added `forgetFlagsSpentByEvent`: the device-local trial heads-up ledger
    // gives back the warnings the removed feeding spent. It writes no record row, and it
    // can only make a later heads-up MORE likely, never less (its tests are below).
    // CUL-3653 added `noteGapEntry`: the vomiting warning kept in memory stops counting the
    // removed entry, and `getEventById` reads whether a removal that threw had landed.
    // Neither writes a record.
    expect(imports.join('\n')).toBe(
      "import { useRecordChangeStore } from '../store/recordChangeStore';\n" +
      "import { useSyncStore } from '../store/syncStore';\n" +
      "import { getEventById, getEventPetId, softDeleteEvent } from './db';\n" +
      "import { noteRemoval } from './removalNotice';\n" +
      "import { triggerSignalRegenDebounced } from './signal';\n" +
      "import { syncPendingAttachments, syncPendingEvents } from './sync';\n" +
      "import { queueRemovedLogPhotosForPurge } from './attachments';\n" +
      "import { noteGapEntry } from './gapWarningMemory';\n" +
      "import { writeOwingFloorCheck } from './incidentFloorQueue';\n" +
      "import { reconcileWeightSnapshotAfterDelete } from './weight';\n" +
      "import { forgetFlagsSpentByEvent } from './trialContaminant';",
    );
    expect(body()).not.toMatch(/adherence|updateEvent|updateMealIntake/);
  });

  it('the side-effects it settles re-point a snapshot or refresh a cache, never write a record', () => {
    // CUL-641 added the third import and CUL-642 the fourth (plus a second name on
    // the first), so the gate above has widened twice — and a widened gate is worth
    // exactly what the thing let through is. This pins that:
    //
    //   · the reconcile touches the DENORMALIZED pets.weight_kg convenience and
    //     nothing in `events` or any child table;
    //   · `getEventPetId` is a READ — it answers whose record this was and cannot
    //     write anywhere;
    //   · `triggerSignalRegenDebounced` schedules a recompute of a DERIVED cache
    //     (`ai_signals`) over rows that already exist. It adds nothing to the record
    //     and can only ever make the cache agree with it.
    //
    // So "reversal only" survives both additions, and this states the shape a FIFTH
    // import would have to have to belong here.
    expect(body()).not.toMatch(/insert|update[A-Z]|\bDELETE\b/);
    expect(body()).toMatch(/reconcileWeightSnapshotAfterDelete/);
    expect(body()).toMatch(/triggerSignalRegenDebounced/);
  });

  // ── CUL-639: an undone log's photo ─────────────────────────────────────────
  describe("an undone log's photo (CUL-639)", () => {
    beforeEach(() => {
      (queueRemovedLogPhotosForPurge as jest.Mock).mockClear().mockResolvedValue(undefined);
      (syncPendingAttachments as jest.Mock).mockClear().mockResolvedValue(undefined);
    });

    it('Undo (purgePhotos) queues the photo for deletion AFTER the soft delete, and kicks the queue', async () => {
      // After, because the queue purges an unsynced photo only once its event reads
      // as deleted: queued first, a drain in between would push it as a live one.
      const order: string[] = [];
      (softDeleteEvent as jest.Mock).mockImplementation(async () => { order.push('delete'); });
      (queueRemovedLogPhotosForPurge as jest.Mock).mockImplementation(async () => { order.push('queue'); });
      await reverseLoggedEvent('ev-1', { purgePhotos: true });
      expect(order).toEqual(['delete', 'queue']);
      expect(queueRemovedLogPhotosForPurge).toHaveBeenCalledWith('ev-1');
      expect(syncPendingAttachments).toHaveBeenCalledTimes(1);
    });

    it('every other removal leaves an uploaded photo where it is (for Recently deleted, CUL-707)', async () => {
      await reverseLoggedEvent('ev-1');
      await reverseLoggedEvent('ev-2', { restoreWeightSnapshotToKg: 4.2 });
      expect(queueRemovedLogPhotosForPurge).not.toHaveBeenCalled();
      expect(syncPendingAttachments).not.toHaveBeenCalled();
    });

    it('a failed re-queue never fails the reversal: the log is already gone', async () => {
      (queueRemovedLogPhotosForPurge as jest.Mock).mockRejectedValueOnce(new Error('disk'));
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
      await expect(reverseLoggedEvent('ev-1', { purgePhotos: true })).resolves.toBeUndefined();
      expect(syncPendingAttachments).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalled();
      warn.mockRestore();
    });

    it('purgePhotos does not read as a weight restore', async () => {
      // `restoreWeightSnapshotToKg` absent is not `null`; the reconcile must get no opts.
      await reverseLoggedEvent('ev-1', { purgePhotos: true });
      expect(reconcileWeightSnapshotAfterDelete).toHaveBeenCalledWith('ev-1', undefined);
    });
  });

  // ── CUL-1665: the record's change counter ──────────────────────────────────
  describe('the record change signal (CUL-1665)', () => {
    beforeEach(() => useRecordChangeStore.setState({ version: 0 }));

    it('raises the counter once the soft delete has landed, for every event', async () => {
      let versionAtDelete = -1;
      (softDeleteEvent as jest.Mock).mockImplementation(async () => {
        versionAtDelete = useRecordChangeStore.getState().version;
      });
      await reverseLoggedEvent('ev-past-meal');
      expect(versionAtDelete).toBe(0);
      expect(useRecordChangeStore.getState().version).toBe(1);
    });

    it('never raises it for a reversal whose local write failed', async () => {
      (softDeleteEvent as jest.Mock).mockRejectedValueOnce(new Error('disk full'));
      await expect(reverseLoggedEvent('ev-x')).rejects.toThrow('disk full');
      expect(useRecordChangeStore.getState().version).toBe(0);
    });
  });

  it('propagates a failed local write so the caller can keep the card honest', async () => {
    (softDeleteEvent as jest.Mock).mockRejectedValueOnce(new Error('disk full'));
    await expect(reverseLoggedEvent('ev-2')).rejects.toThrow('disk full');
    // And never claims a reversal it did not perform by pushing anyway.
    expect(syncPendingEvents).not.toHaveBeenCalled();
  });

  it('resolves without waiting on the flush — an offline undo reverses immediately', async () => {
    // The tombstone is already durable in SQLite with synced = 0; the push is a
    // best-effort kick. Awaiting it would make Undo feel broken on a plane.
    let settled = false;
    (syncPendingEvents as jest.Mock).mockImplementation(() => new Promise(() => {}));
    await reverseLoggedEvent('ev-3').then(() => { settled = true; });
    expect(settled).toBe(true);
  });

  it('swallows a rejected flush — a failed push must not surface as a failed undo', async () => {
    (syncPendingEvents as jest.Mock).mockRejectedValueOnce(new Error('offline'));
    await expect(reverseLoggedEvent('ev-4')).resolves.toBeUndefined();
  });

  // ── CUL-641: the weight-snapshot side-effect ───────────────────────────────
  describe('the weight snapshot (CUL-641)', () => {
    it('reconciles unconditionally — the helper, not this module, knows what was removed', async () => {
      // Called for EVERY event, not just weight checks. That is the whole design: a
      // delete site never has to know what it just removed, which is the ignorance
      // that let three delete paths each quietly skip this.
      await reverseLoggedEvent('ev-1');
      expect(reconcileWeightSnapshotAfterDelete).toHaveBeenCalledWith('ev-1', undefined);
    });

    it('reconciles AFTER the soft delete, never before', async () => {
      // Order is correctness, not tidiness: the helper's latest-reading read is
      // soft-delete filtered, so running it first would re-select the very row being
      // removed and reconcile the snapshot straight back onto it.
      const order: string[] = [];
      (softDeleteEvent as jest.Mock).mockImplementation(async () => { order.push('delete'); });
      (reconcileWeightSnapshotAfterDelete as jest.Mock).mockImplementation(async () => {
        order.push('reconcile');
        return null;
      });
      await reverseLoggedEvent('ev-1');
      expect(order).toEqual(['delete', 'reconcile']);
    });

    it('passes a caller-supplied restore value through', async () => {
      await reverseLoggedEvent('ev-1', { restoreWeightSnapshotToKg: 5.6 });
      expect(reconcileWeightSnapshotAfterDelete).toHaveBeenCalledWith('ev-1', { restoreToKg: 5.6 });
    });

    it('distinguishes a restore-to-null from no restore value at all', async () => {
      // The distinction the whole feature turns on. `null` is an INSTRUCTION — the pet
      // genuinely had no weight on file before this reading, so put it back to none.
      // Absent means "nobody knows", and the helper must then leave the snapshot alone
      // rather than destroy an onboarding weight. Collapsing the two would make an
      // ordinary History Remove wipe a profile weight it has no business touching.
      await reverseLoggedEvent('ev-1', { restoreWeightSnapshotToKg: null });
      expect(reconcileWeightSnapshotAfterDelete).toHaveBeenCalledWith('ev-1', { restoreToKg: null });

      (reconcileWeightSnapshotAfterDelete as jest.Mock).mockClear();
      await reverseLoggedEvent('ev-2');
      expect(reconcileWeightSnapshotAfterDelete).toHaveBeenCalledWith('ev-2', undefined);
    });

    it('does not reconcile when the local delete failed', async () => {
      // Nothing was removed, so nothing is owed a reconcile — and re-pointing the
      // snapshot here would move a number on the strength of a write that did not land.
      (softDeleteEvent as jest.Mock).mockRejectedValueOnce(new Error('disk full'));
      await expect(reverseLoggedEvent('ev-3')).rejects.toThrow('disk full');
      expect(reconcileWeightSnapshotAfterDelete).not.toHaveBeenCalled();
    });
  });

  // ── CUL-642: the Signal-cache side-effect ──────────────────────────────────
  // The write paths all kick a debounced regen and no delete path did, so a cached
  // `ai_signals` finding computed over a removed event stood until the next log or
  // the 24h TTL. Same shape as the weight snapshot above: a side-effect added to
  // the write path with no counterpart on the reversal.
  describe('the Signal cache (CUL-642)', () => {
    it('re-arms the regen for the RECORD\'s pet, not for whoever is selected', async () => {
      // The lookup answers from the row. A record screen is reached by id for ANY
      // pet (the day-summary spine pushes /event/[id] for every pet's rows), so
      // "the active pet" is a different question with a confidently-wrong answer —
      // it would refresh the healthy cat's Signal and leave the sick one's stale.
      (getEventPetId as jest.Mock).mockResolvedValue('pet-b');
      await reverseLoggedEvent('ev-1');
      expect(getEventPetId).toHaveBeenCalledWith('ev-1');
      expect(triggerSignalRegenDebounced).toHaveBeenCalledTimes(1);
      expect(triggerSignalRegenDebounced).toHaveBeenCalledWith('pet-b');
    });

    it('re-arms AFTER the soft delete, never before', async () => {
      // Order is the whole fix. Re-arming BEFORE the tombstone exists schedules a
      // regen whose own `syncPendingEvents` has nothing to push, so detection
      // recomputes over the row still on the server — which is precisely the stale
      // signal this issue is about, reproduced by its own fix.
      const order: string[] = [];
      (softDeleteEvent as jest.Mock).mockImplementation(async () => { order.push('delete'); });
      (triggerSignalRegenDebounced as jest.Mock).mockImplementation(() => { order.push('regen'); });
      await reverseLoggedEvent('ev-1');
      expect(order).toEqual(['delete', 'regen']);
    });

    it('does not re-arm when the local delete failed', async () => {
      // Nothing was removed, so the cache is not out of date — and a regen here
      // would spend an Edge Function call to recompute the same answer.
      (softDeleteEvent as jest.Mock).mockRejectedValueOnce(new Error('disk full'));
      await expect(reverseLoggedEvent('ev-5')).rejects.toThrow('disk full');
      expect(triggerSignalRegenDebounced).not.toHaveBeenCalled();
    });

    it('does not guess a pet when the row cannot be resolved', async () => {
      // An UNKNOWN pet is not a pet. Falling through to the active one here is the
      // CUL-574 class: it would silently refresh a cache that was never stale while
      // leaving the one that is.
      (getEventPetId as jest.Mock).mockResolvedValue(null);
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
      await expect(reverseLoggedEvent('ev-6')).resolves.toBeUndefined();
      expect(triggerSignalRegenDebounced).not.toHaveBeenCalled();
      // Said out loud: a skipped side-effect and a no-op look identical otherwise.
      expect(warn).toHaveBeenCalled();
      warn.mockRestore();
    });

    it('a failed lookup does not fail the reversal', async () => {
      // The removal is the owner's; the cache refresh is bookkeeping. A card that
      // reported "could not remove" over a row that IS removed is the one
      // unrecoverable lie this surface can tell (momentStore's undo catch).
      (getEventPetId as jest.Mock).mockRejectedValueOnce(new Error('db gone'));
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
      await expect(reverseLoggedEvent('ev-7')).resolves.toBeUndefined();
      expect(softDeleteEvent).toHaveBeenCalledWith('ev-7');
      expect(triggerSignalRegenDebounced).not.toHaveBeenCalled();
      warn.mockRestore();
    });
  });
  // ── CUL-2087: a removed feeding gives its trial heads-ups back ──────────────
  // Against the REAL ledger (AsyncStorage's jest mock): History's and the record screen's
  // Remove reach no card, so the reversal itself has to give back what the meal spent, or
  // the food's real feeding later on the trial gets no warning.
  describe('the trial heads-up a removed meal spent (CUL-2087)', () => {
    const ledger = () => jest.requireActual('./trialContaminant') as typeof import('./trialContaminant');
    beforeEach(async () => {
      await AsyncStorage.clear();
      await ledger().clearTrialHeadsUpLedger();
    });

    it('gives back every food that meal spent, and only that meal\'s', async () => {
      const { hasFlaggedFoodInTrial, noteTrialFlagShown } = ledger();
      await noteTrialFlagShown({ trialId: 'trial-1', foodId: 'food-x' }, 'ev-meal');
      await noteTrialFlagShown({ trialId: 'trial-1', foodId: 'food-y' }, 'ev-meal');
      await noteTrialFlagShown({ trialId: 'trial-1', foodId: 'food-z' }, 'ev-other');
      await reverseLoggedEvent('ev-meal');
      expect(await hasFlaggedFoodInTrial('trial-1', 'food-x')).toBe(false);
      expect(await hasFlaggedFoodInTrial('trial-1', 'food-y')).toBe(false);
      // Another meal's spend is that meal's: removing this one must not re-open it.
      expect(await hasFlaggedFoodInTrial('trial-1', 'food-z')).toBe(true);
    });

    it('gives nothing back for a removal whose local write failed', async () => {
      const { hasFlaggedFoodInTrial, noteTrialFlagShown } = ledger();
      await noteTrialFlagShown({ trialId: 'trial-1', foodId: 'food-x' }, 'ev-meal');
      (softDeleteEvent as jest.Mock).mockRejectedValueOnce(new Error('disk full'));
      await expect(reverseLoggedEvent('ev-meal')).rejects.toThrow('disk full');
      // The meal is still in the record, so its heads-up is still spoken for.
      expect(await hasFlaggedFoodInTrial('trial-1', 'food-x')).toBe(true);
    });

    it('a give-back whose ledger write failed can still be retried after a restart', async () => {
      // Adversarial pass 1: the attribution used to be dropped BEFORE the ledger write, so a
      // failed write left the food spent on disk with nothing naming its meal, and no later
      // retry could give it back. Now a failed ledger write keeps the attribution. (The
      // retry here is by hand: nothing in production replays it after a restart, CUL-2099.)
      const { hasFlaggedFoodInTrial, noteTrialFlagShown, resetHeadsUpLedgerCache } = ledger();
      await noteTrialFlagShown({ trialId: 'trial-1', foodId: 'food-x' }, 'ev-meal');
      // The storage mock's setItem is itself a jest.fn, so swap its implementation and put
      // the original back, rather than spying (a spy on it would call itself).
      const setItem = AsyncStorage.setItem as jest.Mock;
      const original = setItem.getMockImplementation();
      setItem.mockImplementation(async (k: string, v: string) => {
        if (k === 'nyx.trialHeadsUp.v1') throw new Error('storage full');
        return AsyncStorage.multiSet([[k, v]]);
      });
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        await reverseLoggedEvent('ev-meal');
      } finally {
        setItem.mockImplementation(original);
      }
      resetHeadsUpLedgerCache(); // the cold start: memory gone, storage is the truth
      expect(await hasFlaggedFoodInTrial('trial-1', 'food-x')).toBe(true);
      await ledger().forgetFlagsSpentByEvent('ev-meal', []);
      expect(await hasFlaggedFoodInTrial('trial-1', 'food-x')).toBe(false);
      warn.mockRestore();
    });

    it('a failed give-back never fails a removal that already landed', async () => {
      const spy = jest.spyOn(ledger(), 'forgetFlagsSpentByEvent').mockRejectedValueOnce(new Error('storage gone'));
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
      await expect(reverseLoggedEvent('ev-meal')).resolves.toBeUndefined();
      expect(spy).toHaveBeenCalledWith('ev-meal', []);
      expect(syncPendingEvents).toHaveBeenCalled();
      expect(warn).toHaveBeenCalled();
      warn.mockRestore();
      spy.mockRestore();
    });
  });
});
