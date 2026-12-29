// When each medicine was last given (CUL-3330; docs/nyx-record-requirements.md §2.5). A line
// opens the dose it dates. A part dose is a dose that went in, so it dates the line and says so;
// what was logged after it and is not known to have gone in is said too.
import { Pressable, StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { ChevronRight } from 'lucide-react-native';
import { theme } from '../../constants/theme';
import type { MedicineLastGiven } from '../../lib/recordCards';
import type { RecordView } from '../../lib/recordViews';
import { ThemedText } from '../ui/ThemedText';
import { RecordCard, useLargeText } from './RecordCard';
import { LAST_GIVEN, lastGivenDate, lastGivenNote, medicineName } from './cardWords';

export function LastGivenCard({ medicines, view, today }: { medicines: readonly MedicineLastGiven[]; view: RecordView; today: string }) {
  return (
    <RecordCard title={LAST_GIVEN} testID="record-card-last-given">
      {medicines.map((m) => <Medicine key={m.key} medicine={m} view={view} today={today} />)}
    </RecordCard>
  );
}

function Medicine({ medicine, view, today }: { medicine: MedicineLastGiven; view: RecordView; today: string }) {
  const { last } = medicine;
  const large = useLargeText();
  const name = medicineName(medicine);
  const date = lastGivenDate(medicine, today);
  const note = lastGivenNote(medicine);
  const label = `${name}, ${last === null ? 'none marked given' : `last given ${date}`}${note === null ? '' : `. ${note}`}`;
  const body = (
    <>
      <View style={styles.words}>
        <ThemedText style={styles.name}>{name}</ThemedText>
        {large ? <ThemedText style={styles.date} testID={`record-last-given-date-${medicine.key}`}>{date}</ThemedText> : null}
        {note !== null ? <ThemedText style={styles.note}>{note}</ThemedText> : null}
      </View>
      {large ? null : <ThemedText style={[styles.date, styles.dateBeside]}>{date}</ThemedText>}
      {last !== null ? <ChevronRight size={15} color={theme.colorTextDisabled} strokeWidth={2} /> : null}
    </>
  );
  const testID = `record-last-given-${medicine.key}`;
  if (last === null) return <View style={styles.line} accessible accessibilityLabel={label} testID={testID}>{body}</View>;
  return (
    <Pressable
      onPress={() => router.push({ pathname: '/event/[id]', params: { id: last.id, view: view.key } })}
      accessibilityRole="button"
      accessibilityLabel={`${label}. Opens the dose`}
      style={({ pressed }) => [styles.line, pressed && styles.pressed]}
      testID={testID}
    >
      {body}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: 'row', alignItems: 'center', gap: theme.space1, minHeight: theme.hitTarget },
  pressed: { backgroundColor: theme.colorSurfaceSubtle },
  words: { flex: 1, minWidth: 0 },
  name: { fontSize: theme.textMD, lineHeight: theme.lineHeightBody, color: theme.colorTextSecondary },
  note: { fontSize: theme.textSM, lineHeight: theme.lineHeightSM, color: theme.colorTextSecondary },
  // Never so wide that the medicine's name is squeezed out.
  dateBeside: { maxWidth: '45%', textAlign: 'right' },
  date: { fontSize: theme.textMD, lineHeight: theme.lineHeightBody, fontWeight: theme.weightSemibold, color: theme.colorTextPrimary },
});
