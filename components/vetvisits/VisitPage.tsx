import { useState, type ReactNode } from 'react';
import { StyleSheet, TouchableOpacity, View, type HostInstance } from 'react-native';
import { CalendarPlus, ChevronRight, FileText, NotebookPen, Plus } from 'lucide-react-native';
import { theme } from '../../constants/theme';
import { SectionLabel } from '../ui/SectionLabel';
import { TextLink } from '../ui/TextLink';
import { ThemedText } from '../ui/ThemedText';
import { CareAnswerRow, TALKED_ABOUT_IT } from './CareAnswerRow';
import type { VisitFace } from './FaceLine';
import { PlanActionRow, PlanDoorRow } from './PlanRows';
import { QuestionRow } from './QuestionRow';
import { VisitPageHeader } from './VisitPageHeader';
import { visitDocumentLabel } from './VisitDetailBody';
import {
  NOT_BOOKED_YET,
  askedSummary,
  formatVisitDate,
  formatVisitWeekday,
  formatWhereLine,
  raisedLabel,
  type AppointmentQuestion,
  type RecheckBooking,
  type VetVisitDetail,
} from '../../lib/vetVisits';
import type { VisitResultsSource } from '../../lib/visitPaperwork';

// The one page, on its Visited face (Correct the visit §4.5, CV-02; mock round 2 §A, §F).
//
// THE PLAN IS IN THE FIRST SCREEN (D1). The shipped screen led with the notes at full
// length, so a visit with 1,817 characters of them looked like a date, a vet and a wall of
// text, and the PM concluded the plan and the paperwork were not shown at all (CUL-2817).
// Notes are capped at four lines here and the plan is the next section. `NOTES_LINE_CAP`
// and that order are pinned by a structural test: they are the row's whole point.
//
// CORRECTED WHERE IT SITS (D2). No Edit mode and no Edit in the header: Notes carries its
// own *Edit*, and each fact row opens the page's one sheet on that one field. The page
// itself routes nowhere and writes nothing; every door and every write is a callback, so
// the host owns the record and this file can be rendered from a fixture.
//
// A SECTION WITH NOTHING IN IT IS ONE ROW (frame F1). An empty section drops its heading
// and leaves the one row that adds to it, and neighbouring add rows share a card, so a
// visit that is a date and a place shows one short list rather than four empty headings.
//
// NO DOOR LEAVES FOR HOW DID IT GO? (row 13, CUL-2825). *Add to this visit*, *Set* and *Book
// it* are each a required callback into the host's own sheet or the booking flow, and a plan
// or paperwork row opens the sheet that takes it off, moves it or opens it (CV-05).

/** The cap on the notes, in lines. Read by the structural test that guards the fold. */
export const NOTES_LINE_CAP = 4;

/** The shipped empty line, kept (frame F1; Principle 5). */
export const VISIT_BARE_LINE =
  'This visit has a date and a place so far. Add what the vet decided whenever you have it.';

export type VisitFactField = 'date' | 'where' | 'reason';

/** One *Talked about it* answer, already in the owner's words. */
export interface VisitPageCareAnswer {
  id: string;
  title: string;
  detail: string;
}

/** One concern this visit can still answer, already in the owner's words. */
export interface VisitPageConcern {
  sign: string;
  title: string;
  detail: string;
}

export interface VisitPageProps {
  face: VisitFace;
  detail: VetVisitDetail;
  /** The RECORD's pet, via `resolveRecordPetName(pets, visit.pet_id)` (CUL-574, CV-02.7). */
  petName: string;
  /** The booking that answers this visit's recheck (`recheckBookingFor`), or null. */
  recheckBooking: RecheckBooking | null;
  /** The answers given at this visit that still stand. */
  careAnswers: ReadonlyArray<VisitPageCareAnswer>;
  /** The answer whose retraction is in flight, if any. */
  careBusyId?: string | null;
  onShowOnHomeAgain: (answerId: string) => void;
  /**
   * The concerns Home is still raising that this visit can answer (CV-13.4): one
   * *Talked about it* row each, under the answers already given. Empty when there are none
   * or Home's concerns could not be read; the page then says nothing about them.
   */
  concernsToAnswer?: ReadonlyArray<VisitPageConcern>;
  /** The sign whose answer is being written, if any. */
  concernBusySign?: string | null;
  onTalkedAbout?: (sign: string) => void;
  /** *Edit* on Notes, and the empty visit's *What the vet said* row. */
  onEditNotes: () => void;
  /** A fact row: the page's sheet, on that one field. */
  onEditFact: (field: VisitFactField) => void;
  /** A course row's door (`lib/visitPlanDoors.ts`); null leaves the row as text. */
  courseDoor: (med: VetVisitDetail['medications'][number]) => (() => void) | null;
  /** A trial row's door; null leaves the row as text. */
  trialDoor: (trial: VetVisitDetail['trials'][number]) => (() => void) | null;
  onOpenDocument: (groupId: string) => void;
  onResultsArrived: (source: VisitResultsSource) => void;
  pdfAvailable: boolean;
  resultsBusy?: boolean;
  /**
   * *Add a question* (CV-04.3). Every clinic visit has a home for one since row 03: its
   * booking's list, or its own `vet_visits.questions`. Absent, no add row is drawn (C-7: no
   * control, no claim), which is how a host with no writer renders this page.
   */
  onAddQuestion?: () => void;
  /** A question's tick: asked, or not, in one tap (CV-04.1). Absent, the rows draw no tick. */
  onToggleQuestion?: (question: AppointmentQuestion) => void;
  /** A question's row: opens its sheet. */
  onOpenQuestion: (question: AppointmentQuestion) => void;
  /** Each question row's node as it mounts and leaves, so the host can return focus to it. */
  registerQuestionRow?: (questionId: string, node: HostInstance | null) => void;
  /** *Reports for this visit*, drawn by the host (`VisitReports` reads for itself). */
  reports?: ReactNode;
  /** *Add to this visit* (row 05, CV-05.1): the page's own sheet. */
  onAddToVisit: () => void;
  /**
   * A plan row's sheet (CV-05.2, CV-05.3): take the course or trial off this visit, move
   * it, or open it. With it every plan row is a button, whatever its door; the door is
   * the sheet's *Open* row. Absent, the row is its door, as before.
   */
  onOpenLinkedItem?: (item: VisitLinkedItemRef) => void;
  /** A document's sheet (CV-05.4). Absent, the row opens the document, as before. */
  onOpenPaperwork?: (document: { groupId: string; title: string }) => void;
  /** Each plan and paperwork row's node, so the host can return focus to the row a sheet opened from. */
  registerLinkRow?: (key: string, node: HostInstance | null) => void;
  /**
   * The visit summary's place (CUL-3026, build rule 9): under the header, above Notes. Drawn by
   * the host (`VisitSummarySlot` reads for itself and draws nothing with its flag off).
   */
  summary?: ReactNode;
  /** The recheck's sheet (row 06, CV-06.1): change the date or clear it, or set one where
   *  the visit names none. */
  onOpenRecheck: () => void;
  /** *Book it* on the recheck row: the one booking flow, seeded with the date. */
  onBookRecheck: () => void;
}

/** The recheck row's focus key (`registerLinkRow`). */
export const RECHECK_ROW_KEY = 'recheck';

/** A plan row as the page hands it to its sheet. `key` is the row's focus key. */
export interface VisitLinkedItemRef {
  kind: 'course' | 'trial';
  id: string;
  title: string;
  key: string;
}

/** The heading over the concerns this visit can still answer: a question, since nothing
 *  under it has been said yet. */
export const cameUpLabel = (count: number): string => (count === 1 ? 'Did this come up at the visit?' : 'Did these come up at the visit?');

/** The focus key of a plan or paperwork row (`registerLinkRow`). */
export const linkRowKey = (kind: 'course' | 'trial' | 'document', id: string) => `${kind}:${id}`;

type Block =
  | { type: 'section'; key: string; node: ReactNode }
  | { type: 'add'; key: string; node: ReactNode };

export function VisitPage(props: VisitPageProps) {
  const {
    face, detail, petName, recheckBooking, careAnswers, careBusyId = null, onShowOnHomeAgain, onEditNotes, onEditFact,
    concernsToAnswer = [], concernBusySign = null, onTalkedAbout,
    courseDoor, trialDoor, onOpenDocument, onResultsArrived, pdfAvailable, resultsBusy, onAddQuestion,
    onToggleQuestion, onOpenQuestion, registerQuestionRow, reports,
    onAddToVisit, onOpenLinkedItem, onOpenPaperwork, registerLinkRow, onOpenRecheck, onBookRecheck, summary: summarySlot,
  } = props;
  const linkRef = (key: string) => (registerLinkRow ? (node: HostInstance | null) => registerLinkRow(key, node) : undefined);
  const { visit } = detail;

  const where = formatWhereLine({ clinicName: visit.clinic_name, vetName: visit.vet_name });
  const reason = visit.reason?.trim() ?? '';
  const subtitle = [where, reason].filter((s) => s.length > 0).join(' · ');
  const weekday = shortVisitDay(visit.visited_at);
  const eyebrow = weekday ? `Visited · ${weekday}` : 'Visited';

  const notes = visit.notes?.trim() ?? '';
  const hasPlan = detail.medications.length > 0 || detail.trials.length > 0 || !!visit.next_visit_at;
  const ownQuestions = detail.questions.filter((q) => q.source === 'owner');
  // A concern the app offered that was not ticked in the room keeps its shipped section:
  // it is not one of the owner's questions, so it enters neither number in the label.
  const unaskedRecordRows = detail.questions.filter((q) => q.source !== 'owner' && !q.asked_at);
  const raised = raisedLabel(askedSummary(detail.questions));
  const bare = notes.length === 0 && !hasPlan && detail.documents.length === 0;

  const tertiary = theme.colorTextTertiary;
  const blocks: Block[] = [];

  // ── Notes ────────────────────────────────────────────────────────────────────
  if (notes.length > 0) {
    blocks.push({
      type: 'section',
      key: 'notes',
      node: <NotesSection notes={notes} petName={petName} onEdit={onEditNotes} />,
    });
  } else {
    blocks.push({
      type: 'add',
      key: 'notes',
      node: (
        <PlanActionRow
          glyph={<NotebookPen size={16} color={tertiary} strokeWidth={2} />}
          title="What the vet said"
          actionLabel="Add"
          onPress={onEditNotes}
        />
      ),
    });
  }

  // ── The plan ─────────────────────────────────────────────────────────────────
  const addToVisit = (
    <PlanActionRow
      glyph={<Plus size={16} color={tertiary} strokeWidth={2} />}
      title="Add to this visit"
      subtitle={`From ${petName}’s record only`}
      actionLabel="Add"
      onPress={onAddToVisit}
    />
  );
  if (hasPlan) {
    blocks.push({
      type: 'section',
      key: 'plan',
      node: (
        <View testID="visit-section-plan">
          <SectionLabel label="The plan" header style={styles.sectionLabel} />
          <View style={styles.rows}>
            {detail.medications.map((med) => (
              <RecordRow
                key={med.id}
                testID={`visit-plan-course-${med.id}`}
                title={med.drugName}
                // The course's own numbers stay the course's (CUL-746): this row says what
                // the visit is tied to, never how many doses it has seen.
                sub={[med.doseAmount, med.status === 'active' ? 'Still on it' : 'Ended', 'linked to this visit']
                  .filter(Boolean)
                  .join(' · ')}
                rowRef={linkRef(linkRowKey('course', med.id))}
                onPress={
                  onOpenLinkedItem
                    ? () => onOpenLinkedItem({ kind: 'course', id: med.id, title: med.drugName, key: linkRowKey('course', med.id) })
                    : courseDoor(med)
                }
              />
            ))}
            {detail.trials.map((trial) => (
              <RecordRow
                key={trial.id}
                testID={`visit-plan-trial-${trial.id}`}
                title={trial.label}
                sub={`${trial.status === 'active' ? 'Trial running' : 'Trial ended'} · linked to this visit`}
                rowRef={linkRef(linkRowKey('trial', trial.id))}
                onPress={
                  onOpenLinkedItem
                    ? () => onOpenLinkedItem({ kind: 'trial', id: trial.id, title: trial.label, key: linkRowKey('trial', trial.id) })
                    : trialDoor(trial)
                }
              />
            ))}
            <RecheckLine
              nextVisitAt={visit.next_visit_at}
              booking={recheckBooking}
              onOpenRecheck={onOpenRecheck}
              onBookRecheck={onBookRecheck}
              rowRef={linkRef(RECHECK_ROW_KEY)}
            />
            {addToVisit}
          </View>
        </View>
      ),
    });
  } else {
    blocks.push({ type: 'add', key: 'plan', node: addToVisit });
  }

  // ── Raised ───────────────────────────────────────────────────────────────────
  if (raised && ownQuestions.length > 0) {
    const summary = askedSummary(detail.questions);
    blocks.push({
      type: 'section',
      key: 'raised',
      node: (
        <View testID="visit-section-raised">
          <SectionLabel
            label={raised}
            header
            style={styles.sectionLabel}
            // Frame F8: "Raised, 2 of 2 asked".
            accessibilityLabel={summary ? `Raised, ${summary.asked} of ${summary.total} asked` : undefined}
          />
          <View style={styles.rows}>
            {ownQuestions.map((q) => (
              <QuestionRow
                key={q.id}
                ref={registerQuestionRow ? (node) => registerQuestionRow(q.id, node) : undefined}
                question={q}
                face={face}
                onOpen={() => onOpenQuestion(q)}
                onToggleAsked={onToggleQuestion ? () => onToggleQuestion(q) : undefined}
                testID={`visit-question-${q.id}`}
              />
            ))}
            {onAddQuestion ? <AddQuestionRow onPress={onAddQuestion} /> : null}
          </View>
        </View>
      ),
    });
  } else if (onAddQuestion) {
    blocks.push({ type: 'add', key: 'raised', node: <AddQuestionRow onPress={onAddQuestion} /> });
  }

  if (unaskedRecordRows.length > 0) {
    blocks.push({
      type: 'section',
      key: 'not-asked',
      node: (
        <View testID="visit-section-not-asked">
          <SectionLabel label="Not asked at the visit" header style={styles.sectionLabel} />
          <View style={styles.rows}>
            {unaskedRecordRows.map((q) => (
              <View key={q.id} style={styles.row} accessible accessibilityLabel={`Not asked: ${q.text.trim()}`}>
                <View style={styles.rowMain}>
                  <ThemedText style={styles.questionText}>{q.text.trim()}</ThemedText>
                </View>
              </View>
            ))}
          </View>
        </View>
      ),
    });
  }

  // ── Paperwork ────────────────────────────────────────────────────────────────
  const resultsRow = (
    <PlanActionRow
      glyph={<FileText size={16} color={tertiary} strokeWidth={2} />}
      title="Results arrived?"
      subtitle="A printout or a PDF, filed under this visit"
      actionLabel="Photograph"
      onPress={() => onResultsArrived('camera')}
      busy={resultsBusy}
      // A binary without the Files picker gets no PDF button rather than a dimmed one (C-7).
      secondaryLabel={pdfAvailable ? 'PDF' : undefined}
      onSecondaryPress={pdfAvailable ? () => onResultsArrived('files') : undefined}
    />
  );
  if (detail.documents.length > 0) {
    blocks.push({
      type: 'section',
      key: 'paperwork',
      node: (
        <View testID="visit-section-paperwork">
          <SectionLabel label="Paperwork · in Vet Files" header style={styles.sectionLabel} />
          <View style={styles.rows}>
            {detail.documents.map((doc) => (
              <PlanDoorRow
                key={doc.groupId}
                glyph={<FileText size={16} color={tertiary} strokeWidth={2} />}
                title={visitDocumentLabel(doc)}
                // The date is said once: an untitled document already carries it in its name.
                subtitle={doc.title?.trim() && doc.documentDate ? formatVisitDate(doc.documentDate) : undefined}
                touchableRef={linkRef(linkRowKey('document', doc.groupId))}
                testID={`visit-paperwork-${doc.groupId}`}
                onPress={() =>
                  onOpenPaperwork
                    ? onOpenPaperwork({ groupId: doc.groupId, title: visitDocumentLabel(doc) })
                    : onOpenDocument(doc.groupId)
                }
              />
            ))}
            {resultsRow}
          </View>
        </View>
      ),
    });
  } else {
    blocks.push({ type: 'add', key: 'paperwork', node: resultsRow });
  }

  // ── Talked about at this visit ───────────────────────────────────────────────
  // Answers given, then the concerns still open (CV-13.4). Offered only with a handler: a
  // row whose press goes nowhere would be a control that is not one.
  const offered = onTalkedAbout ? concernsToAnswer : [];
  if (careAnswers.length > 0 || offered.length > 0) {
    blocks.push({
      type: 'section',
      key: 'talked',
      node: (
        <View testID="visit-section-talked">
          {/* TWO HEADINGS, NEVER ONE (pm-feature-review, CUL-2825). A concern not yet answered
              under "Talked about at this visit" would be the page saying it was discussed. */}
          {careAnswers.length > 0 ? (
            <>
              <SectionLabel label="Talked about at this visit" header style={styles.sectionLabel} />
              <View style={styles.rows}>
                {careAnswers.map((a) => (
                  <CareAnswerRow
                    key={a.id}
                    testID={`care-answer-${a.id}`}
                    title={a.title}
                    detail={a.detail}
                    busy={careBusyId === a.id}
                    onShowAgain={() => onShowOnHomeAgain(a.id)}
                  />
                ))}
              </View>
            </>
          ) : null}
          {offered.length > 0 ? (
            <View testID="visit-section-came-up">
              <SectionLabel label={cameUpLabel(offered.length)} header style={styles.sectionLabel} />
              <View style={styles.rows}>
                {offered.map((c) => (
                  <CareAnswerRow
                    key={`offer-${c.sign}`}
                    testID={`care-offer-${c.sign}`}
                    title={c.title}
                    detail={c.detail}
                    actionLabel={TALKED_ABOUT_IT}
                    busy={concernBusySign === c.sign}
                    onShowAgain={() => onTalkedAbout?.(c.sign)}
                  />
                ))}
              </View>
            </View>
          ) : null}
        </View>
      ),
    });
  }

  return (
    <View testID="visit-page">
      <VisitPageHeader
        face={face}
        eyebrow={eyebrow}
        spoken={`Visited, ${spokenVisitDay(visit.visited_at)}`.replace(/, $/, '')}
        petName={petName}
        subtitle={subtitle}
      />

      {/* No wrapper: the slot carries its own margin, so a slot that draws nothing leaves the
          shipped page unchanged (acceptance 7). */}
      {summarySlot ?? null}

      {bare ? <ThemedText style={styles.bare}>{VISIT_BARE_LINE}</ThemedText> : null}

      {mergeAddRows(blocks).map((b) => (
        <View key={b.key} style={styles.block} testID={`visit-block-${b.key}`}>
          {b.node}
        </View>
      ))}

      {reports ?? null}

      <View style={styles.block} testID="visit-section-facts">
        <SectionLabel label="The visit" header style={styles.sectionLabel} />
        <View style={styles.rows}>
          <FactRow
            testID="visit-fact-date"
            label="Date"
            value={weekday || 'Not added'}
            onPress={() => onEditFact('date')}
          />
          <FactRow
            testID="visit-fact-where"
            label="Where and who"
            value={where || 'Not added'}
            onPress={() => onEditFact('where')}
          />
          <FactRow
            testID="visit-fact-reason"
            label="Reason"
            value={reason || 'Not added'}
            onPress={() => onEditFact('reason')}
          />
        </View>
      </View>
    </View>
  );
}

/** Neighbouring add rows share one card (frame F1); a section between them splits it. */
function mergeAddRows(blocks: Block[]): Array<{ key: string; node: ReactNode }> {
  const out: Array<{ key: string; node: ReactNode }> = [];
  let run: Block[] = [];
  const close = () => {
    if (run.length === 0) return;
    out.push({
      key: `add-${run.map((b) => b.key).join('-')}`,
      node: (
        <View style={styles.rows}>
          {run.map((b) => (
            <View key={b.key} testID={`visit-add-${b.key}`}>{b.node}</View>
          ))}
        </View>
      ),
    });
    run = [];
  };
  for (const b of blocks) {
    if (b.type === 'add') {
      run.push(b);
      continue;
    }
    close();
    out.push({ key: b.key, node: b.node });
  }
  close();
  return out;
}

/** 'Wed, Sep 16' from a day key, with the year once the visit is from another one
 *  ('Wed, Sep 16, 2026'): a past visit never reads as this year's. '' when unreadable. */
export function shortVisitDay(day: string, now: Date = new Date()): string {
  const full = formatVisitWeekday(day);
  const dated = formatVisitDate(day, now);
  if (!full || !dated) return '';
  return `${full.slice(0, 3)}, ${dated}`;
}

/** The same day in full for VoiceOver: 'Wednesday, Sep 16', with the year when it differs. */
function spokenVisitDay(day: string, now: Date = new Date()): string {
  const full = formatVisitWeekday(day);
  const dated = formatVisitDate(day, now);
  if (!full || !dated) return '';
  return `${full.slice(0, full.indexOf(','))}, ${dated}`;
}

// *Notes*, never *What the vet said*, over text the record already holds (CUL-2791): How
// did it go? seeds the field from the booking's draft, which the owner starts days ahead,
// so the words may be the owner's own prep. The label claims only what it is.
function NotesSection({ notes, petName, onEdit }: { notes: string; petName: string; onEdit: () => void }) {
  const [expanded, setExpanded] = useState(false);
  // How many lines the notes take with no cap, measured by a hidden copy: with
  // `numberOfLines` set, the visible node only ever reports the lines it kept.
  const [lineCount, setLineCount] = useState<number | null>(null);
  const overflows = lineCount !== null && lineCount > NOTES_LINE_CAP;

  return (
    <View testID="visit-section-notes">
      <View style={styles.labelRow}>
        <SectionLabel label="Notes" header />
        <TextLink
          label="Edit"
          accessibilityLabel={`Edit notes from ${petName}’s visit`}
          variant="caption"
          onPress={onEdit}
          style={styles.labelAction}
          testID="visit-notes-edit"
        />
      </View>
      <View>
        <ThemedText
          style={[styles.notes, styles.notesMeasure]}
          onTextLayout={(e) => setLineCount(e.nativeEvent.lines.length)}
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          testID="visit-notes-measure"
        >
          {notes}
        </ThemedText>
        <ThemedText
          style={styles.notes}
          numberOfLines={expanded ? undefined : NOTES_LINE_CAP}
          testID="visit-notes"
        >
          {notes}
        </ThemedText>
      </View>
      {overflows ? (
        <TextLink
          label={expanded ? 'Show less' : 'Read more'}
          variant="caption"
          onPress={() => setExpanded((v) => !v)}
          testID="visit-notes-more"
        />
      ) : null}
    </View>
  );
}

// The recheck is a date until the owner books it (§4.4 R2). One predicate decides "booked"
// for every reader (`recheckBookingFor`, read by the host), and a booking prints its OWN
// date and place, never the recheck's.
function RecheckLine({
  nextVisitAt, booking, onOpenRecheck, onBookRecheck, rowRef,
}: {
  nextVisitAt: string | null;
  booking: RecheckBooking | null;
  onOpenRecheck: () => void;
  onBookRecheck: () => void;
  rowRef?: (node: HostInstance | null) => void;
}) {
  const glyph = <CalendarPlus size={16} color={theme.colorTextTertiary} strokeWidth={2} />;
  // A SET DATE CAN BE CORRECTED (row 06, CV-06.1): the row opens the recheck's sheet, booked
  // or not, because the vet's "around" can be wrong either way. *Book it* stays one tap.
  if (nextVisitAt && booking) {
    const subtitle = [booking.when, 'Booked', booking.where].filter(Boolean).join(' · ');
    return (
      <View testID="visit-recheck-booked">
        <PlanDoorRow glyph={glyph} title="Next visit" subtitle={subtitle} onPress={onOpenRecheck} touchableRef={rowRef} testID="visit-recheck-open" />
      </View>
    );
  }
  if (nextVisitAt) {
    const title = `Recheck around ${formatVisitDate(nextVisitAt)}`;
    return (
      <View testID="visit-recheck-date">
        <PlanActionRow
          glyph={glyph}
          title={title}
          subtitle={NOT_BOOKED_YET}
          actionLabel="Book it"
          onPress={onBookRecheck}
          onOpen={onOpenRecheck}
          openAccessibilityLabel={`${title}, ${NOT_BOOKED_YET}. Change or clear it`}
          openRef={rowRef}
          openTestID="visit-recheck-open"
        />
      </View>
    );
  }
  return (
    <View testID="visit-recheck-none">
      <PlanActionRow glyph={glyph} title="No recheck set" actionLabel="Set" onPress={onOpenRecheck} />
    </View>
  );
}

function AddQuestionRow({ onPress }: { onPress: () => void }) {
  return (
    <View testID="visit-add-question">
      <PlanActionRow
        glyph={<Plus size={16} color={theme.colorTextTertiary} strokeWidth={2} />}
        title="Add a question"
        actionLabel="Add"
        onPress={onPress}
      />
    </View>
  );
}

// One row, two hosts (C-7): a row with a door is a button with a chevron, a row without one
// is a plain `accessible` View, never a touchable carrying `disabled`. Nothing truncates
// (frame F5): a long food name wraps to a second line.
function RecordRow({
  title, sub, onPress, testID, rowRef,
}: {
  title: string; sub: string; onPress?: (() => void) | null; testID?: string;
  rowRef?: (node: HostInstance | null) => void;
}) {
  const label = sub ? `${title}, ${sub}` : title;
  const body = (
    <View style={styles.rowMain}>
      <ThemedText style={styles.rowTitle}>{title}</ThemedText>
      {sub ? <ThemedText style={styles.rowSub}>{sub}</ThemedText> : null}
    </View>
  );
  if (!onPress) {
    return (
      <View style={styles.row} accessible accessibilityLabel={label} testID={testID}>
        {body}
      </View>
    );
  }
  return (
    <TouchableOpacity
      ref={rowRef}
      style={styles.row}
      onPress={onPress}
      activeOpacity={0.7}
      accessibilityRole="button"
      accessibilityLabel={label}
      testID={testID}
    >
      {body}
      <ChevronRight size={18} color={theme.colorTextTertiary} strokeWidth={2} />
    </TouchableOpacity>
  );
}

// A fact of the visit, and the door to the one sheet that corrects it. The value leads and
// the label names it (mock A2). The label says what the tap does (C-8).
function FactRow({
  label, value, onPress, testID,
}: { label: string; value: string; onPress: () => void; testID: string }) {
  return (
    <TouchableOpacity
      style={styles.row}
      onPress={onPress}
      activeOpacity={0.7}
      accessibilityRole="button"
      accessibilityLabel={`${label}, ${value}. Change it`}
      testID={testID}
    >
      <View style={styles.rowMain}>
        <ThemedText style={styles.rowTitle}>{value}</ThemedText>
        <ThemedText style={styles.rowSub}>{label}</ThemedText>
      </View>
      <ChevronRight size={18} color={theme.colorTextTertiary} strokeWidth={2} />
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  block: {
    marginTop: theme.space3,
  },
  sectionLabel: {
    marginBottom: theme.space1,
  },
  // The label and its *Edit* share a line. The link is a 44pt box by its own height, so the
  // row is that tall and the label centres on it; nothing here carries hitSlop (C-5).
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: theme.space2,
  },
  labelAction: {
    alignSelf: 'center',
  },
  notes: {
    fontSize: theme.textSM,
    lineHeight: theme.lineHeightSM,
    color: theme.colorTextPrimary,
  },
  // Out of flow and unseen: it exists only to report how many lines the notes need.
  notesMeasure: {
    position: 'absolute',
    left: 0,
    right: 0,
    opacity: 0,
  },
  rows: {
    borderRadius: theme.radiusMedium,
    borderWidth: 1,
    borderColor: theme.colorBorder,
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space2,
    paddingVertical: theme.space1_5,
    paddingHorizontal: theme.space1_5,
    minHeight: theme.hitTarget + theme.space1_5,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: theme.colorBorder,
  },
  rowMain: {
    flex: 1,
    minWidth: 0,
  },
  rowTitle: {
    fontSize: theme.textMD,
    fontWeight: theme.weightMedium,
    lineHeight: theme.lineHeightBody,
    color: theme.colorTextPrimary,
  },
  rowSub: {
    fontSize: theme.textXS,
    lineHeight: theme.lineHeightXS,
    color: theme.colorTextSecondary,
    marginTop: theme.spaceMicro,
  },
  questionText: {
    fontSize: theme.textMD,
    lineHeight: theme.lineHeightBody,
    color: theme.colorTextPrimary,
  },
  bare: {
    fontSize: theme.textSM,
    lineHeight: theme.lineHeightSM,
    color: theme.colorTextSecondary,
    marginTop: theme.space3,
  },
});
