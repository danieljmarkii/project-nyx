import { useEffect, useState } from 'react';
import { getLatestWeighing, weightFarOffLine, weightHint } from '../lib/weight';

// The line under a weight log's empty field, for the sheet and the full screen (weight log
// spec §2.2, LT-11): where the last number came from, or, when the typed one is a long way
// from it, a line asking for a check. The words and the thresholds are lib/weight.ts's; this
// holds the read and the pause.

/** How long the typing rests before a low whole number is judged as typed. */
export const WEIGHT_SETTLE_MS = 1000;

export interface WeightHintLine {
  line: string | null;
  /** The line is the far off one: said aloud when it appears, and never a warning colour. */
  farOff: boolean;
}

/** `petId` is null while no weight is being logged, and nothing is read. */
export function useWeightHint(input: {
  petId: string | null;
  petName: string;
  profileKg: number | null | undefined;
  typed: string;
}): WeightHintLine {
  const { petId, petName, profileKg, typed } = input;

  // Held WITH the pet it was read for: an answer for another pet, no answer yet and a failed
  // read are all "not known", and the hint then says nothing (never "first weigh-in", C-12).
  const [read, setRead] = useState<{
    petId: string;
    last: { weightKg: number; occurredAt: string } | null | undefined;
  } | null>(null);
  // An effect on the pet, not a call at open: the widget's door can open before the pets have
  // loaded, and the read has to follow the pet in. A failure costs the hint, never the log.
  useEffect(() => {
    if (!petId) return;
    let live = true;
    getLatestWeighing(petId)
      .then((last) => { if (live) setRead({ petId, last }); })
      .catch((e) => console.warn('[weight] hint read failed:', e));
    return () => { live = false; };
  }, [petId]);

  // The text the pause was reached on, never a bare flag: the next keystroke un-settles it in
  // the same render, so the "8" of "80.5" is not judged for a frame on the way past.
  const [settledOn, setSettledOn] = useState<string | null>(null);
  useEffect(() => {
    if (typed === '') return;
    const timer = setTimeout(() => setSettledOn(typed), WEIGHT_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [typed]);

  if (!petId) return { line: null, farOff: false };
  const last = read?.petId === petId ? read.last : undefined;
  const far = weightFarOffLine({ typed, last, settled: settledOn === typed });
  if (far) return { line: far, farOff: true };
  return { line: weightHint({ petName, last, profileKg }), farOff: false };
}
