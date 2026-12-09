import type { ReactNode } from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { ChevronRight } from 'lucide-react-native';
import { theme } from '../../constants/theme';
import { PrimaryButton } from '../ui/PrimaryButton';
import { SectionLabel } from '../ui/SectionLabel';
import { ThemedText } from '../ui/ThemedText';
import {
  ADD_WHAT_VET_SAID,
  CARD_UPDATE,
  DELETE_SUMMARY,
  LINE_FROM_NOTES,
  LINE_YOU_NOTED,
  PAGES_NOT_READ,
} from '../../constants/visitSummaryCopy';
import { quotedWords, type DrawnSummary, type OpenedLine, type SummaryPointer } from '../../lib/visitSummaryModel';

export type { OpenedLine } from '../../lib/visitSummaryModel';
import { cardHeadline, tallySpoken, tallyText } from './summaryText';

// The summary itself (round 6: C2 to C4, E2, E9; spec §4.2, R4, I3).
//
// THE SERVER DRAWS, THIS LAYS OUT. Every heading, line, gap and the footer arrive drawn from
// summarize-visit (draw.ts); nothing here re-words them. The one fixed line of the phone's own
// is the headline (`cardHeadline`), and the call instruction is quoted beneath it in full.
//
// EVERY LINE OPENS ITS WORDS (R4, I3; acceptance 4). Each drawn line is one button that hands
// its text and pointer to `onOpenLine`, which opens the source with the words marked. A line
// without a pointer is a fixed line (the gaps, the empty line) and is text, never a button.
//
// A section with nothing in it is not drawn (§4.2). A heading's spoken label includes its count
// (build rule 10); SectionLabel itself is unchanged.

export interface SummaryViewProps {
  summary: DrawnSummary;
  onOpenLine: (line: OpenedLine) => void;
  onDelete: () => void;
  deleting?: boolean;
  /** E2's *Add what the vet said*: the visit's notes sheet. Absent, not drawn. */
  onAddNotes?: () => void;
  /** C4's Update the summary, on every summary (CUL-3027, §4.3). The host sends the owner back to
   *  the Update sheet with last time's ticks, never re-summarizes from here. Absent, not drawn. */
  onUpdate?: () => void;
}

const SECTION = {
  call: 'When to call',
  found: 'What you noted the vet found',
  decided: 'What you noted the vet decided',
  questions: 'Your questions',
  noted: 'You noted',
} as const;

export function SummaryView({ summary, onOpenLine, onDelete, deleting = false, onAddNotes, onUpdate }: SummaryViewProps) {
  const callCount = summary.calls.length + summary.scan.length;

  return (
    <View style={styles.wrap} testID="summary-view">
      {summary.empty ? (
        <ThemedText variant="subheading" style={styles.empty} testID="summary-empty">{summary.empty}</ThemedText>
      ) : null}
      {summary.notesNotRead ? (
        <ThemedText variant="subheading" style={styles.empty} testID="summary-notes-not-read">{summary.notesNotRead}</ThemedText>
      ) : null}

      {callCount > 0 ? (
        <Section title={SECTION.call} count={callCount} testID="summary-section-call" attention>
          {summary.calls.map((l, i) => (
            <LineButton
              key={`call-${i}`}
              text={`“${l.text}”`}
              label={l.label}
              note={l.note ?? fromWhere(l.pointer)}
              spoken={spokenLine(l.label, l.text, l.pointer)}
              onPress={() => onOpenLine({ heading: SECTION.call, text: l.text, pointer: l.pointer })}
              testID={`summary-line-call-${i}`}
            />
          ))}
          {summary.scan.map((s, i) => (s.pointer ? (
            <LineButton
              key={`scan-${i}`}
              text={s.text}
              note={fromWhere(s.pointer)}
              spoken={`${s.text} ${fromWhere(s.pointer)}.`}
              onPress={() => onOpenLine({ heading: SECTION.call, text: s.text, pointer: s.pointer!, words: quotedFrom(s.text) })}
              testID={`summary-line-scan-${i}`}
            />
          ) : (
            <ThemedText key={`scan-${i}`} variant="body" style={styles.fixed}>{s.text}</ThemedText>
          )))}
        </Section>
      ) : null}

      <LineSection title={SECTION.found} lines={summary.found} onOpenLine={onOpenLine} idPrefix="found" />
      <LineSection title={SECTION.decided} lines={summary.decided} onOpenLine={onOpenLine} idPrefix="decided" />

      {summary.questions.length > 0 ? (
        <Section title={SECTION.questions} count={summary.questions.length} testID="summary-section-questions">
          {summary.questions.map((q, i) => (
            <LineButton
              key={q.question_id}
              text={q.text}
              note={`${LINE_YOU_NOTED} ${q.answer}`}
              spoken={`${q.text}. ${LINE_YOU_NOTED} ${q.answer}.`}
              onPress={() => onOpenLine({ heading: SECTION.questions, text: q.text, pointer: q.pointer })}
              testID={`summary-line-question-${i}`}
            />
          ))}
        </Section>
      ) : null}

      {summary.files.map((f, fi) => (
        <LineSection key={f.group_id} title={`From ${f.title}`} lines={f.lines} notes={f.notes} onOpenLine={onOpenLine} idPrefix={`file-${fi}`} />
      ))}

      <LineSection title={SECTION.noted} lines={summary.noted} onOpenLine={onOpenLine} idPrefix="noted" />

      {summary.gaps ? (
        <View style={styles.section} testID="summary-gaps">
          <SectionLabel label={summary.gaps.heading} header />
          {summary.gaps.leftOut.map((t) => (
            <ThemedText key={`left-${t}`} variant="body" style={styles.fixed}>{`${t} was left out.`}</ThemedText>
          ))}
          {(summary.gaps.pagesNotRead ?? []).map((t) => (
            <ThemedText key={`cut-${t}`} variant="body" style={styles.fixed}>{`${t} ${PAGES_NOT_READ}`}</ThemedText>
          ))}
          {summary.gaps.items.map((g) => (
            <ThemedText key={g} variant="body" style={styles.fixed}>{`${g}.`}</ThemedText>
          ))}
          <ThemedText variant="note" style={styles.muted}>{summary.gaps.end}</ThemedText>
        </View>
      ) : null}

      {summary.empty && onAddNotes ? (
        <PrimaryButton label={ADD_WHAT_VET_SAID} variant="secondary" onPress={onAddNotes} testID="summary-add-notes" />
      ) : null}

      <ThemedText variant="note" style={styles.footer} testID="summary-footer">{summary.footer}</ThemedText>

      <View style={styles.foot}>
        {onUpdate ? <PrimaryButton label={CARD_UPDATE} variant="secondary" onPress={onUpdate} testID="summary-update" /> : null}
        <PrimaryButton label={DELETE_SUMMARY} variant="destructive" onPress={onDelete} loading={deleting} testID="summary-delete" />
      </View>
    </View>
  );
}

/**
 * C2's hero, on the night ground the screen paints (round 6: "VisitSummaryScreen · night hero
 * + sheet"): the eyebrow, the fixed headline and the tally, one VoiceOver stop for the tally.
 */
export function SummaryHero({ summary, eyebrow }: { summary: DrawnSummary; eyebrow: string | null }) {
  const tally = tallyText(summary.tally);
  return (
    <View style={styles.hero} testID="summary-hero">
      {eyebrow ? <ThemedText variant="label" style={styles.heroEyebrow}>{eyebrow}</ThemedText> : null}
      <ThemedText variant="heading" style={styles.heroHeadline} accessibilityRole="header" testID="summary-headline">
        {cardHeadline(summary)}
      </ThemedText>
      {summary.headline.reason ? (
        <ThemedText variant="body" style={styles.heroMuted}>{summary.headline.reason}</ThemedText>
      ) : null}
      {tally ? (
        <View accessible accessibilityLabel={tallySpoken(summary.tally)} testID="summary-tally">
          <ThemedText variant="note" style={styles.heroMuted}>{tally}</ThemedText>
        </View>
      ) : null}
    </View>
  );
}

function fromWhere(p: SummaryPointer): string {
  if (p.source === 'notes') return LINE_FROM_NOTES;
  if (p.source === 'question') return 'Your question';
  return typeof p.page === 'number' ? `The file, page ${p.page}` : 'The file';
}

function quotedFrom(fixed: string): string | undefined {
  return quotedWords(fixed) ?? undefined;
}

function spokenLine(label: string | undefined, text: string, p: SummaryPointer): string {
  return [label, `“${text}”`, fromWhere(p)].filter(Boolean).join(', ') + '.';
}

function Section({ title, count, children, testID, attention = false }: {
  title: string; count: number; children: ReactNode; testID?: string; attention?: boolean;
}) {
  return (
    <View style={[styles.section, attention && styles.attention]} testID={testID}>
      <View style={styles.sectionHead}>
        <SectionLabel label={title} header accessibilityLabel={`${title}, ${count}`} />
        <ThemedText variant="label" style={styles.count} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {String(count)}
        </ThemedText>
      </View>
      {children}
    </View>
  );
}

function LineSection({ title, lines, onOpenLine, idPrefix, notes = [] }: {
  title: string;
  lines: DrawnSummary['found'];
  onOpenLine: (l: OpenedLine) => void;
  idPrefix: string;
  /** A PDF's fixed lines (CUL-3029): what its pictures could not carry. Drawn even with no line. */
  notes?: readonly string[];
}) {
  if (lines.length === 0 && notes.length === 0) return null;
  return (
    <Section title={title} count={lines.length} testID={`summary-section-${idPrefix}`}>
      {notes.map((n) => (
        <ThemedText key={n} variant="note" style={styles.muted} testID={`summary-file-note-${idPrefix}`}>{n}</ThemedText>
      ))}
      {lines.map((l, i) => (
        <LineButton
          key={`${idPrefix}-${i}`}
          text={`“${l.text}”`}
          label={l.label}
          note={l.note ?? fromWhere(l.pointer)}
          spoken={`${spokenLine(l.label, l.text, l.pointer)}${l.note ? ` ${l.note}` : ''}`}
          onPress={() => onOpenLine({ heading: title, text: l.text, pointer: l.pointer })}
          testID={`summary-line-${idPrefix}-${i}`}
        />
      ))}
    </Section>
  );
}

function LineButton({ text, label, note, spoken, onPress, testID }: {
  text: string; label?: string; note: string; spoken: string; onPress: () => void; testID: string;
}) {
  return (
    <TouchableOpacity
      onPress={onPress}
      style={styles.line}
      accessibilityRole="button"
      accessibilityLabel={spoken}
      testID={testID}
    >
      <View style={styles.lineText}>
        {label ? <ThemedText variant="bodyStrong" style={styles.lineLabel}>{label}</ThemedText> : null}
        <ThemedText variant="body" style={styles.lineWords}>{text}</ThemedText>
        <ThemedText variant="note" style={styles.muted}>{note}</ThemedText>
      </View>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <ChevronRight size={CHEVRON_SIZE} color={theme.colorTextTertiary} strokeWidth={2} />
      </View>
    </TouchableOpacity>
  );
}

/** The row chevron's size, as the visit page's own rows draw it. */
const CHEVRON_SIZE = 18;

const styles = StyleSheet.create({
  wrap: {
    gap: theme.space2,
  },
  hero: {
    gap: theme.space1,
  },
  heroEyebrow: {
    color: theme.colorTextOnNightMuted,
  },
  heroHeadline: {
    color: theme.colorMoonlight,
  },
  heroMuted: {
    color: theme.colorTextOnNightMuted,
  },
  muted: {
    color: theme.colorTextSecondary,
  },
  empty: {
    color: theme.colorTextPrimary,
  },
  section: {
    gap: theme.space0_5,
  },
  attention: {
    backgroundColor: theme.colorAttentionLight,
    borderRadius: theme.radiusSmall,
    padding: theme.space1_5,
  },
  sectionHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space1,
  },
  count: {
    color: theme.colorTextSecondary,
  },
  line: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space1,
    minHeight: theme.hitTarget,
    paddingVertical: theme.space1,
    borderTopWidth: 1,
    borderTopColor: theme.colorBorder,
  },
  lineText: {
    flex: 1,
    minWidth: 0,
    gap: theme.spaceMicro,
  },
  lineLabel: {
    color: theme.colorTextPrimary,
  },
  lineWords: {
    color: theme.colorTextPrimary,
  },
  fixed: {
    color: theme.colorTextPrimary,
  },
  footer: {
    color: theme.colorTextSecondary,
  },
  foot: {
    gap: theme.space1,
  },
});
