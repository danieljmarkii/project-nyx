import { useEffect, useState } from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { Pill, Utensils } from 'lucide-react-native';
import { colorRoles, theme } from '../../constants/theme';
import { Badge } from '../ui/Badge';
import { PrimaryButton } from '../ui/PrimaryButton';
import { SectionLabel } from '../ui/SectionLabel';
import { ThemedText } from '../ui/ThemedText';
import {
  PROPOSALS_FOOT,
  PROPOSALS_HEADING,
  PROPOSALS_HEADING_DONE,
  PROPOSALS_STALE_HINT,
  PROPOSAL_ADD,
  PROPOSAL_ADD_NOTE,
  PROPOSAL_BADGE,
  PROPOSAL_MAKE,
  PROPOSAL_NOT_STARTED,
  PROPOSAL_OPEN_COURSE,
  PROPOSAL_OPEN_TRIAL,
  PROPOSAL_READ_FAILED,
  PROPOSAL_STARTED_CONFIRM,
  PROPOSAL_WAITING,
  proposalStartedQuestion,
  proposalStartedSpoken,
} from '../../constants/visitSummaryCopy';
import { anyActionLeft, type ProposalRowModel } from '../../lib/visitProposals';

// Save from this visit (Visit summary PR-16, CUL-3037; spec §6; mock §G, round 7 and G3b).
//
// ONE STATE TABLE (round 7 rule 4). A row's look and its one action come from the matcher's
// model (`lib/visitProposals.ts`), never worked out here:
//   make    → *Add as a medication*, which opens the CONFIRM STEP, never the form;
//   add     → *Add to this visit*, one write in flight, saved on the tap with Undo;
//   on this visit (Linked, Saved here, You set it) → a door to the course or trial, or nothing;
//   refused or ambiguous → the reason, and no action;
//   waiting → no action until the record read answers (rule 5);
//   stale   → every action stays and is disabled; the words stay (rule 6).
// There is no "add all", and no count in the heading.
//
// THE CONFIRM STEP (CUL-3085, ruled b, 2026-12-09). The server's "never given" screen is a word
// list, and a wording nobody listed can still propose a drug the vet only discussed. So a
// medicine row never opens the form on its own: it turns into the owner's own words as one
// button, and only the owner's tap on them ("this was started") asks the host for the form.
// *Not started* closes the step and writes nothing. The form stays the second guard. The step is
// inline, never a second Modal (C-14).

export interface ProposalSectionProps {
  rows: readonly ProposalRowModel[];
  /** The muted line under each row, by row key (`proposalContext`). */
  contexts: Readonly<Record<string, string | null>>;
  /** The visit's own pet (C-9), never the active one. */
  petName: string;
  /** The summary's out of date line (`staleLine`), shown above the rows; null when current. */
  staleLine: string | null;
  /** The record read failed: rows wait, and the section says why. */
  readFailed: boolean;
  /** The row whose *Add to this visit* is in flight; every add waits for it. */
  busyKey: string | null;
  /** The owner tapped the words: open the medicine form for this row. */
  onConfirmStarted: (row: ProposalRowModel) => void;
  onAdd: (row: ProposalRowModel) => void;
  /** A door to the item on this visit, or null when there is none to open. */
  doorFor: (row: ProposalRowModel) => (() => void) | null;
}

export function ProposalSection(props: ProposalSectionProps) {
  const { rows, staleLine, readFailed } = props;
  const [confirming, setConfirming] = useState<string | null>(null);
  // A row that goes out of date (or loses its make action) while its step is open closes the
  // step, so it never reopens on its own once the summary is current again (code review).
  const open = confirming === null ? null : rows.find((r) => r.key === confirming) ?? null;
  const closeStep = confirming !== null && (open === null || open.action !== 'make' || open.disabled !== null);
  useEffect(() => { if (closeStep) setConfirming(null); }, [closeStep]);
  if (rows.length === 0) return null;
  const acting = anyActionLeft(rows);
  return (
    <View style={styles.section} testID="proposal-section">
      <SectionLabel label={acting ? PROPOSALS_HEADING : PROPOSALS_HEADING_DONE} header />
      {staleLine ? <ThemedText variant="note" style={styles.muted} testID="proposal-stale">{`${staleLine} ${PROPOSALS_STALE_HINT}`}</ThemedText> : null}
      {readFailed ? <ThemedText variant="note" style={styles.muted} testID="proposal-read-failed">{PROPOSAL_READ_FAILED}</ThemedText> : null}
      {rows.map((row) => (
        <ProposalRow
          key={row.key}
          row={row}
          {...props}
          confirming={confirming === row.key}
          onOpenConfirm={() => setConfirming(row.key)}
          onCloseConfirm={() => setConfirming(null)}
        />
      ))}
      {acting ? <ThemedText variant="note" style={styles.muted} testID="proposal-foot">{PROPOSALS_FOOT}</ThemedText> : null}
    </View>
  );
}

function ProposalRow({
  row, contexts, petName, readFailed, busyKey, onConfirmStarted, onAdd, doorFor,
  confirming, onOpenConfirm, onCloseConfirm,
}: ProposalSectionProps & {
  row: ProposalRowModel;
  confirming: boolean;
  onOpenConfirm: () => void;
  onCloseConfirm: () => void;
}) {
  const context = contexts[row.key] ?? null;
  const stale = row.disabled === 'stale';
  const Icon = row.kind === 'course' ? Pill : Utensils;
  const door = row.action === null && !row.waiting ? doorFor(row) : null;
  const stepOpen = confirming && row.action === 'make' && !stale;
  const id = `proposal-${row.key}`;

  return (
    <View style={styles.row} testID={id}>
      <View style={styles.tile} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Icon size={GLYPH_SIZE} color={theme.colorTextTertiary} strokeWidth={2} />
      </View>
      <View style={styles.body}>
        <View style={styles.nameLine}>
          <ThemedText variant="bodyStrong" style={styles.name}>{row.name}</ThemedText>
          {row.badge ? <Badge label={PROPOSAL_BADGE[row.badge]} variant={row.badge === 'saved_here' || row.badge === 'linked' ? 'accent' : 'muted'} /> : null}
        </View>

        {stepOpen ? (
          <View style={styles.confirm} testID={`${id}-confirm`}>
            <ThemedText variant="note" style={styles.muted}>{proposalStartedQuestion(petName, row.name)}</ThemedText>
            <TouchableOpacity
              style={styles.quoteButton}
              onPress={() => {
                onCloseConfirm();
                onConfirmStarted(row);
              }}
              accessibilityRole="button"
              accessibilityLabel={proposalStartedSpoken(petName, row.name, row.quote)}
              testID={`${id}-started`}
            >
              <ThemedText variant="body" style={styles.quote}>{`“${row.quote}”`}</ThemedText>
              <ThemedText variant="note" style={styles.confirmLabel}>{`${PROPOSAL_STARTED_CONFIRM} ›`}</ThemedText>
            </TouchableOpacity>
            <PrimaryButton label={PROPOSAL_NOT_STARTED} variant="plain" onPress={onCloseConfirm} testID={`${id}-not-started`} />
          </View>
        ) : (
          <ThemedText variant="body" style={styles.quote}>{`“${row.quote}”`}</ThemedText>
        )}

        {context ? <ThemedText variant="note" style={styles.muted} testID={`${id}-context`}>{context}</ThemedText> : null}

        {row.waiting && !readFailed ? (
          <ThemedText variant="note" style={styles.muted} testID={`${id}-waiting`}>{PROPOSAL_WAITING}</ThemedText>
        ) : null}

        {row.action === 'make' && !stepOpen ? (
          <PrimaryButton
            label={PROPOSAL_MAKE}
            variant="secondary"
            onPress={onOpenConfirm}
            disabled={stale}
            testID={`${id}-make`}
          />
        ) : null}

        {row.action === 'add' ? (
          <>
            <ThemedText variant="note" style={styles.muted}>{PROPOSAL_ADD_NOTE}</ThemedText>
            <PrimaryButton
              label={PROPOSAL_ADD}
              variant="secondary"
              onPress={() => onAdd(row)}
              disabled={stale || (busyKey !== null && busyKey !== row.key)}
              loading={busyKey === row.key}
              testID={`${id}-add`}
            />
          </>
        ) : null}

        {door ? (
          <PrimaryButton
            label={row.kind === 'course' ? PROPOSAL_OPEN_COURSE : PROPOSAL_OPEN_TRIAL}
            variant="plain"
            onPress={door}
            testID={`${id}-open`}
          />
        ) : null}
      </View>
    </View>
  );
}

/** The kind glyph, as the visit page's Add to this visit sheet draws it. */
const GLYPH_SIZE = 16;

const styles = StyleSheet.create({
  section: {
    gap: theme.space1,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: theme.space1_5,
    backgroundColor: theme.colorSurface,
    borderRadius: theme.radiusSmall,
    padding: theme.space1_5,
  },
  tile: {
    width: theme.space3,
    height: theme.space3,
    borderRadius: theme.radiusXS,
    backgroundColor: theme.colorSurfaceSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: {
    flex: 1,
    minWidth: 0,
    gap: theme.space0_5,
  },
  nameLine: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: theme.space1,
    rowGap: theme.spaceMicro,
  },
  name: {
    color: theme.colorTextPrimary,
  },
  quote: {
    color: theme.colorTextPrimary,
  },
  muted: {
    color: theme.colorTextSecondary,
  },
  confirm: {
    gap: theme.space1,
  },
  quoteButton: {
    minHeight: theme.hitTarget,
    padding: theme.space1_5,
    borderWidth: 1,
    borderColor: theme.colorBorder,
    borderRadius: theme.radiusSmall,
    backgroundColor: theme.colorSurfaceSubtle,
    gap: theme.spaceMicro,
  },
  confirmLabel: {
    color: colorRoles.action.onLight,
  },
});
