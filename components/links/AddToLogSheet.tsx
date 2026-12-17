// *Add to which log?* — one sheet, every way in (Links PR-15, CUL-3224; spec
// docs/nyx-links-requirements.md §3.3, criterion 15, ruling D-V2; mock round 5 §05 frames 2,
// 3 and 5).
//
// ONE COMPONENT, TWO CALLERS. Home's copied-link offer and Share to Culprit (PR-11) both open
// it through `app/add-link.tsx`; the share's address comes from the App Group, bound to the
// sharing account (`lib/sharedLink.ts`), and `source` changes only the words.
// It takes the address as handed over and checks it here with the one address rule, so no
// caller decides what counts as a link.
//
// THE ROUTE. Any log in the last 7 days is reached in 3 taps from a cold open (Paste, pick,
// Add), 4 with a second pet (the pet step), with no typing (GAP-27: a same-day log in at most
// 3, any in the week in at most 4).
//
// NOTHING IS SAVED UNTIL CONFIRM. The pet step and the pick write nothing and fetch nothing;
// the preview read starts at confirm. Signed out, or with `links` off for this account, the
// sheet saves nothing and says so. It never assumes the active pet in a multi-pet home.
//
// At confirm, the picked log's own items are read through the one reader (`lib/liveClips.ts`)
// so a duplicate and the 10-item cap are refused with one line, as the record's own door
// refuses them; then `addEventLink`, one tick, the add toast (D-L3, with G9 inside
// `readVisitToastSentence`), and the read's answer written whether or not anyone waits.
//
// LOG IT NOW (CUL-3247, ruled 2026-12-17, option (a)). The clip usually comes before its log,
// and a pre-picked latest log filed a vomit clip on this morning's meal in one tap, where no
// count could reach it. So a *Log it now* row sits above every existing log, and it is always
// the pre-picked row (PM, 2026-12-17, CUL-3250 (b)): the sheet cannot see what a clip shows, so
// a new episode is never filed on an earlier log in one tap. Any existing log is one pick away,
// so the counted route holds (a same-day log in 3 taps, any in the week in 4). Its confirm saves nothing: the caller opens the app's own
// log flow, and `lib/logItNow.ts` adds the link to the log that flow writes, after its confirm.

import { useContext, useEffect, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Check, Plus } from 'lucide-react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';

import { colorRoles, textStyles, theme } from '../../constants/theme';
import { useLinksOn } from '../../hooks/useLinksOn';
import { addEventLink } from '../../lib/eventLinks';
import { commitRoutine } from '../../lib/haptics';
import { checkLinkAddress, LINK_ADDRESS_REFUSAL_COPY } from '../../lib/linkAddress';
import { LINKS_CAP_LINE, RICH_LINK_CARD_ON, mayAddMore } from '../../lib/linkCards';
import { applyLinkRead, startLinkRead } from '../../lib/linkPreviewRun';
import { readLinkTargets, type LinkTarget } from '../../lib/linkTargets';
import { readLiveEventLinks } from '../../lib/liveClips';
import { readVisitToastSentence } from '../../lib/visitClips';
import { useAuthStore } from '../../store/authStore';
import { usePetStore, type Pet } from '../../store/petStore';
import { useSnackbarStore } from '../../store/snackbarStore';
import { EventIcon } from '../event/EventIcon';
import { RisingSheet } from '../motion/RisingSheet';
import { DoorMark } from '../surfaces/home/DoorMark';
import { PrimaryButton } from '../ui/PrimaryButton';
import { SkeletonRow } from '../ui/Skeleton';
import { ThemedText } from '../ui/ThemedText';

// ── Words (mock round 5 §05) ───────────────────────────────────────────────────
export function whichLogHeading(petName: string): string {
  return `Add to which of ${petName}’s logs?`;
}
/** The sub while an existing log is picked: the owner picked it, since Log it now is the pre-pick. */
export const WHICH_LOG_SUB = 'Nothing is saved until you add it.';
/** The sub while *Log it now* is picked: no existing log is, and its save is the log's own. */
export const WHICH_LOG_SUB_NEW = 'Nothing is saved until you log it.';
export const LOG_IT_NOW = 'Log it now';
export const LOG_IT_NOW_DETAIL = 'Log what happened, then the link goes on it';
export const WHOSE_LOG_HEADING = 'Whose log is it for?';
export const WHOSE_LOG_SUB = 'A link you copied.';
/** The pet step's sub when the link came by Share to Culprit (PR-11). */
export const WHOSE_LOG_SUB_SHARED = 'A link you shared.';
/** Share to Culprit opened the sheet and no link of this account's was waiting (PR-11). */
export const SHARE_DIDNT_ARRIVE_HEADING = 'That link didn’t reach Culprit';
export const SHARE_DIDNT_ARRIVE_SUB = 'Share it again from the app it’s in. Nothing was saved.';
export const OLDER_LOGS = 'Older logs';
export const NO_RECENT_LOGS = 'No logs from the last 7 days take a video or link. Older ones are in History.';
export const SIGNED_OUT_HEADING = 'Sign in to add this';
export const SIGNED_OUT_SUB = 'Open Culprit and sign in, then try again. Nothing was saved.';
export const LINKS_OFF_HEADING = 'Videos and links aren’t on yet';
export const LINKS_OFF_SUB = 'They aren’t turned on for your account. Nothing was saved.';
export const NOT_A_LINK_HEADING = 'That isn’t a link Culprit can add';
export const NO_PET_HEADING = 'Add a pet first';
export const NO_PET_SUB = 'A link goes on one of your pet’s logs. Nothing was saved.';
/** The pet list had not answered when the sheet opened (a cold share, offline). PR-11. */
export const PETS_NOT_LOADED_HEADING = 'Couldn’t load your pets';
export const PETS_NOT_LOADED_SUB = 'Check your connection, then share the link again. Nothing was saved.';
export const ADD_FAILED_LINE = 'That link wasn’t saved. Try again.';
export const ANOTHER_PET = 'Another pet';
/**
 * *Another pet*, a way back to the pet step from the log step. Not in mock round 5's frame,
 * so it is parked for the PM (taste) and off: without it, a wrong pet tap is undone by
 * closing the sheet. See `## Parked for you` on the PR and the brief on CUL-3224.
 */
export const ANOTHER_PET_ROW_ON = false;
export function addToButton(name: string): string {
  return `Add to ${name}`;
}
export function loadFailedLine(petName: string): string {
  return `Couldn’t load ${petName}’s logs. They’re all in History.`;
}

/** The sheet's exit before the toast rises, as the record's own door waits (LinksSection). */
const TOAST_AFTER_SHEET_MS = theme.durationSlow;

export interface AddToLogSheetProps {
  /** What was pasted or shared, unchecked. Null: nothing arrived. */
  pasted: string | null;
  /**
   * How the link came: copied (Home's offer) or shared (Share to Culprit, PR-11). It changes
   * the words only, never what is saved. A share with nothing in it says the link didn't
   * arrive, where a paste with nothing in it says it isn't a link.
   */
  source?: 'copied' | 'shared';
  /** The sheet is done: added, cancelled or refused. */
  onClose: () => void;
  /** *Older logs*: the caller takes the owner to History for this pet. */
  onOlderLogs: (petId: string) => void;
  /**
   * *Log it now*: the caller closes the sheet, then opens the log flow on this pet with the
   * checked address handed over through `lib/logItNow.ts`. Nothing is saved here.
   */
  onLogItNow: (petId: string, address: string) => void;
}

/** The *Log it now* row's pick, beside the logs' ids (which are UUIDs). */
const NEW_LOG = 'log-it-now';

type Targets = { state: 'loading' } | { state: 'failed' } | { state: 'ready'; logs: LinkTarget[] };

/** The pet step's second line, as the mock draws it: a time today, the day alone before. */
export function petLastLogWords(when: string): string {
  if (when.startsWith('Today')) return when.replace(/^Today/, 'today');
  return when.split(', ')[0];
}

function speciesWord(p: Pet): string {
  return p.species === 'dog' ? 'Dog' : p.species === 'cat' ? 'Cat' : 'Pet';
}

export function AddToLogSheet({ pasted, source = 'copied', onClose, onOlderLogs, onLogItNow }: AddToLogSheetProps) {
  const on = useLinksOn();
  const signedIn = useAuthStore((s) => s.session !== null);
  const pets = usePetStore((s) => s.pets);
  const bottomInset = useContext(SafeAreaInsetsContext)?.bottom ?? 0;
  const petsLoaded = usePetStore((s) => s.petsLoaded);
  // The pick belongs to the link it was made for. A second share while the sheet is up hands
  // over a new address, and its pet and log are asked afresh, with *Log it now* pre-picked
  // again (CUL-3250 (b)): a clip is never one tap from a log chosen for another clip. A
  // one-pet home needs no pick, so a list that answers after the sheet opened still lands on
  // its log step (PR-11, pm-feature-review pass 2).
  const [picked, setPicked] = useState<{ petId: string | null; forLink: string | null }>({ petId: null, forLink: pasted });
  const petId = picked.forLink === pasted && picked.petId !== null ? picked.petId : pets.length === 1 ? pets[0].id : null;
  const setPetId = (id: string | null) => setPicked({ petId: id, forLink: pasted });

  const check = checkLinkAddress(pasted ?? '', []);
  const pet = pets.find((p) => p.id === petId) ?? null;

  let body: ReactNode;
  if (!signedIn) body = <Notice heading={SIGNED_OUT_HEADING} sub={SIGNED_OUT_SUB} onClose={onClose} />;
  else if (!on) body = <Notice heading={LINKS_OFF_HEADING} sub={LINKS_OFF_SUB} onClose={onClose} />;
  else if (source === 'shared' && pasted === null) {
    body = <Notice heading={SHARE_DIDNT_ARRIVE_HEADING} sub={SHARE_DIDNT_ARRIVE_SUB} onClose={onClose} />;
  } else if (!check.ok) {
    body = (
      <Notice
        heading={NOT_A_LINK_HEADING}
        sub={`${LINK_ADDRESS_REFUSAL_COPY[check.reason]} Nothing was saved.`}
        onClose={onClose}
      />
    );
  } else if (pets.length === 0 && !petsLoaded) {
    // A list that has not answered is never "no pets" (C-12).
    body = <Notice heading={PETS_NOT_LOADED_HEADING} sub={PETS_NOT_LOADED_SUB} onClose={onClose} />;
  } else if (pets.length === 0) body = <Notice heading={NO_PET_HEADING} sub={NO_PET_SUB} onClose={onClose} />;
  else if (!pet) body = <PetStep pets={pets} source={source} onPick={setPetId} />;
  else {
    body = (
      <LogStep
        key={`${pet.id}:${check.address}`}
        pet={pet}
        address={check.address}
        multiPet={pets.length > 1}
        onAnotherPet={() => setPetId(null)}
        onOlderLogs={() => onOlderLogs(pet.id)}
        onLogItNow={() => onLogItNow(pet.id, check.address)}
        onAdded={onClose}
      />
    );
  }

  return (
    <RisingSheet
      onRequestClose={onClose}
      onScrimPress={onClose}
      scrimLabel="Close"
      style={[styles.sheet, { paddingBottom: theme.space3 + bottomInset }]}
      testID="add-to-log-sheet"
    >
      <View style={styles.grabber} />
      {body}
    </RisingSheet>
  );
}

function Notice({ heading, sub, onClose }: { heading: string; sub: string; onClose: () => void }) {
  return (
    <View testID="add-to-log-notice">
      <ThemedText style={styles.title} accessibilityRole="header">{heading}</ThemedText>
      <ThemedText style={styles.sub}>{sub}</ThemedText>
      <PrimaryButton label="Close" variant="secondary" onPress={onClose} style={styles.button} testID="add-to-log-close" />
    </View>
  );
}

function PetStep({ pets, source, onPick }: { pets: Pet[]; source: 'copied' | 'shared'; onPick: (id: string) => void }) {
  const [latest, setLatest] = useState<Record<string, string | null>>({});
  useEffect(() => {
    let live = true;
    for (const p of pets) {
      readLinkTargets(p.id)
        .then((t) => { if (live) setLatest((m) => ({ ...m, [p.id]: t[0]?.when ?? null })); })
        .catch(() => undefined);
    }
    return () => { live = false; };
  }, [pets]);
  return (
    <View>
      <ThemedText style={styles.title} accessibilityRole="header">{WHOSE_LOG_HEADING}</ThemedText>
      <ThemedText style={styles.sub}>{source === 'shared' ? WHOSE_LOG_SUB_SHARED : WHOSE_LOG_SUB}</ThemedText>
      <View style={styles.list}>
        {pets.map((p) => {
          const when = latest[p.id];
          const detail = when ? `${speciesWord(p)} · last log ${petLastLogWords(when)}` : speciesWord(p);
          return (
            <Pressable
              key={p.id}
              style={styles.row}
              onPress={() => onPick(p.id)}
              accessibilityRole="button"
              accessibilityLabel={`${p.name}, ${detail}`}
              testID={`add-to-log-pet-${p.id}`}
            >
              <View style={styles.tile}>
                <ThemedText style={styles.tileLetter}>{p.name.slice(0, 1).toUpperCase()}</ThemedText>
              </View>
              <View style={styles.rowText}>
                <ThemedText style={styles.rowTitle} numberOfLines={1}>{p.name}</ThemedText>
                <ThemedText style={styles.rowDetail} numberOfLines={1}>{detail}</ThemedText>
              </View>
              <DoorMark />
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

interface LogStepProps {
  pet: Pet;
  address: string;
  multiPet: boolean;
  onAnotherPet: () => void;
  onOlderLogs: () => void;
  onLogItNow: () => void;
  onAdded: () => void;
}

function LogStep({ pet, address, multiPet, onAnotherPet, onOlderLogs, onLogItNow, onAdded }: LogStepProps) {
  const [targets, setTargets] = useState<Targets>({ state: 'loading' });
  const [picked, setPicked] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    let live = true;
    readLinkTargets(pet.id)
      .then((logs) => {
        if (!live) return;
        setTargets({ state: 'ready', logs });
        // Log it now is always the pre-pick (CUL-3250 (b)); a pick the owner already made is theirs.
        setPicked((p) => p ?? NEW_LOG);
      })
      .catch(() => {
        if (!live) return;
        setTargets({ state: 'failed' });
        setPicked((p) => p ?? NEW_LOG);
      });
    return () => { live = false; };
  }, [pet.id]);

  const logs = targets.state === 'ready' ? targets.logs : [];
  const target = logs.find((l) => l.id === picked) ?? null;
  const newLog = picked === NEW_LOG;

  async function add() {
    if (!target || adding) return;
    // Idempotent on the tap (§5.4): a second tap before the sheet leaves adds nothing.
    setAdding(true);
    setRefusal(null);
    let id: string;
    try {
      const live = await readLiveEventLinks(target.id);
      if (!mayAddMore(live.length)) {
        setRefusal(LINKS_CAP_LINE);
        setAdding(false);
        return;
      }
      const urls = live.filter((i) => i.source === 'link' && i.url).map((i) => i.url as string);
      const dup = checkLinkAddress(address, urls);
      if (!dup.ok) {
        setRefusal(LINK_ADDRESS_REFUSAL_COPY[dup.reason]);
        setAdding(false);
        return;
      }
      id = await addEventLink({ eventId: target.id, address });
    } catch {
      setRefusal(ADD_FAILED_LINE);
      setAdding(false);
      return;
    }
    commitRoutine();
    // The read's answer lands on the row whether or not the owner is still here.
    void applyLinkRead(id, startLinkRead(address), { thumbnail: RICH_LINK_CARD_ON }).catch(() => undefined);
    void readVisitToastSentence(id).then((message) =>
      useSnackbarStore.getState().show({ message }, { delayMs: TOAST_AFTER_SHEET_MS }),
    );
    onAdded();
  }

  return (
    <View>
      <ThemedText style={styles.title} accessibilityRole="header">{whichLogHeading(pet.name)}</ThemedText>
      <ThemedText style={styles.sub}>{newLog ? WHICH_LOG_SUB_NEW : WHICH_LOG_SUB}</ThemedText>
      {multiPet && ANOTHER_PET_ROW_ON ? (
        <Pressable
          onPress={onAnotherPet}
          style={styles.quiet}
          accessibilityRole="button"
          testID="add-to-log-another-pet"
        >
          <ThemedText style={styles.quietText}>{ANOTHER_PET}</ThemedText>
        </Pressable>
      ) : null}
      <View style={styles.list}>
        <Pressable
          style={[styles.row, newLog && styles.rowOn]}
          onPress={() => { setPicked(NEW_LOG); setRefusal(null); }}
          accessibilityRole="button"
          accessibilityState={{ selected: newLog }}
          accessibilityLabel={`${LOG_IT_NOW}, ${LOG_IT_NOW_DETAIL}`}
          testID="add-to-log-new"
        >
          <View style={styles.tile}>
            <Plus size={20} color={theme.colorTextSecondary} strokeWidth={2} />
          </View>
          <View style={styles.rowText}>
            <ThemedText style={styles.rowTitle} numberOfLines={1}>{LOG_IT_NOW}</ThemedText>
            <ThemedText style={styles.rowDetail} numberOfLines={1}>{LOG_IT_NOW_DETAIL}</ThemedText>
          </View>
          {newLog ? <Check size={18} color={colorRoles.selected.ink} strokeWidth={2} /> : null}
        </Pressable>
        {targets.state === 'loading' ? (
          <View testID="add-to-log-loading">
            <SkeletonRow paddingHorizontal={0} />
            <SkeletonRow paddingHorizontal={0} />
          </View>
        ) : null}
        {targets.state === 'failed' ? (
          <ThemedText style={styles.line} testID="add-to-log-failed">{loadFailedLine(pet.name)}</ThemedText>
        ) : null}
        {targets.state === 'ready' && logs.length === 0 ? (
          <ThemedText style={styles.line} testID="add-to-log-empty">{NO_RECENT_LOGS}</ThemedText>
        ) : null}
        {logs.map((l) => {
          const on = l.id === picked;
          return (
            <Pressable
              key={l.id}
              style={[styles.row, on && styles.rowOn]}
              onPress={() => { setPicked(l.id); setRefusal(null); }}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              accessibilityLabel={`${l.title}, ${l.when}`}
              testID={`add-to-log-row-${l.id}`}
            >
              <View style={styles.tile}>
                <EventIcon type={l.eventType} size={20} />
              </View>
              <View style={styles.rowText}>
                <ThemedText style={styles.rowTitle} numberOfLines={1}>{l.title}</ThemedText>
                <ThemedText style={styles.rowDetail} numberOfLines={1}>{l.when}</ThemedText>
              </View>
              {on ? <Check size={18} color={colorRoles.selected.ink} strokeWidth={2} /> : null}
            </Pressable>
          );
        })}
        <Pressable
          style={styles.row}
          onPress={onOlderLogs}
          accessibilityRole="button"
          accessibilityLabel={`${OLDER_LOGS}, opens History`}
          testID="add-to-log-older"
        >
          <View style={styles.rowText}>
            <ThemedText style={styles.rowTitle}>{OLDER_LOGS}</ThemedText>
          </View>
          <DoorMark />
        </Pressable>
      </View>
      {refusal ? <ThemedText style={styles.refusal} testID="add-to-log-refusal">{refusal}</ThemedText> : null}
      {newLog ? (
        <PrimaryButton
          label={LOG_IT_NOW}
          onPress={onLogItNow}
          style={styles.button}
          testID="add-to-log-confirm"
        />
      ) : target ? (
        <PrimaryButton
          label={addToButton(target.name)}
          onPress={() => { void add(); }}
          loading={adding}
          style={styles.button}
          testID="add-to-log-confirm"
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  sheet: {
    backgroundColor: theme.colorSurface,
    borderTopLeftRadius: theme.radiusLarge,
    borderTopRightRadius: theme.radiusLarge,
    paddingHorizontal: theme.space3,
    paddingTop: theme.space2,
  },
  grabber: {
    alignSelf: 'center',
    width: theme.space4 + theme.space0_5,
    height: theme.space0_5,
    borderRadius: theme.radiusFull,
    backgroundColor: theme.colorBorderStrong,
    marginBottom: theme.space2,
  },
  title: {
    ...textStyles.heading,
    color: theme.colorTextPrimary,
  },
  sub: {
    ...textStyles.captionParagraph,
    color: theme.colorTextSecondary,
    marginTop: theme.space1,
  },
  quiet: {
    alignSelf: 'flex-start',
    minHeight: theme.hitTarget,
    justifyContent: 'center',
  },
  quietText: {
    ...textStyles.caption,
    color: colorRoles.action.onLight,
  },
  list: {
    marginTop: theme.space2,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space2,
    minHeight: theme.hitTarget + theme.space1,
    paddingHorizontal: theme.space1,
    borderRadius: theme.radiusSmall,
    borderWidth: 1,
    borderColor: theme.colorSurface,
  },
  rowOn: {
    backgroundColor: colorRoles.selected.ground,
    borderColor: colorRoles.selected.edge,
  },
  tile: {
    width: theme.space5 - theme.space1,
    height: theme.space5 - theme.space1,
    borderRadius: theme.radiusSmall,
    backgroundColor: theme.colorSurfaceSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tileLetter: {
    ...textStyles.bodyStrong,
    color: theme.colorTextSecondary,
  },
  rowText: {
    flex: 1,
  },
  rowTitle: {
    ...textStyles.bodyStrong,
    color: theme.colorTextPrimary,
  },
  rowDetail: {
    ...textStyles.caption,
    color: theme.colorTextSecondary,
  },
  line: {
    ...textStyles.captionParagraph,
    color: theme.colorTextSecondary,
    paddingVertical: theme.space1,
  },
  refusal: {
    ...textStyles.caption,
    color: colorRoles.destructive.onLight,
    marginTop: theme.space1,
  },
  button: {
    marginTop: theme.space3,
  },
});
