import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';
import { Pill, Utensils } from 'lucide-react-native';
import { announceAfterFloor } from '../../lib/floorSpeech';
import { theme } from '../../constants/theme';
import {
  attachToVisit, readAttachCandidates, VisitClaimRefused, type AttachCandidate,
} from '../../lib/vetVisits';
import { pushLinkWrite } from '../../lib/visitLinkActions';
import { DoorRow } from '../ui/DoorRow';
import { SectionLabel } from '../ui/SectionLabel';
import { SkeletonRows } from '../ui/Skeleton';
import { TextLink } from '../ui/TextLink';
import { ThemedText } from '../ui/ThemedText';
import { AttachRow } from './AttachRow';
import { LinkSheetFrame } from './LinkSheetFrame';

// *Add to this visit* (Correct the visit, CUL-2821; CV-05.1; mock round 2 §B3).
//
// WHAT IT ANSWERS. A saved visit could only gain a medication or trial by starting a new
// one; something already logged could not be attached (audit gaps A3, A4). This lists what
// is on the pet's record and lets the visit claim what D3 allows.
//
// EVERYTHING IS LISTED, WITH THE REASON. An item the visit may not claim stays in the
// list, under the line that says why ("Started Nov 20, after the Nov 14 visit"), so the
// owner is never left wondering where a medication went (CUL-2774).
//
// THE SHEET DECIDES NOTHING. The verdict on each row is `readAttachCandidates`', and
// `attachToVisit` re-checks the rule inside its own transaction: a list read a moment ago
// cannot authorise a write. A refusal re-reads the list and says it changed.
//
// LOCAL FIRST. Both the read and the write are the phone's own database, so the sheet is
// the same with no signal; the link is queued and pushed when there is one.

type State =
  | { status: 'loading' }
  | { status: 'failed' }
  | { status: 'ready'; candidates: AttachCandidate[] };

interface Props {
  visitId: string;
  /** The RECORD's pet (C-9), never the active one. */
  petName: string;
  onClose: () => void;
  /** A link was written: the page re-reads. */
  onChanged: () => void;
  /** *Something new*: the real setup, with this visit as its origin. Omitted hides the row. */
  onNewMedication?: () => void;
  onNewTrial?: () => void;
}

export function AddToVisitSheet({ visitId, petName, onClose, onChanged, onNewMedication, onNewTrial }: Props) {
  const [state, setState] = useState<State>({ status: 'loading' });
  const [busyId, setBusyId] = useState<string | null>(null);
  const [changed, setChanged] = useState(false);
  // One write at a time, visible to every closure the instant it starts (C-22's reasoning).
  const writing = useRef(false);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  const load = useCallback(async () => {
    try {
      const res = await readAttachCandidates(visitId);
      if (!alive.current) return;
      // A visit that is no longer on the record offers nothing; the page behind says so.
      setState({ status: 'ready', candidates: res?.candidates ?? [] });
    } catch (err) {
      console.warn('[add-to-visit] read failed:', err);
      if (alive.current) setState({ status: 'failed' });
    }
  }, [visitId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function attach(c: AttachCandidate) {
    if (writing.current) return;
    writing.current = true;
    setBusyId(c.id);
    setChanged(false);
    try {
      await attachToVisit(c.kind, c.id, visitId);
      pushLinkWrite(c.kind);
      onChanged();
      announceAfterFloor(`${c.title} added to this visit`);
    } catch (err) {
      if (err instanceof VisitClaimRefused) {
        // The record moved under the list (another phone, or a sync). Nothing was written.
        if (alive.current) setChanged(true);
      } else {
        console.warn('[add-to-visit] attach failed:', err);
        Alert.alert('That didn’t save', 'Nothing changed. Try that again in a moment.');
      }
    } finally {
      await load();
      writing.current = false;
      if (alive.current) setBusyId(null);
    }
  }

  const candidates = state.status === 'ready' ? state.candidates : [];
  const anyAllowed = candidates.some((c) => c.verdict.allowed);

  return (
    <LinkSheetFrame
      title="Add to this visit"
      subtitle={`From ${petName}’s record. Adding changes what this visit says, never the medication or trial.`}
      onClose={onClose}
      testID="add-to-visit-sheet"
    >
      {state.status === 'loading' ? <SkeletonRows count={3} testID="add-to-visit-loading" /> : null}

      {state.status === 'failed' ? (
        <View testID="add-to-visit-failed">
          <ThemedText style={styles.note}>{petName}’s record could not be read just now.</ThemedText>
          <TextLink label="Try again" onPress={() => { setState({ status: 'loading' }); void load(); }} testID="add-to-visit-retry" />
        </View>
      ) : null}

      {state.status === 'ready' ? (
        <View>
          {changed ? (
            <ThemedText style={styles.note} testID="add-to-visit-changed">
              That changed on {petName}’s record since this list was read. Nothing was added. The list is up to date now.
            </ThemedText>
          ) : null}
          {!anyAllowed ? (
            <ThemedText style={styles.note} testID="add-to-visit-empty">
              Nothing on {petName}’s record can be added to this visit.
            </ThemedText>
          ) : null}
          {candidates.length > 0 ? (
            <View>
              <SectionLabel label={`Already on ${petName}’s record`} style={styles.label} />
              <View style={styles.list}>
                {candidates.map((c) => (
                  <AttachRow
                    key={`${c.kind}:${c.id}`}
                    testID={`attach-row-${c.id}`}
                    glyph={
                      c.kind === 'course'
                        ? <Pill size={16} color={theme.colorTextTertiary} strokeWidth={2} />
                        : <Utensils size={16} color={theme.colorTextTertiary} strokeWidth={2} />
                    }
                    title={c.title}
                    line={c.line}
                    onAttach={c.verdict.allowed ? () => void attach(c) : undefined}
                    busy={busyId === c.id}
                    waiting={busyId !== null && busyId !== c.id}
                  />
                ))}
              </View>
            </View>
          ) : null}
        </View>
      ) : null}

      {onNewMedication || onNewTrial ? (
        <View style={styles.newBlock}>
          <SectionLabel label="Something new" style={styles.label} />
          {onNewMedication ? (
            <DoorRow
              title="A medication"
              onPress={onNewMedication}
              accessibilityLabel={`Start a new medication for ${petName} from this visit`}
              testID="add-to-visit-new-medication"
            />
          ) : null}
          {onNewTrial ? (
            <DoorRow
              title="A food to try"
              onPress={onNewTrial}
              accessibilityLabel={`Start a food trial for ${petName} from this visit`}
              testID="add-to-visit-new-trial"
            />
          ) : null}
        </View>
      ) : null}
    </LinkSheetFrame>
  );
}

const styles = StyleSheet.create({
  note: {
    fontSize: theme.textSM,
    lineHeight: theme.lineHeightSM,
    color: theme.colorTextSecondary,
    paddingBottom: theme.space1_5,
  },
  label: { marginBottom: theme.space1 },
  list: {
    borderRadius: theme.radiusMedium,
    borderWidth: 1,
    borderColor: theme.colorBorder,
    overflow: 'hidden',
  },
  newBlock: { marginTop: theme.space2 },
});
