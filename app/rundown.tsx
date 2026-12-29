import { useCallback, useRef, useState } from 'react';
import { ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Redirect, router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { theme } from '../constants/theme';
import { Header, PrimaryButton } from '../components/ui';
import { WhorlSpinner } from '../components/brand/WhorlSpinner';
import { RundownBlock } from '../components/ask/RundownBlock';
import { resolveRecordPetName, usePetStore } from '../store/petStore';
import { buildRundown, rundownToPlainText, type Rundown, type RundownTap } from '../lib/rundown';
import { patternsHref, rundownHistoryHref } from '../lib/historyDoors';
import { profileFocusHref } from '../lib/profileFocus';
import { REPORT_PET_GONE, reportHref } from '../lib/reportRoute';
import { VISIT_PAGE_ROUTE } from '../lib/visitPageDoors';
import { useAllowlistFlag } from '../hooks/useAppConfig';
import { useTodayKey } from '../hooks/useTodayKey';

// The vet-visit rundown (Ask / B-228 PR A6, spec §3.3 + mock §7): the deterministic,
// offline, capped-safe 30-day answer Ask opens, and the one the Booked face links to for
// its booking's pet (`?subject=`, row 12, CUL-2930; CV-12.1).
//
// ── GET READY IS NO LONGER THIS SCREEN (row 13, CUL-2825; CV-13.2) ───────────────
// Until row 13 an `appointmentId` on this route made it Get ready: the same rundown under a
// job title, with what is worth raising and the owner's questions above it. That is the one
// page's Booked face now (`components/vetvisits/BookedFace.tsx`, which draws the same
// `WorthRaisingList` and links back here for the rundown). So an `appointmentId` REDIRECTS
// to the page, carrying the reminder's `pet` and Home's `ask`: a link or a reminder made by
// an older build still lands on the booking, and nothing can open the retired screen.
// `guards/visitDoors.test.ts` holds both halves.
//
// ── ZERO MODEL CALLS ─────────────────────────────────────────────────────────────
// `buildRundown` reads the local record and nothing else (AC 4, carried by CV-12.2 for the
// block the Booked face shares).

// `gone`: a `?subject=` naming a pet the account does not hold. Its own state, never the
// active pet's rundown under another animal's door (C-9; `/report?pet=`'s rule).
type Status = 'loading' | 'ready' | 'error' | 'gone';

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
// The meds tiles, and the weight tile while Record is closed, are DOORS onto the Pet tab and
// go through `profileFocusHref` — the CUL-170 vocabulary — never the bare tab route, which
// lands at the top of the profile and leaves the owner scrolling for the card in
// the consult room (CUL-753). An active course's tile carries its med key and lands on
// that course's row (CUL-1350); *None active* names none and takes the section.
//
// With Record open the Pet tab has no weight card, so the weight tile is a registered History
// door like the ones above: Record's Weight view (CUL-3354).
//
// The appetite tile's door to Patterns is registered there too: with Record open it is Record's
// Eating view, under the same rule for another pet's rundown (All, on the pet on screen).
function navigateTo(tap: RundownTap, historyScoped: boolean, recordOpen: boolean): void {
  switch (tap.kind) {
    case 'symptom':
      router.push({ pathname: '/insights/[metric]', params: { metric: tap.symptomType } });
      return;
    case 'patterns':
      router.push(patternsHref(recordOpen, historyScoped ? 'meal' : 'all'));
      return;
    case 'weight':
      router.push(
        recordOpen
          ? rundownHistoryHref({ scope: 'weight' }, historyScoped)
          : profileFocusHref({ focus: 'weight', nowMs: Date.now() }),
      );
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

export default function RundownScreen() {
  const { appointmentId, ask, pet: reminderPet, subject } = useLocalSearchParams<{
    appointmentId?: string;
    ask?: string;
    pet?: string;
    subject?: string;
  }>();
  // The retired Get ready route: the booking's own page, with what the door carried.
  if (typeof appointmentId === 'string' && appointmentId.length > 0) {
    return (
      <Redirect
        href={{
          pathname: VISIT_PAGE_ROUTE,
          params: {
            id: appointmentId,
            ...(typeof reminderPet === 'string' && reminderPet.length > 0 ? { pet: reminderPet } : {}),
            ...(ask === '1' ? { ask: '1' } : {}),
          },
        }}
      />
    );
  }
  return <PlainRundown subject={subject} />;
}

function PlainRundown({ subject }: { subject?: string }) {
  const activePet = usePetStore((s) => s.activePet);
  const recordOpen = useAllowlistFlag('record');
  const insets = useSafeAreaInsets();
  const [status, setStatus] = useState<Status>('loading');
  const [rundown, setRundown] = useState<Rundown | null>(null);
  // Whose record `rundown` is: the named subject, else the active pet.
  const [rundownPetId, setRundownPetId] = useState<string | null>(null);

  // The rundown of a NAMED pet (row 12, CUL-2930; CV-12.1's rundown link): the one page's
  // Booked face is about its booking's pet, which need not be the active one. Without the
  // param this screen is the active pet's.
  const namedSubject = typeof subject === 'string' && subject.trim().length > 0 ? subject.trim() : null;

  // Monotonic load id so a slow load can never commit over a newer one (pet
  // switch / retry) — the insights / report pattern.
  const loadIdRef = useRef(0);
  const petId = activePet?.id;
  // The rundown's windows and its date line are the day's (CUL-2954): a rundown left open past
  // midnight is built again. The key changes only then (or on the way back across one), and
  // `load` depends on it, so the focus effect below re-runs while this screen is focused.
  const today = useTodayKey();

  // Depends on petId so a pet switch while this screen stays mounted re-runs the
  // build (the report.tsx pattern) — the loadIdRef guard alone only prevents a
  // stale response winning; the reactive dep is what triggers the fresh load.
  const load = useCallback(async () => {
    const myId = ++loadIdRef.current;
    setStatus('loading');
    try {
      if (namedSubject) {
        const { pets, petsLoaded } = usePetStore.getState();
        if (!pets.some((p) => p.id === namedSubject)) {
          // Not held (archived, a stale link, another account's id): said, never swapped for
          // the active pet. Before the pet list has answered it is not known yet, so the
          // retry state stands and the load the hydrated pet triggers decides.
          setStatus(petsLoaded ? 'gone' : 'error');
          return;
        }
      }
      const subjectId = namedSubject ?? usePetStore.getState().activePet?.id ?? null;
      if (!subjectId) {
        if (loadIdRef.current === myId) setStatus('error');
        return;
      }
      const subjectName = resolveRecordPetName(usePetStore.getState().pets, subjectId);
      const built = await buildRundown(subjectId, subjectName);
      if (loadIdRef.current !== myId) return;
      setRundown(built);
      setRundownPetId(subjectId);
      setStatus('ready');
    } catch {
      // No silent failure (house rule) — a warm retry, never a fabricated empty
      // rundown that could read as "nothing wrong".
      if (loadIdRef.current !== myId) return;
      setStatus('error');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- petId and the day are the intended triggers; the subject is read fresh inside
  }, [petId, namedSubject, today]);

  // On focus, not on mount: a screen pushed from a tile pops back onto this one, and what
  // it logged belongs in the tiles.
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  // The report of the pet whose rundown is on screen (CUL-1334): a named subject need not be
  // the active pet, so the door names it rather than letting `/report` fall back (C-9).
  // `rundownPetId` is set in the same commit as the rundown it describes.
  const openReport = useCallback(() => {
    router.push(rundownPetId ? reportHref(rundownPetId) : '/report');
  }, [rundownPetId]);

  const onCopyAsText = useCallback(async () => {
    if (!rundown) return;
    try {
      await Share.share({ message: rundownToPlainText(rundown) });
    } catch {
      // Share sheet dismissed / unavailable — nothing to recover, no error state.
    }
  }, [rundown]);

  // The SUBJECT's name, never `activePet`'s (CUL-574). Before any read has answered the
  // screen does not know whose record it is, so it names nobody (C-9).
  const subjectName = rundown?.petName ?? null;

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <Header
        title={
          namedSubject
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

      {status === 'ready' && rundown && (
        <>
          <ScrollView contentContainerStyle={styles.scroll}>
            <RundownBlock
              rundown={rundown}
              petName={rundown.petName}
              onTap={(tap) => navigateTo(tap, rundownPetId !== null && rundownPetId === petId, recordOpen)}
            />
          </ScrollView>

          <View style={[styles.bar, { paddingBottom: insets.bottom + theme.space2 }]}>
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
          </View>
        </>
      )}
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
