// The Signal's safety finding, above everything (CUL-3333 fills it; docs/nyx-record-requirements.md
// §4). Mounted outside the record's own read, so a record that cannot be read never hides it.
//
// An empty place on the page until that row lands: it draws nothing and reads nothing.

export function WarningStrip(_props: { petId: string }) {
  return null;
}
