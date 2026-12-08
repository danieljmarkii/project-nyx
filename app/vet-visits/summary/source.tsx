import { useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, type ScrollViewInstance } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { theme } from '../../../constants/theme';
import { Header } from '../../../components/ui';
import { ThemedText } from '../../../components/ui/ThemedText';
import { SourceView, type SourceViewProps } from '../../../components/visitSummary/SourceView';
import { useAllowlistFlag } from '../../../hooks/useAppConfig';
import { formatVisitDate, readVetVisitDetail, type VetVisitDetail } from '../../../lib/vetVisits';
import { fileSourceHref, groupOfDocument } from '../../../lib/visitSummary';
import { parseSourceParams } from '../../../lib/visitSummarySource';
import { reducedMotionNow } from '../../../store/reducedMotionStore';
import { SOURCE_IN_YOUR_WORDS, SOURCE_REMOVED, sourceNotesTitle } from '../../../constants/visitSummaryCopy';

// Where a summary line came from (CUL-3026; round 6: D1 to D3; R4, I3; acceptance 4).
//
// The notes, the question and the file are read from the phone's own copy of the visit, the
// record the owner edits, so the marked words are the words they would see on the visit page.
// The flag is read here too: off, nothing renders (acceptance 7). This screen makes no request.

export default function VisitSummarySourceScreen() {
  const flagOn = useAllowlistFlag('visit_summary');
  if (!flagOn) return null;
  return <SourceScreenOn />;
}

function SourceScreenOn() {
  const raw = useLocalSearchParams<Record<string, string>>();
  const parsed = parseSourceParams(raw);
  const [detail, setDetail] = useState<VetVisitDetail | null | undefined>(undefined);
  const [groupId, setGroupId] = useState<string | null | undefined>(undefined);
  const scrollRef = useRef<ScrollViewInstance | null>(null);
  const visitId = parsed?.visitId ?? null;
  const documentId = parsed?.pointer.source === 'file' ? parsed.pointer.document_id : null;

  useEffect(() => {
    if (!visitId) return;
    let live = true;
    readVetVisitDetail(visitId)
      .then((d) => { if (live) setDetail(d); })
      .catch(() => { if (live) setDetail(null); });
    return () => { live = false; };
  }, [visitId]);

  useEffect(() => {
    if (!documentId || !detail) return;
    let live = true;
    groupOfDocument(documentId, detail.visit.pet_id)
      .then((g) => { if (live) setGroupId(g); })
      .catch(() => { if (live) setGroupId(null); });
    return () => { live = false; };
  }, [documentId, detail]);

  const back = () => router.back();
  const date = detail ? formatVisitDate(detail.visit.visited_at.slice(0, 10)) : '';

  let view: SourceViewProps | null = null;
  if (parsed && detail) {
    const p = parsed.pointer;
    if (p.source === 'notes') {
      view = {
        kind: 'notes',
        heading: parsed.heading,
        says: parsed.says,
        notes: detail.visit.notes,
        words: parsed.words,
        near: parsed.near,
        onMarkLayout: (y) => scrollRef.current?.scrollTo({ y, animated: !reducedMotionNow() }),
      };
    } else if (p.source === 'question') {
      const q = detail.questions.find((x) => x.id === p.question_id) ?? null;
      view = { kind: 'question', heading: parsed.heading, says: parsed.says, question: q?.text ?? null, answer: q?.answer?.trim() ? q.answer : null };
    } else if (groupId !== undefined) {
      const href = fileSourceHref(p, groupId);
      view = { kind: 'file', heading: parsed.heading, says: parsed.says, onOpenFile: href ? () => router.push(href) : null };
    }
  }

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      <Header leading="back" onLeadingPress={back} />
      <ScrollView ref={scrollRef} contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <ThemedText variant="label" style={styles.eyebrow}>{SOURCE_IN_YOUR_WORDS}</ThemedText>
        {date ? <ThemedText variant="heading" style={styles.title} accessibilityRole="header">{sourceNotesTitle(date)}</ThemedText> : null}
        {view ? <SourceView {...view} /> : null}
        {!parsed || detail === null ? (
          <ThemedText variant="bodyStrong" style={styles.title} testID="source-removed">{SOURCE_REMOVED}</ThemedText>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.colorNeutralLight,
  },
  scroll: {
    paddingHorizontal: theme.space3,
    paddingBottom: theme.space5,
    gap: theme.space2,
  },
  eyebrow: {
    color: theme.colorTextSecondary,
  },
  title: {
    color: theme.colorTextPrimary,
  },
});
