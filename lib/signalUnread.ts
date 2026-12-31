// What a screen says when part of a pet's saved Signal could not be read (CUL-3471, CUL-3610).
// What was lost may be a warning, so silence would read as "no warning". One sentence, which Home
// (`SignalZone`) and Record (`WarningStrip`) both say, so the two never differ.
export function signalUnreadCopy(petName: string): string {
  return `Couldn't read everything in ${petName}'s Signal just now, so this isn't an all-clear.`;
}
