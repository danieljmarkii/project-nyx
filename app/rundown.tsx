import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, ScrollView, Share, StyleSheet, Text, View, type HostInstance } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { theme } from '../constants/theme';
import { Header, PrimaryButton } from '../components/ui';
import { WhorlSpinner } from '../components/brand/WhorlSpinner';
import { RundownBlock } from '../components/ask/RundownBlock';
import { AddQuestionSheet } from '../components/vetvisits/AddQuestionSheet';
import { QuestionSheet } from '../components/vetvisits/QuestionSheet';
import { useVisitQuestionEdits } from '../hooks/useVisitQuestionEdits';
import { useIsOnline } from '../hooks/useIsOnline';
import { focusAccessibility } from '../lib/a11yFocus';
import {
  GetReadyMoreMenu,
  GetReadyMoreTrigger,
  GetReadyTitle,
} from '../components/vetvisits/GetReadyHeader';
import { WorthRaisingList } from '../components/vetvisits/WorthRaisingList';
import { resolveRecordPetName, usePetStore } from '../store/petStore';
import { useSnackbarStore } from '../store/snackbarStore';
import { VISIT_NO_LONGER_BOOKED } from '../lib/vetReminders';
import type { WorthRaising } from '../lib/getReady';
import { buildForAppointment } from '../lib/getReadyBuild';
import { useAppReturn } from '../hooks/useAppReturn';
import { allFromBefore, carryUnanswered } from '../lib/worthRaisingCarry';
import { buildRundown, rundownToPlainText, type Rundown, type RundownTap } from '../lib/rundown';
import { rundownHistoryHref } from '../lib/historyDoors';
import { RecheckQuestions } from '../components/trialScreen/RecheckQuestions';
import { syncPendingVetAppointments } from '../lib/sync';
import {
  buildAppointmentView,
  hasNotesDraft,
  parseAppointmentQuestions,
  readEditableAppointment,
  type AppointmentQuestion,
  type AppointmentDetail,
} from '../lib/vetVisits';
import { profileFocusHref } from '../lib/profileFocus';
import { REPORT_PET_GONE, reportHref } from '../lib/reportRoute';

// The vet-visit rundown (Ask / B-228 PR A6, spec §3.3 + mock §7), and — with an
// `appointmentId` — GET READY (CUL-903 VV-5; vet-visits spec §4.1 B1, mock B1 / B1b).
//
// ── ONE ROUTE, TWO JOBS, AND THAT IS AN ACCEPTANCE CRITERION ─────────────────────
// "Promote, don't rebuild" (the PM on the rundown). Get ready IS this screen with an
// appointment attached: the same deterministic, offline, capped-safe rundown, under
// a job title, with the record's own things-to-raise and the owner's questions above
// it and ONE primary below it. AC 4 requires the rundown block to be byte-identical
// between the two modes, which is why both render `RundownBlock` rather than two
// copies of the same JSX.
//
// ── ZERO MODEL CALLS, AND ONE NEAR-MISS WORTH NAMING ─────────────────────────────
// AC 4 also requires zero model calls through mount and every tap. The obvious way
// to read the Signal's findings here is `useSignal()` — and it would have broken
// that: the hook refreshes a stale cache (`readSignalsAndRefresh` →
// `regenerateSignal` → `functions.invoke('generate-signal')`), and that function
// makes the Haiku phrasing call. Opening Get ready on a day-old cache would have
// spent a model call and, worse, made this screen's content depend on one.
//
// So it reads `readSignalCache` DIRECTLY — a select of findings the engine already
// computed, never the refreshing wrapper. Get ready reports the record; it never
// asks for it to be re-judged because a visit is coming.
//
// The cache is a network read (it is on Home too), so offline it simply does not
// answer. That is handed to `buildWorthRaising` as `findings: null` — distinct from
// an empty list — and the section says so rather than falling silent (C-12). A read
// that neither answers nor fails is given `SIGNAL_CACHE_WAIT_MS` and then counts as
// the same unreadable state, so a stalled connection costs the page its Signal rows,
// never the page.
//
// ── THE PET IS THE APPOINTMENT'S ────────────────────────────────────────────────
// In Get-ready mode every read is scoped to `appointment.pet_id`, never to
// `activePet` (CUL-574 / AC 11), including the trial facts — which is why this
// screen calls `loadDietTrialFacts` itself. (Written when `useDietTrial` read only the
// active pet; since CUL-1297 it takes a pet. TS-8 kept the direct read: the load below is
// one awaited pass with a staleness id, and a hook would split it across renders.)
//
// ── THE RECHECK (TS-8 · CUL-1304) ────────────────────────────────────────────────
// The trial row grows into the vet's recheck questions, answered from the trial screen's
// own model (`buildTrialScreenModel`, fed the same loader output the screen reads) and
// drawn by `components/trialScreen/RecheckQuestions`. Every account since TS-GA (CUL-1307).
//
// CUL-1342 adds ONE read: `loadTrialPredicateFacts`, for the oral-route lane (the
// chewable and food-paired doses the feeding counts never hold). It runs beside the trial
// read inside this same awaited pass, so it can never be "still loading" when the rows are
// built, and a failure is its own state (`unreadable`), never an empty lane (C-12).

// `gone`: a `?subject=` naming a pet the account does not hold. Its own state, never the
// active pet's rundown under another animal's door (C-9; `/report?pet=`'s rule).
//
// `refreshing` and `stale` are Get ready's only (CUL-2952), and only over a page already
// built for the same appointment and pet. `refreshing`: a rebuild on the way back into the
// app is out; the page stays up with the list's reading cue, so an unlock in the waiting
// room neither blanks the page nor draws the old rows as current. `stale`: a rebuild threw;
// the last rows stay under a line saying they are from before, because a safety row is
// never withdrawn over a read error.
type Status = 'loading' | 'refreshing' | 'ready' | 'stale' | 'error' | 'gone';

// Map a tile's semantic tap target to an expo-router destination. Kept here (not
// in lib/rundown) so the pure layer stays route-agnostic and testable; the
// mapping itself is pinned by `rundown.test.tsx`.
//
// The History tiles are registered doors (`lib/historyDoors.ts`, HV-11 / CUL-1168): each
// lands on the scope its claim is about, but only when this rundown is about the pet on
// screen, because History shows the active pet and a scoped door onto another pet's record
// would be confidently wrong (C-9; the pet itself is CUL-1252). For another pet, the bare
// route.
//
// The weight and meds tiles are DOORS onto the Pet tab and go through
// `profileFocusHref` — the CUL-170 vocabulary — never the bare tab route, which
// lands at the top of the profile and leaves the owner scrolling for the card in
// the consult room (CUL-753). An active course's tile carries its med key and lands on
// that course's row (CUL-1350); *None active* names none and takes the section.
function navigateTo(tap: RundownTap, historyScoped: boolean): void {
  switch (tap.kind) {
    case 'symptom':
      router.push({ pathname: '/insights/[metric]', params: { metric: tap.symptomType } });
      return;
    case 'patterns':
      router.push('/insights');
      return;
    case 'weight':
      router.push(profileFocusHref({ focus: 'weight', nowMs: Date.now() }));
      return;
    case 'meds':
      router.push(profileFocusHref({ focus: 'medications', medKey: tap.medKey, nowMs: Date.now() }));
      return;
    case 'medication':
      // A drug-library item id, never a course id (CUL-1350): this screen reads `medication_items`.
      router.push({ pathname: '/medication/[id]', params: { id: tap.medicationItemId } });
      return;
    case 'foods':
      router.push('/(tabs)/foods');
      return;
    case 'history':
      router.push(rundownHistoryHref(tap.door, historyScoped));
      return;
    case 'log-visit':
      // The booking sheet's *Already happened* arm — the same door as the Pet tab's
      // *Log a past visit*, so there is one way to log a visit (CUL-942). This
      // pushed `/vet-visit`, the old write-only form, until GA (CUL-905).
      router.push('/vet-visits?add=happened');
      return;
  }
}

/** Everything the Get-ready chrome needs. Absent in plain-rundown mode. */
interface GetReadyState {
  appointment: AppointmentDetail;
  petName: string;
  questions: AppointmentQuestion[];
  worthRaising: WorthRaising;
}

export default function RundownScreen() {
  const activePet = usePetStore((s) => s.activePet);
  const insets = useSafeAreaInsets();
  const [status, setStatus] = useState<Status>('loading');
  const [rundown, setRundown] = useState<Rundown | null>(null);
  // Whose record `rundown` is: the appointment's pet in Get ready, else the active pet.
  const [rundownPetId, setRundownPetId] = useState<string | null>(null);
  const [getReady, setGetReady] = useState<GetReadyState | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);

  const { appointmentId, ask, pet: reminderPet, subject } = useLocalSearchParams<{
    appointmentId?: string;
    ask?: string;
    pet?: string;
    subject?: string;
  }>();
  // An appointment on the route makes this Get ready; without one it is the plain
  // rundown Ask opens.
  const wantsGetReady = typeof appointmentId === 'string' && appointmentId.length > 0;
  // The plain rundown of a NAMED pet (row 12, CUL-2930; CV-12.1's rundown link): the one
  // page's Booked face is about its booking's pet, which need not be the active one. Without
  // the param this screen is the active pet's, exactly as before.
  const namedSubject =
    !wantsGetReady && typeof subject === 'string' && subject.trim().length > 0 ? subject.trim() : null;

  // The strip's *Add a question* opens this screen with the sheet up. A ONE-SHOT held
  // in a ref and armed from the ref's initialiser, never in the render body: the
  // param stays in the URL for the life of the screen, so a render-body assignment
  // re-arms it on every render and the sheet re-opens each time the owner dismisses
  // it (C-22, and the exact defect VV-2's list screen shipped and fixed).
  const pendingAsk = useRef(ask === '1');

  // CUL-2729: a vet visit reminder's tap names its pet. If the visit it was for is no
  // longer booked (cancelled, deleted or logged since the reminder was delivered), the
  // fallback below would show the ACTIVE pet's plain rundown, which in a two-pet home
  // can be the other animal. So the FIRST load only, held in a ref (C-22), sends the
  // owner to that pet's Vet visits list and says why. Later loads keep F4's fallback:
  // Back from a visit logged out of this very screen is not a stale reminder.
  const staleTapArmed = useRef(typeof reminderPet === 'string' && reminderPet.length > 0);
  // The load awaits a read; an owner who backed out meanwhile is never navigated.
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Monotonic load id so a slow load can never commit over a newer one (pet
  // switch / retry) — the insights / report pattern.
  const loadIdRef = useRef(0);
  const petId = activePet?.id;
  // Which appointment and pet the Get ready rows in state were built for (CUL-2952); null
  // when there are none. Only a page built for the same pair is kept through a rebuild.
  const builtForRef = useRef<string | null>(null);
  // The last rows drawn for that pair, read at commit time (`lib/worthRaisingCarry.ts`).
  const lastRaisedRef = useRef<WorthRaising | null>(null);
  // Bumped by every question edit made on this page, so a load that started before an
  // edit never commits its older list over it (the page stays usable while `refreshing`).
  const questionEditsRef = useRef(0);
  // Whether this screen is the focused one: a return to the app re-reads only then.
  const focusedRef = useRef(false);

  // Depends on petId so a pet switch while this screen stays mounted re-runs the
  // build (the report.tsx pattern) — the loadIdRef guard alone only prevents a
  // stale response winning; the reactive dep is what triggers the fresh load.
  const load = useCallback(async (opts?: { keepPage?: boolean }) => {
    const myId = ++loadIdRef.current;
    const hasPage = wantsGetReady && builtForRef.current !== null && builtForRef.current.startsWith(`${appointmentId}|`);
    setStatus(opts?.keepPage && hasPage ? 'refreshing' : 'loading');
    // The pair this load is building for, once the appointment has answered.
    let buildingFor: string | null = null;
    let appointmentAnswered = false;
    const editsAtStart = questionEditsRef.current;
    try {
      // The appointment decides the subject in Get-ready mode. Resolved FIRST,
      // because everything below is scoped to its pet.
      //
      // Through the LIVE read (F4): a booking whose visit has been logged is no longer
      // upcoming, so it resolves to null like a cancelled one and the page falls back
      // to the plain rundown. The laxer `readAppointmentById` handed it back, and Back
      // from the saved visit landed on a Get ready that still offered *Take notes* —
      // whose Done → Save logged the same visit a second time.
      const appointment = wantsGetReady ? await readEditableAppointment(appointmentId) : null;
      appointmentAnswered = true;
      // A superseded load decides nothing, and must not spend the one-shot below.
      if (loadIdRef.current !== myId) return;
      if (staleTapArmed.current && wantsGetReady) {
        const { pets, petsLoaded } = usePetStore.getState();
        if (appointment) {
          staleTapArmed.current = false;
        } else if (petsLoaded) {
          // Spent only once the question can be answered. On a cold start from the tap
          // the pet list has not loaded yet: the ref stays armed, and the load the
          // hydrated pet triggers decides (code-reviewer).
          staleTapArmed.current = false;
          if (mountedRef.current && pets.some((p) => p.id === reminderPet)) {
            useSnackbarStore.getState().show({ message: VISIT_NO_LONGER_BOOKED }, { delayMs: 300 });
            router.replace({ pathname: '/vet-visits', params: { pet: reminderPet } });
            return;
          }
        }
      }
      if (namedSubject) {
        const { pets, petsLoaded } = usePetStore.getState();
        if (!pets.some((p) => p.id === namedSubject)) {
          builtForRef.current = null;
          // Not held (archived, a stale link, another account's id): said, never swapped for
          // the active pet. Before the pet list has answered it is not known yet, so the
          // retry state stands and the load the hydrated pet triggers decides.
          setStatus(petsLoaded ? 'gone' : 'error');
          return;
        }
      }
      const subjectId = appointment?.pet_id ?? namedSubject ?? usePetStore.getState().activePet?.id ?? null;
      if (!subjectId) {
        builtForRef.current = null;
        if (loadIdRef.current === myId) setStatus('error');
        return;
      }
      const subjectName = resolveRecordPetName(usePetStore.getState().pets, subjectId);
      if (appointment) buildingFor = `${appointment.id}|${subjectId}`;

      const built = await buildRundown(subjectId, subjectName);
      if (loadIdRef.current !== myId) return;
      setRundown(built);
      setRundownPetId(subjectId);

      if (!appointment) {
        builtForRef.current = null;
        lastRaisedRef.current = null;
        setGetReady(null);
        setStatus('ready');
        return;
      }

      // AWAIT FIRST, THEN CHECK, THEN COMMIT. The first cut put the `await` inside the
      // object literal, which means `setGetReady` runs AFTER it resolves — so the
      // staleness check sat one line BELOW the write it was supposed to guard, and a
      // slow load for pet A could commit A's appointment and A's name over a render
      // already showing B. `buildForAppointment` bails out on a stale id, so the rows
      // were safe; the appointment and the pet NAME were not.
      const worthRaising = await buildForAppointment(
        built,
        subjectId,
        myId,
        loadIdRef,
      );
      if (loadIdRef.current !== myId) return;
      // A read that did not answer this time keeps the rows it gave this booking last time.
      const raised =
        builtForRef.current === buildingFor ? carryUnanswered(lastRaisedRef.current, worthRaising) : worthRaising;
      builtForRef.current = buildingFor;
      lastRaisedRef.current = raised;
      const readQuestions = parseAppointmentQuestions(appointment.questions);
      setGetReady((before) => ({
        appointment,
        petName: subjectName,
        // Edited on this page since the load began: the page's list is the newer one.
        questions: before && questionEditsRef.current !== editsAtStart ? before.questions : readQuestions,
        worthRaising: raised,
      }));
      setStatus('ready');
    } catch {
      // No silent failure (house rule) — a warm retry, never a fabricated empty
      // rundown that could read as "nothing wrong".
      if (loadIdRef.current !== myId) return;
      // A rebuild that threw over a Get ready page built for this same appointment and pet
      // (CUL-2952): the rows stay, said to be from before. If the appointment answered for
      // another pet since, or as no longer booked, they go with the page (G5). When
      // the appointment itself could not be read, the page on screen is still the last answer.
      const kept = appointmentAnswered ? buildingFor !== null && buildingFor === builtForRef.current : hasPage;
      if (kept && lastRaisedRef.current) {
        const raised = allFromBefore(lastRaisedRef.current);
        lastRaisedRef.current = raised;
        setGetReady((g) => (g ? { ...g, worthRaising: raised } : g));
      } else {
        builtForRef.current = null;
        lastRaisedRef.current = null;
      }
      setStatus(kept ? 'stale' : 'error');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- petId is the intended trigger; the subject is read fresh inside
  }, [petId, wantsGetReady, appointmentId, namedSubject]);

  // ON FOCUS, not on mount (CUL-952). `load`'s deps are `[petId, wantsGetReady,
  // appointmentId]`, and none of them change when a screen pushed FROM here pops —
  // this one stays mounted underneath. That was harmless while every door from here
  // was read-only, and stopped being harmless the moment ⋯ *Change the appointment*
  // got a real destination: the owner moved Tuesday to next Tuesday, tapped Save,
  // and landed back on a page whose eyebrow still read "TUESDAY · 3:00 PM" — which
  // reads as "it didn't save", so the obvious next move is to do it again.
  //
  // It fixes the removal case in the same hook, and that one is a G5 violation
  // rather than a cosmetic staleness: `load` already resolves a cancelled row to
  // `setGetReady(null)` and falls back to the plain rundown, so re-reading is what
  // stops this screen rendering a title, a questions block and a ⋯ menu for an
  // appointment that is no longer on the record. The visits list and the Home strip
  // have always used this hook; the door named in CUL-952's title was the one that
  // did not.
  useFocusEffect(
    useCallback(() => {
      focusedRef.current = true;
      void load();
      return () => {
        focusedRef.current = false;
      };
    }, [load]),
  );

  // BACK IN THE APP (CUL-2952). Unlocking the phone is not a focus event, and what is worth
  // raising moves with the clock: the intake sentence at 20 hours is the floor ask at 24,
  // and the Signal may have been regenerated. Get ready only: the plain rundown raises
  // nothing, and is rebuilt on focus as before.
  useAppReturn(() => {
    if (!focusedRef.current || !wantsGetReady) return;
    void load({ keepPage: true });
  });

  // Consume the one-shot once there is something to open the sheet over, then strip
  // the param so a re-focus reads a clean URL rather than relying on the ref alone.
  useEffect(() => {
    if (!getReady || !pendingAsk.current) return;
    pendingAsk.current = false;
    setSheetOpen(true);
    router.setParams({ ask: undefined });
  }, [getReady]);

  // The report of the pet whose rundown is on screen (CUL-1334): in Get-ready mode that is
  // the appointment's pet, which need not be the active one, so the door names it rather
  // than letting `/report` fall back to the active pet (C-9). `rundownPetId` is set in the
  // same commit as the rundown it describes.
  const openReport = useCallback(() => {
    router.push(rundownPetId ? reportHref(rundownPetId) : '/report');
  }, [rundownPetId]);

  const onCopyAsText = useCallback(async () => {
    setMenuOpen(false);
    if (!rundown) return;
    try {
      // The owner's questions travel with it (CV-04.6): the audit found the copy left them out.
      await Share.share({ message: rundownToPlainText(
          rundown,
          getReady?.questions ?? [],
          // The rows are the last load's while a re-load is out or after one failed: the menu
          // stays up over both, so the text says the list may be missing things.
          getReady ? { ...getReady.worthRaising, unread: status !== 'ready' } : null,
        ) });
    } catch {
      // Share sheet dismissed / unavailable — nothing to recover, no error state.
    }
  }, [rundown, getReady, status]);

  // The questions (row 04, CUL-2818; CV-04). A row opens the question's sheet (before the
  // day: the wording and *Remove* only), and *Add a question* is as shipped. Every write is
  // keyed on the BOOKING this page is about, never the active pet.
  const online = useIsOnline();
  const [openQuestionId, setOpenQuestionId] = useState<string | null>(null);
  const questionRows = useRef(new Map<string, HostInstance>());
  const questionEdits = useVisitQuestionEdits({
    owner: getReady ? { appointmentId: getReady.appointment.id } : null,
    questions: getReady?.questions ?? [],
    onChanged: (next) => {
      questionEditsRef.current += 1;
      setGetReady((g) => (g ? { ...g, questions: next } : g));
    },
  });
  const openQuestion = getReady?.questions.find((q) => q.id === openQuestionId) ?? null;
  // VoiceOver's focus returns to the row the sheet was opened from (CV-04.7).
  const closeQuestion = () => {
    const row = openQuestionId ? questionRows.current.get(openQuestionId) : null;
    setOpenQuestionId(null);
    if (row) setTimeout(() => focusAccessibility(row), 0);
  };

  // The SUBJECT's name, never `activePet`'s (CUL-574 / AC 11, and this screen's own
  // header). Before any read has answered the screen genuinely does not know whose
  // record it is, so it names nobody rather than naming the active pet — which in
  // Get-ready mode can be a different animal from the one the page is about. There is
  // no `?? activePet?.name` rung, for the reason `resolveRecordPetName` has none:
  // correct-but-anonymous beats confidently wrong (C-9).
  //
  // Not reachable from today's only entry point (the strip always opens its own pet's
  // appointment) and reachable from the next one — the CUL-253 reminder deep link is a
  // planned, open item.
  const subjectName = getReady?.petName ?? rundown?.petName ?? null;

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <Header
        title={
          getReady
            ? ''
            : namedSubject
              ? // The RECORD's pet, once the read has said whose it is; nobody before then.
                rundown && rundownPetId === namedSubject
                ? `${rundown.petName} — visit rundown`
                : 'Visit rundown'
              : activePet
                ? `${activePet.name} — visit rundown`
                : 'Visit rundown'
        }
        leading="back"
        onLeadingPress={() => router.back()}
        right={getReady ? <GetReadyMoreTrigger onPress={() => setMenuOpen(true)} /> : undefined}
      />

      {status === 'loading' && (
        <View style={styles.center}>
          <WhorlSpinner size="md" ground="day" />
          <Text style={styles.loadingText}>
            {subjectName ? `Pulling ${subjectName}’s record together…` : 'Pulling the record together…'}
          </Text>
        </View>
      )}

      {status === 'error' && (
        <View style={styles.center}>
          <Text style={styles.errorTitle}>Couldn’t build the rundown</Text>
          <Text style={styles.muted}>
            {activePet ? "Your pet's record is still here — try again." : 'Add a pet first.'}
          </Text>
          {activePet ? (
            <PrimaryButton label="Try again" onPress={() => void load()} variant="secondary" style={styles.retry} />
          ) : null}
        </View>
      )}

      {status === 'gone' && (
        <View style={styles.center}>
          <Text style={styles.muted}>{REPORT_PET_GONE}</Text>
        </View>
      )}

      {(status === 'ready' || status === 'refreshing' || status === 'stale') && rundown && (
        <>
          <ScrollView contentContainerStyle={styles.scroll}>
            {getReady ? (
              <>
                {/* The strip's own `when` / `where`, through the SAME builder — so the
                    page and the strip that opened it can never disagree about when
                    the visit is or where it is. */}
                <GetReadyTitle
                  when={buildAppointmentView(getReady.appointment).when}
                  where={buildAppointmentView(getReady.appointment).where}
                  petName={getReady.petName}
                />
                <WorthRaisingList
                  worthRaising={getReady.worthRaising}
                  // The rows are the last build's while a rebuild is out or after one threw
                  // (CUL-2952): the list says which, never draws them as current.
                  recordState={status === 'refreshing' ? 'loading' : status === 'stale' ? 'failed' : undefined}
                  onRetryRecord={() => void load({ keepPage: true })}
                  questions={getReady.questions}
                  petName={getReady.petName}
                  onAdd={() => setSheetOpen(true)}
                  // Keyed on the ROW, which carries a recheck only when it was built with
                  // the gate live (`buildForAppointment`). Keyed on the live gate instead, a
                  // revocation while the page is open drew a refusal row as a bare title
                  // in the safety band (adversarial pass, TS-8).
                  renderRecheck={(recheck) => (
                    <RecheckQuestions
                      recheck={recheck}
                      // CUL-1342: the capped dose rows' door, to the APPOINTMENT's pet's list
                      // (C-9), the same route and param the trial screen's door uses.
                      onOpenDoses={() =>
                        router.push({
                          pathname: '/trial-exposures',
                          params: { pet: getReady.appointment.pet_id },
                        })
                      }
                    />
                  )}
                  onOpenQuestion={(q) => setOpenQuestionId(q.id)}
                  registerQuestionRow={(questionId, node) => {
                    if (node) questionRows.current.set(questionId, node);
                    else questionRows.current.delete(questionId);
                  }}
                />
                <Text style={styles.sectionLabel}>The rundown · last 30 days</Text>
              </>
            ) : null}

            <RundownBlock
              rundown={rundown}
              petName={rundown.petName}
              onTap={(tap) => navigateTo(tap, rundownPetId !== null && rundownPetId === petId)}
            />
          </ScrollView>

          <View style={[styles.bar, { paddingBottom: insets.bottom + theme.space2 }]}>
            {getReady ? (
              // ONE primary (R-share). The rundown is not for the vet — all nine
              // lenses said so independently — so the only hand-off here is the
              // report, and the text share sits under ⋯ as *Copy as text*.
              <>
                <PrimaryButton label="Send the vet report" onPress={openReport} />
                {/* The door Get ready was always specified to have (spec §4.1 C1:
                    the notes are "opened from Get ready") and never got, which is
                    half of CUL-966 — the questions typed on THIS page become ticks
                    on a screen this page could not reach. Secondary, because the
                    single primary here is the report (R-share, nine lenses). */}
                <PrimaryButton
                  label={hasNotesDraft(getReady.appointment.notes_draft) ? 'Your notes' : 'Take notes'}
                  onPress={() =>
                    router.push(`/vet-visits/at-the-vet?appointment=${getReady.appointment.id}`)
                  }
                  variant="secondary"
                  style={styles.saveBtn}
                />
                <Text style={styles.barHint}>
                  The report is the clinical record. This page is your quick answer.
                </Text>
              </>
            ) : (
              <>
                <PrimaryButton label="Share the full vet report" onPress={openReport} />
                <PrimaryButton
                  // "Share", not "Save" — it opens the OS share sheet (no in-app
                  // persistence, §10); the label matches what actually happens.
                  label="Share the rundown"
                  onPress={onCopyAsText}
                  variant="secondary"
                  style={styles.saveBtn}
                />
                <Text style={styles.barHint}>The report is the clinical record; the rundown is the quick answer.</Text>
              </>
            )}
          </View>
        </>
      )}

      {getReady ? (
        <>
          <GetReadyMoreMenu
            petName={getReady.petName}
            visible={menuOpen}
            onClose={() => setMenuOpen(false)}
            onCopyAsText={onCopyAsText}
            onChangeAppointment={() => {
              setMenuOpen(false);
              // The appointment ITSELF, not the list (CUL-952). This pushed
              // `/vet-visits`, where the only control is *Add* — so a menu item
              // named *Change the appointment* booked a SECOND appointment beside
              // the one the owner meant to move, and Home then led with whichever
              // was earlier. The id rides the route, so the screen never asks the
              // store which appointment this is (AC 11).
              router.push(
                `/vet-visits/edit-appointment?appointment=${getReady.appointment.id}`,
              );
            }}
          />
          <AddQuestionSheet
            visible={sheetOpen}
            petName={getReady.petName}
            existingCount={getReady.questions.length}
            onClose={() => setSheetOpen(false)}
            onSubmit={questionEdits.add}
          />
          {openQuestion ? (
            <QuestionSheet
              visible
              question={openQuestion}
              face="booked"
              online={online}
              onReword={(text) => questionEdits.reword(openQuestion.id, text)}
              onAnswer={(text) => questionEdits.answer(openQuestion.id, text)}
              onSetAsked={(asked) => questionEdits.setAsked(openQuestion.id, asked)}
              onRemove={() => {
                setOpenQuestionId(null);
                void questionEdits.remove(openQuestion);
              }}
              onClose={closeQuestion}
            />
          ) : null}
        </>
      ) : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.colorSurface },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: theme.space3,
    gap: theme.space2,
  },
  loadingText: {
    fontFamily: theme.fontBody,
    fontSize: theme.textMD,
    color: theme.colorTextSecondary,
    textAlign: 'center',
  },
  errorTitle: {
    fontFamily: theme.fontBodySemibold,
    fontSize: theme.textLG,
    fontWeight: theme.weightSemibold,
    color: theme.colorTextPrimary,
    textAlign: 'center',
  },
  muted: {
    fontFamily: theme.fontBody,
    fontSize: theme.textMD,
    color: theme.colorTextSecondary,
    textAlign: 'center',
  },
  retry: { marginTop: theme.space2, paddingHorizontal: theme.space3 },
  scroll: {
    padding: theme.space2,
    gap: theme.space2,
  },
  sectionLabel: {
    fontFamily: theme.fontBodySemibold,
    fontSize: theme.textSM,
    fontWeight: theme.weightSemibold,
    color: theme.colorTextSecondary,
    paddingHorizontal: theme.space1,
    marginTop: theme.space1,
  },
  bar: {
    paddingHorizontal: theme.space2,
    paddingTop: theme.space2,
    backgroundColor: theme.colorSurface,
    borderTopWidth: 1,
    borderTopColor: theme.colorBorder,
    gap: theme.space1,
  },
  saveBtn: {
    marginTop: theme.space1,
  },
  barHint: {
    fontFamily: theme.fontBody,
    fontSize: theme.textXS,
    color: theme.colorTextTertiary,
    textAlign: 'center',
  },
});
