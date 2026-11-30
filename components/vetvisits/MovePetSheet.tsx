import { useEffect, useRef, useState } from 'react';
import { type ViewInstance, Modal, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { theme } from '../../constants/theme';
import { PrimaryButton } from '../ui/PrimaryButton';
import { TextLink } from '../ui/TextLink';
import { ThemedText } from '../ui/ThemedText';
import { useSheetCap } from '../../hooks/useLayoutClass';
import { focusAccessibility } from '../../lib/a11yFocus';
import { movePetSheetCopy, type AppointmentPrep } from '../../lib/vetVisits';
import { PetRow } from './PetRow';

export interface MovePetCandidate {
  id: string;
  name: string;
}

export interface MovePetSheetProps {
  visible: boolean;
  /** The booking's pet, by the RECORD (`resolveRecordPetName`), never the active one. */
  fromPetName: string;
  /** The account's other active pets. One: the sheet opens on the confirm. More: it asks which. */
  candidates: readonly MovePetCandidate[];
  /** The row's own prep columns; the sheet counts what the writer will move (C-4). */
  prep: AppointmentPrep;
  /** False while the phone is offline: the move still saves here, and the sheet says so. */
  online: boolean;
  /** Resolves once the move is written. A rejection keeps the sheet open on its failed state. */
  onMove: (targetPetId: string) => Promise<void>;
  onClose: () => void;
}

export const MOVE_OFFLINE_NOTE =
  'You’re offline. It moves on this phone now, and on your other devices once you’re back online.';

/** Said under the confirm when the write did not land. Names where the booking still is. */
export function moveFailedNote(fromPetName: string): string {
  return `That didn’t move. The appointment is still ${fromPetName}’s.`;
}

// Moving a booking to another pet (CUL-2824; spec §4.5 D5, CV-08; mock D3's `new: MovePetSheet`).
//
// THE ONE CONFIRM. A move is not destructive, so it carries no *Undo* (spec §4.5, C-21):
// this sheet says what moves and what stays before anything is written, and that is the
// whole net. What stays is said only when something does: the rows the app drew from the
// first pet's record are about that pet, and never follow the booking.
//
// ONE MODAL (CUL-662). With three or more pets the choice of pet is a step INSIDE this
// sheet, never a second sheet over it.
export function MovePetSheet({
  visible, fromPetName, candidates, prep, online, onMove, onClose,
}: MovePetSheetProps) {
  const sheetCap = useSheetCap();
  const insets = useSafeAreaInsets();
  const titleRef = useRef<ViewInstance>(null);
  const [targetId, setTargetId] = useState<string | null>(null);
  const [moving, setMoving] = useState(false);
  const [failed, setFailed] = useState(false);
  // One move per tap: `moving` is a render behind a fast second press (the screen's own
  // `removing` ref, for the same reason).
  const inFlight = useRef(false);

  const only = candidates.length === 1 ? candidates[0] : null;

  // A re-open starts from the top: no pet picked for the owner, no stale failure.
  useEffect(() => {
    if (!visible) return;
    setTargetId(null);
    setMoving(false);
    setFailed(false);
  }, [visible]);

  const target = only ?? candidates.find((c) => c.id === targetId) ?? null;

  // Focus moves to the title, and again when the step changes under it (frame F8).
  useEffect(() => {
    if (!visible) return;
    const t = setTimeout(() => focusAccessibility(titleRef.current), 0);
    return () => clearTimeout(t);
  }, [visible, target?.id]);

  const close = () => {
    // Never closed from under a write in flight: the owner would not see how it ended.
    if (!inFlight.current) onClose();
  };

  const submit = async () => {
    if (!target || inFlight.current) return;
    inFlight.current = true;
    setMoving(true);
    setFailed(false);
    try {
      await onMove(target.id);
    } catch {
      // The host logged it. The sheet stays open and says so, with the same button to retry.
      setFailed(true);
    } finally {
      inFlight.current = false;
      setMoving(false);
    }
  };

  if (!visible) return null;

  const copy = target ? movePetSheetCopy(fromPetName, target.name, prep) : null;

  return (
    <Modal visible transparent animationType="slide" onRequestClose={close}>
      <View style={styles.backdrop}>
        <Pressable style={styles.scrim} onPress={close} accessibilityLabel="Close" testID="move-pet-scrim" />
        <View
          style={[styles.sheet, { paddingBottom: insets.bottom + theme.space2 }, sheetCap]}
          accessibilityViewIsModal
          testID="move-pet-sheet"
        >
          <View style={styles.grabber} />
          <View ref={titleRef} accessible accessibilityRole="header">
            <ThemedText style={styles.title}>
              {copy ? copy.title : 'Whose appointment is this?'}
            </ThemedText>
          </View>

          {copy && target ? (
            <>
              <ThemedText style={styles.prose}>{copy.travels}</ThemedText>
              {copy.stays ? <ThemedText style={styles.prose}>{copy.stays}</ThemedText> : null}
              {!online ? (
                <ThemedText style={styles.note} testID="move-pet-offline">{MOVE_OFFLINE_NOTE}</ThemedText>
              ) : null}
              {failed ? (
                <ThemedText style={styles.failed} accessibilityRole="alert" testID="move-pet-failed">
                  {moveFailedNote(fromPetName)}
                </ThemedText>
              ) : null}
              <PrimaryButton
                label={failed ? 'Try again' : copy.action}
                onPress={() => void submit()}
                loading={moving}
                style={styles.primary}
                testID="move-pet-confirm"
              />
              <TextLink
                label={only ? 'Not now' : 'Pick another pet'}
                tone="quiet"
                onPress={only ? close : () => { if (!inFlight.current) { setTargetId(null); setFailed(false); } }}
                disabled={moving}
                style={styles.secondary}
                testID="move-pet-back"
              />
            </>
          ) : (
            <View style={styles.list}>
              <ThemedText style={styles.prose}>It is under {fromPetName} now.</ThemedText>
              {candidates.map((c) => (
                <PetRow
                  key={c.id}
                  petName={c.name}
                  onPress={() => setTargetId(c.id)}
                  accessibilityLabel={`Move this appointment to ${c.name}`}
                  testID={`move-pet-option-${c.id}`}
                />
              ))}
              <TextLink label="Not now" tone="quiet" onPress={close} style={styles.secondary} testID="move-pet-back" />
            </View>
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end' },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: theme.colorScrim },
  sheet: {
    backgroundColor: theme.colorSurface,
    borderTopLeftRadius: theme.radiusLarge,
    borderTopRightRadius: theme.radiusLarge,
    paddingTop: theme.space1_5,
    paddingHorizontal: theme.space3,
  },
  grabber: {
    width: theme.space4,
    height: theme.space0_5,
    borderRadius: theme.radiusFull,
    backgroundColor: theme.colorBorderStrong,
    alignSelf: 'center',
    marginBottom: theme.space1_5,
  },
  title: {
    fontSize: theme.textLG,
    fontWeight: theme.weightSemibold,
    color: theme.colorTextPrimary,
    letterSpacing: theme.trackingTight,
  },
  prose: {
    fontSize: theme.textSM,
    lineHeight: theme.lineHeightSM,
    color: theme.colorTextSecondary,
    marginTop: theme.space1,
  },
  note: {
    fontSize: theme.textSM,
    lineHeight: theme.lineHeightSM,
    color: theme.colorTextTertiary,
    marginTop: theme.space1_5,
  },
  failed: {
    fontSize: theme.textSM,
    lineHeight: theme.lineHeightSM,
    fontWeight: theme.weightMedium,
    color: theme.colorTextPrimary,
    marginTop: theme.space1_5,
  },
  primary: { marginTop: theme.space2 },
  secondary: { alignSelf: 'center', marginTop: theme.space0_5 },
  list: { gap: theme.space1 },
});
