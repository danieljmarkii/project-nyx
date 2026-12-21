import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { theme } from '../../constants/theme';
import { useLiveRegionAnnouncement } from '../../hooks/useLiveRegionAnnouncement';
import { OPEN_THE_READ, phoneWorkedOutLine, raisedReadLine } from '../../lib/incidentFloorWords';
import type { FloorAnnouncement } from '../../lib/incidentFloorPreview';
import { ThemedText } from './ThemedText';

// A read this log raised to a call, said on the log's completion card (Engines v3 PR-28b,
// CUL-1436; docs/nyx-incident-tiers-requirements.md §6 item 3, §8.5). One block for the
// named card, the meal card and the sheet's beat, so the three cannot say it three ways.
// All three are daylight grounds (CUL-1691 PR 1), so the block has one set of inks.
//
// The whole block is the door to the read ("Open the read"): one control, no hitSlop, a
// 44pt floor, and its own row above the card's action row, whose Undo reaches 12pt up. The
// card's gap plus the action row's top padding (16pt) clears that reach (C-5).
//
// Said once when it appears, on both platforms (C-44): the card's own summary was spoken
// when the card arrived, and a line patched in a second later would otherwise land in
// silence for a screen-reader owner.
// A card that ARRIVES carrying this line speaks it first (a child's effect runs before its
// parent's) and queues its own summary behind it, so on iOS the summary never cuts this
// line off (CUL-3288). This line itself keeps the plain, interrupting call, and stamps the
// moment it speaks (`floor`), so any other announcement in the next few seconds, a second
// card or Home's Signal arrival, queues behind it rather than cutting it short (CUL-3292).
export function FloorRaiseLine({
  line,
  petName,
  onOpen,
}: {
  line: FloorAnnouncement;
  petName: string | null | undefined;
  onOpen: () => void;
}) {
  const text = raisedReadLine({ petName, tier: line.tier, vomitAt: line.vomitAt, self: line.self, nowMs: Date.now() });
  const phone = line.device ? phoneWorkedOutLine(petName) : null;
  const spoken = phone ? `${text} ${phone}` : text;
  useLiveRegionAnnouncement(spoken, `${line.eventId}:${line.tier}:${line.device ? 'device' : 'server'}`, { floor: line.eventId });
  return (
    <View accessibilityLiveRegion="polite">
      <TouchableOpacity
        onPress={onOpen}
        style={styles.block}
        accessibilityRole="link"
        accessibilityLabel={`${spoken} ${OPEN_THE_READ}`}
        activeOpacity={0.8}
      >
        <ThemedText style={styles.line}>{text}</ThemedText>
        {phone ? <ThemedText style={styles.phone}>{phone}</ThemedText> : null}
        <ThemedText style={styles.open}>{OPEN_THE_READ}</ThemedText>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  block: {
    minHeight: 44,
    justifyContent: 'center',
    gap: 2,
  },
  line: {
    fontSize: theme.textMD,
    color: theme.colorTextPrimary,
    fontWeight: theme.weightSemibold,
  },
  phone: {
    fontSize: theme.textSM,
    color: theme.colorTextSecondary,
    fontWeight: theme.weightRegular,
  },
  open: {
    fontSize: theme.textSM,
    color: theme.colorTextPrimary,
    fontWeight: theme.weightMedium,
    textDecorationLine: 'underline',
  },
});
