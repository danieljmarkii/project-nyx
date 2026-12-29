// The cards at the head of a view (CUL-3330 fills it; docs/nyx-record-requirements.md §2.5).
//
// An empty place on the page until that row lands: it draws nothing and reads nothing.
import type { RecordPageData } from '../../lib/recordPageReads';
import type { RecordView } from '../../lib/recordViews';

export function ViewCards(_props: { view: RecordView; data: RecordPageData }) {
  return null;
}
