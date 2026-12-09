import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert } from 'react-native';
import { router } from 'expo-router';
import { AddMedicationModal, type VisitModeInput } from '../profile/AddMedicationModal';
import { ProposalSection } from './ProposalSection';
import {
  PROPOSAL_ADD_FAILED,
  PROPOSAL_ADD_REFUSED,
  proposalAddedMessage,
  proposalSavedMessage,
  proposalUndoFailed,
  staleLine,
} from '../../constants/visitSummaryCopy';
import { attachToVisit, formatVisitDate, newRecordNotLinkedCopy, takeOffVisit, VisitClaimRefused } from '../../lib/vetVisits';
import { LINK_SNACKBAR_DELAY_MS, pushLinkWrite } from '../../lib/visitLinkActions';
import { visitCourseHref, visitTrialHref } from '../../lib/visitPlanDoors';
import { proposalRows, type ProposalRowModel } from '../../lib/visitProposals';
import { proposalContext, readProposalRecord, type ProposalRecord } from '../../lib/visitProposalRecord';
import type { DrawnSummary } from '../../lib/visitSummaryModel';
import { resolveRecordPetName, usePetStore } from '../../store/petStore';
import { useSnackbarStore } from '../../store/snackbarStore';

// The host of *Save from this visit* (Visit summary PR-16, CUL-3037): the record read, the one
// write this screen makes (*Add to this visit*, with Undo), and the medicine form in visit mode.
// The summary screen holds the `visit_summary` gate and draws this under *What was decided*
// (S1 a); nothing here is reachable with the flag off.
//
// RULE 5: nothing of a kind acts until its read answers. Until then `courses` and `trials` are
// null and every row waits. A failed read says so and keeps every row waiting (C-12).
//
// THE FORM OUTLIVES THE SUMMARY ROW (round 7 rule 3). Once the owner has confirmed the words, the
// form holds its own copy of the name and the quote. A summary that goes out of date, or is
// deleted, while the form is open never blocks the owner's save, and the origin points at the
// visit, never at the summary.

type ReadState = { kind: 'loading' } | { kind: 'ready'; record: ProposalRecord } | { kind: 'failed' } | { kind: 'gone' };

export interface VisitProposalsProps {
  visitId: string;
  summary: DrawnSummary;
}

export function VisitProposals({ visitId, summary }: VisitProposalsProps) {
  const pets = usePetStore((s) => s.pets);
  const activePetId = usePetStore((s) => s.activePet?.id ?? null);
  const [read, setRead] = useState<ReadState>({ kind: 'loading' });
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [form, setForm] = useState<{ petId: string; input: VisitModeInput } | null>(null);
  const live = useRef(true);
  useEffect(() => () => { live.current = false; }, []);

  const load = useCallback(async () => {
    try {
      const record = await readProposalRecord(visitId);
      if (!live.current) return;
      setRead(record ? { kind: 'ready', record } : { kind: 'gone' });
    } catch (err) {
      console.warn('[visit-proposals] record read failed:', err);
      if (live.current) setRead({ kind: 'failed' });
    }
  }, [visitId]);

  useEffect(() => { void load(); }, [load]);

  const record = read.kind === 'ready' ? read.record : null;
  const rows = useMemo(() => proposalRows({
    visitId,
    visits: record?.visits ?? [],
    proposals: summary.proposals ?? [],
    decided: summary.decided,
    courses: record?.courses ?? null,
    trials: record?.trials ?? null,
    stale: summary.stale !== undefined,
  }), [visitId, record, summary]);

  const contexts = useMemo(() => {
    const out: Record<string, string | null> = {};
    if (record) for (const r of rows) out[r.key] = proposalContext(r, record, visitId, (d) => formatVisitDate(d));
    return out;
  }, [rows, record, visitId]);

  const petName = resolveRecordPetName(pets, record?.petId ?? null);
  const titleOf = (row: ProposalRowModel) => (row.itemId && record?.facts.get(row.itemId)?.title) || row.name;

  async function add(row: ProposalRowModel) {
    if (!record || !row.itemId || busyKey !== null || row.action !== 'add') return;
    const kind = row.kind;
    const itemId = row.itemId;
    const title = titleOf(row);
    setBusyKey(row.key);
    try {
      await attachToVisit(kind, itemId, visitId, 'summary_added');
      pushLinkWrite(kind);
      const show = useSnackbarStore.getState().show;
      show(
        {
          message: proposalAddedMessage(petName, title, formatVisitDate(record.visitDay)),
          actionLabel: 'Undo',
          onAction: async () => {
            // A failed Undo is said (C-12): the visit and the report still carry the link.
            try {
              if (await takeOffVisit(kind, itemId, visitId)) pushLinkWrite(kind);
              else show({ message: proposalUndoFailed(title) });
            } catch (err) {
              console.warn('[visit-proposals] undo failed:', err);
              show({ message: proposalUndoFailed(title) });
            }
            void load();
          },
        },
        { delayMs: LINK_SNACKBAR_DELAY_MS },
      );
    } catch (err) {
      if (err instanceof VisitClaimRefused) {
        Alert.alert(PROPOSAL_ADD_REFUSED);
      } else {
        console.warn('[visit-proposals] add failed:', err);
        Alert.alert(PROPOSAL_ADD_FAILED);
      }
    } finally {
      if (live.current) setBusyKey(null);
      void load();
    }
  }

  function doorFor(row: ProposalRowModel): (() => void) | null {
    if (!record || !row.itemId) return null;
    const facts = record.facts.get(row.itemId);
    if (!facts) return null;
    const onThisVisit = [...record.courses, ...record.trials].some((i) => i.id === row.itemId && i.vetVisitId === visitId);
    if (!onThisVisit) return null;
    const status = facts.active ? 'active' : 'ended';
    if (row.kind === 'course') {
      const href = visitCourseHref({
        course: { id: row.itemId, status, medicationItemId: facts.medicationItemId },
        visitPetId: record.petId,
        activePetId,
        nowMs: Date.now(),
      });
      return href ? () => router.push(href) : null;
    }
    const href = visitTrialHref({ trial: { id: row.itemId, status }, visitPetId: record.petId });
    return href ? () => router.push(href) : null;
  }

  return (
    <>
      {/* A visit no longer on the phone offers nothing: there is no record to save into. An open
          form stays open (it is drawn below, on its own copy). */}
      {read.kind === 'gone' ? null : <ProposalSection
        rows={rows}
        contexts={contexts}
        petName={petName}
        staleLine={summary.stale ? staleLine(summary.stale) : null}
        readFailed={read.kind === 'failed'}
        busyKey={busyKey}
        onConfirmStarted={(row) => {
          if (!record) return;
          setForm({
            petId: record.petId,
            input: { visitId, visitDay: record.visitDay, name: row.name, quote: row.quote, petName },
          });
        }}
        onAdd={(row) => void add(row)}
        doorFor={doorFor}
      />}
      {form ? (
        <AddMedicationModal
          visible
          petId={form.petId}
          visit={form.input}
          onClose={() => {
            setForm(null);
            void load();
          }}
          onAdded={(regimen, visitLink) => {
            const refused = newRecordNotLinkedCopy(visitLink);
            if (refused) {
              Alert.alert(refused.title, refused.body);
              return;
            }
            // The bigger write gets its completion too (C-17: it names the pet and the record).
            useSnackbarStore.getState().show(
              { message: proposalSavedMessage(form.input.petName, regimen.drug_name, formatVisitDate(form.input.visitDay)) },
              { delayMs: LINK_SNACKBAR_DELAY_MS },
            );
          }}
        />
      ) : null}
    </>
  );
}
