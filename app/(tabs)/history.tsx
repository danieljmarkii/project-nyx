import { HistoryScreen } from '../../components/historyV2/HistoryScreen';
import { RecordScreen } from '../../components/record/RecordScreen';
import { useAllowlistFlag } from '../../hooks/useAppConfig';

// The tab behind `/history`: History v2, or Record where the `record` switch is open for this
// account (CUL-3327). The route is the same for both (Record spec T-2: a widget already on a
// phone opens it), so every link lands on whichever this draws. Off, nothing of Record mounts
// and nothing of it reads (C-36, `history.recordFlagOff.test.tsx`).
export default function HistoryTab() {
  return useAllowlistFlag('record') ? <RecordScreen /> : <HistoryScreen />;
}
