import { Fragment } from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { FileText, Image as ImageIcon } from 'lucide-react-native';
import { colorRoles, shadows, theme } from '../../constants/theme';
import { ThemedText } from '../ui/ThemedText';
import type { EntryFile } from '../../lib/vetDocumentDetail';

export interface EntryFileRow {
  file: EntryFile;
  /** The second line: the file's own filename, or a photo's day ("Taken Dec 4"). */
  detail: string;
  /** Its bytes are here or a signed URL is: a tap can open it. */
  reachable: boolean;
  /** A signed URL is still in flight: claim nothing yet. */
  pending: boolean;
}

interface Props {
  rows: EntryFileRow[];
  /** The first page of the file on screen. */
  onScreen: number;
  /** The row's own page index: the screen puts that file on screen and opens it. */
  onOpen: (index: number) => void;
}

// "Files in this entry" (CUL-3075, mock round 4 R4a / R4b, PM ruling B). An entry can hold a
// photo and a PDF, or two PDFs, and before this list the document screen showed only the first:
// a summary could tell the owner to check PDF 2 and nothing on screen reached it.
//
// The screen renders this only when the entry holds more than one file, so a one-file entry is
// unchanged. Every row is one 56pt touchable whose press hands back the file's own page index
// (never "the next file"), so the hero, the viewer and Send follow the row the owner chose.
// The file on screen is marked once, by the bar, and VoiceOver hears it as selected.
//
// No cap and no "show more": a long entry scrolls with the screen, and Send stays pinned below
// it. An unreachable row says so in the hero's own words instead of offering an Open that
// would land on a blank viewer (§8 AC 12); it still puts its file on screen, where Send can
// fetch it once there is a signal.
export function EntryFilesList({ rows, onScreen, onOpen }: Props) {
  return (
    <View style={styles.card}>
      <ThemedText style={styles.heading} accessibilityRole="header">
        {`${rows.length} files in this entry`}
      </ThemedText>
      {rows.map(({ file, detail, reachable, pending }, i) => {
        const on = file.start === onScreen;
        const unreachable = !reachable && !pending;
        const line = unreachable
          ? file.isPdf ? 'Needs a connection to open this PDF' : 'Needs a connection to show this page'
          : detail;
        return (
          <Fragment key={file.id}>
            {i > 0 && <View style={styles.divider} />}
            <TouchableOpacity
              style={styles.row}
              onPress={() => onOpen(file.start)}
              activeOpacity={0.7}
              accessibilityRole="button"
              accessibilityLabel={`${file.label}, ${line}`}
              accessibilityState={{ selected: on }}
              accessibilityHint={reachable ? 'Opens this file' : undefined}
            >
              {on && <View style={styles.bar} />}
              <View style={styles.tile}>
                {file.isPdf ? (
                  <FileText size={18} color={theme.colorTextTertiary} strokeWidth={1.5} />
                ) : (
                  <ImageIcon size={18} color={theme.colorTextTertiary} strokeWidth={1.5} />
                )}
              </View>
              <View style={styles.main}>
                <ThemedText style={styles.label} numberOfLines={1}>{file.label}</ThemedText>
                {/* Middle-truncated so two clinic exports that share a stem keep the part
                    that tells them apart, and the extension. */}
                <ThemedText style={styles.detail} numberOfLines={1} ellipsizeMode="middle">
                  {line}
                </ThemedText>
              </View>
              {reachable && (
                <View style={styles.pill} pointerEvents="none">
                  <ThemedText style={styles.pillText}>Open</ThemedText>
                </View>
              )}
            </TouchableOpacity>
          </Fragment>
        );
      })}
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
    ...shadows.sm,
  },
  heading: {
    fontSize: theme.textXS,
    fontWeight: theme.weightSemibold,
    letterSpacing: theme.trackingWide,
    textTransform: 'uppercase',
    color: theme.colorTextTertiary,
    paddingHorizontal: theme.space1_5,
    paddingTop: theme.space1_5,
    paddingBottom: theme.space0_5,
  },
  divider: {
    height: 1,
    backgroundColor: theme.colorBorder,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space1_5,
    // The whole strip is the target, flush with its neighbours, so no hitSlop (C-5).
    minHeight: 56,
    paddingVertical: theme.space1,
    paddingHorizontal: theme.space1_5,
  },
  // The one mark of the file on screen (Team call, CUL-3075: no "on screen" text).
  bar: {
    position: 'absolute',
    left: 0,
    top: theme.space1,
    bottom: theme.space1,
    width: 3,
    borderTopRightRadius: theme.radiusXS,
    borderBottomRightRadius: theme.radiusXS,
    backgroundColor: colorRoles.selected.edge,
  },
  tile: {
    width: 30,
    height: 38,
    borderRadius: theme.radiusXS,
    borderWidth: 1,
    borderColor: theme.colorBorderStrong,
    backgroundColor: theme.colorSurface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  main: {
    flex: 1,
    minWidth: 0,
  },
  label: {
    fontSize: theme.textMD,
    fontWeight: theme.weightSemibold,
    color: theme.colorTextPrimary,
  },
  detail: {
    fontSize: theme.textSM,
    lineHeight: theme.lineHeightSM,
    color: theme.colorTextTertiary,
  },
  pill: {
    backgroundColor: colorRoles.positive.wash,
    borderRadius: theme.radiusFull,
    paddingHorizontal: theme.space1_5,
    paddingVertical: theme.space0_75,
  },
  // The hero's Open pill, drawn the same (mock R4a `.fopen`): the ink on its own wash.
  pillText: {
    fontSize: theme.textSM,
    fontWeight: theme.weightSemibold,
    color: colorRoles.positive.textOnLight,
  },
});
