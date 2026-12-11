import { StyleSheet, View } from 'react-native';
import { theme } from '../../constants/theme';
import { PrimaryButton } from '../ui/PrimaryButton';
import { SectionLabel } from '../ui/SectionLabel';
import { ThemedText } from '../ui/ThemedText';
import {
  SOURCE_ANSWER,
  SOURCE_FILE_PHOTO,
  SOURCE_MARKED,
  SOURCE_NO_ANSWER,
  SOURCE_OPEN_FILE,
  SOURCE_QUESTION,
  SOURCE_REMOVED,
  SOURCE_SAYS,
  sourceOpenPdfAt,
  sourcePdfPage,
} from '../../constants/visitSummaryCopy';
import { findQuoteSpan } from '../../lib/visitSummaryModel';

// Where a line came from (round 6: D1 to D3; R4, spec I3, §4.3; acceptance 4).
//
// THE PAIR READS BOTH WAYS. The summary's line on top ("The summary says …"), the source below
// with the words marked. Focus lands on the says line first (E13), then on the marked words.
//
// THE WORDS ARE FOUND AGAIN BY THEIR TEXT (build rule 1), in the notes as the phone holds them
// now; the server's offset only breaks a tie between two places the same words appear. Words that
// are no longer there draw "These words were removed." over the notes, unmarked (D3).
//
// A FILE LINE does not mark words: the page is a picture, so the line says so and opens the file
// through the one seam (`fileSourceHref`, build rule 11). A line from a PDF names its page and
// opens the PDF there (D2, CUL-3029).

export type SourceViewProps =
  | {
      kind: 'notes';
      heading: string;
      says: string;
      notes: string | null;
      /** The words to mark. */
      words: string;
      /** The server's offset: a tie breaker, never the answer. */
      near?: number;
      /** The marked paragraph's y, so the host scrolls to it (D1: opens scrolled to the span). */
      onMarkLayout?: (y: number) => void;
    }
  | { kind: 'question'; heading: string; says: string; question: string | null; answer: string | null }
  | {
      kind: 'file';
      heading: string;
      says: string;
      /** A line from a PDF: its page, which the button opens the PDF at (D2, CUL-3029). */
      page?: number;
      onOpenFile: (() => void) | null;
    };

export function SourceView(props: SourceViewProps) {
  return (
    <View style={styles.wrap} testID={`source-${props.kind}`}>
      <View accessible style={styles.says} testID="source-says">
        <ThemedText variant="note" style={styles.muted}>{`${SOURCE_SAYS} ${props.heading}:`}</ThemedText>
        <ThemedText variant="bodyStrong" style={styles.saysWords}>{`“${props.says}”`}</ThemedText>
      </View>
      {props.kind === 'notes' ? <NotesSource {...props} /> : null}
      {props.kind === 'question' ? <QuestionSource {...props} /> : null}
      {props.kind === 'file' ? <FileSource {...props} /> : null}
    </View>
  );
}

interface Piece { text: string; marked: boolean }

/** The notes as paragraphs, each cut into marked and unmarked pieces. Pure, for the test. */
export function markedParagraphs(notes: string, span: { start: number; end: number } | null): { pieces: Piece[]; hasMark: boolean }[] {
  const out: { pieces: Piece[]; hasMark: boolean }[] = [];
  let offset = 0;
  for (const para of notes.split('\n')) {
    const from = offset;
    const to = offset + para.length;
    offset = to + 1;
    if (!span || span.end <= from || span.start >= to) {
      out.push({ pieces: [{ text: para, marked: false }], hasMark: false });
      continue;
    }
    const a = Math.max(span.start, from) - from;
    const b = Math.min(span.end, to) - from;
    const pieces: Piece[] = [];
    if (a > 0) pieces.push({ text: para.slice(0, a), marked: false });
    pieces.push({ text: para.slice(a, b), marked: true });
    if (b < para.length) pieces.push({ text: para.slice(b), marked: false });
    out.push({ pieces, hasMark: true });
  }
  return out;
}

function NotesSource({ notes, words, near, onMarkLayout }: Extract<SourceViewProps, { kind: 'notes' }>) {
  const text = notes ?? '';
  const span = findQuoteSpan(text, words, near);
  const paragraphs = markedParagraphs(text, span);
  let reported = false;
  return (
    <View style={styles.block}>
      {span ? null : (
        <ThemedText variant="bodyStrong" style={styles.removed} accessibilityRole="alert" testID="source-removed">
          {SOURCE_REMOVED}
        </ThemedText>
      )}
      {paragraphs.map((p, i) => {
        const first = p.hasMark && !reported;
        if (first) reported = true;
        return (
          <View
            key={i}
            onLayout={first && onMarkLayout ? (e) => onMarkLayout(e.nativeEvent.layout.y) : undefined}
            testID={first ? 'source-marked-paragraph' : undefined}
          >
            <ThemedText variant="body" style={styles.notes}>
              {p.pieces.map((piece, j) => (piece.marked ? (
                <ThemedText key={j} variant="bodyStrong" style={styles.mark} testID="source-mark">{piece.text}</ThemedText>
              ) : (
                piece.text
              )))}
            </ThemedText>
          </View>
        );
      })}
      {span ? <ThemedText variant="note" style={styles.muted}>{SOURCE_MARKED}</ThemedText> : null}
    </View>
  );
}

function QuestionSource({ question, answer }: Extract<SourceViewProps, { kind: 'question' }>) {
  if (question === null) {
    return <ThemedText variant="bodyStrong" style={styles.removed} testID="source-removed">{SOURCE_REMOVED}</ThemedText>;
  }
  return (
    <View style={styles.block}>
      <SectionLabel label={SOURCE_QUESTION} header />
      <ThemedText variant="body" style={styles.notes}>{question}</ThemedText>
      <SectionLabel label={SOURCE_ANSWER} header />
      <ThemedText variant="body" style={answer ? styles.notes : styles.muted}>{answer ?? SOURCE_NO_ANSWER}</ThemedText>
    </View>
  );
}

function FileSource({ onOpenFile, page }: Extract<SourceViewProps, { kind: 'file' }>) {
  const paged = typeof page === 'number';
  return (
    <View style={styles.block}>
      <ThemedText variant="note" style={styles.muted}>{paged ? sourcePdfPage(page) : SOURCE_FILE_PHOTO}</ThemedText>
      {onOpenFile ? (
        <PrimaryButton label={paged ? sourceOpenPdfAt(page) : SOURCE_OPEN_FILE} variant="secondary" onPress={onOpenFile} testID="source-open-file" />
      ) : (
        <ThemedText variant="bodyStrong" style={styles.removed} testID="source-removed">{SOURCE_REMOVED}</ThemedText>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    gap: theme.space3,
  },
  says: {
    gap: theme.space0_5,
    padding: theme.space1_5,
    borderRadius: theme.radiusSmall,
    borderWidth: 1,
    borderColor: theme.colorBorder,
  },
  saysWords: {
    color: theme.colorTextPrimary,
  },
  block: {
    gap: theme.space1,
  },
  notes: {
    color: theme.colorTextPrimary,
  },
  mark: {
    fontWeight: theme.weightSemibold,
    color: theme.colorAttentionInk,
    backgroundColor: theme.colorAttentionLight,
  },
  removed: {
    color: theme.colorAttentionInk,
  },
  muted: {
    color: theme.colorTextSecondary,
  },
});
