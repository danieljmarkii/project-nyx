import { useEffect, useMemo, useState } from 'react';
import {
  KeyboardAvoidingView,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colorRoles, theme } from '../../constants/theme';
import { ChipGroup } from '../ui/ChipGroup';
import { MultiChipGroup } from '../ui/MultiChipGroup';
import { PrimaryButton } from '../ui/PrimaryButton';
import { TextField } from '../ui/TextField';
import { ThemedText } from '../ui/ThemedText';
import { SectionLabel } from '../ui/SectionLabel';
import {
  composeScheduledAt,
  formatVisitWeekday,
  localDateKey,
  type VisitChannel,
  type VisitPrefill,
} from '../../lib/vetVisits';
import {
  CHANNEL_OPTIONS,
  CHANNEL_QUESTION,
  composeContactedAt,
  contactSaveLabel,
  contactSheetFootnote,
  contactSheetTitle,
  latestTimeOn,
  whenFieldsStack,
} from '../../lib/vetContactSheet';
import { isRemoteChannel } from '../../lib/vetContacts';
import { useVetContactsOn } from '../../hooks/useVetContacts';
import { useLiveRegionAnnouncement } from '../../hooks/useLiveRegionAnnouncement';
import { useColumnWidth, useSheetCap } from '../../hooks/useLayoutClass';
import type { VetReminderStatus } from '../../hooks/useVetReminders';
import {
  describeReminderInstant,
  upcomingReminderInstants,
  type ReminderAppointment,
} from '../../lib/vetReminders';
import { RemindMeRow } from './RemindMeRow';
import { useSheetAnimationType } from '../motion/sheetMotion';

/** Which arm of the sheet is open — the one question "Add" asks first. */
export type VisitMode = 'booked' | 'happened';

export interface BookVisitSubmit {
  mode: VisitMode;
  /** 'YYYY-MM-DD' — the local calendar day, both arms. */
  day: string;
  /** The composed instant; null on the `happened` arm, which stores a DATE. */
  scheduledAt: string | null;
  clinicName: string;
  vetName: string;
  reason: string;
  /** Other pets to book the same appointment for (`booked` only). */
  alsoForPetIds: string[];
  /** Remind me was picked (`booked` only, and only while the switch is off on this
   *  phone). The host applies it AFTER the sheet closes (CUL-2728 T3, C-14). */
  remindMe: boolean;
  /** Vet contacts (CUL-2766): how the owner heard from the vet. 'in_clinic' on every path
   *  but the past contact, which is the only place the chips exist. */
  channel: VisitChannel;
  /** The optional time of a past contact, a UTC instant (C-10); null = the day only, and
   *  always null outside the past contact. */
  contactedAt: string | null;
}

/** A saved contact, opened for *Edit* (R12). The sheet seeds from it and writes no other pet. */
export interface VisitEditSeed {
  channel: VisitChannel;
  /** 'YYYY-MM-DD'. */
  day: string;
  contactedAt: string | null;
  clinicName: string | null;
  vetName: string | null;
  reason: string | null;
}

interface Props {
  visible: boolean;
  /** Which arm to open on. E2's two doors preselect it; the list's "Add" defaults. */
  initialMode: VisitMode;
  /** The RECORD's pet — the sheet writes under this id, never `activePet`. */
  petName: string;
  /** Every OTHER pet in the account. Empty in a one-pet account. */
  otherPets: Array<{ id: string; name: string }>;
  prefill: VisitPrefill;
  /** The reason a door carried in (the finding's "Book a visit", Engines v3 PR-35; mock
   *  round 2 §03 frame 2). Seeded on each open like the prefill, and the owner may edit it. */
  initialReason?: string | null;
  busy?: boolean;
  /** The vet visit reminders' switch on this phone (CUL-2728). Absent reads as loading,
   *  which renders the row off: a pick survives the answer. */
  reminderStatus?: VetReminderStatus;
  /** Every live booking on the account, every pet, so the reminder line answers through
   *  the planner's own collapse (two visits one day share one notification). */
  liveBookings?: readonly ReminderAppointment[];
  /** Vet contacts R12: open on a saved contact to edit it. Its chips, title and footnote
   *  behave as on a new contact; *Also about* never shows (an edit is one pet's row). */
  edit?: VisitEditSeed | null;
  onClose: () => void;
  onSubmit: (input: BookVisitSubmit) => void;
}

const NO_BOOKINGS: readonly ReminderAppointment[] = [];

const MODE_OPTIONS = [
  { value: 'booked', label: 'Booked' },
  { value: 'happened', label: 'Already happened' },
];

// Mock E3 — booking, and its sibling arm for a visit that already happened.
//
// "Add" asks ONE thing first (the issue's decide-on-the-fly default): booked, or
// already happened. Everything below the chips follows from the answer, so the
// owner answers a question rather than picking between two buttons whose
// difference they have to infer.
//
// Only the DATE is required (AC 2). Clinic and vet arrive prefilled from the last
// visit, so the common case — the same clinic again — is a date and a tap.
export function BookVisitSheet({
  visible,
  initialMode,
  petName,
  otherPets,
  prefill,
  initialReason = null,
  busy = false,
  reminderStatus = 'loading',
  liveBookings = NO_BOOKINGS,
  edit = null,
  onClose,
  onSubmit,
}: Props) {
  const sheetAnimation = useSheetAnimationType();
  const sheetCap = useSheetCap();
  const insets = useSafeAreaInsets();
  // Vet contacts (CUL-2766, spec §4.2): the logging door opens on a PAST CONTACT, behind the
  // allowlist and the opt-in. It is the happened arm's door, so the host keeps opening
  // `happened` and the sheet decides which sheet that is; an edit is always one. The booking
  // door never reaches it: `Add the next visit` keeps its question and shows no chips.
  const contactsOn = useVetContactsOn();
  const wantsPast = edit !== null || (contactsOn && initialMode === 'happened');
  // LATCHED at open: a flag that resolves while the sheet is up (a cold start onto the
  // `?add=happened` door) must not swap the body under the owner and wipe what they typed.
  // The seed effect below re-latches it on each open.
  const [past, setPast] = useState(wantsPast);
  const columnWidth = useColumnWidth();
  const { fontScale } = useWindowDimensions();
  // Read only on the contact path, so the flag-off sheet never reaches the contact module.
  const whenStacks = past && whenFieldsStack(columnWidth - 2 * theme.space3, fontScale);
  const [channel, setChannel] = useState<VisitChannel>(edit?.channel ?? 'in_clinic');
  const [channelTouched, setChannelTouched] = useState(false);
  const [mode, setMode] = useState<VisitMode>(initialMode);
  const [day, setDay] = useState<Date>(() => new Date());
  const [time, setTime] = useState<Date | null>(null);
  const [showDayPicker, setShowDayPicker] = useState(false);
  const [showTimePicker, setShowTimePicker] = useState(false);
  const [clinicName, setClinicName] = useState('');
  const [vetName, setVetName] = useState('');
  const [reason, setReason] = useState('');
  const [alsoFor, setAlsoFor] = useState<Set<string>>(new Set());
  const [remindMe, setRemindMe] = useState(false);

  // Re-seed on each OPEN rather than on mount. The only caller today unmounts this
  // sheet between openings (`{sheetMode ? <BookVisitSheet …/> : null}`), so a
  // mount-time seed would be equivalent — but a future caller that holds it mounted
  // and toggles `visible` (VV-4's edit flow is the obvious one) would otherwise hand
  // the second booking the first one's half-typed reason, and its left-open pickers.
  // The prefill is a starting point the owner may overwrite; seeding here and not on
  // every render is what lets them.
  useEffect(() => {
    if (!visible) return;
    setPast(wantsPast);
    if (wantsPast) {
      // A past contact seeds its own way. Day is TODAY (spec §4.2), never the last visit's
      // "come back on" date, which is a booking's seed; an edit seeds the record as saved.
      // Clinic and vet keep the shipped prefill (the hint says where it came from).
      setMode('happened');
      setChannel(edit?.channel ?? 'in_clinic');
      setChannelTouched(false);
      setClinicName(edit ? edit.clinicName ?? '' : prefill.clinicName ?? '');
      setVetName(edit ? edit.vetName ?? '' : prefill.vetName ?? '');
      setReason(edit ? edit.reason ?? '' : initialReason ?? '');
      const editedDay = edit ? parseDayKey(edit.day) : null;
      setDay(editedDay ?? new Date());
      const editedTime = edit?.contactedAt ? new Date(edit.contactedAt) : null;
      setTime(editedTime && !Number.isNaN(editedTime.getTime()) ? editedTime : null);
      setAlsoFor(new Set());
      setRemindMe(false);
      setShowDayPicker(false);
      setShowTimePicker(false);
      return;
    }
    setMode(initialMode);
    setClinicName(prefill.clinicName ?? '');
    setVetName(prefill.vetName ?? '');
    setReason(initialReason ?? '');
    setTime(null);
    setAlsoFor(new Set());
    setRemindMe(false);
    setShowDayPicker(false);
    setShowTimePicker(false);
    // The last visit's own "come back on" date seeds the day, but ONLY on the arm
    // it is legal for — and that qualifier is the fix, not the original rule.
    //
    // The seed used to test `seeded >= startOfDay(today)` unconditionally, which
    // is right for `booked` and exactly backwards for `happened`: open this sheet
    // on the happened arm for a pet whose last visit named a future recheck, and
    // it emitted a future `visited_at` in ZERO taps, with the owner touching
    // nothing. The clamp added for the mode TRANSITION did not cover it — same
    // bug, one line up — and `suggestedDate` is null in every fixture in this
    // file and in the screen's, so 52 green tests said nothing about it.
    //
    // Unreachable from a shipped door today (both `?add=happened` doors render
    // only at zero visits, where there is no prefill to seed from) and reachable
    // the moment VV-4's edit flow or VV-5's "log the visit" ask opens this sheet
    // for a pet that has visits — which is the whole point of both.
    const seeded = prefill.suggestedDate ? parseDayKey(prefill.suggestedDate) : null;
    const today = new Date();
    setDay(seeded && isLegalForMode(seeded, initialMode, today) ? seeded : today);
    // `edit` is read through its fields so a host that rebuilds the seed object each render
    // does not wipe what the owner typed; the flag (`wantsPast`) is read at open only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    visible, initialMode, prefill.clinicName, prefill.vetName, prefill.suggestedDate, initialReason,
    edit?.channel, edit?.day, edit?.contactedAt, edit?.clinicName, edit?.vetName, edit?.reason,
  ]);

  const dayLabel = useMemo(() => formatVisitWeekday(localDateKey(day)), [day]);
  const isBooked = mode === 'booked';

  // When the owner will be reminded about this booking, said from now (D2), answered by
  // the planner over every live booking: never a time the schedule would skip or move.
  // Computed each render, not memoised, so a sheet left open past 6pm or 8am drops the
  // reminder that has gone.
  const reminderTimes = isBooked
    ? (() => {
        const now = new Date();
        return upcomingReminderInstants(composeScheduledAt(day, time), now, liveBookings).map((at) =>
          describeReminderInstant(at, now),
        );
      })()
    : [];
  const remindMeApplies = reminderStatus === 'off' || reminderStatus === 'loading';

  /**
   * Flip the arm, and bring the date with it.
   *
   * The two arms have OPPOSITE date bounds — a booking is in the future, a logged
   * visit is in the past — and `minimumDate`/`maximumDate` only constrain the
   * PICKER. A date already in state when the arm flips is not re-validated by
   * anything, so the first version of this sheet could write a future
   * `visited_at`: open "Add" (which lands on `booked` and seeds the last visit's
   * `next_visit_at`, a date weeks out), tap "Already happened", and submit without
   * reopening the picker.
   *
   * That is not a cosmetic slip. `vet_visits.visited_at` is the date the report's
   * window rung 1 keys off, the rundown's since-visit bound reads, and the Vet
   * Files link picker lists — the reason migration 066 put bookings in a separate
   * table at all was to make "a visit that happened" unable to hold a future date.
   * A future row written through this sheet would have walked straight past that.
   *
   * So the clamp lives on the transition, not in the picker: switching to
   * `happened` pulls a future date back to today, switching to `booked` pushes a
   * past one forward. The owner's date survives whenever it is legal in the new
   * arm, which is the common case.
   */
  function changeMode(next: VisitMode) {
    setMode(next);
    const today = new Date();
    // A visit that happened is remembered as a day with no time, so a time
    // carried over from the booked arm would be written nowhere and shown
    // nowhere — clearing it keeps the sheet honest about what it will save.
    if (next === 'happened') {
      setTime(null);
      // Closed with it, or switching back to Booked would reopen the wheel on 9:00
      // over a field reading Optional: the CUL-984 disagreement, reached sideways.
      setShowTimePicker(false);
    }
    if (!isLegalForMode(day, next, today)) setDay(today);
  }

  // CUL-984 — on iOS the time picker is an inline spinner, and a spinner fires
  // `onChange` only when its wheel MOVES. It opened on 9:00 with nothing committed,
  // so an owner who wanted 9:00 opened it, saved, and booked no time. Opening it with
  // no time now commits the seed it shows: the field reads what the wheel reads.
  // "No time" stays representable through Clear, which appears the moment a time
  // exists and closes the wheel. Android's picker is a dialog that commits on OK.
  function toggleTimePicker() {
    const opening = !showTimePicker;
    setShowTimePicker(opening);
    if (opening && Platform.OS === 'ios' && !time) setTime(timeSeed(day));
  }

  // The wheel's seed. A past contact never seeds a time still to come: before 9am today the
  // clinic-morning seed would be a future instant, so it opens on now instead.
  function timeSeed(d: Date): Date {
    const seed = defaultTimeOfDay(d);
    if (!past) return seed;
    const latest = latestTimeOn(d);
    return latest && seed.getTime() > latest.getTime() ? latest : seed;
  }

  // An edit that left Day and Time as they opened keeps the stored instant exactly. Re-composing
  // it would re-read the saved instant in THIS phone's zone and could move it by up to a day
  // (a call saved in New York, re-channelled in London); only the owner's own change moves it.
  function editKeepsInstant(): boolean {
    if (!edit) return false;
    const opened = edit.contactedAt ? new Date(edit.contactedAt).getTime() : null;
    const now = time ? time.getTime() : null;
    return localDateKey(day) === edit.day && opened === now;
  }

  function clearTime() {
    setTime(null);
    setShowTimePicker(false);
  }

  function submit() {
    const key = localDateKey(day);
    if (past) {
      onSubmit({
        mode: 'happened',
        day: key,
        scheduledAt: null,
        clinicName,
        vetName,
        reason,
        // Also about is a remote contact's (spec §0.3: one call about both cats). An exam is
        // per animal: logging one for a pet nobody examined would move THAT pet's report
        // window, so At the clinic writes the record's pet alone, as the shipped arm did.
        alsoForPetIds: !edit && isRemoteChannel(channel) ? otherPets.filter((p) => alsoFor.has(p.id)).map((p) => p.id) : [],
        remindMe: false,
        channel,
        contactedAt: editKeepsInstant() ? edit!.contactedAt : composeContactedAt(day, time),
      });
      return;
    }
    onSubmit({
      mode,
      day: key,
      // A visit that happened is remembered as a DAY (`vet_visits.visited_at` is a
      // DATE) — composing an instant for it would invent a precision the record
      // does not hold.
      scheduledAt: isBooked ? composeScheduledAt(day, time) : null,
      clinicName,
      vetName,
      reason,
      alsoForPetIds: isBooked ? [...alsoFor] : [],
      remindMe: isBooked && remindMe && remindMeApplies,
      channel: 'in_clinic',
      contactedAt: null,
    });
  }

  // The past contact's words follow the chip (spec §4.2's table). Computed only on that
  // path, so the flag-off sheet never reaches the contact module.
  const alsoNames = past && !edit && isRemoteChannel(channel)
    ? otherPets.filter((p) => alsoFor.has(p.id)).map((p) => p.name)
    : [];
  const pastTitle = past ? contactSheetTitle(channel) : null;
  // A chip tap retitles the sheet; VoiceOver hears it (C-44). Not on open: the title is
  // read as the sheet's first element then.
  useLiveRegionAnnouncement(past && channelTouched ? pastTitle : null, channel);

  // A past contact holds its sheet while the write is in flight, so a failure lands on the
  // fields it failed with (mock B4) rather than on an alert over nothing. Flag off: as shipped.
  function closeUnlessSaving() {
    if (past && busy) return;
    onClose();
  }

  function toggleAlso(petId: string) {
    setAlsoFor((prev) => {
      const out = new Set(prev);
      if (out.has(petId)) out.delete(petId);
      else out.add(petId);
      return out;
    });
  }

  const whereBlock = (
    <>
      <SectionLabel label="Where" style={styles.label} />
      <TextField
        value={clinicName}
        onChangeText={setClinicName}
        placeholder="Clinic"
        accessibilityLabel="Clinic"
      />
      <TextField
        value={vetName}
        onChangeText={setVetName}
        placeholder="Vet"
        accessibilityLabel="Vet"
        containerStyle={styles.stackedField}
      />
      {prefill.clinicName || prefill.vetName ? (
        <ThemedText style={styles.hint}>From the last visit — change it if it moved.</ThemedText>
      ) : null}
    </>
  );

  const aboutBlock = (
    <>
      <SectionLabel label="What it was about" style={styles.label} />
      <TextField
        value={reason}
        onChangeText={setReason}
        placeholder="Optional"
        accessibilityLabel="What it was about"
      />
    </>
  );

  return (
    <Modal visible={visible} transparent animationType={sheetAnimation} onRequestClose={closeUnlessSaving}>
      <KeyboardAvoidingView
        style={styles.backdrop}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <Pressable style={styles.scrim} onPress={closeUnlessSaving} accessibilityLabel="Close" />
        <View
          style={[styles.sheet, { paddingBottom: insets.bottom + theme.space2 }, sheetCap]}
          accessibilityViewIsModal
        >
          <View style={styles.grabber} />
          <ThemedText
            style={styles.title}
            accessibilityRole={past ? 'header' : undefined}
            accessibilityLiveRegion={past ? 'polite' : undefined}
          >
            {past ? pastTitle : isBooked ? 'Next visit' : 'A visit that happened'}
          </ThemedText>
          <ThemedText style={styles.subtitle}>For {petName}</ThemedText>

          <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.scrollInner}
            keyboardShouldPersistTaps="handled"
          >
            {past ? (
              <>
                {/* No "Has this visit happened?": from the logging door it has (the owner
                    review, §0.2). The one question is how the owner heard. */}
                {/* The chips are entry (CUL-2830): a phone whose switch is off edits a call's day,
                    time and words, never its channel. The title still names the record. */}
                {contactsOn ? (
                  <>
                    <SectionLabel label={CHANNEL_QUESTION} style={styles.firstLabel} />
                    <ChipGroup
                      options={CHANNEL_OPTIONS.map((o) => ({ value: o.value, label: o.label, accessibilityLabel: o.spoken }))}
                      value={channel}
                      onChange={(next) => {
                        if (!next) return;
                        setChannel(next as VisitChannel);
                        setChannelTouched(true);
                      }}
                      // Required: one of the four is always true.
                      allowDeselect={false}
                      accessibilityLabel={CHANNEL_QUESTION}
                      style={styles.modes}
                    />
                  </>
                ) : null}

                {/* Day and Time side by side; they stack when the column is narrow or the
                    text is large (mock B5, B6), never truncate. */}
                <View style={whenStacks ? undefined : styles.whenRow}>
                  <View style={whenStacks ? undefined : styles.whenCell}>
                    <SectionLabel label="Day" style={styles.label} />
                    <TouchableOpacity
                      style={styles.value}
                      onPress={() => setShowDayPicker((v) => !v)}
                      activeOpacity={0.7}
                      accessibilityRole="button"
                      accessibilityLabel={`Day, ${pastDayLabel(day)}`}
                      accessibilityHint="Opens a date picker"
                    >
                      <ThemedText style={styles.valueText}>{pastDayLabel(day)}</ThemedText>
                    </TouchableOpacity>
                  </View>
                  <View style={whenStacks ? undefined : styles.whenCell}>
                    <SectionLabel label="Time" style={styles.label} />
                    <View style={styles.timeRow}>
                      <TouchableOpacity
                        style={[styles.value, styles.timeValue]}
                        onPress={toggleTimePicker}
                        activeOpacity={0.7}
                        accessibilityRole="button"
                        accessibilityLabel={time ? `Time, ${formatTime(time)}` : 'Time, not set'}
                        accessibilityHint="Opens a time picker"
                      >
                        <ThemedText style={time ? styles.valueText : styles.valuePlaceholder}>
                          {time ? formatTime(time) : 'Optional'}
                        </ThemedText>
                      </TouchableOpacity>
                      {time ? (
                        <TouchableOpacity
                          onPress={clearTime}
                          style={styles.clearTime}
                          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                          accessibilityRole="button"
                          accessibilityLabel="Clear the time"
                        >
                          <ThemedText style={styles.clearTimeText}>Clear</ThemedText>
                        </TouchableOpacity>
                      ) : null}
                    </View>
                  </View>
                </View>
                {showDayPicker && (
                  <DateTimePicker
                    value={day}
                    mode="date"
                    display={Platform.OS === 'ios' ? 'spinner' : 'default'}
                    themeVariant="light"
                    accentColor={colorRoles.action.onLight}
                    // A contact that happened is today or earlier, like a logged visit.
                    maximumDate={new Date()}
                    onChange={(_, picked) => {
                      if (Platform.OS !== 'ios') setShowDayPicker(false);
                      if (picked) setDay(picked);
                    }}
                  />
                )}
                {showTimePicker && (
                  <DateTimePicker
                    value={time ?? timeSeed(day)}
                    mode="time"
                    display={Platform.OS === 'ios' ? 'spinner' : 'default'}
                    themeVariant="light"
                    accentColor={colorRoles.action.onLight}
                    // On today, nothing later than now (a contact that happened); the save
                    // clamps too, for a day moved back to today under a set time.
                    maximumDate={latestTimeOn(day)}
                    onChange={(_, picked) => {
                      if (Platform.OS !== 'ios') setShowTimePicker(false);
                      if (picked) setTime(picked);
                    }}
                  />
                )}

                {/* At the clinic keeps the shipped order, Where then what it was about (B3);
                    on a remote contact what it was about leads and Where is optional
                    context beneath it (B1). */}
                {isRemoteChannel(channel) ? (
                  <>
                    {aboutBlock}
                    {whereBlock}
                  </>
                ) : (
                  <>
                    {whereBlock}
                    {aboutBlock}
                  </>
                )}

                {/* Also about (Sam, §0.2): one call about both cats writes one INDEPENDENT
                    row per pet. Multi-pet homes only, remote contacts only, never on an
                    edit. Chips, not the booking door's switches, which keep their wording. */}
                {!edit && isRemoteChannel(channel) && otherPets.length > 0 ? (
                  <>
                    <SectionLabel label="Also about" style={styles.label} />
                    <MultiChipGroup
                      options={otherPets.map((p) => ({ value: p.id, label: p.name }))}
                      values={[...alsoFor]}
                      onToggle={toggleAlso}
                      accessibilityLabel="Also about"
                    />
                  </>
                ) : null}

                <PrimaryButton
                  label={contactSaveLabel(channel, petName, alsoNames)}
                  onPress={submit}
                  loading={busy}
                  style={styles.submit}
                />
                {/* Never cut (mock B6): it carries "No exam". */}
                <ThemedText style={styles.footnote}>{contactSheetFootnote(channel, petName)}</ThemedText>
              </>
            ) : (
            <>
            {/* The question is ASKED, out loud. The first draft rendered the two
                chips bare, with the question only in `accessibilityLabel` — which
                made it the one control on the sheet with no visible label while
                every field below it had one, and turned the spec's "'Add' asks one
                thing first" into an assertion a first-timer has to infer from the
                title changing. */}
            <SectionLabel label="Has this visit happened?" style={styles.firstLabel} />
            <ChipGroup
              options={MODE_OPTIONS}
              value={mode}
              onChange={(next) => next && changeMode(next as VisitMode)}
              // A required choice: one of the two is always true, so a second tap
              // on the active chip must not clear it.
              allowDeselect={false}
              accessibilityLabel="Has this visit happened yet"
              style={styles.modes}
            />

            <SectionLabel label="When" style={styles.label} />
            <TouchableOpacity
              style={styles.value}
              onPress={() => setShowDayPicker((v) => !v)}
              activeOpacity={0.7}
              accessibilityRole="button"
              accessibilityLabel={`Date, ${dayLabel}`}
              accessibilityHint="Opens a date picker"
            >
              <ThemedText style={styles.valueText}>{dayLabel}</ThemedText>
            </TouchableOpacity>
            {showDayPicker && (
              <DateTimePicker
                value={day}
                mode="date"
                display={Platform.OS === 'ios' ? 'spinner' : 'default'}
                themeVariant="light"
                accentColor={colorRoles.action.onLight}
                // A booking is in the future, a logged visit is in the past. The
                // bound is the honest one for each arm rather than one shared
                // compromise that lets an owner book last Tuesday.
                minimumDate={isBooked ? startOfDay(new Date()) : undefined}
                maximumDate={isBooked ? undefined : new Date()}
                onChange={(_, picked) => {
                  if (Platform.OS !== 'ios') setShowDayPicker(false);
                  if (picked) setDay(picked);
                }}
              />
            )}

            {isBooked && (
              <>
                <SectionLabel label="Time" style={styles.label} />
                <View style={styles.timeRow}>
                  <TouchableOpacity
                    style={[styles.value, styles.timeValue]}
                    onPress={toggleTimePicker}
                    activeOpacity={0.7}
                    accessibilityRole="button"
                    accessibilityLabel={time ? `Time, ${formatTime(time)}` : 'Time, not set'}
                    accessibilityHint="Opens a time picker"
                  >
                    <ThemedText style={time ? styles.valueText : styles.valuePlaceholder}>
                      {time ? formatTime(time) : 'Optional'}
                    </ThemedText>
                  </TouchableOpacity>
                  {/* Only rendered once there IS a time to clear: a control that
                      undoes nothing is chrome, and `disabled` would be a claim
                      that something is there to remove (C-7). */}
                  {time ? (
                    <TouchableOpacity
                      onPress={clearTime}
                      style={styles.clearTime}
                      hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                      accessibilityRole="button"
                      accessibilityLabel="Clear the time"
                    >
                      <ThemedText style={styles.clearTimeText}>Clear</ThemedText>
                    </TouchableOpacity>
                  ) : null}
                </View>
                {showTimePicker && (
                  <DateTimePicker
                    value={time ?? defaultTimeOfDay(day)}
                    mode="time"
                    display={Platform.OS === 'ios' ? 'spinner' : 'default'}
                    themeVariant="light"
                    accentColor={colorRoles.action.onLight}
                    onChange={(_, picked) => {
                      if (Platform.OS !== 'ios') setShowTimePicker(false);
                      if (picked) setTime(picked);
                    }}
                  />
                )}
              </>
            )}

            <SectionLabel label="Where" style={styles.label} />
            <TextField
              value={clinicName}
              onChangeText={setClinicName}
              placeholder="Clinic"
              accessibilityLabel="Clinic"
            />
            <TextField
              value={vetName}
              onChangeText={setVetName}
              placeholder="Vet"
              accessibilityLabel="Vet"
              containerStyle={styles.stackedField}
            />
            {prefill.clinicName || prefill.vetName ? (
              <ThemedText style={styles.hint}>From the last visit — change it if it moved.</ThemedText>
            ) : null}

            <SectionLabel label="Reason" style={styles.label} />
            <TextField
              value={reason}
              onChangeText={setReason}
              placeholder="Recheck, vaccines, something new…"
              accessibilityLabel="Reason"
            />

            {/* Sam's ask (§0.2): two cats, one car journey, one appointment slot.
                Renders only in a multi-pet account — a toggle that can only ever
                do nothing is not an option, it is furniture. Booking only: a
                second row here is a second APPOINTMENT, and what "also for" would
                mean about a visit that already happened is a different question
                than this sheet is asking. */}
            {isBooked && otherPets.length > 0 ? (
              <View style={styles.alsoFor}>
                {otherPets.map((pet) => (
                  <View key={pet.id} style={styles.alsoForRow}>
                    <View style={styles.alsoForMain}>
                      <ThemedText style={styles.alsoForLabel}>Also for {pet.name}</ThemedText>
                      <ThemedText style={styles.alsoForSub}>
                        {/* A SECOND appointment, not a shared one — each pet's row
                            is independent, which is what makes cancelling one later
                            leave the other standing. "The same appointment" would
                            read as one booking and become a real misunderstanding
                            the moment a cancel control exists. */}
                        Books {pet.name} a second appointment at the same time
                      </ThemedText>
                    </View>
                    <Switch
                      value={alsoFor.has(pet.id)}
                      onValueChange={(next) =>
                        setAlsoFor((prev) => {
                          const out = new Set(prev);
                          if (next) out.add(pet.id);
                          else out.delete(pet.id);
                          return out;
                        })
                      }
                      trackColor={{ true: colorRoles.action.onLight, false: theme.colorBorderStrong }}
                      ios_backgroundColor={theme.colorBorderStrong}
                      accessibilityLabel={`Also book this appointment for ${pet.name}`}
                    />
                  </View>
                ))}
              </View>
            ) : null}

            {isBooked ? (
              <RemindMeRow
                status={reminderStatus}
                picked={remindMe}
                onToggle={() => setRemindMe((v) => !v)}
                onOpenSettings={() => {
                  Linking.openSettings().catch((e) => console.warn('[book visit] open settings failed:', e));
                }}
                times={reminderTimes}
                onePet={otherPets.length === 0}
              />
            ) : null}

            <PrimaryButton
              label={isBooked ? 'Add the appointment' : `Save ${petName}’s visit`}
              onPress={submit}
              loading={busy}
              style={styles.submit}
            />

            {/* Says what the save does elsewhere in the app, in the tense it is
                true in — and ONLY what is true today.

                Mock E3's line — "Shows on Home five days before. No reminder yet"
                — was WITHHELD while the Home strip (A2, VV-5) did not exist, on the
                reasoning that an owner who books Tuesday's recheck, reads it, then
                watches Home for five days and sees nothing concludes the save
                failed. The note that withheld it said it would return, verbatim,
                with the strip. VV-5 shipped the strip and the copy did not follow,
                which left the last thing an owner reads before booking describing
                only what the app WON'T do (CUL-953 item 2).

                Returned verbatim. The "five" is the strip's own
                `APPOINTMENT_WINDOW_DAYS`, spelled as a word because that is how the
                sentence reads — and pinned to the constant by a test rather than
                interpolated, so widening the window reds a check that names this
                line instead of silently leaving it wrong.

                The `happened` half is unchanged — true then, true now, and the one
                consequence of this save the owner cannot see: a logged visit moves
                the vet report's window. Never "from today" — the report's rung 1 is
                strictly before today (§4.1 D2, AC 9).

                "No reminder yet" left with CUL-2728: Remind me sits just above, and it
                says exactly what a reminder will be, so the footnote no longer has to. */}
            <ThemedText style={styles.footnote}>
              {isBooked
                ? 'Shows on Home five days before.'
                : 'Your next vet report starts from this visit.'}
            </ThemedText>
            </>
            )}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/**
 * Whether a date may stand on a given arm. ONE predicate, read by both the seed
 * and the mode transition — they answer the same question, and answering it in
 * two places is what let the seed keep the answer the transition had already
 * rejected.
 *
 * A booking is today or later; a visit that happened is today or earlier. Today
 * is legal on both, which is why the common case is never disturbed.
 */
function isLegalForMode(day: Date, mode: VisitMode, now: Date): boolean {
  return mode === 'booked'
    ? startOfDay(day).getTime() >= startOfDay(now).getTime()
    : day.getTime() <= now.getTime();
}

function startOfDay(d: Date): Date {
  const out = new Date(d.getTime());
  out.setHours(0, 0, 0, 0);
  return out;
}

/** 'YYYY-MM-DD' → a local Date. Never `new Date(str)`, which parses it as UTC. */
function parseDayKey(key: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

/** The past contact's Day value: "Today" for today (spec §4.2), else the shipped weekday. */
function pastDayLabel(day: Date): string {
  const key = localDateKey(day);
  return key === localDateKey(new Date()) ? 'Today' : formatVisitWeekday(key);
}

/** Where the time spinner opens when no time has been chosen: a clinic morning. */
function defaultTimeOfDay(day: Date): Date {
  const out = new Date(day.getTime());
  out.setHours(9, 0, 0, 0);
  return out;
}

function formatTime(d: Date): string {
  const h24 = d.getHours();
  const suffix = h24 < 12 ? 'am' : 'pm';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(d.getMinutes()).padStart(2, '0')} ${suffix}`;
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  scrim: {
    ...StyleSheet.absoluteFill,
    backgroundColor: theme.colorScrim,
  },
  sheet: {
    backgroundColor: theme.colorSurface,
    borderTopLeftRadius: theme.radiusLarge,
    borderTopRightRadius: theme.radiusLarge,
    paddingTop: 10,
    paddingHorizontal: theme.space3,
    maxHeight: '90%',
  },
  grabber: {
    width: 36,
    height: 4,
    borderRadius: theme.radiusFull,
    backgroundColor: theme.colorBorderStrong,
    alignSelf: 'center',
    marginBottom: 14,
  },
  title: {
    fontSize: theme.textLG,
    fontWeight: theme.weightSemibold,
    color: theme.colorTextPrimary,
    letterSpacing: theme.trackingTight,
  },
  subtitle: {
    fontSize: theme.textSM,
    color: theme.colorTextTertiary,
    marginTop: 2,
  },
  scroll: {
    marginTop: theme.space2,
  },
  scrollInner: {
    paddingBottom: theme.space2,
  },
  modes: {
    marginBottom: 4,
  },
  // The first label sits directly under the sheet's subtitle, which already
  // carries its own spacing — so it does not take `label`'s top margin.
  firstLabel: {
    marginBottom: 6,
  },
  label: {
    marginTop: theme.space2,
    marginBottom: 6,
  },
  value: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: 12,
    borderRadius: theme.radiusMedium,
    borderWidth: 1,
    borderColor: theme.colorBorder,
    backgroundColor: theme.colorSurfaceSubtle,
  },
  valueText: {
    fontSize: theme.textMD,
    color: theme.colorTextPrimary,
  },
  valuePlaceholder: {
    fontSize: theme.textMD,
    color: theme.colorTextTertiary,
  },
  timeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    // The value box and Clear are adjacent controls, so the gap clears both
    // reaches: Clear carries 10pt of horizontal slop and the box carries none,
    // which puts the floor at 10 (C-5).
    gap: 12,
  },
  timeValue: {
    flex: 1,
  },
  // Day and Time side by side where both read whole (`whenFieldsStack` decides, from the
  // column and the text size); stacked otherwise.
  whenRow: {
    flexDirection: 'row',
    columnGap: theme.space2,
  },
  whenCell: {
    flex: 1,
    minWidth: 0,
  },
  clearTime: {
    minHeight: 44,
    justifyContent: 'center',
  },
  clearTimeText: {
    fontSize: theme.textSM,
    fontWeight: theme.weightMedium,
    color: theme.colorTextSecondary,
  },
  stackedField: {
    marginTop: theme.space1,
  },
  hint: {
    fontSize: theme.textXS,
    lineHeight: theme.lineHeightXS,
    color: theme.colorTextTertiary,
    marginTop: 6,
  },
  alsoFor: {
    marginTop: theme.space2,
    borderRadius: theme.radiusMedium,
    borderWidth: 1,
    borderColor: theme.colorBorder,
  },
  alsoForRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space2,
    paddingVertical: 10,
    paddingHorizontal: 12,
    minHeight: 56,
  },
  alsoForMain: {
    flex: 1,
    minWidth: 0,
  },
  alsoForLabel: {
    fontSize: theme.textMD,
    color: theme.colorTextPrimary,
  },
  alsoForSub: {
    fontSize: theme.textXS,
    lineHeight: theme.lineHeightXS,
    color: theme.colorTextTertiary,
    marginTop: 2,
  },
  submit: {
    marginTop: theme.space3,
  },
  footnote: {
    fontSize: theme.textXS,
    lineHeight: theme.lineHeightXS,
    color: theme.colorTextTertiary,
    textAlign: 'center',
    marginTop: theme.space1,
  },
});
