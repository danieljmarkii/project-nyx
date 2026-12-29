// Earlier and Later on an entry's own screen (CUL-3332; docs/nyx-record-requirements.md §3):
// the entry before and the entry after, along the view this one was opened from, and where it
// sits ("4 of 70"). `lib/recordNeighbours.ts` decides both.
//
// A step REPLACES the screen, so Back still goes to the list the owner came from and nothing of
// this entry (its photo, its read) is ever on screen under the next one.
//
// Mounted only with `record` on; the screen holds the gate, and off it nothing here is read.

import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, TouchableOpacity, View, useWindowDimensions } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { ChevronLeft, ChevronRight } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colorRoles, theme } from '../../constants/theme';
import type { WalkEntry } from '../../lib/historyQueries';
import { recordDay } from '../../lib/recordDates';
import { readEntryWalk, type EntryWalk } from '../../lib/recordNeighbours';
import { toLocalDayKey } from '../../lib/utils';
import { STACK_FONT_SCALE } from '../ui/IdentityRow';
import { ThemedText } from '../ui/ThemedText';

/** A bar pinned over the record grows with the text only this far, like the header's Edit. */
const BAR_MAX_SCALE = 1.5;
const CHEVRON = theme.space2;

/** The shortest window the bar is pinned in: every phone without a home button. */
const PIN_MIN_WINDOW = 800;

/**
 * Whether the bar is pinned at the foot, as the mock draws it, or is the record's last row. On a
 * short phone, or once the text is enlarged at all, a pinned bar covers part of "Call your vet
 * today. If they're closed, call an emergency clinic." under a photo (measured at 320 x 568, and
 * at 375 x 812 from the second size up), and a warning is never what gives way.
 */
export function pagerPins(windowHeight: number, fontScale: number): boolean {
  return windowHeight >= PIN_MIN_WINDOW && fontScale <= 1;
}

interface Props {
  eventId: string;
  petId: string;
  eventType: string;
  /** Read again when the owner moves the entry in time. */
  occurredAt: string;
  /** The Record view it was opened from (`RecordView.key`), or null. */
  view: string | null;
  /** The bar's height as laid out, 0 when it is not drawn: the record's scroll frame ends this
   *  far above the window's foot. */
  onHeight?: (height: number) => void;
}

export function EntryPager({ eventId, petId, eventType, occurredAt, view, onHeight }: Props) {
  // undefined: not answered yet, so the bar keeps its place and the record does not jump.
  const [walk, setWalk] = useState<EntryWalk | null | undefined>(undefined);
  const today = toLocalDayKey(new Date());

  useFocusEffect(
    useCallback(() => {
      let stale = false;
      readEntryWalk({ id: eventId, petId, eventType }, view, toLocalDayKey(new Date()))
        .then((next) => {
          if (!stale) setWalk(next);
        })
        .catch((e) => {
          // Without its neighbours the bar has nothing true to offer. Back still works.
          console.warn('[entry-pager] neighbours read failed:', e);
          if (!stale) setWalk(null);
        });
      return () => {
        stale = true;
      };
      // `occurredAt` is not read here: a new time is a new place in the walk.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [eventId, petId, eventType, view, occurredAt]),
  );

  const insets = useSafeAreaInsets();
  const stacked = useWindowDimensions().fontScale >= STACK_FONT_SCALE;
  // Nowhere to step and no number to give: a lone look, or an entry no walk holds.
  const absent = walk === null || (walk !== undefined && !walk.earlier && !walk.later && !walk.position);
  useEffect(() => {
    if (absent) onHeight?.(0);
  }, [absent, onHeight]);
  if (absent) return null;

  const step = (to: WalkEntry) =>
    router.replace({
      pathname: '/event/[id]',
      params: walk?.view ? { id: to.id, view: walk.view } : { id: to.id },
    });

  const position = walk?.position ? (
    <ThemedText style={styles.position} maxFontSizeMultiplier={BAR_MAX_SCALE}>
      {`${walk.position.at} of ${walk.position.of}`}
    </ThemedText>
  ) : null;

  return (
    <View
      style={[styles.bar, { paddingBottom: insets.bottom }]}
      onLayout={(e) => onHeight?.(e.nativeEvent.layout.height)}
      testID="entry-pager"
    >
      {/* At the largest text the number takes its own line, so the two dates keep theirs. */}
      {stacked ? position : null}
      <View style={styles.steps}>
        <View style={styles.side}>
          {walk?.earlier ? (
            <Step word="Earlier" date={recordDay(walk.earlier.day, today)} onPress={() => step(walk.earlier!)} />
          ) : null}
        </View>
        {stacked ? null : position}
        <View style={[styles.side, styles.sideLater]}>
          {walk?.later ? (
            <Step word="Later" date={recordDay(walk.later.day, today)} onPress={() => step(walk.later!)} />
          ) : null}
        </View>
      </View>
    </View>
  );
}

function Step({ word, date, onPress }: { word: 'Earlier' | 'Later'; date: string | null; onPress: () => void }) {
  const later = word === 'Later';
  const Chevron = later ? ChevronRight : ChevronLeft;
  const mark = <Chevron size={CHEVRON} color={colorRoles.action.onLight} strokeWidth={2} />;
  return (
    <TouchableOpacity
      onPress={onPress}
      activeOpacity={0.7}
      accessibilityRole="button"
      style={styles.step}
      testID={later ? 'entry-later' : 'entry-earlier'}
    >
      {later ? null : mark}
      <View style={styles.words}>
        <ThemedText style={[styles.word, later && styles.wordLater]} maxFontSizeMultiplier={BAR_MAX_SCALE}>
          {word}
        </ThemedText>
        {date ? (
          <ThemedText style={[styles.date, later && styles.wordLater]} maxFontSizeMultiplier={BAR_MAX_SCALE}>
            {date}
          </ThemedText>
        ) : null}
      </View>
      {later ? mark : null}
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  bar: {
    alignItems: 'center',
    paddingHorizontal: theme.space2,
    paddingTop: theme.space0_5,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: theme.colorBorder,
    backgroundColor: theme.colorSurface,
  },
  // Its own floor, so the bar is as tall while it reads as once it has.
  steps: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space1,
    alignSelf: 'stretch',
    minHeight: theme.hitTarget,
  },
  // Equal sides, so the count stays centred when one end has no step.
  side: {
    flex: 1,
    alignItems: 'flex-start',
  },
  sideLater: {
    alignItems: 'flex-end',
  },
  step: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space0_5,
    minHeight: theme.hitTarget,
    minWidth: theme.hitTarget,
  },
  words: {
    flexShrink: 1,
  },
  word: {
    fontSize: theme.textSM,
    lineHeight: theme.lineHeightSM,
    color: theme.colorTextTertiary,
  },
  wordLater: {
    textAlign: 'right',
  },
  date: {
    fontSize: theme.textMD,
    lineHeight: theme.lineHeightBody,
    fontWeight: theme.weightMedium,
    color: colorRoles.action.onLight,
  },
  position: {
    fontSize: theme.textSM,
    lineHeight: theme.lineHeightSM,
    color: theme.colorTextTertiary,
  },
});
