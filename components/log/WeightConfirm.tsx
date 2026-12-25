import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Alert, Keyboard, Platform, ScrollView, StyleSheet, TouchableOpacity, View,
  type ScrollViewInstance, type TextInputInstance,
} from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import { Clock, X } from 'lucide-react-native';
import { colorRoles, theme } from '../../constants/theme';
import { ThemedText } from '../ui/ThemedText';
import { NumberField } from '../ui/NumberField';
import { ChipGroup } from '../ui/ChipGroup';
import { EventIcon } from '../event/EventIcon';
import { LogItBar } from './LogItBar';
import { SHEET_HEADER_DISC } from './SimpleEventConfirm';
import { refreshedNowPoint, sourceAfterPointEdit } from '../../lib/eventTimeEdit';
import { kgToLbsNum, parseWeightLbsToKg, weighInWhen } from '../../lib/weight';
import { saveWeight, type SavedWeight } from '../../lib/weightLog';
import { localDateKey, readTodayVisitTime } from '../../lib/vetVisits';
import { formatTime } from '../../lib/utils';
import type { ConfirmDraft } from '../../lib/discardGuard';
import { usePetStore } from '../../store/petStore';
import { useMomentStore } from '../../store/momentStore';
import { reducedMotionNow } from '../../store/reducedMotionStore';
import { useAppActive } from '../../hooks/useAppActive';
import { useSubmitGuard } from '../../hooks/useSubmitGuard';
import { useWeightHint } from '../../hooks/useWeightHint';

// The log sheet's weight stage (weight log spec §2, CUL-3352): the number, where the last
// one came from, when it was taken, and the save. `SimpleEventConfirm`'s sibling, on the
// same bar (`LogItBar`), beat and discard guard.
//
// The number is the one thing only the owner has, so the field opens EMPTY with the pad up
// (LW-2). There is no note box: a note is added on the entry afterwards.
//
// NOTHING HERE JUDGES THE NUMBER (spec §5). The far off line asks for a check in the page's
// own ink and never stops a save; no colour, haptic or word depends on the weight.

interface Props {
  /** Captured by the host as the stage opened, and named in the header: the pet on screen
   *  is the pet written, whatever the app's selection does meanwhile. */
  petId: string;
  petName: string;
  onClose: () => void;
  onSaved: (saved: SavedWeight) => void;
  /** What the owner has put in, so the HOST can ask before a dismissal loses it. */
  onDraftChange?: (draft: ConfirmDraft) => void;
  /** The completion line, drawn under the bar once the write has committed. */
  beat?: ReactNode;
}

// The title stops growing at twice its size, so a name still sits on one line beside the
// close at the largest text (measured at 320pt: uncapped it pushed the close off the sheet).
const TITLE_MAX_SCALE = 2;

type PointSource = 'manual' | 'exif' | 'now';

/** Typed, but nothing yet: "", "0", "0." on the way to "0.8". */
const NOTHING_TYPED = /^[\s0.,]*$/;

function sentenceCase(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function WeightConfirm({ petId, petName, onClose, onSaved, onDraftChange, beat }: Props) {
  const profileKg = usePetStore(
    (s) => (s.pets.find((p) => p.id === petId) ?? (s.activePet?.id === petId ? s.activePet : null))?.weight_kg ?? null,
  );
  const guardSubmit = useSubmitGuard();
  const appActive = useAppActive();

  const [typed, setTyped] = useState('');
  const [occurredAt, setOccurredAt] = useState(() => new Date());
  const [source, setSource] = useState<PointSource>('now');
  // The wheel's latest moment, pinned as it opens (a live clock would let a scrub land in
  // the future), and null while the number pad has the slot. One value, so the wheel can
  // never be up without its bound.
  const [wheelMax, setWheelMax] = useState<Date | null>(null);
  const wheelOpen = wheelMax !== null;
  const [submitting, setSubmitting] = useState(false);
  // The commit gate, as `SimpleEventConfirm` holds it: set only once the reading is on
  // disk, with the sentence the write carried, so no check is drawn for a failed save.
  const [receipt, setReceipt] = useState<{ eventId: string; text: string } | null>(null);
  const committed = receipt !== null;
  const removed = useMomentStore(
    (s) => receipt !== null && s.removed &&
      s.payload?.kind === 'sheetBeat' && s.payload.eventId === receipt.eventId,
  );
  const pauseDwell = useMomentStore((s) => s.pauseDwell);
  const resumeDwell = useMomentStore((s) => s.resumeDwell);

  const inputRef = useRef<TextInputInstance | null>(null);
  const scrollRef = useRef<ScrollViewInstance>(null);
  const hint = useWeightHint({ petId, petName, profileKg, typed });

  // Today's booking, for *At the vet* (LT-6). Read again as the app comes back: its time may
  // have passed since. A failure costs the chip, never the log.
  const [visitAt, setVisitAt] = useState<Date | null>(null);
  useEffect(() => {
    if (!appActive) return;
    let live = true;
    readTodayVisitTime(petId)
      .then((at) => { if (live) setVisitAt(at); })
      .catch((e) => console.warn('[WeightConfirm] visit read failed:', e));
    return () => { live = false; };
  }, [petId, appActive]);

  // A sheet left open and come back to re-derives the app's own clock guess; a time the
  // owner chose is theirs (C-10). Never after the tap: the write took its time then.
  const wasAppActive = useRef(appActive);
  useEffect(() => {
    const returned = appActive && !wasAppActive.current;
    wasAppActive.current = appActive;
    if (!returned || submitting || committed) return;
    setOccurredAt((prev) => refreshedNowPoint(prev, source, new Date()));
  }, [appActive, source, submitting, committed]);

  const weightKg = parseWeightLbsToKg(typed);
  const hasNumber = !NOTHING_TYPED.test(typed);
  const when = weighInWhen(occurredAt);
  // From the kilograms the write carries, to one decimal, so the bar says the number that
  // is stored and not the string that was typed.
  const sentence = weightKg != null ? `${kgToLbsNum(weightKg).toFixed(1)} lb · ${when}` : null;
  const barText = receipt?.text ?? sentence ?? (hasNumber ? 'Check the number' : 'Type the number');

  const timeTouched = source !== 'now';
  useEffect(() => {
    onDraftChange?.({ hasPhoto: false, hasNote: false, timeTouched, hasNumber, saving: submitting });
  }, [timeTouched, hasNumber, submitting, onDraftChange]);

  // Offered while the chosen day is the visit's own, and only while that day is today.
  const visitDay = visitAt ? localDateKey(visitAt) : null;
  const offersVisit = visitDay !== null && visitDay === localDateKey(new Date()) && visitDay === localDateKey(occurredAt);
  const chip = source === 'now' ? 'clock' : visitAt && occurredAt.getTime() === visitAt.getTime() ? 'visit' : null;

  function openWheel() {
    Keyboard.dismiss();
    setWheelMax(new Date());
  }
  // The pad comes back by focusing the field, whose onFocus puts the wheel away.
  function closeWheel() {
    setWheelMax(null);
    inputRef.current?.focus();
  }

  function moveTo(next: Date) {
    // The wheel holds its own maximum; this holds the rule if a platform's does not.
    const bounded = wheelMax && next.getTime() > wheelMax.getTime() ? wheelMax : next;
    setSource(sourceAfterPointEdit(source, bounded.getTime() !== occurredAt.getTime()));
    setOccurredAt(bounded);
  }

  function chooseChip(value: string | null) {
    if (value === 'visit' && visitAt) {
      // The owner's word for when, whatever the clock said (never still the app's guess).
      setSource('manual');
      setOccurredAt(visitAt);
    } else if (value === 'clock') {
      setSource('now');
      setOccurredAt(new Date());
    }
  }

  // `useSubmitGuard`'s contract: true once a reading is written (the bar stays latched),
  // false when none was, so the tap works again.
  async function handleLogIt(): Promise<boolean> {
    if (weightKg == null || sentence == null) return false;
    setSubmitting(true);
    let saved: SavedWeight;
    try {
      saved = await saveWeight({ petId, weightKg, occurredAt, occurredAtSource: source });
    } catch (e) {
      console.error('[WeightConfirm] save failed:', e);
      Alert.alert("Couldn't save that", 'Something went wrong. Please try again.');
      setSubmitting(false);
      return false;
    }
    // ── THE READING IS ON DISK FROM HERE DOWN ──: nothing below may alert or return false.
    setReceipt({ eventId: saved.eventId, text: sentence });
    setWheelMax(null);
    Keyboard.dismiss();
    try {
      onSaved(saved);
    } catch (e) {
      console.error('[WeightConfirm] saved, but the host beat failed:', e);
    }
    return true;
  }

  const inert = submitting || committed;
  const scrollToFoot = useCallback(() => {
    scrollRef.current?.scrollToEnd({ animated: !reducedMotionNow() });
  }, []);

  return (
    <View
      style={styles.container}
      testID="weight-confirm"
      onTouchStart={committed ? pauseDwell : undefined}
      onTouchEnd={committed ? resumeDwell : undefined}
      onTouchCancel={committed ? resumeDwell : undefined}
    >
      <View style={styles.header}>
        <View style={styles.disc}>
          <EventIcon type="weight_check" size={16} color={theme.colorTextSecondary} />
        </View>
        {/* The one place the pet is named, so a long name wraps and is never cut. */}
        <ThemedText style={styles.title} accessibilityRole="header" maxFontSizeMultiplier={TITLE_MAX_SCALE}>{`${petName}’s weight`}</ThemedText>
        <TouchableOpacity style={styles.close} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close">
          <X size={20} color={theme.colorTextSecondary} strokeWidth={1.75} />
        </TouchableOpacity>
      </View>

      <ScrollView
        ref={scrollRef}
        style={styles.scroll}
        contentContainerStyle={styles.body}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        testID="weight-scroll"
        // On a short phone the wheel, and the saved line, land below the fold.
        onContentSizeChange={() => { if (wheelOpen || committed) scrollToFoot(); }}
      >
        <NumberField
          large
          autoFocus
          value={typed}
          onChangeText={setTyped}
          unit="lb"
          accessibilityLabel="Weight in pounds"
          editable={!inert}
          inputRef={inputRef}
          onFocus={() => setWheelMax(null)}
          caption={committed ? null : hint.line}
          captionAlert={hint.farOff}
          style={[styles.number, removed && styles.numberRemoved]}
        />

        {/* Gone once saved: the bar's sentence holds the time, and is the receipt. */}
        {!committed && (
          <View style={styles.when} pointerEvents={submitting ? 'none' : 'auto'} testID="weight-when">
            <View style={styles.whenRow}>
              <View style={styles.disc}>
                <Clock size={15} color={theme.colorTextSecondary} strokeWidth={1.75} />
              </View>
              <ThemedText style={styles.whenText} testID="weight-when-text">
                {source === 'now' ? `Now, ${formatTime(occurredAt)}` : sentenceCase(when)}
              </ThemedText>
              <TouchableOpacity
                style={styles.change}
                onPress={wheelOpen ? closeWheel : openWheel}
                accessibilityRole="button"
                accessibilityLabel={wheelOpen ? 'Done changing the time' : 'Change the time'}
              >
                <ThemedText style={styles.changeText}>{wheelOpen ? 'Done' : 'Change'}</ThemedText>
              </TouchableOpacity>
            </View>
            {offersVisit && visitAt && (
              <ChipGroup
                variant="default"
                allowDeselect={false}
                accessibilityLabel="When was this weight taken?"
                options={[
                  { value: 'clock', label: 'Now' },
                  { value: 'visit', label: `At the vet, ${formatTime(visitAt)}` },
                ]}
                value={chip}
                onChange={chooseChip}
                style={styles.chips}
              />
            )}
          </View>
        )}

        <LogItBar
          text={barText}
          onPress={() => void guardSubmit(handleLogIt)}
          submitting={submitting}
          committed={committed}
          removed={removed}
          celebrate={false}
          unready={sentence === null && !committed}
        />

        {/* In the pad's place, inside this sheet: a second modal is what C-14 forbids. */}
        {wheelMax && !committed && (
          <View style={styles.wheel} pointerEvents={submitting ? 'none' : 'auto'} testID="weight-wheel">
            <DateTimePicker
              value={occurredAt}
              mode="datetime"
              display={Platform.OS === 'ios' ? 'spinner' : 'default'}
              maximumDate={wheelMax}
              themeVariant="light"
              accentColor={colorRoles.action.onLight}
              onChange={(_e, d) => {
                if (Platform.OS === 'android') setWheelMax(null);
                if (d) moveTo(d);
              }}
            />
          </View>
        )}
        {committed && beat ? beat : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  // Shrinks at both levels, so the sheet gives height up to the keyboard and the rest
  // scrolls (CUL-755).
  container: {
    flexShrink: 1,
    paddingBottom: theme.space1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space1,
    minHeight: theme.hitTarget,
    paddingLeft: theme.space3,
    paddingRight: theme.space1,
  },
  disc: {
    width: SHEET_HEADER_DISC,
    height: SHEET_HEADER_DISC,
    borderRadius: theme.radiusFull,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colorSurfaceSubtle,
  },
  title: {
    flex: 1,
    fontSize: theme.textLG,
    fontWeight: theme.weightSemibold,
    color: theme.colorTextPrimary,
    letterSpacing: theme.trackingTight,
  },
  close: {
    width: theme.hitTarget,
    height: theme.hitTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scroll: {
    flexShrink: 1,
  },
  body: {
    paddingHorizontal: theme.space3,
    paddingBottom: theme.space2,
    gap: theme.space1,
  },
  number: {
    paddingVertical: theme.space1,
  },
  // Undone: the number steps back with the bar, behind the beat's "Removed".
  numberRemoved: {
    opacity: theme.opacityDisabled,
  },
  when: {
    borderWidth: 1,
    borderColor: theme.colorBorder,
    borderRadius: theme.radiusMedium,
    paddingHorizontal: theme.space1,
    paddingVertical: theme.space0_5,
    // The chips reach up into this gap (`FILTER_CHIP_HITSLOP`), and Change has no slop.
    gap: theme.space1,
  },
  // At the largest text Change drops under the time whole, rather than leaving the row.
  whenRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: theme.space1,
  },
  // The basis is what decides when Change drops; the text then takes whatever is left.
  whenText: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: theme.space6 * 2,
    fontSize: theme.textMD,
    color: theme.colorTextPrimary,
  },
  change: {
    minHeight: theme.hitTarget,
    minWidth: theme.hitTarget,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: theme.space1,
    marginLeft: 'auto',
  },
  changeText: {
    fontSize: theme.textMD,
    fontWeight: theme.weightMedium,
    color: colorRoles.action.onLight,
  },
  chips: {
    paddingBottom: theme.space1,
  },
  // The platform's wheel is as wide as the smallest phone, so it takes the full sheet.
  wheel: {
    marginHorizontal: -theme.space3,
    alignItems: 'center',
  },
});
