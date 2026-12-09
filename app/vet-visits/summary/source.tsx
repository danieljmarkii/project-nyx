import { useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, type ScrollViewInstance } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { theme } from '../../../constants/theme';
import { Header } from '../../../components/ui';
import { ThemedText } from '../../../components/ui/ThemedText';
import { SourceView, type SourceViewProps } from '../../../components/visitSummary/SourceView';
import { useAllowlistFlag } from '../../../hooks/useAppConfig';
import { formatVisitDate, readVetVisitDetail, type AppointmentQuestion, type VetVisitDetail } from '../../../lib/vetVisits';
import { fileSourceHref, groupOfDocument } from '../../../lib/visitSummary';
import { readSourceQuestions } from '../../../lib/visitSourceQuestions';
import { peekLine } from '../../../lib/visitSummaryHandoff';
import { FlagOffScreen } from './[id]';
import { reducedMotionNow } from '../../../store/reducedMotionStore';
import { SOURCE_REMOVED, SOURCE_REOPEN, sourceHeads } from '../../../constants/visitSummaryCopy';
import { visitDocumentLabel } from '../../../components/vetvisits/VisitDetailBody';

// Where a summary line came from (CUL-3026; round 6: D1 to D3; R4, I3; acceptance 4).
//
// The notes, the question and the file are read from the phone's own copy of the visit, the
// record the owner edits, so the marked words are the words they would see on the visit page.
// The flag is read here too: off, a way back and nothing else (acceptance 7). This screen makes
// no request.
//
// THE LINE COMES FROM MEMORY, NEVER THE URL (rls-privacy-reviewer residual on B1). The route
// carries an opaque key to a line the summary screen stashed; a link from outside the app carries
// a key with nothing behind it, and the screen draws no "The summary says" at all.

export default function VisitSummarySourceScreen() {
  const flagOn = useAllowlistFlag('visit_summary');
  if (!flagOn) return <FlagOffScreen />;
  return <SourceScreenOn />;
}

function SourceScreenOn() {
  const { h } = useLocalSearchParams<{ h?: string }>();
  const stash = peekLine(h);
  const parsed = stash
    ? {
        visitId: stash.visitId,
        heading: stash.line.heading,
        says: stash.line.text,
        words: stash.line.words ?? stash.line.text,
        pointer: stash.line.pointer,
        near: stash.line.pointer.source === 'notes' ? stash.line.pointer.start : undefined,
      }
    : null;
  const [detail, setDetail] = useState<VetVisitDetail | null | undefined>(undefined);
  const [groupId, setGroupId] = useState<string | null | undefined>(undefined);
  const [questions, setQuestions] = useState<AppointmentQuestion[] | null | undefined>(undefined);
  const scrollRef = useRef<ScrollViewInstance | null>(null);
  const visitId = parsed?.visitId ?? null;
  const documentId = parsed?.pointer.source === 'file' ? parsed.pointer.document_id : null;
  const wantsQuestions = parsed?.pointer.source === 'question';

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

  // A quoted question is looked up in every list the summary read (CUL-3063), never only the
  // visit page's one home: a question from a second booking is not a removed one.
  useEffect(() => {
    if (!wantsQuestions || !visitId || !detail) return;
    let live = true;
    readSourceQuestions(visitId, detail.visit.pet_id)
      .then((qs) => { if (live) setQuestions(qs); })
      // A failed read is not a removal: the screen asks for the line again instead.
      .catch(() => { if (live) setQuestions(null); });
    return () => { live = false; };
  }, [wantsQuestions, visitId, detail]);

  const back = () => router.back();
  const date = detail ? formatVisitDate(detail.visit.visited_at.slice(0, 10)) : '';
  const fileDoc = groupId && detail ? detail.documents.find((d) => d.groupId === groupId) ?? null : null;
  const filePage = parsed?.pointer.source === 'file' ? parsed.pointer.page : undefined;
  const heads = sourceHeads(parsed?.pointer.source ?? 'notes', date, fileDoc ? visitDocumentLabel(fileDoc) : null, filePage);

  let view: SourceViewProps | null = null;
  let questionUnread = false;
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
      // Every list the summary read first; the visit page's list (a subset of it) second, which
      // is also all a failed read leaves. A failed read that cannot find it never says removed.
      const q = questions?.find((x) => x.id === p.question_id)
        ?? detail.questions.find((x) => x.id === p.question_id)
        ?? null;
      if (q || questions) {
        view = { kind: 'question', heading: parsed.heading, says: parsed.says, question: q?.text ?? null, answer: q?.answer?.trim() ? q.answer : null };
      } else if (questions === null) {
        questionUnread = true;
      }
    } else if (groupId !== undefined) {
      const href = fileSourceHref(p, groupId);
      view = {
        kind: 'file',
        heading: parsed.heading,
        says: parsed.says,
        ...(typeof p.page === 'number' ? { page: p.page } : {}),
        onOpenFile: href ? () => router.push(href) : null,
      };
    }
  }

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      <Header leading="back" onLeadingPress={back} />
      <ScrollView ref={scrollRef} contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <ThemedText variant="label" style={styles.eyebrow}>{heads.eyebrow}</ThemedText>
        <ThemedText variant="heading" style={styles.title} accessibilityRole="header" testID="source-title">{heads.title}</ThemedText>
        {view ? <SourceView {...view} /> : null}
        {!parsed || questionUnread ? (
          <ThemedText variant="bodyStrong" style={styles.title} testID="source-reopen">{SOURCE_REOPEN}</ThemedText>
        ) : null}
        {parsed && detail === null ? (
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
