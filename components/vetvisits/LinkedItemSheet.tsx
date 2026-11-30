import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, View } from 'react-native';
import { useSnackbarStore } from '../../store/snackbarStore';
import { moveToVisit, readMoveTargets, VisitClaimRefused } from '../../lib/vetVisits';
import type { ClaimItemKind } from '../../lib/visitClaim';
import { LINK_SNACKBAR_DELAY_MS, pushLinkWrite, takeItemOffVisit } from '../../lib/visitLinkActions';
import { DoorRow } from '../ui/DoorRow';
import { LinkSheetFrame } from './LinkSheetFrame';
import { TakeOffRow } from './LinkSheetRows';
import { VisitPickerPanel, type VisitPickerState } from './VisitPickerPanel';

// A medication or trial tied to this visit (Correct the visit, CUL-2821; CV-05.2, CV-05.3;
// mock round 2 §B4).
//
// THE SHEET CHANGES WHAT THE VISIT SAYS ABOUT THE ITEM, NEVER THE ITEM (§4.5, D2). *Take
// off* and *Move* write the link and nothing else: the course keeps its doses and dates,
// the trial stays running or ended as it was. The subtitle says so, because to a diet-trial
// owner "taken off" a food can read as "stopped feeding it" (the critique's JOR finding).
//
// *MOVE* OFFERS ONLY VISITS D3 ALLOWS (`readMoveTargets`), inside this same `Modal`. A
// move carries no *Undo* and no confirm: it destroys nothing, and it can be moved back.

export interface LinkedItem {
  kind: ClaimItemKind;
  id: string;
  title: string;
}

interface Props {
  item: LinkedItem;
  visitId: string;
  onClose: () => void;
  /** A link was written (or undone): the page re-reads. */
  onChanged: () => void;
  /** Opens the course or trial itself. Null when it has no page to open. */
  onOpenItem: (() => void) | null;
}

const NOUN: Record<ClaimItemKind, string> = { course: 'medication', trial: 'trial' };

export function LinkedItemSheet({ item, visitId, onClose, onChanged, onOpenItem }: Props) {
  const [picking, setPicking] = useState(false);
  const [targets, setTargets] = useState<VisitPickerState>({ status: 'loading' });
  const [busyVisit, setBusyVisit] = useState<string | null>(null);
  const [takingOff, setTakingOff] = useState(false);
  const writing = useRef(false);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  const noun = NOUN[item.kind];

  const loadTargets = useCallback(async () => {
    setTargets({ status: 'loading' });
    try {
      const rows = await readMoveTargets(item.kind, item.id, visitId);
      if (alive.current) setTargets({ status: 'ready', options: rows.map((t) => ({ id: t.visitId, label: t.label })) });
    } catch (err) {
      console.warn('[linked-item] move targets read failed:', err);
      if (alive.current) setTargets({ status: 'failed' });
    }
  }, [item.kind, item.id, visitId]);

  function openPicker() {
    setPicking(true);
    void loadTargets();
  }

  async function move(toVisitId: string) {
    if (writing.current) return;
    writing.current = true;
    setBusyVisit(toVisitId);
    const label = targets.status === 'ready' ? targets.options.find((o) => o.id === toVisitId)?.label : undefined;
    try {
      await moveToVisit(item.kind, item.id, visitId, toVisitId);
      pushLinkWrite(item.kind);
      onChanged();
      onClose();
      useSnackbarStore.getState().show(
        { message: label ? `Moved to ${label.split(' · ')[0]} · ${item.title}` : `Moved · ${item.title}` },
        { delayMs: LINK_SNACKBAR_DELAY_MS },
      );
    } catch (err) {
      if (err instanceof VisitClaimRefused) {
        // The record moved under the list. Nothing was written; show what is true now.
        onChanged();
        await loadTargets();
      } else {
        console.warn('[linked-item] move failed:', err);
        Alert.alert('That didn’t save', 'Nothing changed. Try that again in a moment.');
      }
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
      await takeItemOffVisit(item, visitId, onChanged);
      onClose();
    } catch (err) {
      console.warn('[linked-item] take off failed:', err);
      Alert.alert('That didn’t save', 'Nothing changed. Try that again in a moment.');
    } finally {
      writing.current = false;
      if (alive.current) setTakingOff(false);
    }
  }

  return (
    <LinkSheetFrame
      title={picking ? `Move ${item.title}` : item.title}
      subtitle={
        picking
          ? `Only visits this ${noun} could have come from. Moving it leaves the ${noun} itself as it is.`
          : `Tied to this visit. Changing that leaves the ${noun} itself as it is.`
      }
      focusKey={picking ? 'pick' : 'menu'}
      onClose={onClose}
      testID="linked-item-sheet"
    >
      {picking ? (
        <VisitPickerPanel
          state={targets}
          emptyLine={`No other visit fits when this ${noun} began.`}
          onPick={(id) => void move(id)}
          onBack={() => setPicking(false)}
          onRetry={() => void loadTargets()}
          busyId={busyVisit}
        />
      ) : (
        <View>
          {onOpenItem ? (
            <DoorRow
              title={`Open the ${noun}`}
              onPress={onOpenItem}
              accessibilityLabel={`Open ${item.title}`}
              testID="linked-item-open"
            />
          ) : null}
          <DoorRow
            title="Move to another visit"
            detail={`Visits this ${noun} could have come from`}
            onPress={openPicker}
            accessibilityLabel={`Move ${item.title} to another visit`}
            testID="linked-item-move"
          />
          <TakeOffRow
            detail={`The ${noun} stays on the record as it is`}
            onPress={() => void takeOff()}
            busy={takingOff}
            accessibilityLabel={`Take ${item.title} off this visit. The ${noun} stays on the record as it is.`}
            testID="linked-item-take-off"
          />
        </View>
      )}
    </LinkSheetFrame>
  );
}
