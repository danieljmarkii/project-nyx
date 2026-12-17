// Links' client gate (CUL-3182; spec docs/nyx-links-requirements.md T-7, criterion 8): the
// server allowlist alone, like `visit_summary`, fail-closed. Unknown, signed out or
// unreachable reads as off. On its own so every door asks one question in one place.
//
// It gates the DOORS and new adds: the record's section, the add sheet, the cards. It never
// gates the data: `event_links` is pulled, wiped and tombstoned whatever it says (GAP-16).
import { useAllowlistFlag } from './useAppConfig';

export const LINKS_FLAG = 'links' as const;

export function useLinksOn(): boolean {
  return useAllowlistFlag(LINKS_FLAG);
}
