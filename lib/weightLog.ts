// The one save behind every door that logs a weight (weight log spec §2.3, CUL-3352): the
// log sheet's weight stage and the full screen the widget's chip opens. Lifted out of
// `app/log.tsx`, which held the only copy, so the two surfaces cannot come to disagree about
// what a weigh-in writes or what its Undo puts back.
//
// It owns the reading (`insertWeightCheck`), its row in today's list, and the profile
// weight. It draws nothing: each caller says the save on its own surface, with the
// `previousSnapshotKg` returned here, which is the one fact Undo cannot read back.

import { useEventStore } from '../store/eventStore';
import { usePetStore } from '../store/petStore';
import { useRecordChangeStore } from '../store/recordChangeStore';
import { freeWeighInInstant, insertWeightCheck, isLatestWeighIn, pushWeightSnapshot } from './weight';

export interface SaveWeightInput {
  /** The pet on screen at the tap. Passed, never re-read here: the surface that named the
   *  pet to the owner is the one that knows which pet they meant. */
  petId: string;
  /** Kilograms, through `parseWeightLbsToKg`. */
  weightKg: number;
  occurredAt: Date;
  occurredAtSource: 'manual' | 'exif' | 'now';
  notes?: string | null;
}

export interface SavedWeight {
  eventId: string;
  petId: string;
  weightKg: number;
  occurredAtIso: string;
  /** The profile weight as it stood before this save, for Undo. `null` means none was set. */
  previousSnapshotKg: number | null;
  /** What this save moved the profile weight TO, absent when it moved nothing (one dated back,
   *  or the number the profile already held). Lets Undo recognise that number as its doing. */
  snapshotWrittenKg?: number;
}

/**
 * Write a weigh-in. Rejects ONLY when nothing was written, so a caller may say "couldn't save
 * that" and offer the tap again on any rejection. Everything after the write is caught here:
 * a throw there, read as a failure, would have the owner save one reading twice (CUL-3197).
 *
 * It does not wait on the network. The reading is on the phone when this resolves, and the
 * profile weight's server copy follows behind it (`pushWeightSnapshot`).
 */
export async function saveWeight(input: SaveWeightInput): Promise<SavedWeight> {
  const { petId, weightKg, occurredAtSource } = input;
  const notes = input.notes?.trim() || null;
  const { pets, activePet } = usePetStore.getState();
  const pet = pets.find((p) => p.id === petId) ?? (activePet?.id === petId ? activePet : null);
  if (!pet) throw new Error('[weightLog] the pet to weigh is not loaded');
  // Read BEFORE the write moves it (CUL-641).
  const previousSnapshotKg = pet.weight_kg ?? null;

  const occurredAt = await freeWeighInInstant(petId, input.occurredAt);
  const result = await insertWeightCheck({ petId, weightKg, occurredAt, occurredAtSource, notes });

  // ── THE READING IS ON DISK FROM HERE DOWN ────────────────────────────────────
  try {
    useEventStore.getState().prependEvent({
      id: result.eventId,
      pet_id: petId,
      event_type: 'weight_check',
      occurred_at: result.occurredAtIso,
      occurred_at_confidence: 'witnessed',
      severity: null,
      notes,
      source: 'manual',
      deleted_at: null,
      created_at: result.now,
      updated_at: result.now,
      weight_kg: weightKg,
    });
  } catch (e) {
    console.error('[weightLog] saved, but its optimistic row failed:', e);
  }

  let snapshotWrittenKg: number | undefined;
  // Only the newest reading BY DATE moves the profile weight. One dated back moves nothing: the
  // profile already holds the newer reading, or a number the owner typed since (CUL-3379). The
  // phone's copy moves now, before this resolves, so an Undo always finds it in place; the
  // server's follows, and stays owed until it lands.
  try {
    if (await isLatestWeighIn(petId, result.eventId)) {
      if (weightKg !== previousSnapshotKg) {
        snapshotWrittenKg = weightKg;
        usePetStore.getState().patchPetById(petId, { weight_kg: weightKg });
      }
      // Sent even when the phone already shows this number: the server may hold another.
      void pushWeightSnapshot(petId, weightKg, previousSnapshotKg);
    }
  } catch (e) {
    console.warn('[weightLog] saved, but the profile weight was not re-pointed:', e);
  }

  try {
    useRecordChangeStore.getState().notifyChanged();
  } catch (e) {
    console.error('[weightLog] saved, but the cards were not told:', e);
  }

  return {
    eventId: result.eventId, petId, weightKg, occurredAtIso: result.occurredAtIso, previousSnapshotKg,
    ...(snapshotWrittenKg !== undefined ? { snapshotWrittenKg } : {}),
  };
}
