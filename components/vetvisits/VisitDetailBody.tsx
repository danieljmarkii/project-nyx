import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { ChevronRight, FileText, Plus } from 'lucide-react-native';
import { theme } from '../../constants/theme';
import { SectionLabel } from '../ui/SectionLabel';
import { ThemedText } from '../ui/ThemedText';
import { PlanActionRow } from './PlanRows';
import { formatVisitDate, formatWhereLine, channelOf, type VetVisitDetail } from '../../lib/vetVisits';
import {
  contactBareLine,
  contactClock,
  contactFootnote,
  contactPageHeader,
  isRemoteChannel,
  recordNoun,
  startedPhrase,
  type RemoteChannel,
} from '../../lib/vetContacts';
import type { VisitResultsSource } from '../../lib/visitPaperwork';

interface Props {
  detail: VetVisitDetail;
  /** The RECORD's pet, via `resolveRecordPetName(pets, visit.pet_id)` — CUL-574. */
  petName: string;
  onOpenDocument: (groupId: string) => void;
  /** *Add to the plan*: opens How did it go? for this visit, at The plan (§4.4 R1). */
  onAddToPlan: () => void;
  /** A course row's door (`lib/visitPlanDoors.ts`); null leaves the row as text. */
  courseDoor: (med: VetVisitDetail['medications'][number]) => (() => void) | null;
  /** A trial row's door; null leaves the row as text. */
  trialDoor: (trial: VetVisitDetail['trials'][number]) => (() => void) | null;
  /** *Results arrived?*: results filed under this visit (CUL-2759), photographed or a PDF. */
  onResultsArrived: (source: VisitResultsSource) => void;
  /** Whether this binary can pick a PDF from Files (`isDocumentPickerAvailable`). */
  pdfAvailable: boolean;
  /** The results capture is in flight. */
  resultsBusy?: boolean;
}

// A saved call, text or email, as written (Vet contacts, CUL-2749).
//
// A CLINIC VISIT IS NOT DRAWN HERE. Since Correct the visit row 02 (CUL-2817) a clinic
// visit, and a row whose channel this phone never learned, is the one page's Visited face
// (`VisitPage`), which the host renders. This body answers only for a remote channel and
// returns nothing otherwise, so no path can draw a clinic visit as a contact or twice.
//
// The record decides (CUL-2830): a call reads as a call whatever the Early access switch
// says, so no surface here reads the switch.
export function VisitDetailBody(props: Props) {
  const channel = channelOf(props.detail.visit.channel);
  if (isRemoteChannel(channel)) return <ContactDetailBody {...props} channel={channel} />;
  return null;
}

// A call, text or email (CUL-2749 PR-06; spec §4.6, mock D2 and D3).
//
// The same record as a visit, read through its channel. The header says what it was and that
// there was no exam, in one place, before anything else on the page: "No exam" is said, never
// implied away (spec §6.1). The plan's rows are the shipped tappable `PlanRow`s under *What the
// vet started*; the paperwork is *What the vet sent*, each document with its own date (one
// contact spans days). The footnote names what reaches the report and what stays on the phone.
//
// Nothing renders before the record answers (C-12): the screen holds this body until the read
// lands, so a phone call never flashes "Vet visit" first. *What your vet asked you to watch*
// (Vet instructions R4) is that project's row and is not drawn here.
function ContactDetailBody({
  detail, petName, onOpenDocument, onAddToPlan, courseDoor, trialDoor, onResultsArrived, pdfAvailable, resultsBusy,
  channel,
}: Props & { channel: RemoteChannel }) {
  const { visit } = detail;
  const header = contactPageHeader(petName, channel, visit.visited_at, visit.contacted_at);
  const about = [visit.reason?.trim(), formatWhereLine({ clinicName: visit.clinic_name, vetName: visit.vet_name })]
    .filter((s): s is string => !!s && s.length > 0)
    .join(' · ');
  const started = startedPhrase({ medications: detail.medications, trials: detail.trials });
  const hasStarted = detail.medications.length > 0 || detail.trials.length > 0 || !!visit.next_visit_at;
  const bare = !visit.notes?.trim() && !hasStarted && detail.documents.length === 0;
  const noun = recordNoun(channel);

  return (
    <View>
      {/* One header for VoiceOver, as the mock orders it: "Nyx's call. Phone, Mon, Nov 9, no exam". */}
      <View accessible accessibilityRole="header" accessibilityLabel={`${header.title}. ${header.subtitle.split(' · ').join(', ')}`}>
        <ThemedText style={styles.pageTitle}>{header.title}</ThemedText>
        <ThemedText style={styles.pageSub}>{header.subtitle}</ThemedText>
      </View>
      {about ? <ThemedText style={styles.pageSub}>{about}</ThemedText> : null}

      {visit.notes?.trim() ? (
        <View style={styles.block}>
          <SectionLabel label="Notes" header style={styles.sectionLabel} />
          <ThemedText style={styles.notes}>{visit.notes.trim()}</ThemedText>
        </View>
      ) : null}

      {bare ? (
        <ThemedText style={styles.bare}>
          {contactBareLine(channel, contactClock(visit.visited_at, visit.contacted_at) !== null)}
        </ThemedText>
      ) : null}

      <View style={styles.block}>
        <SectionLabel label="What the vet sent" header style={styles.sectionLabel} />
        <View style={styles.rows}>
          {detail.documents.map((doc) => (
            <PlanRow
              key={doc.groupId}
              title={doc.title?.trim() || (doc.kind === 'lab_result' ? 'Results' : 'Document')}
              sub={doc.documentDate ? formatVisitDate(doc.documentDate) : ''}
              onPress={() => onOpenDocument(doc.groupId)}
            />
          ))}
          <PlanActionRow
            glyph={<FileText size={16} color={theme.colorTextTertiary} strokeWidth={2} />}
            title="Results arrived?"
            subtitle={`A printout or a PDF, filed under this ${noun}`}
            actionLabel="Photograph"
            onPress={() => onResultsArrived('camera')}
            busy={resultsBusy}
            secondaryLabel={pdfAvailable ? 'PDF' : undefined}
            onSecondaryPress={pdfAvailable ? () => onResultsArrived('files') : undefined}
          />
        </View>
      </View>

      <View style={styles.block}>
        <SectionLabel label="What the vet started" header style={styles.sectionLabel} />
        <View style={styles.rows}>
          {detail.medications.map((med) => (
            <PlanRow
              key={med.id}
              title={med.drugName}
              sub={[med.doseAmount, med.status === 'active' ? 'Still on it' : 'Ended']
                .filter(Boolean)
                .join(' · ')}
              onPress={courseDoor(med)}
            />
          ))}
          {detail.trials.map((trial) => (
            <PlanRow
              key={trial.id}
              title={trial.label}
              sub={trial.status === 'active' ? 'Trial running' : 'Trial ended'}
              onPress={trialDoor(trial)}
            />
          ))}
          {visit.next_visit_at ? (
            <PlanRow title="Next visit" sub={`Recheck around ${formatVisitDate(visit.next_visit_at)}`} />
          ) : null}
          <PlanActionRow
            glyph={<Plus size={16} color={theme.colorTextTertiary} strokeWidth={2} />}
            title="Add to the plan"
            subtitle="A med, a trial, a recheck, paperwork"
            actionLabel="Add"
            onPress={onAddToPlan}
          />
        </View>
      </View>

      <ThemedText style={styles.asked}>{contactFootnote(channel, started, detail.documents.length > 0)}</ThemedText>
    </View>
  );
}

/** A document's name on the visit page: the owner's title, else what it is and its date.
 *  An untitled lab result reads as *Results*, the word the door that filed it used. */
export function visitDocumentLabel(doc: { title: string | null; kind: string; documentDate: string | null }): string {
  const named = doc.title?.trim();
  if (named) return named;
  const noun = doc.kind === 'lab_result' ? 'Results' : 'Document';
  const dated = doc.documentDate ? formatVisitDate(doc.documentDate) : '';
  return dated ? `${noun} — ${dated}` : noun;
}

// One row, two hosts (C-7): a row with a door is a button with a chevron, a row without one
// is a plain `accessible` View, never a touchable carrying `disabled`.
function PlanRow({ title, sub, onPress }: { title: string; sub: string; onPress?: (() => void) | null }) {
  const label = sub ? `${title}, ${sub}` : title;
  const body = (
    <View style={styles.rowMain}>
      <ThemedText style={styles.rowTitle} numberOfLines={1}>
        {title}
      </ThemedText>
      {sub ? <ThemedText style={styles.rowSub}>{sub}</ThemedText> : null}
    </View>
  );
  if (!onPress) {
    return (
      <View style={styles.row} accessible accessibilityLabel={label}>
        {body}
      </View>
    );
  }
  return (
    <TouchableOpacity
      style={styles.row}
      onPress={onPress}
      activeOpacity={0.7}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      {body}
      <ChevronRight size={18} color={theme.colorTextTertiary} strokeWidth={2} />
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  eyebrow: {
    fontSize: theme.textXS,
    fontWeight: theme.weightMedium,
    textTransform: 'uppercase',
    letterSpacing: theme.trackingWidest,
    color: theme.colorTextTertiary,
  },
  pageTitle: {
    fontSize: theme.textXL,
    fontWeight: theme.weightSemibold,
    color: theme.colorTextPrimary,
    letterSpacing: theme.trackingTight,
    marginTop: 4,
  },
  pageSub: {
    fontSize: theme.textSM,
    color: theme.colorTextSecondary,
    marginTop: 2,
  },
  block: {
    marginTop: theme.space3,
  },
  sectionLabel: {
    marginBottom: theme.space1,
  },
  notes: {
    fontSize: theme.textMD,
    lineHeight: 22,
    color: theme.colorTextPrimary,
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
    paddingVertical: 11,
    paddingHorizontal: 12,
    minHeight: 56,
  },
  rowMain: {
    flex: 1,
    minWidth: 0,
  },
  rowTitle: {
    fontSize: theme.textMD,
    fontWeight: theme.weightMedium,
    color: theme.colorTextPrimary,
  },
  rowSub: {
    fontSize: theme.textXS,
    color: theme.colorTextSecondary,
    marginTop: 2,
  },
  questionText: {
    fontSize: theme.textMD,
    lineHeight: theme.lineHeightBody,
    color: theme.colorTextPrimary,
  },
  asked: {
    fontSize: theme.textXS,
    color: theme.colorTextTertiary,
    marginTop: theme.space3,
  },
  bare: {
    fontSize: theme.textSM,
    lineHeight: theme.lineHeightSM,
    color: theme.colorTextSecondary,
    marginTop: theme.space3,
  },
});
