import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { colorRoles, theme } from '../../constants/theme';
import { DoorRow } from '../ui/DoorRow';
import { ThemedText } from '../ui/ThemedText';
import {
  ROW_CAP_DETAIL,
  ROW_CAP_TITLE,
  ROW_NOT_ASKED_DETAIL,
  ROW_NOT_ASKED_TITLE,
  ROW_NOT_ENTITLED_DETAIL,
  ROW_NOT_ENTITLED_FOOT,
  ROW_NOT_ENTITLED_TITLE,
  ROW_OFF_DETAIL,
  ROW_OFF_FOOT,
  ROW_OFF_TITLE,
  ROW_OFFLINE_DETAIL,
  ROW_OFFLINE_FOOT,
  ROW_SETTINGS,
  ROW_TITLE,
  ROW_WRITING_DETAIL,
  ROW_WRITING_TITLE,
} from '../../constants/visitSummaryCopy';

// The visit page's row (round 6: A1, E5 to E8; spec §4.1 step 1, §4.5).
//
// ONE DOOR, OR NONE. Only 'ready' is a button, in DoorRow's shape with its ›. Every other state
// is a plain `accessible` View (C-7: no control, no claim), read as text; E6 and the not asked
// state carry Settings as their own button. A cap or a missing entitlement is a cost guard,
// never an upgrade line (Pets > $): nothing here offers to pay.

export type SummarizeRowState =
  | { kind: 'ready'; detail: string; onPress: () => void; busy?: boolean }
  | { kind: 'offline' }
  /** A write from this phone is unsettled (CUL-3051): text, never a second door. */
  | { kind: 'writing' }
  | { kind: 'off'; onSettings: () => void }
  | { kind: 'not_asked'; onSettings: () => void }
  | { kind: 'cap' }
  | { kind: 'not_entitled' };

export function SummarizeRow({ state }: { state: SummarizeRowState }) {
  if (state.kind === 'ready') {
    return (
      <DoorRow
        title={ROW_TITLE}
        detail={state.detail}
        onPress={state.busy ? () => {} : state.onPress}
        accessibilityLabel={`${ROW_TITLE}. ${state.detail}`}
        testID="summarize-row"
      />
    );
  }
  const { title, detail, foot } = inertCopy(state);
  const onSettings = state.kind === 'off' || state.kind === 'not_asked' ? state.onSettings : null;
  return (
    <View testID={`summarize-row-${state.kind}`}>
      <View style={styles.row}>
        <View style={styles.text} accessible accessibilityLabel={`${title}. ${detail}`}>
          <ThemedText variant="bodyStrong" style={styles.title}>{title}</ThemedText>
          <ThemedText variant="note" style={styles.detail}>{detail}</ThemedText>
        </View>
        {onSettings ? (
          <TouchableOpacity
            onPress={onSettings}
            accessibilityRole="button"
            style={styles.settings}
            testID="summarize-row-settings"
          >
            <ThemedText variant="bodyStrong" style={styles.settingsText}>{ROW_SETTINGS}</ThemedText>
          </TouchableOpacity>
        ) : null}
      </View>
      {foot ? <ThemedText variant="note" style={styles.foot}>{foot}</ThemedText> : null}
    </View>
  );
}

function inertCopy(state: Exclude<SummarizeRowState, { kind: 'ready' }>): { title: string; detail: string; foot: string | null } {
  switch (state.kind) {
    case 'writing':
      return { title: ROW_WRITING_TITLE, detail: ROW_WRITING_DETAIL, foot: null };
    case 'offline':
      return { title: ROW_TITLE, detail: ROW_OFFLINE_DETAIL, foot: ROW_OFFLINE_FOOT };
    case 'off':
      return { title: ROW_OFF_TITLE, detail: ROW_OFF_DETAIL, foot: ROW_OFF_FOOT };
    case 'not_asked':
      return { title: ROW_NOT_ASKED_TITLE, detail: ROW_NOT_ASKED_DETAIL, foot: null };
    case 'cap':
      return { title: ROW_CAP_TITLE, detail: ROW_CAP_DETAIL, foot: null };
    case 'not_entitled':
      return { title: ROW_NOT_ENTITLED_TITLE, detail: ROW_NOT_ENTITLED_DETAIL, foot: ROW_NOT_ENTITLED_FOOT };
  }
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space1_5,
    minHeight: theme.hitTarget,
    paddingVertical: theme.space1_5,
    borderTopWidth: 1,
    borderTopColor: theme.colorBorder,
  },
  text: {
    flex: 1,
    minWidth: 0,
    gap: theme.spaceMicro,
  },
  title: {
    color: theme.colorTextPrimary,
  },
  detail: {
    color: theme.colorTextSecondary,
  },
  settings: {
    minHeight: theme.hitTarget,
    justifyContent: 'center',
  },
  settingsText: {
    color: colorRoles.action.onLight,
  },
  foot: {
    color: theme.colorTextSecondary,
    paddingBottom: theme.space1,
  },
});
