import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { theme } from '../../constants/theme';
import { ThemedText } from '../ui/ThemedText';
import { SummarizeRow, type SummarizeRowState } from './SummarizeRow';
import { SummarizeSheet } from './SummarizeSheet';
import { VisitSummaryCard } from './VisitSummaryCard';
import { VisitSummaryPermissionSheet } from './VisitSummaryPermissionSheet';
import { useVisitSummary } from '../../hooks/useVisitSummary';
import { useAllowlistFlag } from '../../hooks/useAppConfig';
import { useAuthStore } from '../../store/authStore';
import { useAiConsentStore } from '../../store/aiConsentState';
import { consentDoorState } from '../../store/aiConsentStore';
import { isWriting, rowHoldFor, useVisitSummaryStore, writingSince, WRITE_MARK_MS, type RowHold } from '../../store/visitSummaryStore';
import { grantVisitSummaryConsent, readVisitSummaryConsent } from '../../lib/visitSummaryConsent';
import { takeUpdate } from '../../lib/visitSummaryHandoff';
import {
  callSummarizePlan,
  mayOffer,
  readVisitFiles,
  rowHistory,
  tickRowsFor,
  type LocalVisitFile,
  type PdfPlan,
  type OpenedLine,
  type SendSet,
  type SummaryPrevious,
} from '../../lib/visitSummary';
import {
  ROW_CHECK_FAILED,
  VISIT_SUMMARY_PERMISSION,
  rowDetail,
  sheetTitle,
  updateSheetTitle,
} from '../../constants/visitSummaryCopy';

// The visit summary's place on the visit page (CUL-3026; round 6: A1 to A4, B1, B2, E1, E3, E5 to
// E8, E12; spec §4.1, §4.5, §7.1). It sits under the shipped VisitPageHeader, above Notes
// (build rule 9), and draws exactly one of: nothing, the row, or the card.
//
// FLAG OFF, NOTHING (acceptance 7). The flag is read first; off, this returns null and the hook
// makes no request, and the visit's files are not even read from the phone.
//
// A VISIT WITH NOTHING TO READ SHOWS NOTHING (§4.1 step 1, E1). No notes, no question and no
// linked file: no row, and no read either, since every way a summary loses its last source
// deletes it (§7.4).
//
// THE TWO PERMISSIONS, IN ORDER (§7.1). The shipped AI permission first, read through the shipped
// door's state. Never answered: the row sends the owner to Settings, where the shipped words ask
// it (team call, CUL-3026). A no: E6. A yes: this feature's own permission (B1), asked once, and
// then the sheet. A failed read of either stops and says so; it never asks and never proceeds.
//
// UPDATE (CUL-3027; §4.3, B4). The card's *Update the summary* (drawn when the server says it is
// out of date) and the summary screen's foot (every summary, through a one-shot request taken on
// this page's next focus) both go through the same permission checks as a first summary, then open
// the sheet in update mode with the ticks the stored summary read. The write is the first
// summary's: the server replaces the stored one only on success.
//
// A WRITE STILL IN FLIGHT (CUL-3051). The summary screen keeps writing after the owner leaves it
// (C1). While that write is unsettled the row reads as being written, with no door; the card offers
// no Update and a one-shot Update from the summary's foot is dropped: a second tap would spend a
// second counted summary. When it settles (written, refused or failed) the slot re-reads, so the
// page reads as it would have.
//
// The host routes: every door is a callback, so this file renders from a fixture.

export interface VisitSummarySlotProps {
  visitId: string;
  petId: string;
  /** The RECORD's pet (C-9), never the active one. */
  petName: string;
  notes: string | null;
  questions: { total: number; asked: number };
  /** "Sep 16": the sheet's title. */
  dateShort: string;
  titleOfDocument: (d: { title: string | null; kind: string; documentDate: string | null }) => string;
  onOpenSummary: (open: { mode: 'read' } | { mode: 'write'; send: SendSet; update?: boolean }) => void;
  onOpenQuote: (line: OpenedLine) => void;
  onOpenSettings: () => void;
}

export function VisitSummarySlot(props: VisitSummarySlotProps) {
  const flagOn = useAllowlistFlag('visit_summary');
  if (!flagOn) return null;
  return <VisitSummarySlotOn {...props} />;
}

function VisitSummarySlotOn({
  visitId, petId, petName, notes, questions, dateShort, titleOfDocument,
  onOpenSummary, onOpenQuote, onOpenSettings,
}: VisitSummarySlotProps) {
  const userId = useAuthStore((s) => s.user?.id ?? null);
  const aiRow = useAiConsentStore((s) => (userId && s.userId === userId ? s.row : undefined));
  const [files, setFiles] = useState<LocalVisitFile[] | null>(null);
  const [filesFailed, setFilesFailed] = useState(false);
  const [hold, setHold] = useState<RowHold | null>(() => rowHoldFor(userId, visitId));
  // Read on every render (the selector is new each time), so the lapse below re-checks the clock.
  const since = useVisitSummaryStore((s) => writingSince(s, userId, visitId));
  const writing = since !== null;
  const [, setLapsed] = useState(0);
  useEffect(() => {
    if (since === null) return;
    // A little past the lapse: a timer that fires early would re-render onto the same `since` and
    // arm nothing, leaving the row shut.
    const t = setTimeout(() => setLapsed((n) => n + 1), Math.max(0, since + WRITE_MARK_MS - Date.now()) + LAPSE_SLACK_MS);
    return () => clearTimeout(t);
  }, [since]);
  const [rowOverride, setRowOverride] = useState<'off' | 'not_asked' | null>(null);
  const [checkFailed, setCheckFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [permission, setPermission] = useState<{ visible: boolean; saving: boolean; error: string | null }>({ visible: false, saving: false, error: null });
  const [sheetOpen, setSheetOpen] = useState(false);
  /** Set while the sheet is an update: the ticks the stored summary read (undefined: unknown). */
  const [update, setUpdate] = useState<{ previous: SummaryPrevious | undefined } | null>(null);
  const pendingSheet = useRef(false);
  const pendingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (pendingTimer.current) clearTimeout(pendingTimer.current);
  }, []);

  const titleRef = useRef(titleOfDocument);
  titleRef.current = titleOfDocument;
  const loadFiles = useCallback(async () => {
    try {
      setFiles(await readVisitFiles(visitId, petId, titleRef.current));
      setFilesFailed(false);
    } catch {
      // The phone's own table failed: offer the notes and questions; a file is never guessed at,
      // and a stored summary is still read, since its file may be the one the read missed.
      setFiles([]);
      setFilesFailed(true);
    }
  }, [visitId, petId]);

  // The server's plan for this visit's PDFs (CUL-3029, B3), asked each time the sheet opens, after
  // both permissions: it opens the files. Until it answers every PDF reads "Checking"; a plan that
  // fails holds every PDF back with its reason. Never cached past the sheet: a file can change.
  const [pdfPlans, setPdfPlans] = useState<ReadonlyMap<string, PdfPlan> | null>(null);
  const pdfIds = useMemo(
    () => (files ?? []).filter((f) => f.kind === 'pdf' && f.uploaded && f.ids.length === 1).map((f) => f.ids[0]),
    [files],
  );
  const pdfKey = pdfIds.join(',');
  useEffect(() => {
    if (!sheetOpen) {
      setPdfPlans(null);
      return;
    }
    if (pdfIds.length === 0) return;
    let live = true;
    void callSummarizePlan(visitId).then((plan) => {
      if (!live) return;
      setPdfPlans(plan ?? new Map(pdfIds.map((id) => [id, { refusal: 'file_unreadable' } as PdfPlan])));
    });
    return () => {
      live = false;
    };
    // pdfKey stands for pdfIds: a new PDF linked while the sheet is open asks again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sheetOpen, visitId, pdfKey]);

  const rows = useMemo(
    () => tickRowsFor({ notes, questionCount: questions.total, files: files ?? [], pdfPlans }),
    [notes, questions.total, files, pdfPlans],
  );
  // What the sheet could send. A visit whose only file is one the server cannot read (a file still
  // uploading, another kind of file) offers nothing to tick, so it shows no row, as E1
  // (pm-feature-review). A PDF still being checked counts: the plan is asked when the sheet opens.
  const sendable = rows.filter(mayOffer);
  // Two questions, kept apart (both reviewers, pass 2): whether a STORED summary may exist is
  // decided by any source at all, sendable today or not (a file still uploading, a PDF, or a
  // phone read that failed), so a summary and its call line never vanish while a file syncs.
  // Whether the ROW may be offered is decided by what the sheet could send.
  const hasAnySource = files === null && !filesFailed
    ? null
    : (notes ?? '').trim().length > 0 || questions.total > 0 || (files ?? []).length > 0 || filesFailed;
  const hasContent = hasAnySource;
  const { read, reload } = useVisitSummary(hasContent ? visitId : null);
  const history = useMemo(() => (update ? rowHistory(rows, update.previous) : undefined), [update, rows]);

  // Re-read on every return to the page (a summary written or deleted elsewhere), but not on the
  // first focus, which the mount already covers.
  const focused = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (focused.current) {
        setHold(rowHoldFor(userId, visitId));
        void loadFiles();
        reload();
        // C4's Update at the foot of the summary, once (C-22).
        const asked = takeUpdate(visitId);
        if (asked) void startRef.current(asked);
      }
      focused.current = true;
    }, [userId, visitId, loadFiles, reload]),
  );
  useEffect(() => {
    void loadFiles();
  }, [loadFiles]);

  // A write from this phone settled while the page was up: read again, and pick up any refusal it
  // held for the row (the screen holds it before it clears the write).
  const wasWriting = useRef(writing);
  useEffect(() => {
    if (wasWriting.current && !writing) {
      setHold(rowHoldFor(userId, visitId));
      reload();
    }
    wasWriting.current = writing;
  }, [writing, userId, visitId, reload]);

  // The focus callback calls this render's startSummary, never the one it closed over.
  const startRef = useRef(startSummary);
  startRef.current = startSummary;

  /** A first summary, or (handed the earlier ticks) an update. The same checks either way. */
  async function startSummary(asUpdate: { previous: SummaryPrevious | undefined } | null = null) {
    if (busy || !userId) return;
    // Read from the store, not this render: a focus can run before the page re-renders (CUL-3051).
    if (isWriting(useVisitSummaryStore.getState(), userId, visitId)) return;
    setUpdate(asUpdate);
    setBusy(true);
    setCheckFailed(false);
    try {
      const boundary = await consentDoorState(userId);
      if (boundary === 'ask') return setRowOverride('not_asked');
      if (boundary === 'declined') return setRowOverride('off');
      if (boundary !== 'proceed') return setCheckFailed(true);
      const own = await readVisitSummaryConsent(userId);
      if (own === 'granted') return setSheetOpen(true);
      if (own === 'declined') return setRowOverride('off');
      if (own === 'ask') return setPermission({ visible: true, saving: false, error: null });
      setCheckFailed(true);
    } catch {
      setCheckFailed(true);
    } finally {
      setBusy(false);
    }
  }

  async function allow() {
    if (!userId || permission.saving) return;
    setPermission({ visible: true, saving: true, error: null });
    const saved = await grantVisitSummaryConsent(userId);
    if (saved !== 'saved') {
      setPermission({ visible: true, saving: false, error: VISIT_SUMMARY_PERMISSION.writeFailed });
      return;
    }
    // C-14: iOS will not present the sheet while the permission sheet is still sliding away,
    // so the sheet opens on its onDismiss (or a fallback, so it can never hang).
    pendingSheet.current = true;
    setPermission({ visible: false, saving: false, error: null });
    if (Platform.OS !== 'ios') openPendingSheet();
    else pendingTimer.current = setTimeout(openPendingSheet, DISMISS_FALLBACK_MS);
  }

  function openPendingSheet() {
    if (pendingTimer.current) {
      clearTimeout(pendingTimer.current);
      pendingTimer.current = null;
    }
    if (!pendingSheet.current) return;
    pendingSheet.current = false;
    setSheetOpen(true);
  }

  if (hasContent === null || hasContent === false || read.status === 'off') return null;

  let body: ReactNode;
  if (read.status === 'loading') {
    body = <VisitSummaryCard state={{ kind: 'loading' }} />;
  } else if (read.status === 'failed') {
    body = <VisitSummaryCard state={{ kind: 'failed', onRetry: reload }} />;
  } else if (read.status === 'summary') {
    const summary = read.summary;
    body = (
      <VisitSummaryCard
        state={{
          kind: 'summary',
          summary,
          petName,
          onRead: () => onOpenSummary({ mode: 'read' }),
          onOpenQuote,
          onUpdate: writing ? undefined : () => void startSummary({ previous: summary.previous }),
        }}
      />
    );
  } else if (read.status === 'none' && sendable.length === 0 && !writing) {
    // No summary, and nothing the sheet could send today (a PDF until PR-08b, a file still
    // uploading): no row, as E1.
    return null;
  } else {
    body = (
      <View>
        <SummarizeRow state={rowState()} />
        {checkFailed ? <ThemedText variant="note" style={styles.error} accessibilityRole="alert">{ROW_CHECK_FAILED}</ThemedText> : null}
      </View>
    );
  }

  function rowState(): SummarizeRowState {
    if (writing) return { kind: 'writing' };
    if (read.status === 'offline') return { kind: 'offline' };
    if (rowOverride === 'off' || aiRow?.granted === false) return { kind: 'off', onSettings: onOpenSettings };
    if (rowOverride === 'not_asked') return { kind: 'not_asked', onSettings: onOpenSettings };
    if (hold === 'cap') return { kind: 'cap' };
    if (hold === 'not_entitled') return { kind: 'not_entitled' };
    return {
      kind: 'ready',
      busy,
      detail: rowDetail({
        notes: sendable.some((r) => r.kind === 'notes'),
        questions: sendable.some((r) => r.kind === 'questions') ? questions.total : 0,
        files: sendable.filter((r) => r.kind === 'file').length,
      }),
      onPress: () => void startSummary(),
    };
  }

  return (
    <View style={styles.slot} testID="visit-summary-slot">
      {body}
      <VisitSummaryPermissionSheet
        visible={permission.visible}
        saving={permission.saving}
        error={permission.error}
        onAllow={() => void allow()}
        onNotNow={() => setPermission({ visible: false, saving: false, error: null })}
        onDismissed={openPendingSheet}
      />
      <SummarizeSheet
        visible={sheetOpen}
        title={update ? updateSheetTitle(dateShort) : sheetTitle(dateShort)}
        rows={rows}
        notesLength={(notes ?? '').length}
        questions={questions}
        history={history}
        onCancel={() => setSheetOpen(false)}
        onSummarize={(send) => {
          setSheetOpen(false);
          onOpenSummary(update ? { mode: 'write', send, update: true } : { mode: 'write', send });
        }}
      />
    </View>
  );
}

/** The lapse timer's margin past WRITE_MARK_MS (CUL-3051). */
const LAPSE_SLACK_MS = 250;

/** How long the sheet waits for the permission sheet's onDismiss before opening anyway. */
const DISMISS_FALLBACK_MS = 700;

const styles = StyleSheet.create({
  // The slot carries its own top margin, so when it draws nothing the visit page is the shipped
  // one, byte for byte (acceptance 7 on the page; pm-feature-review blocking 2).
  slot: {
    marginTop: theme.space3,
    gap: theme.space1,
  },
  error: {
    color: theme.colorDestructive,
  },
});
