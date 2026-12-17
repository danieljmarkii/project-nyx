// A phone clip before it is a card (Links PR-14, CUL-3223; spec docs/nyx-links-requirements.md
// §3.1, §5.1; mock round 5 §02 frames 3 and 10; the Designer's rules on CUL-3223).
//
//   • CopyingClipCard: back on the record at once, the card in place while the copy runs. The
//     shipped Tick on its rail, bound to the copy promise (the request it waits on), on
//     `colorSurfaceSubtle`; never a spinner. The day line shows. Its ⋯ holds *Stop*.
//   • FailedClipCard: a copy that failed or was refused settles to one plain line with
//     *Choose again* and *Remove*, never an endless *Saving*. Nothing was written: PR-13 writes
//     the row only once the file and its thumbnail exist.

import { Pressable, StyleSheet, View } from 'react-native';
import { Film } from 'lucide-react-native';

import { colorRoles, textStyles, theme } from '../../constants/theme';
import {
  CHOOSE_AGAIN_LABEL,
  CLIP_FAILED_DETAIL,
  CLIP_REMOVE_LABEL,
  CLIP_SAVING_LINE,
  CLIP_TOO_LONG_DETAIL,
  CLIP_TOO_LONG_LEAD,
} from '../../lib/linkCards';
import { Tick } from '../surfaces/waits/Tick';
import { ThemedText } from '../ui/ThemedText';

const MARK = theme.space5 - theme.space1;

export function CopyingClipCard({
  name, addedLine, onMenu,
}: { name: string; addedLine: string | null; onMenu: () => void }) {
  return (
    <View style={[styles.card, styles.copying]} testID="clip-copying">
      <View style={styles.row}>
        <View style={styles.body} accessible accessibilityLabel={[name, CLIP_SAVING_LINE, addedLine].filter(Boolean).join('. ')}>
          <View style={styles.mark}>
            <Film size={theme.space2 + theme.space0_5} color={theme.colorTextSecondary} strokeWidth={2} />
          </View>
          <View style={styles.mid}>
            <ThemedText style={styles.name} numberOfLines={2}>{name}</ThemedText>
            <ThemedText style={styles.where}>{CLIP_SAVING_LINE}</ThemedText>
            {addedLine ? <ThemedText style={styles.day}>{addedLine}</ThemedText> : null}
          </View>
        </View>
        <View style={styles.trail}>
          <Tick working testID="clip-copying-tick" />
          <Pressable
            style={styles.more}
            onPress={onMenu}
            accessibilityRole="button"
            accessibilityLabel={`More for ${name}`}
            accessibilityActions={[{ name: 'stop', label: 'Stop' }]}
            onAccessibilityAction={(e) => { if (e.nativeEvent.actionName === 'stop') onMenu(); }}
            testID="clip-copying-more"
          >
            <ThemedText style={styles.moreText}>⋯</ThemedText>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

export function FailedClipCard({
  lead, onChooseAgain, onRemove,
}: { lead: string; onChooseAgain: () => void; onRemove: () => void }) {
  const detail = lead === CLIP_TOO_LONG_LEAD ? CLIP_TOO_LONG_DETAIL : CLIP_FAILED_DETAIL;
  return (
    <View style={styles.card} testID="clip-failed">
      <View style={styles.body} accessible accessibilityLabel={`${lead}. ${detail}`}>
        <View style={styles.mark}>
          <Film size={theme.space2 + theme.space0_5} color={theme.colorTextSecondary} strokeWidth={2} />
        </View>
        <View style={styles.mid}>
          <ThemedText style={styles.name}>{lead}</ThemedText>
          <ThemedText style={styles.where}>{detail}</ThemedText>
        </View>
      </View>
      <View style={styles.actions}>
        <Pressable style={styles.action} onPress={onChooseAgain} accessibilityRole="button" testID="clip-failed-again">
          <ThemedText style={styles.actionText}>{CHOOSE_AGAIN_LABEL}</ThemedText>
        </Pressable>
        <Pressable style={styles.action} onPress={onRemove} accessibilityRole="button" testID="clip-failed-remove">
          <ThemedText style={styles.actionQuiet}>{CLIP_REMOVE_LABEL}</ThemedText>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: theme.colorSurface,
    borderWidth: 1,
    borderColor: theme.colorBorder,
    borderRadius: theme.radiusMedium,
    overflow: 'hidden',
    marginBottom: theme.space1,
  },
  copying: {
    backgroundColor: theme.colorSurfaceSubtle,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  body: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingVertical: theme.space2,
    paddingLeft: theme.space2,
    minHeight: theme.hitTarget,
  },
  mark: {
    width: MARK,
    height: MARK,
    borderRadius: theme.radiusSmall,
    backgroundColor: theme.colorSurfaceSubtle,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: theme.space2,
  },
  mid: {
    flex: 1,
  },
  name: {
    ...textStyles.bodyStrong,
    color: theme.colorTextPrimary,
  },
  where: {
    ...textStyles.caption,
    color: theme.colorTextSecondary,
  },
  day: {
    ...textStyles.note,
    color: theme.colorTextTertiary,
    marginTop: theme.space0_5,
  },
  trail: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingTop: theme.space1,
    paddingRight: theme.space0_5,
  },
  more: {
    width: theme.hitTarget,
    height: theme.hitTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
  moreText: {
    ...textStyles.subheading,
    color: theme.colorTextSecondary,
  },
  actions: {
    flexDirection: 'row',
    columnGap: theme.space3,
    paddingLeft: theme.space2 + MARK + theme.space2,
    paddingBottom: theme.space1,
  },
  action: {
    minHeight: theme.hitTarget,
    justifyContent: 'center',
  },
  actionText: {
    ...textStyles.bodyStrong,
    color: colorRoles.action.onLight,
  },
  actionQuiet: {
    ...textStyles.body,
    color: theme.colorTextSecondary,
  },
});
