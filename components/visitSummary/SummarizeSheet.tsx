import { useEffect, useMemo, useState } from 'react';
import { Modal, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Check } from 'lucide-react-native';
import { colorRoles, theme } from '../../constants/theme';
import { Badge } from '../ui/Badge';
import { PrimaryButton } from '../ui/PrimaryButton';
import { ThemedText } from '../ui/ThemedText';
import { useSheetCap } from '../../hooks/useLayoutClass';
import {
  REASON_NOT_UPLOADED,
  REASON_NOT_WHAT_IT_SAYS,
  REASON_PDF_BROKEN,
  REASON_PDF_CHECKING,
  REASON_PDF_EMPTY,
  REASON_PDF_FORM,
  REASON_PDF_LOCKED,
  REASON_PDF_UNCHECKED,
  REASON_SIX_FILES,
  REASON_TOO_LARGE,
  REASON_UNSUPPORTED,
  SHEET_CANCEL,
  SHEET_LEAD,
  SHEET_NONE_TICKED,
  SHEET_SUMMARIZE,
  SHEET_UPDATE,
  SHEET_UPDATE_FOOT,
  TICK_LEFT_OUT,
  TICK_NEW,
  TICK_NOTES,
  TICK_STATE_DIMMED,
  TICK_STATE_OFF,
  TICK_STATE_ON,
  notesDetail,
  pdfDetail,
  photoDetail,
  pictureLimitReason,
  questionsDetail,
  questionsTitle,
  sentToLine,
} from '../../constants/visitSummaryCopy';
import {
  blockOf,
  defaultTicks,
  sendSetOf,
  sendsAnything,
  updateTicks,
  type RowBlock,
  type RowHistory,
  type SendSet,
  type TickRowModel,
} from '../../lib/visitSummaryModel';
import { useSheetAnimationType } from '../motion/sheetMotion';

// The Summarize sheet (round 6: B2, B3; spec §4.1 step 3, §4.4; R1).
//
// EVERY ROW TICKED BY DEFAULT, AND A TICK ALWAYS MEANS SENT. A file the server cannot read (a file
// still uploading, a locked or broken PDF, one the plan has not checked yet) or one past a limit is
// drawn unticked with its reason; a PDF's pages and reasons come from the server's plan (CUL-3029,
// B3), and a PDF the plan clears ticks itself by the same rule as a photo, read in the same VoiceOver stop (the PM's reaction to round 6: A). The foot is built
// from the send set (build rule 2) by the same value the request is built from, so the two can
// never disagree. Untick everything and Summarize is disabled, with its reason in the foot.
//
// The reasons take no line limit (build rule 3). C-14: one Modal; nothing here opens another.
//
// UPDATE (B4, CUL-3027; spec §4.3). Handed `history`, the same sheet opens with last time's ticks:
// a file new since is marked New and ticked, a row the owner left out stays unticked and says so,
// and the foot says the earlier summary stays until this one is written. The limits and the
// send set are the first summary's, unchanged, so a tick still always means sent.

export interface SummarizeSheetProps {
  visible: boolean;
  title: string;
  rows: readonly TickRowModel[];
  notesLength: number;
  questions: { total: number; asked: number };
  onSummarize: (send: SendSet) => void;
  onCancel: () => void;
  /** Update mode (B4): each row's standing in the summary being replaced. */
  history?: ReadonlyMap<string, RowHistory>;
}

function reasonOf(block: RowBlock): string | null {
  if (!block) return null;
  if (block.kind === 'six_files') return REASON_SIX_FILES;
  if (block.kind === 'pictures') return pictureLimitReason(block.pages, block.pieces);
  switch (block.reason) {
    case 'not_uploaded': return REASON_NOT_UPLOADED;
    case 'pdf_checking': return REASON_PDF_CHECKING;
    case 'pdf_locked': return REASON_PDF_LOCKED;
    case 'pdf_broken': return REASON_PDF_BROKEN;
    case 'pdf_empty': return REASON_PDF_EMPTY;
    case 'pdf_unsupported': return REASON_PDF_FORM;
    case 'file_limit': return REASON_TOO_LARGE;
    case 'file_unsupported': return REASON_NOT_WHAT_IT_SAYS;
    case 'file_unreadable': return REASON_PDF_UNCHECKED;
    default: return REASON_UNSUPPORTED;
  }
}

export function SummarizeSheet({ visible, title, rows, notesLength, questions, onSummarize, onCancel, history }: SummarizeSheetProps) {
  const sheetAnimation = useSheetAnimationType();
  const sheetCap = useSheetCap();
  const insets = useSafeAreaInsets();
  // The opening ticks follow the rows (R1's default, or B4's last time's ticks), and the owner's
  // own taps are kept on top of them. A file list that reloads while the sheet is open (the visit
  // page's focus re-reads it) then never wipes a tick the owner just changed, and a row that
  // arrives late still opens by the rule (adversarial pass 1, residual 1). Every open starts clean.
  const [taps, setTaps] = useState<ReadonlyMap<string, boolean>>(new Map());
  useEffect(() => {
    if (visible) setTaps(new Map());
  }, [visible]);
  const ticked = useMemo(() => {
    const next = history ? updateTicks(rows, history) : defaultTicks(rows);
    for (const [key, on] of taps) {
      if (!rows.some((r) => r.key === key)) continue;
      if (on) next.add(key);
      else next.delete(key);
    }
    return next;
  }, [rows, history, taps]);

  const send = useMemo(() => sendSetOf(rows, ticked, { taps, history }), [rows, ticked, taps, history]);
  const any = sendsAnything(send);
  const foot = any ? sentToLine({ notes: send.notes, questions: send.questions, files: send.fileTitles }) : SHEET_NONE_TICKED;

  function toggle(key: string) {
    const on = !ticked.has(key);
    setTaps((prev) => new Map(prev).set(key, on));
  }

  return (
    <Modal visible={visible} transparent animationType={sheetAnimation} onRequestClose={onCancel}>
      <View style={styles.backdrop}>
        <View style={[styles.sheet, { paddingBottom: insets.bottom + theme.space2 }, sheetCap]} accessibilityViewIsModal testID="summarize-sheet">
          <ScrollView bounces={false} showsVerticalScrollIndicator={false}>
            <ThemedText variant="heading" style={styles.title} accessibilityRole="header">{title}</ThemedText>
            <ThemedText variant="note" style={styles.lead}>{SHEET_LEAD}</ThemedText>
            {rows.map((row) => {
              const isTicked = ticked.has(row.key);
              const block = isTicked ? null : blockOf(row, rows, ticked);
              const { title: rowTitle, detail } = rowText(row, notesLength, questions);
              const was = history?.get(row.key);
              return (
                <TickRow
                  key={row.key}
                  testID={`tick-${row.key}`}
                  title={rowTitle}
                  isNew={was === 'new'}
                  detail={was === 'left_out' ? [detail, TICK_LEFT_OUT].filter((d) => d.length > 0).join(' · ') : detail}
                  reason={reasonOf(block)}
                  ticked={isTicked}
                  dimmed={block !== null}
                  onToggle={() => toggle(row.key)}
                />
              );
            })}
            <ThemedText variant="note" style={styles.foot} testID="summarize-sheet-foot">{foot}</ThemedText>
            {history ? (
              <ThemedText variant="note" style={styles.updateFoot} testID="summarize-sheet-update-foot">{SHEET_UPDATE_FOOT}</ThemedText>
            ) : null}
            <View style={styles.buttons}>
              <PrimaryButton
                label={history ? SHEET_UPDATE : SHEET_SUMMARIZE}
                onPress={() => onSummarize(send)}
                disabled={!any}
                testID="summarize-sheet-go"
              />
              <PrimaryButton label={SHEET_CANCEL} variant="plain" onPress={onCancel} testID="summarize-sheet-cancel" />
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

function rowText(row: TickRowModel, notesLength: number, q: { total: number; asked: number }): { title: string; detail: string } {
  if (row.kind === 'notes') return { title: TICK_NOTES, detail: notesDetail(notesLength) };
  if (row.kind === 'questions') return { title: questionsTitle(q.total), detail: questionsDetail(q.asked, q.total) };
  const f = row.file!;
  if (row.pdf) return { title: f.title, detail: pdfDetail(row.pdf.pagesRead, row.pdf.pageCount) };
  return { title: f.title, detail: f.kind === 'photo' ? photoDetail(f.pages) : '' };
}

interface TickRowProps {
  title: string;
  detail: string;
  reason: string | null;
  ticked: boolean;
  dimmed: boolean;
  onToggle: () => void;
  /** B4: in the sheet since the summary being updated. */
  isNew?: boolean;
  testID?: string;
}

/**
 * One stop, a checkbox (E13): title, then the detail or the reason, then ticked, not ticked or
 * dimmed. A dimmed row is a real control that cannot be ticked now, and says why (C-7).
 */
export function TickRow({ title, detail, reason, ticked, dimmed, onToggle, isNew = false, testID }: TickRowProps) {
  const second = reason ?? detail;
  const state = dimmed ? TICK_STATE_DIMMED : ticked ? TICK_STATE_ON : TICK_STATE_OFF;
  const named = isNew ? `${title}, ${TICK_NEW}` : title;
  return (
    <TouchableOpacity
      onPress={onToggle}
      disabled={dimmed}
      style={styles.tickRow}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: ticked, disabled: dimmed }}
      accessibilityLabel={[named, second, state].filter((s) => s.length > 0).join(', ')}
      testID={testID}
    >
      <View style={[styles.box, ticked && styles.boxOn, dimmed && styles.boxDimmed]}>
        {ticked ? <Check size={theme.textMD} color={colorRoles.action.labelOnFill} strokeWidth={3} /> : null}
      </View>
      <View style={styles.tickText}>
        <View style={styles.titleRow}>
          <ThemedText variant="bodyStrong" style={dimmed ? styles.dimmedText : styles.tickTitle}>{title}</ThemedText>
          {isNew ? <Badge label={TICK_NEW} variant="accent" /> : null}
        </View>
        {second ? (
          <ThemedText variant="note" style={reason ? styles.reason : styles.tickDetail}>{second}</ThemedText>
        ) : null}
      </View>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: theme.colorScrim,
  },
  sheet: {
    maxHeight: '92%',
    backgroundColor: theme.colorSurface,
    borderTopLeftRadius: theme.radiusLarge,
    borderTopRightRadius: theme.radiusLarge,
    paddingHorizontal: theme.space3,
    paddingTop: theme.space3,
  },
  title: {
    color: theme.colorTextPrimary,
  },
  lead: {
    color: theme.colorTextSecondary,
    paddingTop: theme.space1,
    paddingBottom: theme.space1,
  },
  tickRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space1_5,
    minHeight: theme.hitTarget,
    paddingVertical: theme.space1,
    borderTopWidth: 1,
    borderTopColor: theme.colorBorder,
  },
  box: {
    width: theme.space3,
    height: theme.space3,
    borderRadius: theme.radiusXS,
    borderWidth: 1,
    borderColor: theme.colorBorderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  boxOn: {
    backgroundColor: colorRoles.action.fill,
    borderColor: colorRoles.action.fill,
  },
  boxDimmed: {
    borderColor: theme.colorBorder,
  },
  tickText: {
    flex: 1,
    minWidth: 0,
    gap: theme.spaceMicro,
  },
  titleRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: theme.space1,
    rowGap: theme.spaceMicro,
  },
  tickTitle: {
    flexShrink: 1,
    color: theme.colorTextPrimary,
  },
  tickDetail: {
    color: theme.colorTextSecondary,
  },
  dimmedText: {
    color: theme.colorTextTertiary,
  },
  reason: {
    color: theme.colorAttentionInk,
  },
  foot: {
    color: theme.colorTextSecondary,
    paddingTop: theme.space1_5,
  },
  updateFoot: {
    color: theme.colorTextSecondary,
    paddingTop: theme.space1,
  },
  buttons: {
    paddingTop: theme.space2,
    gap: theme.space1,
  },
});
