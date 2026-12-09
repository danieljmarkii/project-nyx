import { StyleSheet, View } from 'react-native';
import { theme } from '../../constants/theme';
import { ThemedText } from '../ui/ThemedText';
import { QuoteLine } from '../visitSummary/QuoteLine';
import { LINE_FROM_NOTES } from '../../constants/visitSummaryCopy';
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

const FROM_QUESTION = 'Your question';

interface Props {
  block: AskVisitBlockBody;
  onOpenQuote: (quote: AskVisitQuote) => void;
}

export function AskVisitBlock({ block, onOpenQuote }: Props) {
  if (block.quotes.length === 0 && block.notes.length === 0) return null;
  return (
    <View style={styles.wrap} testID="ask-visit">
      {block.quotes.map((q, i) => {
        const note = askQuoteFrom(q, LINE_FROM_NOTES, FROM_QUESTION);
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
      {block.notes.map((n, i) => (
        <ThemedText key={`n-${i}`} variant="note" style={styles.fixed} testID={`ask-visit-note-${i}`}>{n}</ThemedText>
      ))}
    </View>
  );
}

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
});
