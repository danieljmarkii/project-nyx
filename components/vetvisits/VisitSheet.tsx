import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  type ViewInstance, KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, TouchableOpacity, View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import DateTimePicker from '@react-native-community/datetimepicker';
import { colorRoles, theme } from '../../constants/theme';
import { useSheetCap } from '../../hooks/useLayoutClass';
import { focusAccessibility } from '../../lib/a11yFocus';
import {
  formatVisitDate,
  type LocalVetVisit,
  type VisitChannel,
  type VisitDateCrossing,
  type VisitDetailsPatch,
} from '../../lib/vetVisits';
import { CHANNEL_OPTIONS, CHANNEL_QUESTION } from '../../lib/vetContactSheet';
import { ChipGroup } from '../ui/ChipGroup';
import { PrimaryButton } from '../ui/PrimaryButton';
import { SectionLabel } from '../ui/SectionLabel';
import { TextField } from '../ui/TextField';
import { TextLink } from '../ui/TextLink';
import { ThemedText } from '../ui/ThemedText';
import { useSheetAnimationType } from '../motion/sheetMotion';

// The visit page's ONE sheet (Correct the visit §4.5, D2; mock round 2 §A, A2 and A3).
//
// CORRECTED WHERE IT SITS. There is no Edit mode: each fact row on the page opens this
// sheet on that one field, and the field saves as typed. One hosted `Modal` for the whole
// page (CUL-662), so the ⋯ menu is one of its kinds rather than a second presenter.
//
// SAVES AS TYPED (§4.4 R5). A text field writes on a short debounce and again on the way
// out, so closing the sheet is never a decision about whether to keep the words. A failed
// write is the host's to say (it rejects `onSave`); the sheet stays open over the typing,
// the only place the words can be recovered from.
//
// THE DATE IS A CALENDAR, NOT A WHEEL. An iOS spinner reports a value every time a wheel
// settles, so "saves as typed" on a wheel would write each intermediate day (CUL-1150's
// lesson, on the recheck row). The inline calendar reports only a tapped day.
//
// A DATE THAT CROSSES A LINKED ITEM'S START ASKS FIRST (CV-02.6). The host works out the
// crossing (`visitDateCrossings`) and hands it back as `crossing`; the sheet then lists the
// items and offers the two answers. Nothing is written until one is chosen.

// A QUESTION'S SHEET AND *ADD A QUESTION* RIDE HERE TOO (row 04, CV-04). They are panels with
// their own title, fields and way out (`QuestionPanel`, `AddQuestionPanel`), handed in as
// `panel`, so the page still presents one `Modal` and never a sheet inside a sheet.

export type VisitSheetKind = 'menu' | 'date' | 'where' | 'reason' | 'notes' | 'question' | 'addQuestion';

/** The kinds whose body is a panel the host hands in. */
export function isPanelKind(kind: VisitSheetKind | null): kind is 'question' | 'addQuestion' {
  return kind === 'question' || kind === 'addQuestion';
}

export const VISIT_FIELD_DEBOUNCE_MS = 400;
/** The bound a one-line fact takes at entry; notes run long by design and take none here. */
export const VISIT_FACT_MAX_LENGTH = 120;

interface Props {
  kind: VisitSheetKind | null;
  visit: LocalVetVisit;
  /** The RECORD's pet (CUL-574). */
  petName: string;
  onClose: () => void;
  onShare: () => void;
  /** Writes the patch. Rejects when the write failed; the host has already said so. */
  onSave: (patch: VisitDetailsPatch) => Promise<void>;
  /** A day was tapped on the calendar. */
  onPickDate: (day: Date) => void;
  /** The pending date and the items it would cross, or null. */
  crossing: { newDay: string; items: VisitDateCrossing[] } | null;
  onKeepDate: () => void;
  onTakeOff: () => void;
  /** A date write is in flight. */
  dateBusy?: boolean;
  /** Said under the calendar when moving this date moves where the vet report starts. */
  dateNote?: string | null;
  /**
   * The body for a panel kind, and how the scrim or the back gesture asks it to close (a
   * question's panel writes what is typed first). Absent for a panel kind, nothing opens.
   */
  panel?: { node: ReactNode; onRequestClose: () => void } | null;
  /**
   * The menu's channel row (CUL-2835, moved from the retired How did it go? screen by row
   * 13): Phone, Text or Email says this visit was a contact. Absent, no row is drawn, which
   * is every account without the vet contacts switch.
   */
  onWasContact?: (channel: VisitChannel) => void;
  /** The channel write is in flight. */
  channelBusy?: boolean;
  /**
   * *Delete this visit* (CUL-2826, mock §E1). The host confirms and deletes; the sheet only
   * asks. Absent, no row is drawn.
   */
  onDelete?: () => void;
}

/** Under *Delete this visit* (mock §E1, D5: a saved visit has no pet change). */
export const DELETE_HINT = 'Under the wrong pet? Delete it, then move its booking.';

const TITLES: Record<VisitSheetKind, (petName: string) => string> = {
  menu: (petName) => `${petName}’s vet visit`,
  date: () => 'The date',
  where: () => 'Where and who',
  reason: () => 'The reason',
  notes: () => 'Notes',
  // A panel draws its own title.
  question: () => '',
  addQuestion: () => '',
};

function dayToDate(day: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(day);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date();
}

export function VisitSheet({
  kind, visit, petName, onClose, onShare, onSave, onPickDate, crossing, onKeepDate, onTakeOff, dateBusy = false, dateNote, panel = null,
  onWasContact, channelBusy = false, onDelete,
}: Props) {
  const sheetAnimation = useSheetAnimationType();
  const sheetCap = useSheetCap();
  const insets = useSafeAreaInsets();
  const titleRef = useRef<ViewInstance>(null);

  const [clinic, setClinic] = useState('');
  const [vet, setVet] = useState('');
  const [reason, setReason] = useState('');
  const [notes, setNotes] = useState('');
  const [showAndroidPicker, setShowAndroidPicker] = useState(false);

  // What is typed and not yet written. A ref, so the flush on the way out reads the last
  // keystroke rather than the render it was scheduled from.
  const pending = useRef<VisitDetailsPatch | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;

  const flush = useCallback(async (): Promise<boolean> => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    const patch = pending.current;
    if (!patch) return true;
    pending.current = null;
    try {
      await onSaveRef.current(patch);
      return true;
    } catch {
      // The host said it. Keep the words queued so the next keystroke or the next close
      // tries again with everything typed since.
      pending.current = { ...patch, ...(pending.current ?? {}) };
      return false;
    }
  }, []);

  const queue = useCallback(
    (patch: VisitDetailsPatch) => {
      pending.current = { ...(pending.current ?? {}), ...patch };
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void flush(), VISIT_FIELD_DEBOUNCE_MS);
    },
    [flush],
  );

  // Seeded from the record each time a field opens, never while it is open: a re-read that
  // lands mid-typing must not put the stored words back over the typed ones.
  useEffect(() => {
    if (kind === null) return;
    setClinic(visit.clinic_name ?? '');
    setVet(visit.vet_name ?? '');
    setReason(visit.reason ?? '');
    setNotes(visit.notes ?? '');
    setShowAndroidPicker(kind === 'date' && Platform.OS !== 'ios');
    // A panel focuses its own title.
    if (isPanelKind(kind)) return;
    // Frame F8: focus moves to the sheet's title.
    const t = setTimeout(() => focusAccessibility(titleRef.current), 0);
    return () => clearTimeout(t);
    // Keyed on the field alone, on purpose: see the comment above.
  }, [kind]);

  // Unmounting with words still queued (the page left under the sheet) writes them.
  useEffect(() => () => void flush(), [flush]);

  async function close() {
    // A failed flush keeps the sheet open over the typing.
    if (await flush()) onClose();
  }

  if (kind === null) return null;

  if (isPanelKind(kind)) {
    if (!panel) return null;
    return (
      <Modal visible transparent animationType={sheetAnimation} onRequestClose={panel.onRequestClose}>
        <KeyboardAvoidingView style={styles.backdrop} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <Pressable style={styles.scrim} onPress={panel.onRequestClose} accessibilityLabel="Close" testID="visit-sheet-scrim" />
          <View
            style={[styles.sheet, { paddingBottom: insets.bottom + theme.space2 }, sheetCap]}
            accessibilityViewIsModal
            testID={`visit-sheet-${kind}`}
          >
            <View style={styles.grabber} />
            {panel.node}
          </View>
        </KeyboardAvoidingView>
      </Modal>
    );
  }

  const title = crossing ? `Move this visit to ${formatVisitDate(crossing.newDay)}?` : TITLES[kind](petName);
  const oldDate = formatVisitDate(visit.visited_at);

  return (
    <Modal visible transparent animationType={sheetAnimation} onRequestClose={() => void close()}>
      <KeyboardAvoidingView style={styles.backdrop} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Pressable style={styles.scrim} onPress={() => void close()} accessibilityLabel="Close" testID="visit-sheet-scrim" />
        <View
          style={[styles.sheet, { paddingBottom: insets.bottom + theme.space2 }, sheetCap]}
          accessibilityViewIsModal
          testID={`visit-sheet-${kind}`}
        >
          <View style={styles.grabber} />
          {/* The way out is a control, never only the scrim: with the keyboard up over long
              notes the scrim can be a sliver. *Done* writes what is typed, then closes. */}
          <View style={styles.titleRow}>
            <View ref={titleRef} accessible accessibilityRole="header" style={styles.titleBox}>
              <ThemedText style={styles.title}>{title}</ThemedText>
            </View>
            {crossing ? null : (
              <TextLink label="Done" onPress={() => void close()} style={styles.done} testID="visit-sheet-done" />
            )}
          </View>

          {kind === 'menu' ? (
            <View style={styles.menu}>
              <TouchableOpacity
                style={styles.menuRow}
                onPress={onShare}
                activeOpacity={0.7}
                accessibilityRole="button"
                accessibilityLabel={`Share ${petName}’s visit`}
                testID="visit-menu-share"
              >
                <ThemedText style={styles.menuLabel}>Share</ThemedText>
              </TouchableOpacity>
              {onDelete ? (
                <TouchableOpacity
                  style={styles.menuRow}
                  onPress={onDelete}
                  activeOpacity={0.7}
                  accessibilityRole="button"
                  accessibilityLabel={`Delete ${petName}’s visit`}
                  accessibilityHint={DELETE_HINT}
                  testID="visit-menu-delete"
                >
                  <ThemedText style={styles.menuDanger}>Delete this visit</ThemedText>
                  <ThemedText style={styles.menuHint}>{DELETE_HINT}</ThemedText>
                </TouchableOpacity>
              ) : null}
              {onWasContact ? (
                <View testID="visit-menu-channel">
                  <SectionLabel label={CHANNEL_QUESTION} style={styles.channelLabel} />
                  <ChipGroup
                    options={CHANNEL_OPTIONS.map((o) => ({ value: o.value, label: o.label, accessibilityLabel: o.spoken }))}
                    value="in_clinic"
                    onChange={(next) => {
                      if (next && next !== 'in_clinic') onWasContact(next as VisitChannel);
                    }}
                    allowDeselect={false}
                    disabled={channelBusy}
                    accessibilityLabel={CHANNEL_QUESTION}
                  />
                </View>
              ) : null}
            </View>
          ) : null}

          {kind === 'date' && crossing ? (
            <View>
              <ThemedText style={styles.body}>
                {crossing.items.length === 1 ? 'This started' : 'These started'} before {formatVisitDate(crossing.newDay)},
                so a visit on {formatVisitDate(crossing.newDay)} could not have started {crossing.items.length === 1 ? 'it' : 'them'}.
              </ThemedText>
              <View style={styles.list}>
                {crossing.items.map((item) => (
                  <View
                    key={`${item.kind}:${item.id}`}
                    style={styles.listRow}
                    accessible
                    accessibilityLabel={`${item.title}, started ${formatVisitDate(item.startedOn)}`}
                  >
                    <ThemedText style={styles.listTitle}>{item.title}</ThemedText>
                    <ThemedText style={styles.listDetail}>Started {formatVisitDate(item.startedOn)}</ThemedText>
                  </View>
                ))}
              </View>
              <ThemedText style={styles.note}>
                Taking {crossing.items.length === 1 ? 'it' : 'them'} off changes only what this visit says.{' '}
                {crossing.items.length === 1 ? 'It stays' : 'They stay'} on {petName}’s record as {crossing.items.length === 1 ? 'it is' : 'they are'}.
              </ThemedText>
              <PrimaryButton
                label={`Keep ${oldDate}`}
                onPress={onKeepDate}
                disabled={dateBusy}
                style={styles.button}
                testID="visit-date-keep"
              />
              <TextLink
                label={crossing.items.length === 1 ? 'Take it off and move the visit' : 'Take them off and move the visit'}
                onPress={onTakeOff}
                disabled={dateBusy}
                style={styles.secondary}
                testID="visit-date-take-off"
              />
            </View>
          ) : null}

          {kind === 'date' && !crossing ? (
            <View>
              {Platform.OS === 'ios' || showAndroidPicker ? (
                <DateTimePicker
                  testID="visit-date-picker"
                  value={dayToDate(visit.visited_at)}
                  mode="date"
                  display={Platform.OS === 'ios' ? 'inline' : 'default'}
                  themeVariant="light"
                  accentColor={colorRoles.action.onLight}
                  maximumDate={new Date()}
                  onChange={(_, picked) => {
                    if (Platform.OS !== 'ios') setShowAndroidPicker(false);
                    if (picked && !dateBusy) onPickDate(picked);
                  }}
                />
              ) : (
                <TextLink label="Pick a date" onPress={() => setShowAndroidPicker(true)} testID="visit-date-open" />
              )}
              {dateNote ? <ThemedText style={styles.note}>{dateNote}</ThemedText> : null}
            </View>
          ) : null}

          {kind === 'where' ? (
            <View>
              <TextField
                value={clinic}
                onChangeText={(text) => {
                  setClinic(text);
                  queue({ clinicName: text });
                }}
                label="Clinic"
                maxLength={VISIT_FACT_MAX_LENGTH}
                autoCapitalize="words"
                containerStyle={styles.field}
                testID="visit-field-clinic"
              />
              <TextField
                value={vet}
                onChangeText={(text) => {
                  setVet(text);
                  queue({ vetName: text });
                }}
                label="Vet"
                maxLength={VISIT_FACT_MAX_LENGTH}
                autoCapitalize="words"
                containerStyle={styles.field}
                testID="visit-field-vet"
              />
            </View>
          ) : null}

          {kind === 'reason' ? (
            <TextField
              value={reason}
              onChangeText={(text) => {
                setReason(text);
                queue({ reason: text });
              }}
              label={`Why ${petName} went`}
              maxLength={VISIT_FACT_MAX_LENGTH}
              autoFocus
              containerStyle={styles.field}
              testID="visit-field-reason"
            />
          ) : null}

          {kind === 'notes' ? (
            <TextField
              multiline
              value={notes}
              onChangeText={(text) => {
                setNotes(text);
                queue({ notes: text });
              }}
              accessibilityLabel={`Notes from ${petName}’s visit`}
              placeholder="What the vet said, in your words"
              autoFocus
              containerStyle={styles.field}
              testID="visit-field-notes"
            />
          ) : null}

          {kind !== 'menu' && !crossing ? (
            <ThemedText style={styles.saved}>
              {kind === 'date' ? 'Tap a day to save it.' : 'Saved as you type.'}
            </ThemedText>
          ) : null}
        </View>
      </KeyboardAvoidingView>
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
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: theme.space2,
  },
  titleBox: { flex: 1, minWidth: 0 },
  done: { alignSelf: 'center' },
  title: {
    fontSize: theme.textLG,
    fontWeight: theme.weightSemibold,
    lineHeight: theme.lineHeightLG,
    color: theme.colorTextPrimary,
    letterSpacing: theme.trackingTight,
  },
  menu: { marginTop: theme.space1 },
  channelLabel: { marginTop: theme.space2 },
  menuRow: { minHeight: theme.hitTarget, justifyContent: 'center', paddingVertical: theme.space1 },
  menuDanger: {
    fontSize: theme.textMD,
    fontWeight: theme.weightMedium,
    color: theme.colorDestructiveInk,
  },
  menuHint: {
    fontSize: theme.textSM,
    lineHeight: theme.lineHeightSM,
    color: theme.colorTextSecondary,
  },
  menuLabel: {
    fontSize: theme.textMD,
    fontWeight: theme.weightMedium,
    color: colorRoles.action.onLight,
  },
  body: {
    fontSize: theme.textSM,
    lineHeight: theme.lineHeightSM,
    color: theme.colorTextSecondary,
    marginTop: theme.space1,
  },
  list: {
    marginTop: theme.space1_5,
    borderRadius: theme.radiusMedium,
    borderWidth: 1,
    borderColor: theme.colorBorder,
    overflow: 'hidden',
  },
  listRow: {
    paddingVertical: theme.space1_5,
    paddingHorizontal: theme.space1_5,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: theme.colorBorder,
  },
  listTitle: {
    fontSize: theme.textMD,
    fontWeight: theme.weightMedium,
    lineHeight: theme.lineHeightBody,
    color: theme.colorTextPrimary,
  },
  listDetail: {
    fontSize: theme.textXS,
    lineHeight: theme.lineHeightXS,
    color: theme.colorTextSecondary,
  },
  note: {
    fontSize: theme.textSM,
    lineHeight: theme.lineHeightSM,
    color: theme.colorTextSecondary,
    marginTop: theme.space1_5,
  },
  button: { marginTop: theme.space2 },
  secondary: { alignSelf: 'center', marginTop: theme.space1 },
  field: { marginTop: theme.space2 },
  saved: {
    fontSize: theme.textXS,
    lineHeight: theme.lineHeightXS,
    color: theme.colorTextTertiary,
    marginTop: theme.space1_5,
  },
});
