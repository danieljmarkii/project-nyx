// What the AI wrote, with `record_ai` on (CUL-3339 fills it; docs/nyx-record-requirements.md §6).
//
// An empty place on the page until that row lands: `Summary` draws nothing and reads nothing. It
// mounts only beside warnings that are known (§4, criterion 15), so what fills it cannot show,
// or ask for anything, on a page whose warnings are not.
import type { RecordView } from '../../lib/recordViews';
import { BesideWarning } from './WarningStrip';

interface Props {
  petId: string;
  view: RecordView;
}

export function WrittenSummary(props: Props) {
  return (
    <BesideWarning petId={props.petId}>
      <Summary {...props} />
    </BesideWarning>
  );
}

function Summary(_props: Props) {
  return null;
}
