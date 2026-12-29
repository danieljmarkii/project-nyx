// The meals marked as left since the last visit (CUL-3330; docs/nyx-record-requirements.md §2.5),
// under the word each was marked with. A meal with no mark is counted beside them, in words, and
// never as a finished one. The meals themselves are the rows under the card, each on its own line.
import { theme } from '../../constants/theme';
import type { NotFinishedModel } from '../../lib/recordCards';
import { CardNote, CountedLine, RecordCard } from './RecordCard';
import { notFinishedNotes, notFinishedRows, notFinishedTitle } from './cardWords';

export function NotFinishedCard({ model, today }: { model: NotFinishedModel; today: string }) {
  const rows = notFinishedRows(model);
  const most = Math.max(...rows.map((r) => r.count));
  return (
    <RecordCard title={notFinishedTitle(model, today)} testID="record-card-not-finished">
      {rows.map((r) => <CountedLine key={r.label} label={r.label} count={r.count} most={most} color={theme.colorEventSymptom} />)}
      {notFinishedNotes(model).map((n) => <CardNote key={n}>{n}</CardNote>)}
    </RecordCard>
  );
}
