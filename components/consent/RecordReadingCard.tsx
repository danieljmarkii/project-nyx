// Settings, AI reading: the second switch (CUL-3339; docs/nyx-record-requirements.md §6.4), for AI
// reading the record. Record asks this once; this is where a kept no is changed and a yes is
// taken back.
//
// WHO SEES IT. An account with `record_ai`, and any account with a yes already on file, flag or
// no flag: a yes can always be withdrawn. Where the answer can't be read, anyone, as there may be
// one behind it. Nobody else, so it asks no one the trial has not
// reached. (Ask reads under the same yes, but having Ask is not by itself a reason to be asked:
// the privacy policy has to name this first, CUL-3339's plan.)
//
// The switch renders from the saved row, so a failed write leaves it where the server is.
import { useCallback, useState } from 'react';
import { StyleSheet, Switch, TouchableOpacity, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import {
  CONSENT_WRITE_FAILED,
  RECORD_READING_SETTINGS_CHANGED,
  RECORD_READING_SETTINGS_NEEDS_BOUNDARY,
  RECORD_READING_SETTINGS_OFF,
  RECORD_READING_SETTINGS_TITLE,
  SETTINGS_READ_FAILED,
  SETTINGS_RETRY,
  WHATS_SENT_LINK,
  onSinceLine,
  recordReadingSettingsBody,
} from '../../constants/aiConsentCopy';
import { colorRoles, theme } from '../../constants/theme';
import { useAllowlistFlag } from '../../hooks/useAppConfig';
import { readingAnswerOf } from '../../lib/recordReading';
import { useAuthStore } from '../../store/authStore';
import { loadRecordReading, saveRecordReading, useRecordReadingStore } from '../../store/recordReadingStore';
import { RecordReadingSheet } from '../record/RecordReadingSheet';
import { Card } from '../ui/Card';
import { ThemedText } from '../ui/ThemedText';

export function RecordReadingCard({ petName, boundaryOn }: { petName: string | null; boundaryOn: boolean }) {
  const userId = useAuthStore((s) => s.user?.id ?? null);
  const flagOn = useAllowlistFlag('record_ai');
  const row = useRecordReadingStore((s) => (userId !== null && s.userId === userId ? s.row : undefined));
  const [sheet, setSheet] = useState(false);
  const [saving, setSaving] = useState<'yes' | 'no' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    if (userId !== null) void loadRecordReading(userId);
  }, [userId]);
  useFocusEffect(load);

  if (row === undefined) return null;
  if (row === 'unread') {
    return (
      <Card>
        <ThemedText style={styles.title} accessibilityRole="header">{RECORD_READING_SETTINGS_TITLE}</ThemedText>
        <ThemedText style={styles.body}>{SETTINGS_READ_FAILED}</ThemedText>
        <TouchableOpacity onPress={load} accessibilityRole="button" style={styles.linkWrap}>
          <ThemedText style={styles.link}>{SETTINGS_RETRY}</ThemedText>
        </TouchableOpacity>
      </Card>
    );
  }
  if (!flagOn && row?.granted !== true) return null;

  const on = readingAnswerOf(row) === 'granted';
  const save = async (granted: boolean) => {
    if (userId === null || saving !== null) return;
    setSaving(granted ? 'yes' : 'no');
    setError(null);
    const saved = await saveRecordReading(userId, granted, 'settings');
    setSaving(null);
    if (saved) setSheet(false);
    else setError(CONSENT_WRITE_FAILED);
  };
  // A yes opens the whole ask, since these few lines are not every word it is given to. A no is one tap.
  const flip = (next: boolean) => (next ? setSheet(true) : void save(false));
  return (
    <Card testID="record-reading-settings">
      <View style={styles.titleRow}>
        <ThemedText style={styles.title} accessibilityRole="header">{RECORD_READING_SETTINGS_TITLE}</ThemedText>
        {boundaryOn || row?.granted ? (
          <Switch
            value={on}
            onValueChange={flip}
            disabled={saving !== null}
            trackColor={{ true: colorRoles.action.onLight, false: theme.colorBorderStrong }}
            ios_backgroundColor={theme.colorBorderStrong}
            accessibilityLabel={RECORD_READING_SETTINGS_TITLE}
            testID="record-reading-switch"
          />
        ) : null}
      </View>
      <ThemedText style={styles.body}>{recordReadingSettingsBody(petName)}</ThemedText>
      <ThemedText style={styles.state}>
        {!boundaryOn ? RECORD_READING_SETTINGS_NEEDS_BOUNDARY : on && row ? onSinceLine(row.decidedAt) : row?.granted ? RECORD_READING_SETTINGS_CHANGED : RECORD_READING_SETTINGS_OFF}
      </ThemedText>
      <TouchableOpacity onPress={() => setSheet(true)} accessibilityRole="button" style={styles.linkWrap} testID="record-reading-whats-sent">
        <ThemedText style={styles.link}>{WHATS_SENT_LINK}</ThemedText>
      </TouchableOpacity>
      {error !== null && !sheet ? <ThemedText style={styles.error} accessibilityRole="alert">{error}</ThemedText> : null}
      <RecordReadingSheet visible={sheet} petName={petName} saving={saving} error={error} canAllow={boundaryOn} onAnswer={(granted) => void save(granted)} onClose={() => setSheet(false)} />
    </Card>
  );
}

const styles = StyleSheet.create({
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: theme.space1, minHeight: theme.hitTarget, marginBottom: theme.space1 },
  title: { flexShrink: 1, fontSize: theme.textLG, fontWeight: theme.weightSemibold, color: theme.colorTextPrimary },
  body: { fontSize: theme.textSM, lineHeight: theme.lineHeightSMLoose, color: theme.colorTextSecondary },
  state: { marginTop: theme.space1, fontSize: theme.textSM, lineHeight: theme.lineHeightSMLoose, color: theme.colorTextPrimary },
  linkWrap: { alignSelf: 'flex-start', minHeight: theme.hitTarget, justifyContent: 'center' },
  link: { fontSize: theme.textSM, fontWeight: theme.weightMedium, color: colorRoles.action.onLight },
  error: { fontSize: theme.textSM, color: theme.colorDestructive },
});
