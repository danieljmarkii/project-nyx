// Around it: what else was logged within four hours of this entry, the same day (CUL-3332;
// docs/nyx-record-requirements.md §3). It states times and never a cause, so nothing here joins
// two entries in a sentence; `lib/recordNeighbours.ts` writes every row's words.
//
// Absent when nothing else was that close. A read that failed says so: a missing list would
// otherwise read as nothing logged (C-12).
//
// Mounted only with `record` on; the screen holds the gate, and off it nothing here is read.

import { useCallback, useState } from 'react';
import { StyleSheet, TouchableOpacity, View, useWindowDimensions } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { colorRoles, theme } from '../../constants/theme';
import type { EventTintCategory } from '../../lib/dayEvents';
import { AROUND_HOURS, readAroundIt, type AroundIt as Around } from '../../lib/recordNeighbours';
import { NODE_DOT_RING, NODE_DOT_SIZE, NODE_TINT_DAY, nodeDotColors } from '../recap/nodeTints';
import { STACK_FONT_SCALE } from '../ui/IdentityRow';
import { SectionLabel } from '../ui/SectionLabel';
import { ThemedText } from '../ui/ThemedText';

interface Props {
  eventId: string;
  petId: string;
  eventType: string;
  occurredAt: string;
  /** Moves when a rating or a dose's state was saved on this screen, so the list never keeps
   *  the old words beside the new ones. */
  revision: number;
  /** The record's pet, for a look's own words. */
  species?: string;
  sex?: 'male' | 'female' | 'unknown';
}

type Answer = { state: 'reading' } | { state: 'failed' } | { state: 'read'; around: Around | null };

export function AroundIt({ eventId, petId, eventType, occurredAt, revision, species, sex }: Props) {
  const [answer, setAnswer] = useState<Answer>({ state: 'reading' });
  const [attempt, setAttempt] = useState(0);

  useFocusEffect(
    useCallback(() => {
      let stale = false;
      readAroundIt({ id: eventId, petId, eventType, occurredAt }, { species, sex })
        .then((around) => {
          if (!stale) setAnswer({ state: 'read', around });
        })
        .catch((e) => {
          console.warn('[around-it] read failed:', e);
          if (!stale) setAnswer({ state: 'failed' });
        });
      return () => {
        stale = true;
      };
      // `revision` is a save on this screen; `attempt` is the owner's Try again.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [eventId, petId, eventType, occurredAt, species, sex, revision, attempt]),
  );

  if (answer.state === 'reading' || (answer.state === 'read' && answer.around === null)) return null;

  return (
    <View style={styles.section} testID="around-it">
      <SectionLabel label="AROUND IT" header />
      {answer.state === 'failed' ? (
        <>
          <ThemedText style={styles.caption}>Couldn’t load what was logged around this.</ThemedText>
          <TouchableOpacity
            onPress={() => setAttempt((n) => n + 1)}
            activeOpacity={0.7}
            accessibilityRole="button"
            style={styles.retry}
            testID="around-it-retry"
          >
            <ThemedText style={styles.retryText}>Try again</ThemedText>
          </TouchableOpacity>
        </>
      ) : (
        <List around={answer.around!} />
      )}
    </View>
  );
}

function List({ around }: { around: Around }) {
  const { before, self, after } = around;
  return (
    <>
      <ThemedText style={styles.caption}>
        {[
          `Logged up to ${AROUND_HOURS} hours before or after, the same day.`,
          around.leftOut.eveningBefore ? 'The evening before isn’t shown.' : null,
          around.leftOut.afterMidnight ? 'Anything after midnight isn’t shown.' : null,
        ]
          .filter(Boolean)
          .join(' ')}
      </ThemedText>
      <View style={styles.list}>
        {before.map((r, i) => (
          <Row key={r.id} {...r} first={i === 0} last={false} />
        ))}
        <Row {...self} detail={null} self first={before.length === 0} last={after.length === 0} />
        {after.map((r, i) => (
          <Row key={r.id} {...r} first={false} last={i === after.length - 1} />
        ))}
      </View>
      {around.orderMayDiffer ? (
        <ThemedText style={styles.caption}>
          A found or estimated time isn’t exact, so the order may differ.
        </ThemedText>
      ) : null}
    </>
  );
}

function Row({
  category,
  title,
  detail,
  when,
  first,
  last,
  self = false,
}: {
  category: EventTintCategory;
  title: string;
  detail: string | null;
  when: string | null;
  first: boolean;
  last: boolean;
  self?: boolean;
}) {
  // At the largest text a time beside the words would leave them no room, so it goes under.
  const stacked = useWindowDimensions().fontScale >= STACK_FONT_SCALE;
  const time = when ? <ThemedText style={[styles.when, stacked && styles.whenUnder]}>{when}</ThemedText> : null;
  const dot = nodeDotColors(category, NODE_TINT_DAY, theme.colorNeutralLight);
  return (
    // One sentence to a screen reader; the row is a fact, not a door.
    <View
      style={styles.row}
      accessible
      accessibilityLabel={[title, detail?.replace(/\s·\s/g, ', '), when].filter(Boolean).join(', ')}
      testID={self ? 'around-it-self' : 'around-it-row'}
    >
      <View style={styles.rail}>
        <View style={[styles.thread, styles.threadTop, first && styles.threadNone]} />
        <View style={[styles.dot, { backgroundColor: dot.fill, borderColor: dot.ring }]} />
        <View style={[styles.thread, styles.threadBottom, last && styles.threadNone]} />
      </View>
      <View style={styles.words}>
        <ThemedText style={[styles.title, self && styles.titleSelf]}>{title}</ThemedText>
        {detail ? <ThemedText style={styles.detail}>{detail}</ThemedText> : null}
        {stacked ? time : null}
      </View>
      {stacked ? null : time}
    </View>
  );
}

const styles = StyleSheet.create({
  section: {
    marginTop: theme.space3,
  },
  caption: {
    fontSize: theme.textSM,
    lineHeight: theme.lineHeightSMLoose,
    color: theme.colorTextSecondary,
    marginTop: theme.space0_5,
  },
  list: {
    marginTop: theme.space1,
  },
  row: {
    flexDirection: 'row',
    gap: theme.space1,
  },
  rail: {
    width: NODE_DOT_SIZE,
    alignItems: 'center',
  },
  thread: {
    width: NODE_DOT_RING,
    backgroundColor: theme.colorBorderStrong,
  },
  // Down to the first line's middle, where the bead sits.
  threadTop: {
    height: theme.space1_5,
  },
  threadBottom: {
    flex: 1,
  },
  threadNone: {
    backgroundColor: 'transparent',
  },
  dot: {
    width: NODE_DOT_SIZE,
    height: NODE_DOT_SIZE,
    borderRadius: theme.radiusFull,
    borderWidth: NODE_DOT_RING,
  },
  words: {
    flex: 1,
    paddingVertical: theme.space0_75,
  },
  title: {
    fontSize: theme.textMD,
    lineHeight: theme.lineHeightBody,
    fontWeight: theme.weightMedium,
    color: theme.colorTextPrimary,
  },
  titleSelf: {
    fontWeight: theme.weightSemibold,
  },
  detail: {
    fontSize: theme.textMD,
    lineHeight: theme.lineHeightBody,
    color: theme.colorTextSecondary,
  },
  // Capped, so a long found window wraps rather than squeezing the words on a narrow phone.
  when: {
    maxWidth: '40%',
    paddingVertical: theme.space0_75,
    fontSize: theme.textSM,
    lineHeight: theme.lineHeightBody,
    color: theme.colorTextSecondary,
    textAlign: 'right',
  },
  whenUnder: {
    maxWidth: '100%',
    paddingVertical: 0,
    textAlign: 'left',
  },
  retry: {
    alignSelf: 'flex-start',
    minHeight: theme.hitTarget,
    minWidth: theme.hitTarget,
    justifyContent: 'center',
  },
  retryText: {
    fontSize: theme.textMD,
    fontWeight: theme.weightMedium,
    color: colorRoles.action.onLight,
  },
});
