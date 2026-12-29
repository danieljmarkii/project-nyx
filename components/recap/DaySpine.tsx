// The day spine (B-762 / CUL-23, DR-1 §2.4) — the Daily Recap's timeline-as-list.
//
// The screen's centrepiece: the day rendered as a vertical thread of category-tinted
// nodes, earliest-first, each node a doorway into its own event (`/event/[id]`). It
// is presentational only — every row it draws is a `DaySummaryRow` the pure builder
// already shaped (title/detail + the B-568 wet/dry format tag via the shared
// `describeDayEvent` mapper, the optional fact-only sub-line, the category that picks
// the node tint). It computes nothing and judges nothing.
//
// TWO GROUNDS (D2-4 / CUL-1066). The recap is always-night (R-1) and that stays its
// default; Home's Design v2 spine draws the same thread on the day ground, so the
// GROUND is a prop and the two tint maps come from `nodeTints.ts` — the day tints are
// the ones DR-2's lane already reads, so a meal is the same teal and a symptom the same
// rose whether it is a bead on the night spine, a dot on the lane or a node on Home.
// The row CHROME — the time column, the rail, the thread, the ground-ringed dot — is
// `SpineRowFrame`, exported so the day row Home and History share (`components/dayRow/`,
// History v2 HV-1) draws the same bead and thread and only its BODY differs (the compact
// line, the read, the photo glyph). One node language, two bodies; never two threads.
//
// The connecting thread is drawn per-row as two absolute line segments in the rail
// column (RN has no `::before`): a top segment (omitted on the first row) and a
// bottom segment (omitted on the last row), each meeting the node centre, with the
// ground-ringed dot painted on top. Adjacent rows' segments meet at the row boundary,
// so the thread reads continuous while the first dot has nothing above it and the last
// nothing below.
import { createContext, memo, useCallback, useContext, type ReactNode } from 'react';
import { Animated, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { router } from 'expo-router';
import { ChevronRight, Plus } from 'lucide-react-native';
import { colorRoles, theme } from '../../constants/theme';
import type { DaySummaryRow } from '../../lib/daySummary';
import type { EventTintCategory } from '../../lib/dayEvents';
import {
  NODE_TINT_DAY,
  NODE_TINT_NIGHT,
  NODE_DOT_SIZE,
  NODE_DOT_RING,
  nodeDotColors,
} from './nodeTints';
import { ThemedText } from '../ui/ThemedText';

export type SpineGround = 'night' | 'day';

// Geometry — the rail column that carries the dot + thread, and where the dot's
// centre sits from the row top (so the thread segments and the title line up). The dot
// SIZE + ring come from the shared node constants so the spine and DR-2's Home lane
// draw the same bead (nodeTints.ts). The two column widths are EXPORTED (History v2,
// HV-1): a row that indents under the time and the rail (a run's opened members, a
// History day card's date-only items) derives its inset from these, never re-types them.
//
// TIME_W is 60, not the mock's 56 (PM, 2026-09-25, CUL-1183). Measured with Geist 400 at
// the column's 11pt: every single time fits 56, but a run across noon's first line,
// "11:30 AM –", is 58.7pt, so at 56 it fell to three lines. 60 fits it with 1.3pt spare
// (and a found window's "06:00 AM–", 55.9pt, with 4.1), and it is the mock's own
// proportion at our size (56px at the mock's 10.5px is 58.7pt at 11). Home, History and
// the Daily Recap move together, because this constant is the one they all read.
export const TIME_W = 60;
export const RAIL_W = 18;
const DOT = NODE_DOT_SIZE;
const LINE_W = 2;
const DOT_TOP = 3; // marginTop lifting the dot to the title's first line
const DOT_CENTER_Y = DOT_TOP + DOT / 2;
/**
 * An opened run's member bead (CUL-1733): 9pt, the same 2pt ground ring round a 5pt fill,
 * centred where the 11pt bead centres, so it sits on the run's line a size below the run's
 * own bead. Derived from the full bead's centre, never retyped, so the two cannot drift.
 */
export const MEMBER_DOT = 9;
const MEMBER_DOT_TOP = DOT_CENTER_Y - MEMBER_DOT / 2;
const LINE_LEFT = (RAIL_W - LINE_W) / 2;
/** The row's gap between its three columns (`styles.row.gap`). */
const ROW_GAP = theme.space1;
/**
 * The space under every row but the last (`styles.rowGap`), and how far past its rail the
 * bottom segment runs (CUL-1718). The rail stretches to the row's CONTENT box, which ends
 * above this padding, so a segment ending at the rail's foot stops this far short of the
 * next row's bead. One constant for both, so the carry cannot drift from the gap it
 * crosses. History's date-only items read it as `SPINE_THREAD.rowGapPad`.
 */
const ROW_GAP_PAD = theme.space2;

/** The per-ground colours the frame and the default body read. The night set is the
 *  shipped one, verbatim; the day set is Home's light ground (D2-4), where small
 *  informational text takes the secondary / tertiary INKS (C-1: the bright category
 *  tints are glyph tints, never text on a light ground). */
const GROUND = {
  night: {
    tints: NODE_TINT_NIGHT,
    ring: theme.colorBrandNight,
    thread: theme.colorBorderOnNight,
    // Muted (7.6:1), not faint (3.8:1) — the time is small INFORMATIONAL text, so it
    // must clear AA on the night ground, unlike a decorative glyph (night AA pass).
    time: theme.colorTextOnNightMuted,
    title: theme.colorTextOnNight,
    detail: theme.colorTextOnNightMuted,
    chevron: theme.colorTextOnNightMuted,
    pressed: theme.colorBrandNightElevated,
  },
  day: {
    tints: NODE_TINT_DAY,
    ring: theme.colorSurface,
    thread: theme.colorBorder,
    time: theme.colorTextTertiary,
    title: theme.colorTextPrimary,
    detail: theme.colorTextSecondary,
    chevron: colorRoles.action.onLight,
    pressed: theme.colorSurfaceSubtle,
  },
} as const;

/**
 * Where the thread runs, as the frame draws it: its centre from a row's left edge, the
 * dot's centre from a row's top (where each segment meets the next), its width, and its
 * colour on the day ground. Exported for the one thing that must stand exactly on the
 * thread without being a row: the first paint's drawing line (History v2, HV-10 /
 * CUL-1167; `components/motion/ThreadDraw.tsx`), which lies over the rows' own segments
 * while they land and leaves once they have. Read from here, never re-derived, so the two
 * cannot drift apart by a point (C-34).
 */
export const SPINE_THREAD = {
  x: TIME_W + ROW_GAP + RAIL_W / 2,
  dotCenterY: DOT_CENTER_Y,
  lineW: LINE_W,
  /** The row's bottom padding, which a bottom segment runs through to the next row. */
  rowGapPad: ROW_GAP_PAD,
  dayColor: GROUND.day.thread,
} as const;

/**
 * How a day's rows are set. `card` is every surface's until Record (CUL-3327): 13 and 11 point
 * on a white card. `open` is Record's (docs/nyx-record-requirements.md §3, "15 and 13"): one
 * step up, with a wider time column to hold it, on the page's own ground with no card.
 * `stacked` is Record's at the accessibility text sizes (CUL-3328, §7): no column can hold a
 * time there, so the time goes over the words and no line is cut.
 *
 * A context, not a prop: the frame sits four components below the page, and nothing between
 * them has a use for it. The default is what every other surface already draws.
 */
export type SpineSetting = 'card' | 'open' | 'stacked';
export const SpineSettingContext = createContext<SpineSetting>('card');

/** The open setting's time column: "11:30 AM –", its widest unbroken line, is 69.4pt at 13. */
export const OPEN_TIME_W = 70;
/** Where the open setting's thread runs, and how it is drawn. The bead's height is the card's. */
export const OPEN_THREAD = {
  ...SPINE_THREAD,
  x: OPEN_TIME_W + ROW_GAP + RAIL_W / 2,
  /** In the stacked setting: the rail is the row's first column. */
  stackedX: RAIL_W / 2,
  dayColor: theme.colorBorderStrong,
} as const;

interface Props {
  rows: DaySummaryRow[];
  /** Overridable so the test drives navigation without a router mock. */
  onPressRow?: (id: string) => void;
  /** Night by default — the recap's own register (R-1). */
  ground?: SpineGround;
}

function DaySpineImpl({ rows, onPressRow, ground = 'night' }: Props) {
  return (
    <View style={styles.spine}>
      {rows.map((row, i) => (
        <SpineRow
          key={row.id}
          row={row}
          isFirst={i === 0}
          isLast={i === rows.length - 1}
          onPressRow={onPressRow}
          ground={ground}
        />
      ))}
    </View>
  );
}

export const DaySpine = memo(DaySpineImpl);

// ── The frame — the chrome every spine row shares ─────────────────────────────

/** A no-break space: glues a clock time to its meridiem, and a range's first time to
 *  its dash. */
const NBSP = '\u00A0';

/**
 * The time column's text, shaped so it WRAPS instead of cutting off (History v2, HV-1;
 * spec §3.6, AC 19: "a range breaks after its dash, each time unbreakable"). The column
 * is a fixed `TIME_W`, so a run's range always takes two lines and a time at a large text
 * size may too; where the break falls is the whole design:
 *   • inside a clock time, the space before its meridiem becomes a no-break space, so
 *     "12:41 PM" never splits into "12:41" / "PM";
 *   • a spaced range dash takes a no-break space BEFORE it and keeps the ordinary one
 *     after it, so "12:41 – 5:07 PM" reads "12:41 –" / "5:07 PM", never "12:41" / "– 5:07 PM".
 * A prefix word ("by", "after") keeps its own break on purpose: "by 07:02 AM" is 64pt of
 * Geist at the column's 11pt, wider than the column, so the break lands after "by"
 * rather than inside the time. A narrow no-break space the platform's formatter already
 * put before the meridiem (U+202F) is left as it is. The shaping only ever swaps a
 * space for a no-break space, so the text says exactly what it said before.
 */
export function timeColumnText(time: string): string {
  return time
    .replace(/(\d{1,2}[:.]\d{2}) (?=[AaPp]\.?[Mm]\.?)/g, `$1${NBSP}`)
    .replace(/ – /g, `${NBSP}– `);
}

export interface SpineRowFrameProps {
  ground: SpineGround;
  category: EventTintCategory;
  isFirst: boolean;
  isLast: boolean;
  /** The time column's text ("9:15 AM", "12:41 – 5:07 PM"). */
  time: string;
  /** A small tag under the time, for a time the owner did not witness ("FOUND",
   *  "ESTIMATED"; History v2 §3.6). Absent, the column is exactly what it was. */
  timeTag?: string | null;
  /** The row's body — the caller's, laid to the right of the rail. */
  children: ReactNode;
  /** The trailing control's slot (a chevron, or nothing). */
  trailing?: ReactNode;
  /** Pressed-state styling, passed through from the enclosing Pressable. */
  pressed?: boolean;
  /** An opened run's member (CUL-1733): the smaller bead on the run's line, and the time a
   *  step darker (the secondary ink), because it is the fact the owner opened the run to
   *  read. Absent, the frame is exactly what it was. */
  member?: boolean;
  /** A MIXED BOWL (Mixed meals, CUL-2053; spec §7.2): the meal disc carries a "+". Absent,
   *  the bead is exactly what it was. */
  mixed?: boolean;
  /** Drawn in the rail on the thread and UNDER the bead (CUL-1736: a folded run's back
   *  beads), handed the bead's own colours and frame so it never retypes them. Absent, the
   *  rail is exactly what it was. */
  underBead?: (bead: SpineBead) => ReactNode;
  /** The bead's scale while its row arrives in the day (CUL-3161: the node lands last).
   *  Absent, the bead is exactly what it was: a plain View. */
  beadScale?: Animated.Value;
  style?: StyleProp<ViewStyle>;
}

/** The full bead as the rail draws it: its colours, and its frame inside the rail column
 *  (left edge, top edge, diameter, ring width). */
export interface SpineBead {
  fill: string;
  ring: string;
  left: number;
  top: number;
  size: number;
  ringWidth: number;
}

/**
 * The time, the rail with its thread and dot, and a body slot. Layout only — no
 * press handling, no navigation, no copy — so a caller decides what the row IS (a
 * doorway, a disclosure, a fact) and this decides only what a spine row LOOKS like.
 */
export function SpineRowFrame({
  ground,
  category,
  isFirst,
  isLast,
  time,
  timeTag = null,
  children,
  trailing,
  pressed = false,
  member = false,
  mixed = false,
  underBead,
  beadScale,
  style,
}: SpineRowFrameProps) {
  const setting = useContext(SpineSettingContext);
  const open = setting !== 'card';
  const stacked = setting === 'stacked';
  // On the page's own ground the bead's ring is that ground, so it still cuts the thread.
  const g = open ? { ...GROUND[ground], ring: theme.colorNeutralLight, thread: OPEN_THREAD.dayColor } : GROUND[ground];
  const timeColor = member ? g.detail : g.time;
  // CUL-869 — fill and ring come from the shared rule rather than from this
  // component, so a look is the hollow bead on the spine that the lane already
  // draws (nodeTints.ts). `styles.dot` still supplies the geometry and every other
  // category's ground-coloured ring; this inverts exactly the two colours for a
  // look and touches no geometry, so nothing moves.
  const { fill, ring } = nodeDotColors(category, g.tints, g.ring);
  // A bead arriving scales on the native driver; every other bead stays a plain View.
  const bead = (dotStyle: StyleProp<ViewStyle>, testID?: string, child?: ReactNode) =>
    beadScale ? (
      <Animated.View style={[dotStyle, { transform: [{ scale: beadScale }] }]} testID={testID ?? 'spine-dot-arriving'}>
        {child}
      </Animated.View>
    ) : (
      <View style={dotStyle} testID={testID}>
        {child}
      </View>
    );
  return (
    <View
      style={[
        styles.row,
        isLast ? styles.rowLast : styles.rowGap,
        pressed && { backgroundColor: g.pressed, borderRadius: theme.radiusSmall },
        style,
      ]}
    >
      {/* No line cap (History v2, AC 19): the time wraps inside its fixed column instead
          of truncating, at the default size and at the largest. The row grows from its
          44pt floor (`minHeight`, never `height`) and the thread's segments stretch with
          it. The row's spoken label carries the plain string; this is the drawn one. */}
      {stacked ? null : timeTag ? (
        // The tag rides in the time's own fixed column, under it, held to the same rules:
        // no line cap, nothing that clips, free to grow downward (AC 19).
        <View style={[styles.timeColumn, open && styles.openColumn]}>
          <ThemedText style={[styles.timeInColumn, open && styles.openTime, { color: timeColor }]}>{timeColumnText(time)}</ThemedText>
          <ThemedText style={[styles.timeTag, open && styles.openTimeTag, { color: g.detail }]}>{timeTag}</ThemedText>
        </View>
      ) : (
        <ThemedText style={[styles.time, open && styles.openColumn, open && styles.openTime, { color: timeColor }]}>{timeColumnText(time)}</ThemedText>
      )}

      <View style={styles.rail} testID="spine-rail">
        {!isFirst && <View testID="spine-thread-top" style={[styles.line, styles.lineTop, { backgroundColor: g.thread }]} />}
        {!isLast && <View testID="spine-thread-bottom" style={[styles.line, styles.lineBottom, { backgroundColor: g.thread }]} />}
        {underBead?.({ fill, ring, left: (RAIL_W - DOT) / 2, top: DOT_TOP, size: DOT, ringWidth: NODE_DOT_RING })}
        {member
          ? bead([styles.dot, styles.dotMember, { backgroundColor: fill, borderColor: ring }], 'spine-dot-member')
          : mixed
            ? // The "+" in the ring's colour, cut out of the meal's fill: the glyph, never a
              // second bead or a new colour, so a mix reads as a meal first.
              bead(
                [styles.dot, styles.dotMixed, { backgroundColor: fill, borderColor: ring }],
                'spine-dot-mixed',
                <Plus size={DOT - 2 * NODE_DOT_RING} color={ring} strokeWidth={3.5} />,
              )
            : bead([styles.dot, { backgroundColor: fill, borderColor: ring }])}
      </View>

      <View style={styles.body}>
        {stacked ? (
          <ThemedText style={[styles.stackedTime, { color: timeColor }]}>
            {time}
            {timeTag ? <ThemedText style={[styles.stackedTag, { color: g.detail }]}>{` ${timeTag}`}</ThemedText> : null}
          </ThemedText>
        ) : null}
        {children}
      </View>

      {trailing}
    </View>
  );
}

// ── The recap's own row — a doorway into the event ────────────────────────────

function SpineRow({
  row,
  isFirst,
  isLast,
  onPressRow,
  ground,
}: {
  row: DaySummaryRow;
  isFirst: boolean;
  isLast: boolean;
  onPressRow?: (id: string) => void;
  ground: SpineGround;
}) {
  const g = GROUND[ground];
  const open = useCallback(() => {
    if (onPressRow) onPressRow(row.id);
    else router.push({ pathname: '/event/[id]', params: { id: row.id } });
  }, [onPressRow, row.id]);

  // Screen-reader order matches the visual order (title · detail · format-tag …
  // sub-line … time), so the row reads the way it looks. The tag is lowercased so it
  // is spoken as a word ("dry") rather than spelled out.
  const a11yLabel =
    `${row.title}` +
    `${row.detail ? `, ${row.detail}` : ''}` +
    `${row.formatTag ? `, ${row.formatTag.toLowerCase()}` : ''}` +
    `${row.subline ? `, ${row.subline}` : ''}` +
    `, ${row.time}. Opens details`;

  return (
    <Pressable onPress={open} accessibilityRole="button" accessibilityLabel={a11yLabel}>
      {({ pressed }) => (
        <SpineRowFrame
          ground={ground}
          category={row.category}
          isFirst={isFirst}
          isLast={isLast}
          time={row.time}
          pressed={pressed}
          trailing={<ChevronRight size={15} color={g.chevron} strokeWidth={2} />}
        >
          <View style={styles.titleLine}>
            <ThemedText style={[styles.title, { color: g.title }]} numberOfLines={1}>
              {row.title}
              {/* geist-ok: nested span — differs from its parent only in colour, so it must stay a
                  raw <Text> and inherit the parent's resolved Geist face. A ThemedText here injects its
                  own family and breaks RN's native text cascade, shipping a face change mid-sentence
                  (CUL-607). */}
              {row.detail ? <Text style={{ color: g.detail }}> · {row.detail}</Text> : null}
            </ThemedText>
            {/* B-568 — the wet/dry variant, a sibling of the truncating title (never
                appended to it) so it survives a long prescription product name. Matches
                the drill-in (DayEventsSheet) / History (EventRow (retired, HV-14)) register: one mapper,
                all surfaces name a food identically. */}
            {row.formatTag ? (
              <ThemedText style={[styles.formatTag, { color: g.detail }]} numberOfLines={1}>
                {row.formatTag}
              </ThemedText>
            ) : null}
          </View>
          {row.subline ? (
            <ThemedText style={[styles.sub, { color: g.detail }]}>{row.subline}</ThemedText>
          ) : null}
        </SpineRowFrame>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  spine: {},
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: ROW_GAP,
    // The whole row is the tap target. `minHeight` bounds the border-box (padding
    // sits INSIDE it in Yoga), so a plain single-line row would otherwise fall to
    // ~40pt regardless of the gap below — under the 44pt floor, and worst on the LAST
    // row (the most recent event, the likeliest tap). 44 clears it unconditionally on
    // every row without a hitSlop that would overlap the adjacent row's target.
    minHeight: 44,
  },
  rowGap: { paddingBottom: ROW_GAP_PAD },
  rowLast: { paddingBottom: theme.spaceMicro },

  time: {
    width: TIME_W,
    paddingTop: theme.spaceMicro,
    textAlign: 'right',
    fontSize: theme.textXS,
    fontVariant: ['tabular-nums'],
  },
  // With a tag: the column is a View of the same width, and the time inside it keeps
  // the time's own type.
  timeColumn: { width: TIME_W, paddingTop: theme.spaceMicro, alignItems: 'flex-end' },
  timeInColumn: {
    textAlign: 'right',
    fontSize: theme.textXS,
    fontVariant: ['tabular-nums'],
  },
  timeTag: {
    marginTop: theme.spaceMicro,
    textAlign: 'right',
    fontSize: theme.textMicro,
    fontWeight: theme.weightMedium,
    letterSpacing: theme.trackingWide,
    textTransform: 'uppercase',
  },

  stackedTime: { fontSize: theme.textSM, fontVariant: ['tabular-nums'] },
  stackedTag: { fontSize: theme.textXS, fontWeight: theme.weightMedium },
  openColumn: { width: OPEN_TIME_W },
  openTime: { fontSize: theme.textSM },
  openTimeTag: { fontSize: theme.textXS },

  // Stretched (CUL-1718): under the row's `alignItems: 'flex-start'` the column was only as
  // tall as the dot, so its segments were confined to 14pt and the dot covered them.
  rail: { width: RAIL_W, alignItems: 'center', alignSelf: 'stretch' },
  line: {
    position: 'absolute',
    left: LINE_LEFT,
    width: LINE_W,
  },
  lineTop: { top: 0, height: DOT_CENTER_Y },
  // Through the row's bottom padding to the next row's top, where its `lineTop` begins.
  lineBottom: { top: DOT_CENTER_Y, bottom: -ROW_GAP_PAD },
  dotMixed: { alignItems: 'center', justifyContent: 'center' },
  dot: {
    marginTop: DOT_TOP,
    width: DOT,
    height: DOT,
    borderRadius: DOT / 2,
    borderWidth: NODE_DOT_RING,
    // The ground-coloured ring makes the node read as a bead cutting the thread.
    zIndex: 1,
  },
  dotMember: {
    marginTop: MEMBER_DOT_TOP,
    width: MEMBER_DOT,
    height: MEMBER_DOT,
    borderRadius: MEMBER_DOT / 2,
  },

  body: { flex: 1, minWidth: 0 },
  // Line 1 — the title (truncating) and the format tag (holding its width) as one
  // row, so the NAME absorbs the clip and the disambiguating tag always survives.
  titleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space1,
  },
  title: {
    fontSize: theme.textSM,
    // flexShrink:1 (RN's default is 0) so the title yields to the format tag beside it.
    flexShrink: 1,
  },
  // B-568 — the wet/dry variant tag. Same tracked-uppercase register as the drill-in
  // (DayEventsSheet) / History (EventRow (retired, HV-14)), so a food is named identically across the
  // three timeline surfaces. Muted (7.6:1), NOT faint — it is small INFORMATIONAL text
  // (it tells two identical-looking rows apart), so it must clear night AA like the
  // time and sub-line. flexShrink:0 holds its width so the title is what truncates.
  formatTag: {
    fontSize: theme.textXS,
    letterSpacing: theme.trackingWide,
    fontWeight: theme.weightMedium,
    flexShrink: 0,
  },
  sub: {
    fontSize: theme.textXS,
    // Muted (7.6:1) — "Trial diet" is informational small text, so it clears AA.
    marginTop: theme.spaceMicro,
  },
});
