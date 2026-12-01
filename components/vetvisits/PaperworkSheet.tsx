import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, View } from 'react-native';
import { useSnackbarStore } from '../../store/snackbarStore';
import { readVetVisitOptions } from '../../lib/vetDocumentDetail';
import { linkVetDocumentVisit } from '../../lib/vetDocumentLibrary';
import { LINK_SNACKBAR_DELAY_MS, pushLinkWrite, takeDocumentOffVisit } from '../../lib/visitLinkActions';
import { DoorRow } from '../ui/DoorRow';
import { LinkSheetFrame } from './LinkSheetFrame';
import { TakeOffRow } from './LinkSheetRows';
import { VisitPickerPanel, type VisitPickerState } from './VisitPickerPanel';

// A document filed under this visit (Correct the visit, CUL-2821; CV-05.4; mock round 2
// §B6): the audit's "paperwork off a visit" gap.
//
// TAKING IT OFF NEVER DELETES IT. The file stays in Vet Files with no visit, and the row
// says so before the tap. Deleting a file is Vet Files' action and is not on this sheet.
//
// A DOCUMENT MAY BE FILED UNDER ANY OF THE PET'S VISITS. D3 is a rule about what a visit
// STARTED; a document is paper, and Vet Files already lets it point at any contact
// (`readVetVisitOptions`, the picker its own detail screen uses). Both writes go through
// `linkVetDocumentVisit`, the one writer of that column.

export interface VisitDocument {
  groupId: string;
  /** The title as the page shows it (the owner's, or the rendered default). */
  title: string;
}

interface Props {
  document: VisitDocument;
  visitId: string;
  /** The RECORD's pet: the visits offered are this pet's. */
  petId: string;
  onClose: () => void;
  onChanged: () => void;
  onOpenDocument: () => void;
}

export function PaperworkSheet({ document, visitId, petId, onClose, onChanged, onOpenDocument }: Props) {
  const [picking, setPicking] = useState(false);
  const [targets, setTargets] = useState<VisitPickerState>({ status: 'loading' });
  const [busyVisit, setBusyVisit] = useState<string | null>(null);
  const [takingOff, setTakingOff] = useState(false);
  const writing = useRef(false);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  const loadTargets = useCallback(async () => {
    setTargets({ status: 'loading' });
    try {
      const options = await readVetVisitOptions(petId);
      if (alive.current) setTargets({ status: 'ready', options: options.filter((o) => o.id !== visitId) });
    } catch (err) {
      console.warn('[paperwork-sheet] visits read failed:', err);
      if (alive.current) setTargets({ status: 'failed' });
    }
  }, [petId, visitId]);

  function openPicker() {
    setPicking(true);
    void loadTargets();
  }

  async function fileUnder(toVisitId: string) {
    if (writing.current) return;
    writing.current = true;
    setBusyVisit(toVisitId);
    const label = targets.status === 'ready' ? targets.options.find((o) => o.id === toVisitId)?.label : undefined;
    try {
      await linkVetDocumentVisit(document.groupId, toVisitId);
      pushLinkWrite('document');
      onChanged();
      onClose();
      useSnackbarStore.getState().show(
        { message: label ? `Filed under ${label.split(' — ')[0]} · ${document.title}` : `Filed · ${document.title}` },
        { delayMs: LINK_SNACKBAR_DELAY_MS },
      );
    } catch (err) {
      console.warn('[paperwork-sheet] file under failed:', err);
      Alert.alert('That didn’t save', 'Nothing changed. Try that again in a moment.');
    } finally {
      writing.current = false;
      if (alive.current) setBusyVisit(null);
    }
  }

  async function takeOff() {
    if (writing.current) return;
    writing.current = true;
    setTakingOff(true);
    try {
      await takeDocumentOffVisit(document, visitId, onChanged);
      onClose();
    } catch (err) {
      console.warn('[paperwork-sheet] take off failed:', err);
      Alert.alert('That didn’t save', 'Nothing changed. Try that again in a moment.');
    } finally {
      writing.current = false;
      if (alive.current) setTakingOff(false);
    }
  }

  return (
    <LinkSheetFrame
      title={picking ? `File ${document.title}` : document.title}
      subtitle={picking ? 'Under another visit. The file itself stays as it is.' : 'In Vet Files, filed under this visit.'}
      focusKey={picking ? 'pick' : 'menu'}
      onClose={onClose}
      testID="paperwork-sheet"
    >
      {picking ? (
        <VisitPickerPanel
          state={targets}
          emptyLine="There is no other visit to file it under."
          onPick={(id) => void fileUnder(id)}
          onBack={() => setPicking(false)}
          onRetry={() => void loadTargets()}
          busyId={busyVisit}
        />
      ) : (
        <View>
          <DoorRow
            title="Open it"
            onPress={onOpenDocument}
            accessibilityLabel={`Open ${document.title}`}
            testID="paperwork-open"
          />
          <DoorRow
            title="File under another visit"
            onPress={openPicker}
            accessibilityLabel={`File ${document.title} under another visit`}
            testID="paperwork-move"
          />
          <TakeOffRow
            detail="It stays in Vet Files"
            onPress={() => void takeOff()}
            busy={takingOff}
            accessibilityLabel={`Take ${document.title} off this visit. It stays in Vet Files.`}
            testID="paperwork-take-off"
          />
        </View>
      )}
    </LinkSheetFrame>
  );
}
