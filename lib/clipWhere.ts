// Where a phone clip is, asked one way (Links PR-14, CUL-3223; spec
// docs/nyx-links-requirements.md §5.1, §5.4, T-11, C1, C7). The record's card and the visit
// block's row both draw from this, so the two never disagree about whether this phone can play
// a clip.
//
// THE FILES ARE FOUND BY THE CLIP'S ID, never by the row's stored path: an iOS app container
// moves between installs and updates, so `local_uri` names where the file WAS (lib/phoneClips.ts
// says the same of its own discard). The stored path only says this phone once held it.

import { useAuthStore } from '../store/authStore';
import type { ClipPlace } from './clipPlace';
import { clipFile, clipThumbFile, existingHolderIdFor, holderSlotEpochNow } from './phoneClips';

export interface ClipFilesHere {
  /** The clip's file URI when this phone holds it, else null. */
  video: string | null;
  /** Its thumbnail's file URI when present, else null. */
  thumb: string | null;
}

/** Which of a clip's files this phone holds. Never throws: a file that cannot be asked is not held. */
export function clipFilesHere(id: string): ClipFilesHere {
  const held = (make: (id: string) => { exists: boolean; uri: string }): string | null => {
    try {
      const f = make(id);
      return f.exists ? f.uri : null;
    } catch {
      return null;
    }
  };
  return { video: held(clipFile), thumb: held(clipThumbFile) };
}

/**
 * Where a clip row stands for this phone (§5.1):
 *   • `here`: this phone holds the file, so it plays;
 *   • `gone`: this phone held it (the row names a path here, or this install's holder id) and the
 *     file is not there (§5.4, a restore without app data);
 *   • `elsewhere`: another install's clip, a marker only (T-11); `holderOther` says whether the
 *     row names a holder other than this install, which is all the data can say (C1).
 */
export function clipPlaceOf(
  row: { local_uri: string | null; holder_id: string | null },
  files: ClipFilesHere,
  thisHolderId: string | null,
): ClipPlace {
  if (files.video) return { kind: 'here' };
  if (row.local_uri !== null) return { kind: 'gone' };
  const mine = thisHolderId ?? lastReadHolderId();
  if (row.holder_id !== null && mine && row.holder_id === mine) return { kind: 'gone' };
  // CUL-3232: a holder is "another install" only once this install's own id is KNOWN. Before
  // the keychain read lands (a card's first frame) or when it cannot be read, a named holder may
  // be this phone's own, so the line claims no particular phone.
  return { kind: 'elsewhere', holderOther: row.holder_id !== null && mine !== undefined };
}

/**
 * The last answer the keychain gave for the signed-in account, this run, with the slot's epoch
 * at that read. Undefined (unknown) when none, or when the slot has since been made or dropped:
 * a "no id" read before this install's first clip is not an answer about that clip's id.
 */
let lastRead: { userId: string; id: string | null; epoch: number } | null = null;

function lastReadHolderId(): string | null | undefined {
  const userId = useAuthStore.getState().session?.user?.id;
  if (!userId || !lastRead || lastRead.userId !== userId) return undefined;
  return lastRead.epoch === holderSlotEpochNow() ? lastRead.id : undefined;
}

/** Tests only: a new launch, where the keychain has not been read. */
export function __resetClipWhereForTests(): void {
  lastRead = null;
}

/**
 * This install's holder id for the signed-in account, or null when there is none, no one is
 * signed in or the keychain cannot be read. Never makes one: reading the card must not mint an id.
 */
export async function readThisHolderId(): Promise<string | null> {
  const userId = useAuthStore.getState().session?.user?.id;
  if (!userId) return null;
  try {
    const epoch = holderSlotEpochNow();
    const { readable, id } = await existingHolderIdFor(userId);
    if (readable) lastRead = { userId, id, epoch };
    return id;
  } catch {
    return null;
  }
}
