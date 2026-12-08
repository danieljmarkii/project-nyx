import { useState } from 'react';
import { StyleSheet, TouchableOpacity, View, type LayoutChangeEvent } from 'react-native';
import { theme, colorRoles } from '../../constants/theme';
import { NightGround } from '../brand/NightGround';
import { ChevronRight } from 'lucide-react-native';
import { PrimaryButton } from '../ui/PrimaryButton';
import { SectionLabel } from '../ui/SectionLabel';
import { Skeleton } from '../ui/Skeleton';
import { ThemedText } from '../ui/ThemedText';
import {
  CARD_FROM_FILE,
  CARD_FROM_NOTES,
  CARD_FROM_QUESTION,
  CARD_LOAD_FAILED,
  CARD_QUOTE_HINT,
  CARD_READ,
  CARD_READ_EARLIER,
  CARD_TRY_AGAIN,
  CARD_UPDATE,
  cardEyebrow,
  cardFooter,
  staleLine,
} from '../../constants/visitSummaryCopy';
import { quotedWords, type DrawnSummary, type OpenedLine, type SummaryPointer } from '../../lib/visitSummaryModel';
import { cardHeadline, readCounts, tallySpoken, tallyText } from './summaryText';

// The visit page's summary card (round 6: A2 to A4, E3, E10 to E12; spec §4.1 step 5, §4.3).
//
// ONE SHAPE IN EVERY STATE (build rule 7). The eyebrow, the headline, the call quote beneath it,
// the counts and *Read the summary*; when the server says it is out of date (PR-07), the stale
// line carrying both its sentences sits above the buttons. *Not written down* and the AI line sit
// under the card on the light ground (R5; the PM's reaction to round 6: disclosure B, E12).
//
// I8: THE CARD CARRIES NO OPINION. It draws only `summary.card` and `summary.gaps`, which the
// server builds without the "You noted" lines; nothing here reads `summary.noted`.
//
// A FAILED READ KEEPS THE CARD'S PLACE (build rule 8). "Couldn't load the summary." with Try
// again, never SummarizeRow: a stored summary may exist, and offering a second one would hide
// its call quote and spend a second counted summary.
//
// The night ground is NightGround's shipped recipe (the PM's reaction to round 6), sized to the
// card's own laid out box. The quote and the call line take no line limit (build rule 3).

/** Where a card door's words are: the notes, a question's noted answer, or the paper. */
function fromLabel(p: SummaryPointer): string {
  if (p.source === 'file') return CARD_FROM_FILE;
  if (p.source === 'question') return CARD_FROM_QUESTION;
  return CARD_FROM_NOTES;
}

/** The section the card's call lines belong to, as the summary heads it. */
const CALL_HEADING = 'When to call';

/** The row chevron's size, as the visit page's own rows draw it. */
const CHEVRON_SIZE = 18;

export type VisitSummaryCardState =
  | { kind: 'loading' }
  | { kind: 'failed'; onRetry: () => void }
  | {
      kind: 'summary';
      summary: DrawnSummary;
      petName: string;
      onRead: () => void;
      /** The call quote, or a scan line standing in for it, opens its words (R4). */
      onOpenQuote: (line: OpenedLine) => void;
      /** PR-07 passes it. Absent, no Update button is drawn (C-7). */
      onUpdate?: () => void;
    };

export function VisitSummaryCard({ state }: { state: VisitSummaryCardState }) {
  const [box, setBox] = useState<{ width: number; height: number } | null>(null);
  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    if (!box || box.width !== width || box.height !== height) setBox({ width, height });
  };

  if (state.kind === 'loading') {
    return (
      <View
        style={styles.card}
        testID="summary-card-loading"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <View style={styles.body}>
          <Skeleton width="40%" height={theme.textXS} />
          <Skeleton width="80%" height={theme.textLG} />
          <Skeleton width="100%" height={theme.textMD} />
          <Skeleton width="60%" height={theme.textMD} />
          <Skeleton width="100%" height={theme.hitTarget} radius={theme.radiusMedium} />
        </View>
      </View>
    );
  }

  if (state.kind === 'failed') {
    return (
      <View style={[styles.card, styles.night]} onLayout={onLayout} testID="summary-card-failed">
        {box ? <NightGround width={box.width} height={box.height} maxStars={6} /> : null}
        <View style={styles.body}>
          <ThemedText variant="bodyStrong" style={styles.headline} accessibilityRole="header">
            {CARD_LOAD_FAILED}
          </ThemedText>
          <PrimaryButton label={CARD_TRY_AGAIN} variant="night" onPress={state.onRetry} testID="summary-card-retry" />
        </View>
      </View>
    );
  }

  const { summary, petName, onRead, onOpenQuote, onUpdate } = state;
  const card = summary.card;
  const headline = cardHeadline(summary);
  const fromFile = summary.headline.pointer?.source === 'file';
  const tally = tallyText(card.tally);
  const stale = summary.stale ? staleLine(summary.stale) : null;
  // I4 on the card (pm-feature-review blocking 1): with no call line the model drew, every span
  // the deterministic scan matched is named here too, each opening its words. Never dropped to
  // a deeper screen, so the card never shows the gap "When to call" alone over notes that say it.
  const scanDoors = card.callQuote
    ? []
    : summary.scan.filter((l): l is { text: string; pointer: SummaryPointer } => !!l.pointer);

  return (
    <View testID="summary-card-block">
      <View style={[styles.card, styles.night]} onLayout={onLayout} testID="summary-card">
        {box ? <NightGround width={box.width} height={box.height} maxStars={6} /> : null}
        <View style={styles.body}>
          <ThemedText variant="label" style={styles.eyebrow}>{cardEyebrow(readCounts(summary))}</ThemedText>
          <ThemedText variant="subheading" style={styles.headline} accessibilityRole="header">
            {headline}
          </ThemedText>
          {card.callQuote ? (
            <TouchableOpacity
              onPress={() => {
                if (summary.headline.pointer) onOpenQuote({ heading: CALL_HEADING, text: card.callQuote!, pointer: summary.headline.pointer });
              }}
              accessibilityRole="button"
              accessibilityLabel={`“${card.callQuote}” ${fromFile ? CARD_FROM_FILE : CARD_FROM_NOTES}.`}
              accessibilityHint={fromFile ? undefined : CARD_QUOTE_HINT}
              style={styles.quote}
              testID="summary-card-quote"
            >
              <View style={styles.quoteText}>
                <ThemedText variant="body" style={styles.quoteWords}>{`“${card.callQuote}”`}</ThemedText>
                <ThemedText variant="note" style={styles.quoteFrom}>{fromFile ? CARD_FROM_FILE : CARD_FROM_NOTES}</ThemedText>
              </View>
              <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                <ChevronRight size={CHEVRON_SIZE} color={colorRoles.action.onNight} strokeWidth={2} />
              </View>
            </TouchableOpacity>
          ) : null}
          {scanDoors.map((l, i) => (
            <TouchableOpacity
              key={`scan-${i}`}
              onPress={() => onOpenQuote({ heading: CALL_HEADING, text: l.text, pointer: l.pointer, words: quotedWords(l.text) ?? undefined })}
              accessibilityRole="button"
              accessibilityLabel={`${l.text} ${fromLabel(l.pointer)}.`}
              style={styles.quote}
              testID={`summary-card-scan-${i}`}
            >
              <View style={styles.quoteText}>
                <ThemedText variant="body" style={styles.quoteWords}>{l.text}</ThemedText>
                <ThemedText variant="note" style={styles.quoteFrom}>{fromLabel(l.pointer)}</ThemedText>
              </View>
              <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                <ChevronRight size={CHEVRON_SIZE} color={colorRoles.action.onNight} strokeWidth={2} />
              </View>
            </TouchableOpacity>
          ))}
          {tally ? (
            <View accessible accessibilityLabel={tallySpoken(card.tally)} testID="summary-card-tally">
              <ThemedText variant="note" style={styles.tally}>{tally}</ThemedText>
            </View>
          ) : null}
          {stale ? (
            <ThemedText variant="note" style={styles.stale} testID="summary-card-stale">{stale}</ThemedText>
          ) : null}
          {stale && onUpdate ? (
            <>
              <PrimaryButton label={CARD_UPDATE} variant="night" onPress={onUpdate} testID="summary-card-update" />
              <PrimaryButton label={CARD_READ_EARLIER} variant="nightPlain" onPress={onRead} testID="summary-card-read" />
            </>
          ) : (
            <PrimaryButton label={stale ? CARD_READ_EARLIER : CARD_READ} variant="night" onPress={onRead} testID="summary-card-read" />
          )}
        </View>
      </View>

      {summary.gaps ? (
        <View style={styles.gaps} testID="summary-card-gaps">
          <SectionLabel label={summary.gaps.heading} header />
          {summary.gaps.leftOut.map((t) => (
            <ThemedText key={`left-${t}`} variant="body" style={styles.gapLine}>{`${t} was left out.`}</ThemedText>
          ))}
          {summary.gaps.items.map((g) => (
            <ThemedText key={g} variant="body" style={styles.gapLine}>{`${g}.`}</ThemedText>
          ))}
          <ThemedText variant="note" style={styles.gapEnd}>{summary.gaps.end}</ThemedText>
        </View>
      ) : null}
      <ThemedText variant="note" style={styles.footer} testID="summary-card-footer">{cardFooter(petName, readCounts(summary))}</ThemedText>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: theme.radiusMedium,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: theme.colorBorder,
    backgroundColor: theme.colorSurface,
  },
  night: {
    borderWidth: 0,
    backgroundColor: theme.colorBrandNight,
  },
  body: {
    padding: theme.space2,
    gap: theme.space1_5,
  },
  eyebrow: {
    color: theme.colorTextOnNightMuted,
  },
  headline: {
    color: theme.colorMoonlight,
  },
  quote: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space1,
    minHeight: theme.hitTarget,
  },
  quoteText: {
    flex: 1,
    minWidth: 0,
    gap: theme.spaceMicro,
  },
  quoteWords: {
    color: theme.colorTextOnNight,
  },
  quoteFrom: {
    color: colorRoles.action.onNight,
  },
  tally: {
    color: theme.colorTextOnNightMuted,
  },
  stale: {
    color: theme.colorTextOnNight,
  },
  gaps: {
    paddingTop: theme.space2,
    gap: theme.space0_5,
  },
  gapLine: {
    color: theme.colorTextPrimary,
  },
  gapEnd: {
    color: theme.colorTextSecondary,
    paddingTop: theme.space0_5,
  },
  footer: {
    color: theme.colorTextSecondary,
    paddingTop: theme.space1_5,
  },
});
