import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { ChevronRight } from 'lucide-react-native';
import { theme } from '../../constants/theme';
import { ThemedText } from '../ui/ThemedText';
import { QuoteLine } from '../visitSummary/QuoteLine';
import { LINE_FROM_NOTES, LINE_FROM_QUESTION } from '../../constants/visitSummaryCopy';
import type { AskVisitBlock as AskVisitBlockBody, AskVisitQuote } from '../../lib/ask';
import { askQuoteFrom } from '../../lib/askVisit';

// What an Ask answer quotes from a visit (CUL-3033; visit summary spec §5, R4; Ask spec §6.6).
//
// THE SERVER DRAWS, THIS LAYS OUT. Every quote is a stored summary line word for word, already
// dated and ordered by the server: call quotes first and uncapped, then the lines the model
// picked. The fixed lines follow (call pointers, the caveat that a visit can't tell how the pet is
// doing now, a withheld line, a later visit). Nothing here re-words, drops or re-orders them: a
// fixed line can be the only place a call instruction shows, so every one renders.
//
// EACH QUOTE OPENS ITS SOURCE (R4) through PR-06's source screen, the same row the summary draws.
// A quote whose source this client cannot read still renders, as text that does not open.
//
// A CALL POINTER IS A DOOR (CUL-3064). A fixed line the server marked as a call pointer opens its
// visit's summary; its words render exactly as the plain line would. One line can be the pointer
// of two visits on the same day, so it draws one door per visit. A call line from a visit with no
// summary opens that visit's page instead (CUL-3082): the same row, a different destination.

interface Props {
  block: AskVisitBlockBody;
  onOpenQuote: (quote: AskVisitQuote) => void;
  /** Open a visit's summary from a call pointer (CUL-3064). */
  onOpenSummary: (visitId: string) => void;
  /** Open a visit's page from a call line of a visit with no summary (CUL-3082). */
  onOpenVisit: (visitId: string) => void;
}

export function AskVisitBlock({ block, onOpenQuote, onOpenSummary, onOpenVisit }: Props) {
  if (block.quotes.length === 0 && block.notes.length === 0) return null;
  return (
    <View style={styles.wrap} testID="ask-visit">
      {block.quotes.map((q, i) => {
        const note = askQuoteFrom(q, LINE_FROM_NOTES, LINE_FROM_QUESTION);
        const text = `“${q.quote}”`;
        const spoken = `${text} ${note}.`;
        if (!q.pointer) {
          return (
            <View key={`q-${i}`} accessible accessibilityLabel={spoken} style={styles.inert} testID={`ask-visit-quote-${i}`}>
              <ThemedText variant="body" style={styles.words}>{text}</ThemedText>
              <ThemedText variant="note" style={styles.muted}>{note}</ThemedText>
            </View>
          );
        }
        return (
          <QuoteLine
            key={`q-${i}`}
            text={text}
            note={note}
            spoken={spoken}
            onPress={() => onOpenQuote(q)}
            testID={`ask-visit-quote-${i}`}
          />
        );
      })}
      {block.notes.map((n, i) => {
        const doors = [
          ...block.pointers.filter((p) => p.text === n).map((p) => ({ visitId: p.visitId, open: onOpenSummary })),
          ...block.visitDoors.filter((p) => p.text === n).map((p) => ({ visitId: p.visitId, open: onOpenVisit })),
        ];
        if (doors.length === 0) {
          return <ThemedText key={`n-${i}`} variant="note" style={styles.fixed} testID={`ask-visit-note-${i}`}>{n}</ThemedText>;
        }
        return doors.map((p, j) => (
          <TouchableOpacity
            key={`n-${i}-${j}`}
            onPress={() => p.open(p.visitId)}
            style={styles.door}
            accessibilityRole="button"
            accessibilityLabel={n}
            testID={`ask-visit-pointer-${i}-${j}`}
          >
            <ThemedText variant="note" style={styles.doorText}>{n}</ThemedText>
            <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              <ChevronRight size={CHEVRON_SIZE} color={theme.colorTextTertiary} strokeWidth={2} />
            </View>
          </TouchableOpacity>
        ));
      })}
    </View>
  );
}

/** The row chevron's size, as the quote rows draw it. */
const CHEVRON_SIZE = 18;

const styles = StyleSheet.create({
  wrap: {
    marginTop: theme.space2,
    gap: theme.space0_5,
  },
  inert: {
    minHeight: theme.hitTarget,
    paddingVertical: theme.space1,
    gap: theme.spaceMicro,
    borderTopWidth: 1,
    borderTopColor: theme.colorBorder,
  },
  words: {
    color: theme.colorTextPrimary,
  },
  muted: {
    color: theme.colorTextSecondary,
  },
  fixed: {
    color: theme.colorTextPrimary,
  },
  door: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space1,
    minHeight: theme.hitTarget,
    paddingVertical: theme.space1,
    borderTopWidth: 1,
    borderTopColor: theme.colorBorder,
  },
  doorText: {
    flex: 1,
    minWidth: 0,
    color: theme.colorTextPrimary,
  },
});
