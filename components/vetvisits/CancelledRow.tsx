import { CalendarX } from 'lucide-react-native';
import { theme } from '../../constants/theme';
import { PlanActionRow } from './PlanRows';
import type { CancelledAppointment } from '../../lib/vetVisits';

export interface CancelledRowProps {
  row: CancelledAppointment;
  /** True while this row's restore is in flight. */
  busy: boolean;
  onPutBack: () => void;
}

// One cancelled booking in the vet page's *Didn't happen* list (CUL-2823; spec §4.5 D4,
// mock D1).
//
// A DOOR, on the kit's door row: the record does not hold this booking as live, and the
// one action puts it back. The subtitle says what came through the cancel with it, in the
// model's words (`cancelledKeptLine`), so the row and Home's confirm cannot count
// differently (C-4). Notes are named only when the row has some.
export function CancelledRow({ row, busy, onPutBack }: CancelledRowProps) {
  return (
    <PlanActionRow
      glyph={<CalendarX size={16} color={theme.colorTextTertiary} strokeWidth={2} />}
      title={row.title}
      subtitle={[row.date, row.kept].filter(Boolean).join(' · ')}
      actionLabel="Put it back"
      onPress={onPutBack}
      busy={busy}
    />
  );
}
