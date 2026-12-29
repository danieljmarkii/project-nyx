// Record's view icons (CUL-3327; docs/nyx-record-requirements.md §2.1): one row that scrolls
// sideways, each a small drawing of its own weeks over its word. One radio group.
//
// At the accessibility text sizes a word no longer fits under a drawing, so the row becomes one
// button naming the view, and its sheet lists the same views in the same order.
import { useEffect, useMemo, useRef } from 'react';
import { Pressable, ScrollView, StyleSheet, View, useWindowDimensions, type ScrollViewInstance } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { colorRoles, shadows, theme } from '../../constants/theme';
import type { RecordPageData } from '../../lib/recordPageReads';
import { MINI_H, MINI_W, miniDrawingOf, shelfWidthsOf, type MiniDrawing, type MiniInk } from '../../lib/recordMini';
import type { RecordView } from '../../lib/recordViews';
import { dayOfInstant } from '../../lib/historyDays';
import { reducedMotionNow } from '../../store/reducedMotionStore';
import { STACK_FONT_SCALE } from '../ui/IdentityRow';
import { ScopeMenu } from '../ui/ScopeMenu';
import { ThemedText } from '../ui/ThemedText';

const INK: Readonly<Record<MiniInk, string>> = {
  symptom: theme.colorEventSymptom,
  meal: colorRoles.positive.glyphOnLight,
  treat: theme.colorAccentSoft,
  look: theme.colorTextSecondary,
  dose: theme.colorEventMedication,
  weight: theme.colorTextPrimary,
};

const LABEL = 'What the chart and entries show';

interface Props {
  data: RecordPageData;
  view: RecordView;
  width: number;
  onPick: (key: string) => void;
}

export function ViewShelf({ data, view, width, onPick }: Props) {
  const { fontScale } = useWindowDimensions();
  const { facts, weeks, views, weighIns } = data;
  const drawings = useMemo(() => {
    const weights = weighIns.flatMap((w) => {
      const day = dayOfInstant(w.occurredAt);
      const week = day === null ? -1 : weeks.findIndex((x) => day >= x.range.fromDay && day <= x.range.toDay);
      return week === -1 ? [] : [{ week, value: w.weightKg }];
    });
    return views.map((v) => miniDrawingOf({ facts, weeks, view: v, views, weights }));
  }, [facts, weeks, views, weighIns]);

  const inner = width - theme.space1;
  const widths = useMemo(() => shelfWidthsOf(views.map((v) => v.label), inner, fontScale), [views, inner, fontScale]);
  const scroller = useRef<ScrollViewInstance>(null);
  const chosen = views.findIndex((v) => v.key === view.key);
  // The chosen icon is brought into the row whole, a link's as much as a tap's.
  useEffect(() => {
    const left = widths.slice(0, Math.max(0, chosen)).reduce((a, b) => a + b, 0);
    scroller.current?.scrollTo({ x: Math.max(0, left - (inner - (widths[chosen] ?? 0)) / 2), animated: !reducedMotionNow() });
  }, [chosen, widths, inner]);

  if (fontScale >= STACK_FONT_SCALE) {
    return (
      <View style={styles.menu} testID="record-shelf-menu">
        <ScopeMenu
          options={views.map((v) => ({ key: v.key === 'all' ? null : v.key, label: v.label }))}
          value={view.key === 'all' ? null : view.key}
          onChange={(key) => onPick(key ?? 'all')}
          sheetLabel={LABEL}
          accessibilityPrefix="Showing"
          pillWraps
        />
      </View>
    );
  }
  return (
    <ScrollView
      ref={scroller}
      horizontal
      style={styles.shelf}
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.row}
      accessibilityRole="radiogroup"
      accessibilityLabel={LABEL}
      testID="record-shelf"
    >
      {views.map((v, i) => {
        const on = v.key === view.key;
        return (
          <Pressable
            key={v.key}
            onPress={() => onPick(v.key)}
            accessibilityRole="radio"
            accessibilityState={{ checked: on }}
            accessibilityLabel={v.label}
            style={[styles.icon, { width: widths[i] }, on && styles.iconOn]}
            testID={`record-view-${v.key}`}
          >
            <Mini drawing={drawings[i]} on={on} />
            <ThemedText style={[styles.label, on && styles.labelOn]} numberOfLines={1}>
              {v.label}
            </ThemedText>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

function Mini({ drawing, on }: { drawing: MiniDrawing; on: boolean }) {
  return (
    <Svg width={MINI_W} height={MINI_H} style={on ? null : styles.miniOff}>
      {drawing.marks.map((m) => <Path key={m.ink} d={m.d} fill={INK[m.ink]} />)}
      {drawing.ring ? (
        <Circle cx={MINI_W / 2} cy={MINI_H / 2} r={7} fill="none" stroke={colorRoles.action.onLight} strokeWidth={1.5} strokeDasharray="3 3" testID="record-view-weight-ring" />
      ) : null}
    </Svg>
  );
}

const styles = StyleSheet.create({
  // A sideways scroll fills the page's height unless told not to.
  shelf: { flexGrow: 0, flexShrink: 0 },
  row: { paddingLeft: theme.space1, paddingRight: theme.space1, paddingVertical: theme.space0_5 },
  icon: {
    height: 58,
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: theme.space0_5,
    paddingBottom: theme.space0_75,
    borderRadius: theme.radiusSmall,
  },
  iconOn: { ...shadows.card, backgroundColor: theme.colorSurface },
  miniOff: { opacity: 0.55 },
  label: { fontSize: theme.textXS, lineHeight: theme.lineHeightXS, color: theme.colorTextTertiary },
  labelOn: { fontWeight: theme.weightSemibold, color: theme.colorTextPrimary },
  menu: { paddingHorizontal: theme.space2, paddingBottom: theme.space1 },
});
