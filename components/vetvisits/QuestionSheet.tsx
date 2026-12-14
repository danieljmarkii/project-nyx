import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, View, type ViewInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { theme } from '../../constants/theme';
import { useLiveRegionAnnouncement } from '../../hooks/useLiveRegionAnnouncement';
import { useSheetCap } from '../../hooks/useLayoutClass';
import { focusAccessibility } from '../../lib/a11yFocus';
import { ANSWER_MAX_LENGTH } from '../../lib/visitQuestions';
import { questionFailureCopy } from '../../lib/visitQuestionWrites';
import { QUESTION_MAX_LENGTH, type AppointmentQuestion } from '../../lib/vetVisits';
import { TextField } from '../ui/TextField';
import { TextLink } from '../ui/TextLink';
import { ThemedText } from '../ui/ThemedText';
import type { VisitFace } from './FaceLine';
import { ToggleRow } from './ToggleRow';
import { useSheetAnimationType } from '../motion/sheetMotion';

// A question's sheet (Correct the visit §4.5, CV-04.1, CV-04.7; mock round 2 §B1).
//
// THE SAME SHEET ON ALL THREE FACES: reword it, jot the answer, mark it asked or not, or
// remove it. Before the day (the Booked face) nothing has been asked or answered, so the
// sheet is the wording and *Remove* only.
//
// SAVES AS TYPED (§4.4 R5). The wording and the answer write on a short debounce and again
// on the way out, so closing is never a decision about whether to keep the words. A BLANK
// wording is never sent: a blank question is dropped on read, so "saving" one would delete
// it, and the sheet says the last wording is still saved instead.
//
// FOUR STATES UNDER THE FIELDS, ONE LINE (CV-04.7). Empty: the answer's placeholder asks for
// it. Saved: "Saved as you type." Offline: the write is on this phone at `synced = 0` and the
// line says when it travels. Failed: the reason, in words, and the sheet STAYS OPEN over the
// typing, the only place the words can be recovered from.
//
// A PANEL AND A THIN MODAL (C-14). The visit page already hosts one `Modal`, so there the
// panel rides inside it (`VisitSheet`); Get ready and Take notes host `QuestionSheet`.
// *Remove* acts at once and the HOST offers *Undo* (C-21: one net, after).

export const QUESTION_FIELD_DEBOUNCE_MS = 400;

export const QUESTION_SAVED_LINE = 'Saved as you type.';
export const QUESTION_OFFLINE_LINE = 'Saved on this phone. It syncs when you’re back online.';
export const QUESTION_BLANK_LINE = 'A question needs some words. The last wording is still saved.';

export interface QuestionPanelProps {
  /** The question as the record holds it. Seeds the fields when the sheet opens on it. */
  question: AppointmentQuestion;
  face: VisitFace;
  /** False while the phone is offline: the write still lands locally, and the line says so. */
  online: boolean;
  /** Each write rejects when it did not land. The panel says why and keeps the words. */
  onReword: (text: string) => Promise<void>;
  onAnswer: (answer: string) => Promise<void>;
  onSetAsked: (asked: boolean) => Promise<void>;
  /** Remove the question. The host closes the sheet and offers *Undo*. */
  onRemove: () => void;
  /** The sheet may close: everything typed is written. */
  onClose: () => void;
}

export interface QuestionPanelHandle {
  /** Write what is typed, then close. A failed write keeps the sheet open. */
  requestClose: () => void;
}

interface Pending {
  text?: string;
  answer?: string;
}

export const QuestionPanel = forwardRef<QuestionPanelHandle, QuestionPanelProps>(function QuestionPanel(
  { question, face, online, onReword, onAnswer, onSetAsked, onRemove, onClose },
  ref,
) {
  const titleRef = useRef<ViewInstance>(null);
  const [text, setText] = useState(question.text);
  const [answer, setAnswer] = useState(question.answer ?? '');
  const [asked, setAsked] = useState(!!question.asked_at);
  const [failure, setFailure] = useState<string | null>(null);
  const blank = text.trim().length === 0;

  // What is typed and not yet written. Refs, so the flush on the way out reads the last
  // keystroke and the latest handlers rather than the render it was scheduled from.
  const pending = useRef<Pending>({});
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handlers = useRef({ onReword, onAnswer });
  handlers.current = { onReword, onAnswer };
  // The panel can leave while a write is still in flight; nothing is painted after that.
  const mounted = useRef(true);
  useEffect(() => () => void (mounted.current = false), []);

  const flush = useCallback(async (): Promise<boolean> => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    const batch = pending.current;
    pending.current = {};
    try {
      if (batch.text !== undefined && batch.text.trim().length > 0) await handlers.current.onReword(batch.text);
      if (batch.answer !== undefined) await handlers.current.onAnswer(batch.answer);
      if (mounted.current) setFailure(null);
      return true;
    } catch (err) {
      // Keep the words queued, under anything typed since, so the next keystroke or the
      // next close tries again with all of it.
      pending.current = { ...batch, ...pending.current };
      if (mounted.current) setFailure(questionFailureCopy(err));
      return false;
    }
  }, []);

  const queue = useCallback(
    (patch: Pending) => {
      pending.current = { ...pending.current, ...patch };
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void flush(), QUESTION_FIELD_DEBOUNCE_MS);
    },
    [flush],
  );

  // Seeded when the sheet opens on a question, never while it is open: a re-read landing
  // mid-typing must not put the stored words back over the typed ones.
  useEffect(() => {
    setText(question.text);
    setAnswer(question.answer ?? '');
    setAsked(!!question.asked_at);
    setFailure(null);
    pending.current = {};
    // CV-04.7: focus moves to the sheet's title. The host returns it to the row.
    const t = setTimeout(() => focusAccessibility(titleRef.current), 0);
    return () => clearTimeout(t);
    // Keyed on the question's id alone, on purpose: see the comment above.
  }, [question.id]);

  // Unmounting with words still queued (the page left under the sheet) writes them.
  useEffect(() => () => void flush(), [flush]);

  const requestClose = useCallback(() => {
    void flush().then((ok) => {
      if (ok) onClose();
    });
  }, [flush, onClose]);
  useImperativeHandle(ref, () => ({ requestClose }), [requestClose]);

  async function toggleAsked(next: boolean) {
    setAsked(next);
    try {
      await onSetAsked(next);
      setFailure(null);
    } catch (err) {
      // The switch shows what the record holds, never the tap that did not land.
      setAsked(!next);
      setFailure(questionFailureCopy(err));
    }
  }

  function remove() {
    // Whatever was typed and not yet written goes first, so *Undo* brings back the
    // question as the owner last had it. A flush that FAILS does not stop the removal:
    // removing a question is the way out the "too long to save" line itself names, so it
    // must never be the thing that line blocks. The unwritten words are then let go on
    // purpose (the owner is discarding the question they belong to), and *Undo* brings
    // back the last wording the record holds. Nothing is left queued to be written to a
    // question that is no longer there.
    void flush().finally(() => {
      pending.current = {};
      onRemove();
    });
  }

  const status = failure ?? (blank ? QUESTION_BLANK_LINE : online ? QUESTION_SAVED_LINE : QUESTION_OFFLINE_LINE);
  const loud = failure !== null || blank;
  // The line changes under a keyboard, so it is announced (Android by the live region,
  // iOS by the hook, C-44). Only the lines that ask something of the owner are spoken:
  // "Saved as you type." on every open would be noise.
  useLiveRegionAnnouncement(loud ? status : null);

  return (
    <View testID="question-panel">
      <View style={styles.titleRow}>
        <View ref={titleRef} accessible accessibilityRole="header" style={styles.titleBox}>
          <ThemedText style={styles.title}>Your question</ThemedText>
        </View>
        <TextLink label="Done" onPress={requestClose} style={styles.done} testID="question-done" />
      </View>

      <TextField
        multiline
        value={text}
        onChangeText={(next) => {
          setText(next);
          queue({ text: next });
        }}
        accessibilityLabel="Your question"
        maxLength={QUESTION_MAX_LENGTH}
        containerStyle={styles.field}
        testID="question-field-text"
      />

      {face === 'booked' ? null : (
        <>
          <TextField
            multiline
            value={answer}
            onChangeText={(next) => {
              setAnswer(next);
              queue({ answer: next });
            }}
            label="What the vet said"
            placeholder="Jot the answer"
            maxLength={ANSWER_MAX_LENGTH}
            containerStyle={styles.field}
            testID="question-field-answer"
          />
          <View style={styles.toggle}>
            <ToggleRow
              label="Asked at the visit"
              value={asked}
              onValueChange={(next) => void toggleAsked(next)}
              testID="question-asked"
            />
          </View>
        </>
      )}

      <TextLink
        label="Remove this question"
        tone="destructive"
        onPress={remove}
        style={styles.remove}
        testID="question-remove"
      />

      <ThemedText
        style={[styles.status, loud && styles.statusLoud]}
        accessibilityLiveRegion={loud ? 'polite' : 'none'}
        testID="question-status"
      >
        {status}
      </ThemedText>
    </View>
  );
});

interface SheetProps extends QuestionPanelProps {
  visible: boolean;
}

/** The panel in its own `Modal`, for a page that hosts no other (Get ready, Take notes). */
export function QuestionSheet({ visible, ...panel }: SheetProps) {
  const sheetAnimation = useSheetAnimationType();
  const sheetCap = useSheetCap();
  const insets = useSafeAreaInsets();
  const panelRef = useRef<QuestionPanelHandle>(null);
  const close = () => panelRef.current?.requestClose();
  if (!visible) return null;
  return (
    <Modal visible transparent animationType={sheetAnimation} onRequestClose={close}>
      <KeyboardAvoidingView style={styles.backdrop} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Pressable style={styles.scrim} onPress={close} accessibilityLabel="Close" testID="question-sheet-scrim" />
        <View
          style={[styles.sheet, { paddingBottom: insets.bottom + theme.space2 }, sheetCap]}
          accessibilityViewIsModal
          testID="question-sheet"
        >
          <View style={styles.grabber} />
          <QuestionPanel ref={panelRef} {...panel} />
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
  field: { marginTop: theme.space2 },
  toggle: { marginTop: theme.space1_5 },
  remove: { marginTop: theme.space1 },
  status: {
    fontSize: theme.textXS,
    lineHeight: theme.lineHeightXS,
    color: theme.colorTextTertiary,
    marginTop: theme.space1,
  },
  statusLoud: {
    color: theme.colorTextPrimary,
  },
});
