// What a screen says when part of a pet's saved Signal could not be read (CUL-3471, CUL-3610).
// What was lost may be a warning, so silence would read as "no warning". One sentence, which Home
// (`SignalZone`) and Record (`WarningStrip`) both say, so the two never differ.
export function signalUnreadCopy(petName: string): string {
  return `Couldn't read everything in ${petName}'s Signal just now, so this isn't an all-clear.`;
}

// The same for the phone's own check for vomiting coming closer together (`useGapWarning`), when it
// threw or did not answer in time (CUL-1943, CUL-3642): a check that never ran is not "no warning".
export function gapReadFailedCopy(petName: string): string {
  return `Couldn't check ${petName}'s vomiting pattern just now, so this isn't an all-clear.`;
}
