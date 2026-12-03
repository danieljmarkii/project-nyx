import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Pressable, StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { theme } from '../../../constants/theme';
import { useLiveRegionAnnouncement } from '../../../hooks/useLiveRegionAnnouncement';
import {
  answerVisitConcern,
  CareAnswerRefused,
  careAnswerLanded,
  pushCareAnswers,
  readCareQuestionRecord,
  recordCareAnswer,
  retractCareAnswer,
  VisitAnswerNotWritten,
} from '../../../lib/careAnswers';
import {
  CARE_SAVED_OFFLINE,
  careQuestionsFor,
  myVetKnowsConfirmation,
  type CareQuestion,
} from '../../../lib/careQuestions';
import {
  careQuestionShownToday,
  markCareQuestionShown,
  mayAskCareQuestion,
  settleCareQuestion,
} from '../../../lib/careQuestionAsked';
import { careStateTakesAnswers, type CareStateView } from '../../../lib/careState';
import { toLocalDayKey } from '../../../lib/utils';
import { ThemedText } from '../../ui/ThemedText';

// CareAnswers — the owner's answers to a raised concern, on the finding's own screen
// (Engines v3 PR-35, CUL-1418; docs/nyx-care-state-requirements.md §3.2, §3.4, §7;
// mock round 3 §01 1b, §02 2a–2b, §03 3e, and round 2's loop, §08 frames 1 and 5).
//
//   Otis has been on the hydrolyzed trial since Sep 1.        ← at most ONE question,
//   Did Otis's vet start it for the vomiting?                    asked once, one a day
//   [ Yes, for this ]  [ No ]  [ Not sure ]
//
//   [ Book a visit ]  [ My vet knows ]  [ Not yet ]            ← the three answers
//
// TD-4 = D: answers live here, never on Home (Home keeps its three write classes, C-33).
//
// THE GATE IS THE SERVER'S FIELD. This renders only for a concern the server wrote a care
// state on (`careStateViewOf`), and only while that state takes answers (raised, or raised
// again). Flag-off there is no state, so this component is not mounted and its reads never
// run (§9). An escalation (a red flag, a call-tier read, an intake decline, the burden card)
// never carries a state, so nothing here can sit beside one (AC 3).
//
// AN ANSWER NEVER QUIETS THE SCREEN BY ITSELF. It is written on this phone and pushed; the
// care state is the server's (§3.3), so the screen says what was recorded and, until the row
// lands, that Home updates once the phone is back online (mock 3e).
//
// "Not yet" writes nothing and is never removed (fold §3.3): it is what keeps the other two
// honest. "Book a visit" is a door (the shipped booking form, the reason carried in).

interface Props {
  petId: string;
  petName: string;
  view: CareStateView;
  /** The owner's word for the sign ("vomiting"). */
  noun: string;
  /** The finding's title, carried into the booking form as its reason. */
  title: string;
  /** The concern's first onset (`firstOnsetIso`), or null on a worsening card alone. */
  onsetIso: string | null;
}

type Phase =
  | { kind: 'answering' }
  | { kind: 'saving' }
  | { kind: 'told'; answerId: string; said: string; does: string | null; offline: boolean; undo: boolean }
  | { kind: 'not_yet' }
  | { kind: 'taken_back' };

export function CareAnswers({ petId, petName, view, noun, title, onsetIso }: Props) {
  const [question, setQuestion] = useState<CareQuestion | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: 'answering' });
  const open = careStateTakesAnswers(view);

  // A tap's write in flight, held in a REF: `phase` is state, so a second tap in the same
  // frame would pass a state guard and write a second row, and an Undo then retracts only
  // one of them while the screen says Home will ask again (code review).
  const inFlight = useRef(false);

  // The one question: the first the ask-once memory allows today.
  //
  // NEVER ON A CONCERN THAT CAME BACK (adversarial F1). Every question asks about something
  // that happened BEFORE the re-raise (the trial, the course, the last visit), and the
  // server's latch releases on any answer written after it: "Talked about it" for the Sep 16
  // visit would quiet a worsening the Sep 16 visit never saw. §4.5 wants an answer dated
  // after the re-raise, which only "My vet knows" (today) and a new visit can give.
  useEffect(() => {
    // A question from an earlier state never outlives it (pass 2, N4).
    setQuestion(null);
    if (!open || view.state === 'raised_again') return;
    let cancelled = false;
    void (async () => {
      try {
        const today = toLocalDayKey(new Date());
        const record = await readCareQuestionRecord(petId);
        const candidates = careQuestionsFor({ petName, sign: view.sign, noun, onsetIso, today, ...record });
        const shown = await careQuestionShownToday(today);
        for (const q of candidates) {
          if (await mayAskCareQuestion(q.key, today, shown)) {
            if (cancelled) return;
            setQuestion(q);
            await markCareQuestionShown(q.key, today);
            return;
          }
        }
      } catch (e) {
        // The answers below stay: a question that could not be read is simply not asked.
        console.warn('[care-answers] question read failed:', e);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, view.state, petId, petName, view.sign, noun, onsetIso]);

  const announcement =
    phase.kind === 'told' ? `${phase.said}${phase.does ? ` ${phase.does}` : ''}` : phase.kind === 'taken_back' ? TAKEN_BACK : null;
  useLiveRegionAnnouncement(announcement, phase.kind === 'told' ? phase.answerId : phase.kind);

  const save = useCallback(
    async (write: () => Promise<string>, said: string, does: string | null, net: 'undo' | 'none' = 'undo') => {
      if (inFlight.current) return;
      inFlight.current = true;
      setPhase({ kind: 'saving' });
      try {
        const answerId = await write();
        await pushCareAnswers();
        const landed = await careAnswerLanded(answerId).catch(() => false);
        setPhase({ kind: 'told', answerId, said, does, offline: !landed, undo: net === 'undo' });
      } catch (e) {
        console.warn('[care-answers] save failed:', e);
        setPhase({ kind: 'answering' });
        if (e instanceof VisitAnswerNotWritten || e instanceof CareAnswerRefused) {
          // The record refused it at the press (CUL-2957): asking again would refuse again.
          setQuestion(null);
          Alert.alert(VISIT_ANSWER_REFUSED.title, visitAnswerRefusedBody(e));
        } else {
          Alert.alert('That didn’t save', 'Try that again in a moment.');
        }
      } finally {
        inFlight.current = false;
      }
    },
    [],
  );

  if (!open) return null;

  if (phase.kind === 'told') {
    return (
      <View style={styles.block} testID="care-answers-told" accessibilityLiveRegion="polite">
        <ThemedText style={styles.said}>{phase.said}</ThemedText>
        {phase.does ? <ThemedText style={styles.does}>{phase.does}</ThemedText> : null}
        {phase.offline ? <ThemedText style={styles.quiet} testID="care-answers-offline">{CARE_SAVED_OFFLINE}</ThemedText> : null}
        {phase.undo ? (
          <View style={styles.row}>
            <Answer
              label="Undo"
              onPress={async () => {
                if (inFlight.current) return;
                inFlight.current = true;
                try {
                  await retractCareAnswer(phase.answerId);
                  await pushCareAnswers();
                  setPhase({ kind: 'taken_back' });
                } catch (e) {
                  console.warn('[care-answers] undo failed:', e);
                  Alert.alert('That didn’t save', 'Try that again in a moment.');
                } finally {
                  inFlight.current = false;
                }
              }}
            />
          </View>
        ) : null}
      </View>
    );
  }

  const today = toLocalDayKey(new Date());
  const busy = phase.kind === 'saving';
  const askYes = async (q: CareQuestion) => {
    const said = q.kind === 'visit'
      ? `You said you talked about the ${noun} at the visit.`
      : q.kind === 'trial'
        ? `You said ${petName}’s vet started the trial for the ${noun}.`
        : `You said ${petName}’s vet started it for the ${noun}.`;
    // Settled on yes too: the answer is a row, but the server may refuse it (a visit before
    // the course it judges by), and a refused yes must not be asked again every day.
    void settleCareQuestion(q.key, today);
    // A visit answer goes through the visit's own door (CUL-2957 instance 2): the press re-reads
    // the visit and writes only while it is still a live exam dated the day this question named,
    // in one statement. The question was drawn from an earlier read; a date moved or a turn into
    // a call since then must never be answered for a day nobody checked. The server refuses a
    // mismatched day too (CUL-2934 A); this keeps the row from being written at all.
    const w = q.write;
    await save(
      'vetVisitId' in w
        ? () => answerVisitConcern(w.vetVisitId, view.sign, { today, expectedOn: w.anchorOn })
        : () => recordCareAnswer({ petId, sign: view.sign, ...w }),
      said,
      'Home will stop asking you to book.',
    );
  };

  return (
    <View style={styles.block} testID="care-answers">
      {question ? (
        <View style={styles.question} testID="care-question">
          <ThemedText style={styles.questionText}>{question.text}</ThemedText>
          {question.hint ? <ThemedText style={styles.quiet}>{question.hint}</ThemedText> : null}
          <View style={styles.row}>
            <Answer label={question.yes} disabled={busy} onPress={() => void askYes(question)} />
            {question.others.map((label) => (
              <Answer
                key={label}
                label={label}
                disabled={busy}
                onPress={() => {
                  // "Later" leaves the question askable on a later day; the others settle it.
                  if (label !== 'Later') void settleCareQuestion(question.key, today);
                  setQuestion(null);
                }}
              />
            ))}
          </View>
        </View>
      ) : null}

      {phase.kind === 'taken_back' ? <ThemedText style={styles.quiet}>{TAKEN_BACK}</ThemedText> : null}
      {phase.kind === 'not_yet' ? <ThemedText style={styles.quiet}>{NOT_YET_LINE}</ThemedText> : null}

      <View style={styles.row} testID="care-answers-row">
        <Answer
          label="Book a visit"
          disabled={busy}
          onPress={() =>
            router.push({ pathname: '/vet-visits', params: { add: 'booked', pet: petId, reason: title } })
          }
        />
        <Answer
          label="My vet knows"
          disabled={busy}
          onPress={() => {
            const c = myVetKnowsConfirmation(petName, noun, today);
            const write = () => void save(
              () => recordCareAnswer({ petId, sign: view.sign, source: 'my_vet_knows', anchorOn: today }),
              c.said,
              c.does,
              view.state === 'raised_again' ? 'none' : 'undo',
            );
            if (view.state !== 'raised_again') {
              write();
              return;
            }
            // ON A CONCERN THAT CAME BACK the safety net is a confirm BEFORE, not an Undo after
            // (C-21: exactly one). An Undo here would hand the server an older answer with no
            // latch left to hold it, so Home would stay quiet while this screen said it would
            // ask again (adversarial pass 2, N2; the server half is filed separately).
            Alert.alert(
              `Tell us ${petName}’s vet knows?`,
              `The ${noun} came back since your last answer. Home will stop asking you to book, and this can’t be taken back here.`,
              [
                { text: 'Not yet', style: 'cancel' },
                { text: 'My vet knows', onPress: write },
              ],
            );
          }}
        />
        <Answer label="Not yet" disabled={busy} onPress={() => setPhase({ kind: 'not_yet' })} />
      </View>
    </View>
  );
}

/** After an Undo: the concern is raised again on the server's next run. */
export const TAKEN_BACK = 'Taken back. Home will ask about it again.';
/** Said when the visit question's answer was refused at the press (CUL-2957), by the record's
 *  reason. Nothing was written; the concern still asks. */
export const VISIT_ANSWER_REFUSED = {
  title: 'That wasn’t saved',
  contact: 'That visit is saved as a call, text or email now, so it doesn’t answer this. Home will keep asking.',
  notExam: 'That visit isn’t saved as an in-person visit, so it doesn’t answer this. Home will keep asking.',
  answered: 'That visit already has this answer saved.',
  changed: 'Something about that visit changed since this was asked, so nothing was saved. Home will keep asking.',
} as const;

function visitAnswerRefusedBody(e: VisitAnswerNotWritten | CareAnswerRefused): string {
  if (e instanceof CareAnswerRefused) return VISIT_ANSWER_REFUSED.contact;
  if (e.reason === 'not_exam') return VISIT_ANSWER_REFUSED.notExam;
  if (e.reason === 'answered') return VISIT_ANSWER_REFUSED.answered;
  // gone, not_yet, not_offered, unread: the record moved under the question.
  return VISIT_ANSWER_REFUSED.changed;
}

/** After "Not yet": nothing written, and nothing changes. */
export const NOT_YET_LINE = 'Nothing changes. Home will keep asking.';

// No `disabled` while a save is in flight: it would announce "dimmed" over a control that
// still exists (C-7). A tap during the save is simply ignored, and the save is a local
// write measured in milliseconds.
function Answer({ label, onPress, disabled = false }: { label: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable
      onPress={() => {
        if (!disabled) onPress();
      }}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [styles.answer, pressed && styles.answerPressed]}
      testID={`care-answer-${label}`}
    >
      <ThemedText style={styles.answerText}>{label}</ThemedText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  block: {
    marginTop: theme.space3,
    gap: theme.space1,
  },
  question: {
    gap: theme.space1,
    paddingBottom: theme.space2,
  },
  questionText: {
    fontSize: theme.textMD,
    lineHeight: theme.lineHeightBody,
    fontWeight: theme.weightMedium,
    color: theme.colorTextPrimary,
  },
  said: {
    fontSize: theme.textMD,
    lineHeight: theme.lineHeightBody,
    fontWeight: theme.weightMedium,
    color: theme.colorTextPrimary,
  },
  does: {
    fontSize: theme.textSM,
    lineHeight: theme.lineHeightSM,
    color: theme.colorTextSecondary,
  },
  quiet: {
    fontSize: theme.textSM,
    lineHeight: theme.lineHeightSM,
    color: theme.colorTextTertiary,
  },
  // Wrapping row, no slop: each answer's own 44pt box is its whole target, so adjacent
  // answers abut and never overlap (C-5). A wrap stacks them with the same gap.
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: theme.space1,
    rowGap: theme.space1,
  },
  answer: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: theme.space2,
    borderRadius: theme.radiusFull,
    borderWidth: 1,
    borderColor: theme.colorBorder,
    backgroundColor: theme.colorSurface,
  },
  answerPressed: {
    backgroundColor: theme.colorSurfaceSubtle,
  },
  answerText: {
    fontSize: theme.textSM,
    fontWeight: theme.weightMedium,
    color: theme.colorTextPrimary,
  },
});
