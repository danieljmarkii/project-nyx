// The sentence under the chart (CUL-3328 fills it; docs/nyx-record-requirements.md §2.4).
//
// An empty place on the page until that row lands: it draws nothing and reads nothing.
import type { RecordPageData } from '../../lib/recordPageReads';
import type { RecordView } from '../../lib/recordViews';

export function RecordCountLine(_props: { view: RecordView; data: RecordPageData }) {
  return null;
}
