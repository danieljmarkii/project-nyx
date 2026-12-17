import { useEffect, useState } from 'react';
import { ActionSheetIOS, Alert, Linking, Platform, StyleSheet, TouchableOpacity, View } from 'react-native';
import { MoreHorizontal } from 'lucide-react-native';
import { theme } from '../../constants/theme';
import { useAllowlistFlag } from '../../hooks/useAppConfig';
import { clipDisplayName } from '../../lib/clipName';
import { linkHostFor } from '../../lib/linkHosts';
import {
  heldElsewhereLine,
  readVisitClips,
  VISIT_CLIPS_SHOWN,
  visitClipAddedLine,
  visitClipLine1,
  visitClipWindowLine,
  type VisitClipItem,
  type VisitClipsRead,
} from '../../lib/visitClips';
import { DoorRow } from '../ui/DoorRow';
import { SectionLabel } from '../ui/SectionLabel';
import { ThemedText } from '../ui/ThemedText';

// *To show the vet* (Links PR-09, CUL-3190; spec docs/nyx-links-requirements.md §2.3 (A),
// mock round 5 §06, P1 B): on the visit page's Booked and Today faces, every clip and link
// the one membership rule (`lib/visitClips.ts`) admits, so an owner in the exam room gets
// to a video in one tap.
//
// FLAG OFF, NOTHING RUNS (criterion 8). The flag is read before anything else; with it off
// the block renders null and never reads the table. The `links` flag gates the doors, never
// the data (GAP-16).
//
// ABSENT WHEN EMPTY, AND WHEN THE READ HAS NOT ANSWERED. Never an empty state (§2.3), and a
// failed read draws nothing rather than a list that may be missing a clip: the block adds to
// the page, it is never the record of what exists (History is).
//
// THE ROW. Line 1 is History's name for the log, its day and time, `n of N`, a meal's
// intake word; line 2 the item's one display name (`clipDisplayName`, never a fetched page
// title, T-14) with its lettered mark (P3); *Added {day}* when it differs. One 44pt+ target
// for the row and a visible ⋯ (WBC-1) holding *Open in {host}* or *Play*, and *Open the log*.
//
// NO VET REPORT (R-1). Nothing here says or implies the vet has, will get or can see a
// clip; the heading is the owner's own job, *to show* the vet.

export interface ToShowTheVetBlockProps {
  /** The BOOKING's pet (C-9), never the active one. */
  petId: string;
  /** Opens a log's record. */
  onOpenLog: (eventId: string) => void;
  /**
   * *All N*'s door to History's *With a video or link* filter (PR-10, CUL-3191). Until it
   * lands, *All N* opens the rest of the list in place (team call on CUL-3190).
   */
  onOpenAll?: () => void;
  /** Bumped by the host on focus, so a clip added on the record shows on the way back. */
  refreshKey?: number;
}

export function ToShowTheVetBlock(props: ToShowTheVetBlockProps) {
  const on = useAllowlistFlag('links');
  if (!on) return null;
  return <ToShowTheVetBlockOn {...props} />;
}

function ToShowTheVetBlockOn({ petId, onOpenLog, onOpenAll, refreshKey = 0 }: ToShowTheVetBlockProps) {
  const [read, setRead] = useState<VisitClipsRead | null>(null);
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    let live = true;
    void readVisitClips(petId).then((r) => {
      if (live) setRead(r);
    });
    return () => {
      live = false;
    };
  }, [petId, refreshKey]);

  if (read === null || read.state === 'failed' || read.items.length === 0) return null;

  const all = read.items.length;
  const shown = expanded ? read.items : read.items.slice(0, VISIT_CLIPS_SHOWN);
  const more = all > shown.length;

  return (
    <View style={styles.block} testID="visit-show-vet">
      <SectionLabel label="To show the vet" header style={styles.sectionLabel} />
      <ThemedText variant="note" style={styles.window} testID="visit-show-vet-window">
        {visitClipWindowLine(read.window)}
      </ThemedText>
      {shown.map((item) => (
        <VisitClipRow key={item.id} item={item} onOpenLog={onOpenLog} />
      ))}
      {more ? (
        <DoorRow
          title={`All ${all}`}
          onPress={() => (onOpenAll ? onOpenAll() : setExpanded(true))}
          accessibilityLabel={`All ${all}`}
          testID="visit-show-vet-all"
        />
      ) : null}
    </View>
  );
}

/** What a tap on the row does, decided once for the row and its menu. */
type RowAction =
  | { kind: 'open_link'; url: string; hostName: string }
  | { kind: 'held_here' }
  | { kind: 'held_elsewhere' };

function actionOf(item: VisitClipItem): RowAction {
  if (item.source === 'link' && item.url) {
    return { kind: 'open_link', url: item.url, hostName: linkHostFor(item.url)?.name ?? 'the browser' };
  }
  return item.local_uri ? { kind: 'held_here' } : { kind: 'held_elsewhere' };
}

async function openLink(url: string): Promise<void> {
  try {
    // Opens exactly as saved: its own app when installed, else Safari (§5.2).
    await Linking.openURL(url);
  } catch (e) {
    console.warn('[visit-clips] open failed:', e instanceof Error ? e.name : 'unknown');
    Alert.alert('Couldn’t open that link.');
  }
}

export function VisitClipRow({ item, onOpenLog }: { item: VisitClipItem; onOpenLog: (eventId: string) => void }) {
  const action = actionOf(item);
  const name = clipDisplayName({
    source: item.source,
    label: item.label,
    note: item.notes,
    title: item.title,
    address: item.url,
    kind: item.kind,
  }).text;
  const line1 = visitClipLine1(item);
  const added = visitClipAddedLine(item);
  const mark = item.source === 'device' ? '▶' : linkHostFor(item.url ?? '')?.mark ?? '↗';
  const where =
    action.kind === 'open_link'
      ? `Opens in ${action.hostName}`
      : action.kind === 'held_elsewhere'
        ? heldElsewhereLine(item.device_kind)
        : 'Only on this iPhone';

  // The player is PR-14's: until it lands, a clip this phone holds opens its log, where
  // the card is. A clip held elsewhere never pretends to play (§2.3): its tap opens the log.
  const primary = (): void => {
    if (action.kind === 'open_link') void openLink(action.url);
    else onOpenLog(item.event_id);
  };

  const menu = (): void => {
    const first = action.kind === 'open_link' ? `Open in ${action.hostName}` : null;
    const options = [...(first ? [first] : []), 'Open the log', 'Cancel'];
    const run = (index: number): void => {
      const label = options[index];
      if (label === first) primary();
      else if (label === 'Open the log') onOpenLog(item.event_id);
    };
    if (Platform.OS === 'ios') {
      ActionSheetIOS.showActionSheetWithOptions({ title: name, options, cancelButtonIndex: options.length - 1 }, run);
      return;
    }
    Alert.alert(name, undefined, options.map((label, i) => ({
      text: label,
      style: label === 'Cancel' ? 'cancel' : 'default',
      onPress: () => run(i),
    })));
  };

  const spoken = [line1, name, where, added].filter(Boolean).join('. ');

  return (
    <View style={styles.row} testID={`visit-clip-${item.id}`}>
      <TouchableOpacity
        style={styles.main}
        onPress={primary}
        activeOpacity={0.7}
        accessibilityRole={action.kind === 'open_link' ? 'link' : 'button'}
        accessibilityLabel={spoken}
        accessibilityActions={[{ name: 'menu', label: 'More' }]}
        onAccessibilityAction={() => menu()}
        testID={`visit-clip-open-${item.id}`}
      >
        <ThemedText variant="caption" style={styles.line1} numberOfLines={2}>{line1}</ThemedText>
        <View style={styles.line2}>
          <View style={[styles.mark, item.source === 'device' && styles.markClip]}>
            <ThemedText variant="micro" style={[styles.markText, item.source === 'device' && styles.markTextClip]}>
              {mark}
            </ThemedText>
          </View>
          <ThemedText variant="body" style={styles.name} numberOfLines={2}>{name}</ThemedText>
        </View>
        {action.kind === 'held_elsewhere' ? (
          <ThemedText variant="note" style={styles.line3}>{where}</ThemedText>
        ) : null}
        {added ? <ThemedText variant="note" style={styles.line3}>{added}</ThemedText> : null}
      </TouchableOpacity>
      <TouchableOpacity
        style={styles.more}
        onPress={menu}
        accessibilityRole="button"
        accessibilityLabel={`More for ${name}`}
        testID={`visit-clip-more-${item.id}`}
      >
        <MoreHorizontal size={20} color={theme.colorTextSecondary} strokeWidth={2} />
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  block: {
    marginTop: theme.space3,
  },
  sectionLabel: {
    marginBottom: theme.space1,
  },
  window: {
    color: theme.colorTextTertiary,
    marginBottom: theme.space1,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: theme.hitTarget + theme.space2,
    borderBottomWidth: 1,
    borderBottomColor: theme.colorBorder,
  },
  main: {
    flex: 1,
    minWidth: 0,
    minHeight: theme.hitTarget,
    justifyContent: 'center',
    paddingVertical: theme.space1,
  },
  line1: {
    color: theme.colorTextSecondary,
  },
  line2: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space0_75,
  },
  mark: {
    width: theme.space2,
    height: theme.space2,
    borderRadius: theme.radiusXS,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colorEventMedicationLight,
  },
  markClip: {
    backgroundColor: theme.colorNeutralMid,
  },
  markText: {
    color: theme.colorEventMedicationInk,
  },
  markTextClip: {
    color: theme.colorTextOnDark,
  },
  name: {
    flex: 1,
    minWidth: 0,
    color: theme.colorTextPrimary,
  },
  line3: {
    color: theme.colorTextTertiary,
  },
  more: {
    width: theme.hitTarget,
    height: theme.hitTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
