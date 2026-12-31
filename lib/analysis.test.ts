// analysis.ts pulls in ./supabase (fail-fast env check) and ./sync (→ ./db →
// expo-sqlite, unresolvable under jest); stubbing both before the import resolves
// keeps this a pure-logic unit test (same shape as lib/meals.test.ts /
// account.test.ts). saveVomitFieldEdits is thin I/O over buildVomitEditWrite —
// the write SHAPE is tested via buildVomitEditWrite below; the round-trip is
// exercised by the Manual QA Script.
jest.mock('./supabase', () => {
  // Controllable realtime channel mock (CUL-171): each .channel() records its
  // postgres-changes handler + subscribe callback so a test can drive an event
  // or a SUBSCRIBED status by hand. Created channels are exposed on __channels
  // for filter assertions + teardown checks. Defined inside the factory to stay
  // clear of jest's hoisting.
  const channels: Array<Record<string, unknown>> = [];
  return {
    supabase: {
      from: jest.fn(),
      functions: { invoke: jest.fn() },
      channel: jest.fn((name: string) => {
        const ch: Record<string, unknown> = { name, pgHandler: null, subCb: null };
        ch.on = jest.fn((_event: string, _filter: unknown, cb: (p: unknown) => void) => {
          ch.pgHandler = cb;
          return ch;
        });
        ch.subscribe = jest.fn((cb: (status: string) => void) => {
          ch.subCb = cb;
          return ch;
        });
        channels.push(ch);
        return ch;
      }),
      removeChannel: jest.fn(),
      __channels: channels,
    },
  };
});
jest.mock('./sync', () => {
  // HV-5 (CUL-1162): the landed read's save to the phone's copy; true when it changed it.
  const refreshReadCopy = jest.fn().mockResolvedValue(false);
  return {
    syncPendingEvents: jest.fn().mockResolvedValue(undefined),
    ensureEventAttachmentsSynced: jest.fn().mockResolvedValue(undefined),
    refreshReadCopy,
    // The outcome the module reads (CUL-1198), derived from the boolean stub so every
    // HV-5 case above keeps driving it; the copy-watch cases override it per call.
    refreshReadCopyOutcome: jest.fn(async (id: string) => ((await refreshReadCopy(id)) ? 'changed' : 'unchanged')),
  };
});

// CUL-1105: a landed read rebuilds its RECORD's pet's Signal. The pet comes from the local
// event row (stubbed here: lib/db.ts loads expo-sqlite) and the rebuild is counted.
const mockEventPetId = jest.fn(async (_id: string): Promise<string | null> => 'pet-of-record');
jest.mock('./db', () => ({ getEventPetId: (id: string) => mockEventPetId(id) }));
const mockRegen = jest.fn();
jest.mock('./signal', () => ({ triggerSignalRegenDebounced: (petId: string) => mockRegen(petId) }));

import { usePhotoMarkStore } from '../store/photoMarkStore';
import { useRecordSummaryStore, type SummarySlot } from '../store/recordSummaryStore';
import {
  EDITABLE_VOMIT_FIELDS,
  EDITABLE_STOOL_FIELDS,
  VomitEditableFields,
  StoolEditableFields,
  normalizeVomitEdits,
  normalizeStoolEdits,
  extractEditableFromPayload,
  extractStoolEditableFromPayload,
  deriveEditedFields,
  deriveEditedStoolFields,
  buildVomitEditWrite,
  buildStoolEditWrite,
  saveVomitFieldEdits,
  saveStoolFieldEdits,
  triggerStoolAnalysis,
  triggerVomitAnalysis,
  claimAnalysisChain,
  awaitAnalysisChain,
  watchAnalysisRow,
  cancelAllAnalysisWatches,
  analysisChainOutstanding,
  ANALYSIS_WATCH_FALLBACK_DELAYS_MS,
} from './analysis';
import {
  holdVomitRedFlags,
  holdStoolRedFlags,
  heldVomitRedFlags,
  heldStoolRedFlags,
  vomitRedFlagFloor,
  stoolRedFlagFloor,
} from './photoRedFlagHold';
import { onAnalysisChainClaimed } from './analysisChain';
import { supabase } from './supabase';
import { refreshReadCopy, refreshReadCopyOutcome } from './sync';
import { useSyncStore } from '../store/syncStore';
import { notifySignedOut } from './signOutEpoch';
import { shownRead, VOMIT_DISMISSAL_COLUMNS, STOOL_DISMISSAL_COLUMNS, pgTextArray } from './analysisDismissal';

// The owner-edit write is a compare-and-set since CUL-1356: `.update().eq().eq|is|filter()
// .select()`. This answers it as a row that matched (or a refused write), for the suites
// that only care what follows a save.
function editChain(error: { message: string } | null): void {
  const chain: Record<string, unknown> = {};
  for (const m of ['update', 'eq', 'is', 'filter']) chain[m] = jest.fn(() => chain);
  chain.select = jest.fn(() => Promise.resolve(error ? { data: null, error } : { data: [{ event_id: 'e' }], error: null }));
  (supabase.from as jest.Mock).mockReturnValue(chain);
}

// Grab a typed handle to the mocked invoke AFTER import (referencing it inside
// the jest.mock factory hits a TDZ/hoisting trap).
const mockInvoke = supabase.functions.invoke as jest.Mock;
const mockRefreshReadCopy = refreshReadCopy as jest.Mock;

const blank = (): VomitEditableFields => ({
  colour: null,
  consistency: null,
  contents: null,
  blood_present: null,
  foreign_material_present: null,
  foreign_material_note: null,
  description: null,
});

describe('triggerStoolAnalysis (B-247)', () => {
  beforeEach(() => mockInvoke.mockReset());

  it('invokes the analyze-stool function with the event id', async () => {
    mockInvoke.mockResolvedValue({ error: null });
    const res = await triggerStoolAnalysis('evt-1');
    // A typo in the function name silently means no stool read ever runs — lock it.
    expect(mockInvoke).toHaveBeenCalledWith('analyze-stool', { body: { event_id: 'evt-1' } });
    expect(res.error).toBeNull();
  });

  it('surfaces the invoke error message rather than throwing', async () => {
    mockInvoke.mockResolvedValue({ error: new Error('boom') });
    const res = await triggerStoolAnalysis('evt-2');
    expect(res.error).toBe('boom');
  });
});

// CUL-1835 (PM ruling on CUL-1913): the server reads a photo logged before the owner's yes
// only on a tap. The tap is named in the body, and only when the caller says so.
describe('owner_tap (CUL-1835)', () => {
  beforeEach(() => mockInvoke.mockReset());

  it('is absent unless the caller claims a tap', async () => {
    mockInvoke.mockResolvedValue({ error: null });
    await triggerVomitAnalysis('evt-1');
    await triggerStoolAnalysis('evt-1', {});
    await triggerVomitAnalysis('evt-1', { ownerTap: false });
    for (const call of mockInvoke.mock.calls) expect(call[1]).toEqual({ body: { event_id: 'evt-1' } });
  });

  it('is sent as true on a tap, to both functions', async () => {
    mockInvoke.mockResolvedValue({ error: null });
    await triggerVomitAnalysis('evt-1', { ownerTap: true });
    await triggerStoolAnalysis('evt-2', { ownerTap: true });
    expect(mockInvoke).toHaveBeenCalledWith('analyze-vomit', { body: { event_id: 'evt-1', owner_tap: true } });
    expect(mockInvoke).toHaveBeenCalledWith('analyze-stool', { body: { event_id: 'evt-2', owner_tap: true } });
  });
});

describe('EDITABLE_STOOL_FIELDS (B-247)', () => {
  it('names the stool structured columns, never an n=1 read column', () => {
    // The editable set feeds the vet report and gates the client edit write —
    // it must never include a read/pipeline column, mirroring the vomit
    // never-clobber guarantee (a client edit can never alter the read).
    for (const forbidden of [
      'recommendation',
      'read_text',
      'visual_flags',
      'contextual_flags',
      'status',
      'ai_raw_payload',
      'ai_confidence',
      'dismissed_at',
      'edited_at',
    ]) {
      expect(EDITABLE_STOOL_FIELDS as readonly string[]).not.toContain(forbidden);
    }
    // The escalation-driving structured fields ARE owner-editable (the B-028
    // blood-correction case), so they must be present.
    expect(EDITABLE_STOOL_FIELDS as readonly string[]).toContain('stool_blood_present');
    expect(EDITABLE_STOOL_FIELDS as readonly string[]).toContain('stool_blood_type');
  });
});

describe('normalizeVomitEdits', () => {
  it('collapses empty strings and empty arrays to null (blank === absent)', () => {
    const n = normalizeVomitEdits({
      ...blank(),
      contents: [],
      foreign_material_note: '   ',
      description: '',
    });
    expect(n.contents).toBeNull();
    expect(n.foreign_material_note).toBeNull();
    expect(n.description).toBeNull();
  });

  it('trims text fields but preserves real content', () => {
    const n = normalizeVomitEdits({ ...blank(), description: '  A little yellow foam.  ' });
    expect(n.description).toBe('A little yellow foam.');
  });

  it('keeps enum + populated array values intact', () => {
    const n = normalizeVomitEdits({
      ...blank(),
      colour: 'yellow',
      blood_present: 'none_visible',
      contents: ['bile', 'foam'],
    });
    expect(n.colour).toBe('yellow');
    expect(n.blood_present).toBe('none_visible');
    expect(n.contents).toEqual(['bile', 'foam']);
  });

  it('de-dups contents (a set), preserving order — guards the marker mis-fire', () => {
    // A vision model can emit ['bile','bile']; without de-dup it would diff as an
    // edit against an owner's ['bile'] (adversarial-reviewer finding).
    const n = normalizeVomitEdits({ ...blank(), contents: ['bile', 'foam', 'bile'] });
    expect(n.contents).toEqual(['bile', 'foam']);
  });
});

describe('extractEditableFromPayload', () => {
  it('returns null when there is no payload (no AI baseline)', () => {
    expect(extractEditableFromPayload(null)).toBeNull();
    expect(extractEditableFromPayload(undefined)).toBeNull();
  });

  it('pulls only the editable fields out of a raw AI payload, normalized', () => {
    const got = extractEditableFromPayload({
      // Real ai_raw_payload shape — carries read fields too; they must be ignored.
      appears_to_show_vomit: true,
      colour: 'yellow',
      contents: ['bile', 'foam'],
      consistency: 'foamy',
      blood_present: 'none_visible',
      bile_present: 'yes',
      foreign_material_present: 'no',
      foreign_material_note: null,
      description: 'A small amount of yellow foam.',
      recommendation: 'monitor',
      read_text: "This one doesn't show anything concerning on its own.",
    });
    expect(got).toEqual({
      colour: 'yellow',
      consistency: 'foamy',
      contents: ['bile', 'foam'],
      blood_present: 'none_visible',
      foreign_material_present: 'no',
      foreign_material_note: null,
      description: 'A small amount of yellow foam.',
    });
    // bile_present is captured but not in the editable set — must not leak in.
    expect(got).not.toHaveProperty('bile_present');
  });

  it('drops non-string scalars and non-array contents to null', () => {
    const got = extractEditableFromPayload({ colour: 42, contents: 'bile' })!;
    expect(got.colour).toBeNull();
    expect(got.contents).toBeNull();
  });
});

describe('deriveEditedFields', () => {
  const ai: VomitEditableFields = {
    colour: 'yellow',
    consistency: 'foamy',
    contents: ['bile', 'foam'],
    blood_present: 'none_visible',
    foreign_material_present: 'no',
    foreign_material_note: null,
    description: 'A small amount of yellow foam.',
  };

  it('reports no edits when current matches the AI read exactly', () => {
    expect(deriveEditedFields({ ...ai }, ai)).toEqual([]);
  });

  it('reports no edits with no AI baseline to diff against', () => {
    expect(deriveEditedFields({ ...ai }, null)).toEqual([]);
  });

  it('flags the clinically load-bearing blood correction (the B-028 case)', () => {
    // The vet-report scenario: AI mis-read "Blood: none", owner corrects it.
    const edited = deriveEditedFields({ ...ai, blood_present: 'fresh_red' }, ai);
    expect(edited).toEqual(['blood_present']);
  });

  it('treats contents as a set — reorder is not an edit, add/remove is', () => {
    expect(deriveEditedFields({ ...ai, contents: ['foam', 'bile'] }, ai)).toEqual([]);
    expect(deriveEditedFields({ ...ai, contents: ['bile'] }, ai)).toEqual(['contents']);
  });

  it('a value reverted to the AI original is no longer "edited"', () => {
    // Owner corrects blood, then changes it back to what the AI said: value-based
    // diff correctly reports no edit (the report must not claim it as the owner's).
    expect(deriveEditedFields({ ...ai, blood_present: 'none_visible' }, ai)).toEqual([]);
  });

  it('flags clearing a field the AI had set', () => {
    expect(deriveEditedFields({ ...ai, colour: null }, ai)).toEqual(['colour']);
  });

  it('flags adding a field the AI left blank', () => {
    const aiNoNote = { ...ai, foreign_material_present: 'yes', foreign_material_note: null };
    const edited = deriveEditedFields(
      { ...aiNoNote, foreign_material_note: 'a strand of thread' },
      aiNoNote,
    );
    expect(edited).toEqual(['foreign_material_note']);
  });

  it('does not flag a whitespace-only / blank no-op against an absent field', () => {
    expect(deriveEditedFields({ ...ai, foreign_material_note: '   ' }, ai)).toEqual([]);
  });

  it('reports multiple independent edits', () => {
    const edited = deriveEditedFields(
      { ...ai, colour: 'green', blood_present: 'fresh_red' },
      ai,
    );
    expect(edited.sort()).toEqual(['blood_present', 'colour']);
  });
});

describe('buildVomitEditWrite — client-side never-clobber guarantee', () => {
  const NOW = '2026-06-22T10:00:00.000Z';
  const edits: VomitEditableFields = {
    colour: 'green',
    consistency: 'watery',
    contents: ['undigested_food'],
    blood_present: 'fresh_red',
    foreign_material_present: 'no',
    foreign_material_note: null,
    description: 'Looked different this time.',
  };

  it('always stamps edited_at (this is what arms the re-analysis guard)', () => {
    expect(buildVomitEditWrite(blank(), NOW, null).edited_at).toBe(NOW);
    expect(buildVomitEditWrite(edits, NOW, null).edited_at).toBe(NOW);
  });

  it('writes ONLY the editable fields + edited_at — never a read column', () => {
    const w = buildVomitEditWrite(edits, NOW, null);
    expect(Object.keys(w).sort()).toEqual(
      [...EDITABLE_VOMIT_FIELDS, 'edited_at'].sort(),
    );
    // The read is owner-facing and dismissible-not-editable — a client edit must
    // never touch it, nor the cached original, nor the pipeline status.
    for (const forbidden of [
      'recommendation',
      'read_text',
      'visual_flags',
      'contextual_flags',
      'status',
      'ai_raw_payload',
      'ai_confidence',
      'dismissed_at',
    ]) {
      expect(w).not.toHaveProperty(forbidden);
    }
  });

  it('normalizes the written values (blank text/array → null)', () => {
    const w = buildVomitEditWrite(
      { ...blank(), description: '  ', contents: [] },
      NOW,
      null,
    );
    expect(w.description).toBeNull();
    expect(w.contents).toBeNull();
  });
});

// ── Stool edit machinery (B-247 PR 6) ─────────────────────────────────────────
const blankStool = (): StoolEditableFields => ({
  stool_consistency: null,
  stool_colour: null,
  stool_content: null,
  stool_blood_present: null,
  stool_blood_type: null,
  stool_mucus_present: null,
  foreign_material_present: null,
  foreign_material_note: null,
  description: null,
});

describe('normalizeStoolEdits', () => {
  it('collapses empty strings and empty arrays to null (blank === absent)', () => {
    const n = normalizeStoolEdits({
      ...blankStool(),
      stool_content: [],
      foreign_material_note: '   ',
      description: '',
    });
    expect(n.stool_content).toBeNull();
    expect(n.foreign_material_note).toBeNull();
    expect(n.description).toBeNull();
  });

  it('de-dups stool_content (a set), preserving order', () => {
    const n = normalizeStoolEdits({ ...blankStool(), stool_content: ['hair', 'grass', 'hair'] });
    expect(n.stool_content).toEqual(['hair', 'grass']);
  });

  it('clears stool_blood_type when blood is not present (server-parity)', () => {
    // A "Dark / tarry" type left behind after the owner corrects blood → "None"
    // would let colour/blood corroboration drift — clear it (matches analyze-stool).
    expect(normalizeStoolEdits({ ...blankStool(), stool_blood_present: 'no', stool_blood_type: 'dark_tarry' }).stool_blood_type).toBeNull();
    expect(normalizeStoolEdits({ ...blankStool(), stool_blood_present: 'unsure', stool_blood_type: 'fresh_red' }).stool_blood_type).toBeNull();
    // Preserved when blood IS present.
    expect(normalizeStoolEdits({ ...blankStool(), stool_blood_present: 'yes', stool_blood_type: 'fresh_red' }).stool_blood_type).toBe('fresh_red');
  });
});

describe('extractStoolEditableFromPayload', () => {
  it('returns null when there is no payload (no AI baseline)', () => {
    expect(extractStoolEditableFromPayload(null)).toBeNull();
    expect(extractStoolEditableFromPayload(undefined)).toBeNull();
  });

  it('maps the UN-prefixed payload keys onto the prefixed editable fields, normalized', () => {
    const got = extractStoolEditableFromPayload({
      // Real ai_raw_payload shape (StoolAnalysis) — un-prefixed keys, carries read
      // fields too; they must be ignored.
      appears_to_show_stool: true,
      consistency: 'type_6_mushy',
      colour: 'brown',
      contents: ['hair'],
      blood_present: 'yes',
      blood_type: 'fresh_red',
      mucus_present: 'no',
      foreign_material_present: 'no',
      foreign_material_note: null,
      description: 'Soft and unformed.',
      recommendation: 'monitor',
      read_text: 'Keep an eye on things.',
    });
    expect(got).toEqual({
      stool_consistency: 'type_6_mushy',
      stool_colour: 'brown',
      stool_content: ['hair'],
      stool_blood_present: 'yes',
      stool_blood_type: 'fresh_red',
      stool_mucus_present: 'no',
      foreign_material_present: 'no',
      foreign_material_note: null,
      description: 'Soft and unformed.',
    });
    // Read fields must not leak into the editable set.
    expect(got).not.toHaveProperty('recommendation');
    expect(got).not.toHaveProperty('read_text');
  });
});

describe('deriveEditedStoolFields', () => {
  const ai: StoolEditableFields = {
    stool_consistency: 'type_6_mushy',
    stool_colour: 'brown',
    stool_content: ['hair'],
    stool_blood_present: 'no',
    stool_blood_type: null,
    stool_mucus_present: 'no',
    foreign_material_present: 'no',
    foreign_material_note: null,
    description: 'Soft and unformed.',
  };

  it('reports no edits when current matches the AI read exactly', () => {
    expect(deriveEditedStoolFields({ ...ai }, ai)).toEqual([]);
  });

  it('reports no edits with no AI baseline to diff against', () => {
    expect(deriveEditedStoolFields({ ...ai }, null)).toEqual([]);
  });

  it('flags the clinically load-bearing blood correction (the B-028 case)', () => {
    // AI mis-read "Blood: none", owner corrects it to fresh red — the escalation-
    // driving field is owner-editable and the edit must be attributable.
    const edited = deriveEditedStoolFields(
      { ...ai, stool_blood_present: 'yes', stool_blood_type: 'fresh_red' },
      ai,
    );
    expect(edited.sort()).toEqual(['stool_blood_present', 'stool_blood_type']);
  });

  it('treats stool_content as a set — reorder is not an edit, add/remove is', () => {
    expect(deriveEditedStoolFields({ ...ai, stool_content: ['hair'] }, ai)).toEqual([]);
    expect(deriveEditedStoolFields({ ...ai, stool_content: ['hair', 'grass'] }, ai)).toEqual(['stool_content']);
  });

  it('does not flag an orphan blood_type once blood is cleared (normalize parity)', () => {
    // Owner sets blood present + fresh, then reverts presence to "no": both the
    // presence AND the type collapse back to the AI original (no spurious edit).
    const withBlood = { ...ai, stool_blood_present: 'no' as string | null, stool_blood_type: 'fresh_red' as string | null };
    expect(deriveEditedStoolFields(withBlood, ai)).toEqual([]);
  });
});

describe('buildStoolEditWrite — client-side never-clobber guarantee', () => {
  const NOW = '2026-07-17T10:00:00.000Z';
  const edits: StoolEditableFields = {
    stool_consistency: 'type_7_watery',
    stool_colour: 'red_streaked',
    stool_content: ['undigested_food'],
    stool_blood_present: 'yes',
    stool_blood_type: 'fresh_red',
    stool_mucus_present: 'yes',
    foreign_material_present: 'no',
    foreign_material_note: null,
    description: 'Looked different this time.',
  };

  it('always stamps edited_at (this is what arms the re-analysis guard)', () => {
    expect(buildStoolEditWrite(blankStool(), NOW, null).edited_at).toBe(NOW);
    expect(buildStoolEditWrite(edits, NOW, null).edited_at).toBe(NOW);
  });

  it('writes ONLY the editable fields + edited_at — never a read column', () => {
    const w = buildStoolEditWrite(edits, NOW, null);
    expect(Object.keys(w).sort()).toEqual([...EDITABLE_STOOL_FIELDS, 'edited_at'].sort());
    for (const forbidden of [
      'recommendation',
      'read_text',
      'visual_flags',
      'contextual_flags',
      'status',
      'ai_raw_payload',
      'ai_confidence',
      'dismissed_at',
    ]) {
      expect(w).not.toHaveProperty(forbidden);
    }
  });
});

// ── The analysis-chain claim: one read per photo (CUL-801) ────────────────────
//
// The defect this closes: the log path (compress → upload → invoke) and the
// incident screen's mount both trigger a read for the same event. Two invocations
// burn two units of the daily-10 cap, race each other's write-back, and — when
// the SECOND call is the one that crosses the cap — can write a 'capped' state
// over the first call's real read of a photo that did land.
//
// The invariant these tests exist to defend is the OTHER direction, and it is the
// one that matters clinically: the claim must never suppress the ONLY read. Every
// path that settles without invoking settles FALSE, and false means "trigger your
// own".
describe('analysis-chain claim (CUL-801)', () => {
  beforeEach(() => mockInvoke.mockReset());

  it('resolves false when no chain is outstanding — the caller triggers its own read', async () => {
    await expect(awaitAnalysisChain('nobody-claimed-me')).resolves.toBe(false);
  });

  it('holds a waiter while a chain is outstanding, then releases it with the outcome', async () => {
    const claim = claimAnalysisChain('ev-claim-1');
    expect(claim).not.toBeNull();

    let settled: boolean | 'still-waiting' = 'still-waiting';
    const waiter = awaitAnalysisChain('ev-claim-1').then((v) => { settled = v; });
    // A microtask turn is enough for an already-resolved promise to land; the
    // waiter must NOT have resolved, because the chain is still running.
    await Promise.resolve();
    expect(settled).toBe('still-waiting');

    claim!.settle(true);
    await waiter;
    expect(settled).toBe(true);
  });

  it('a chain that dies before its read settles FALSE — the waiter must trigger one itself', async () => {
    // This is the upload-threw / attachment-upsert-errored path in
    // attachPhotoBestEffort. Skipping instead of awaiting would leave the
    // incident with no descriptive read AND no deterministic escalation.
    // The waiter is taken BEFORE the settle on purpose: once a chain settles its
    // key is freed, and awaiting a freed key returns false no matter WHAT was
    // settled — so asserting after the fact would pass on any implementation.
    const claim = claimAnalysisChain('ev-dead-chain');
    const waiter = awaitAnalysisChain('ev-dead-chain');
    claim!.settle(false);
    await expect(waiter).resolves.toBe(false);
  });

  it('refuses a second claim while one is outstanding, and frees the key once it settles', () => {
    const first = claimAnalysisChain('ev-claim-2');
    expect(first).not.toBeNull();
    // The nesting case: the log path holds the claim, and the trigger it calls
    // finds it taken. A null claim must never settle a chain it does not own.
    expect(claimAnalysisChain('ev-claim-2')).toBeNull();

    first!.settle(true);
    const second = claimAnalysisChain('ev-claim-2');
    expect(second).not.toBeNull();
    // Settle it: this module's Map is real state and jest does not reset modules
    // between cases in a file, so a claim left outstanding here would silently
    // suppress any later test that reuses the key.
    second!.settle(true);
  });

  it('settle is idempotent — a second settle neither throws nor changes the outcome', async () => {
    const claim = claimAnalysisChain('ev-double-settle');
    // The waiter has to be taken BEFORE the settle: once a chain finishes, its key
    // is freed and a LATER caller correctly gets false (no chain is running, so it
    // should decide for itself). Idempotence is about the waiters already holding
    // the promise — e.g. attachPhotoBestEffort's `finally` firing after the inner
    // trigger already settled the same claim.
    const waiter = awaitAnalysisChain('ev-double-settle');
    claim!.settle(true);
    claim!.settle(false);
    await expect(waiter).resolves.toBe(true);
  });

  it('a caller arriving after the chain finished gets false — and the row read is what stops a re-invoke', async () => {
    // Stated rather than left to be discovered: the claim covers the window while
    // a chain is RUNNING, not after it. The section's own fetchRow() is what
    // covers "already done" — the Edge Function writes its row before it responds,
    // so by the time an invoke resolves the row exists and start() returns early
    // on it. The residual is the millisecond between that DB write and the
    // response landing, and a section that mounts inside it degrades to exactly
    // the pre-CUL-801 behaviour (one extra call), never to something worse.
    const claim = claimAnalysisChain('ev-after');
    claim!.settle(true);
    await expect(awaitAnalysisChain('ev-after')).resolves.toBe(false);
  });

  it('a re-claimed event is a genuinely NEW chain — a stale settle cannot disturb it', async () => {
    // Deliberately NOT a test of the identity comparison in settle(): the
    // per-claim `settled` flag short-circuits before that comparison, so nothing
    // reachable from this API can make a settle run against someone else's slot
    // (the comparison stays as wiring against a future refactor that drops the
    // flag — a defect guard kept even where the gate makes it unreachable).
    // What IS reachable and load-bearing: the second chain must hold its own
    // waiters independently of the first.
    const stale = claimAnalysisChain('ev-identity');
    stale!.settle(true);

    const fresh = claimAnalysisChain('ev-identity');
    expect(fresh).not.toBeNull();
    expect(claimAnalysisChain('ev-identity')).toBeNull(); // fresh holds the key

    let resolved: boolean | 'still-waiting' = 'still-waiting';
    const waiter = awaitAnalysisChain('ev-identity').then((v) => { resolved = v; });
    stale!.settle(false); // idempotent no-op
    await Promise.resolve();
    expect(resolved).toBe('still-waiting');

    fresh!.settle(true);
    await waiter;
    expect(resolved).toBe(true);
  });

  it('trigger*Analysis claims its own chain: a concurrent waiter is released, and does not invoke twice', async () => {
    let release!: (v: { error: null }) => void;
    mockInvoke.mockReturnValue(new Promise((r) => { release = r; }));

    const triggering = triggerVomitAnalysis('ev-trigger-claim');
    // Let the trigger reach its claim + invoke.
    await Promise.resolve();

    let waiterSaw: boolean | 'still-waiting' = 'still-waiting';
    const waiter = awaitAnalysisChain('ev-trigger-claim').then((v) => { waiterSaw = v; });
    await Promise.resolve();
    expect(waiterSaw).toBe('still-waiting'); // held while the invoke is in flight

    release({ error: null });
    await triggering;
    await waiter;
    expect(waiterSaw).toBe(true);
    expect(mockInvoke).toHaveBeenCalledTimes(1);
  });

  it('a REFUSED invoke settles false — a waiter retries rather than watching for a row nothing writes', async () => {
    // The waiter has to be holding the chain's promise while the invoke is still
    // in flight; grabbing it after the trigger resolves reads a freed key and
    // would report false against any implementation.
    let release!: (v: { error: { message: string } }) => void;
    mockInvoke.mockReturnValue(new Promise((r) => { release = r; }));
    const triggering = triggerStoolAnalysis('ev-refused');
    const waiter = awaitAnalysisChain('ev-refused');

    release({ error: { message: 'network down' } });
    await expect(triggering).resolves.toEqual({ error: 'network down' });
    await expect(waiter).resolves.toBe(false);
  });

  it('a throwing invoke settles false too — the claim is never left outstanding', async () => {
    let reject!: (e: Error) => void;
    mockInvoke.mockReturnValue(new Promise((_r, rj) => { reject = rj; }));
    const triggering = triggerVomitAnalysis('ev-threw');
    const waiter = awaitAnalysisChain('ev-threw');

    reject(new Error('boom'));
    await expect(triggering).resolves.toEqual({ error: 'boom' });
    await expect(waiter).resolves.toBe(false);
    // And the key is free again, so nothing is stuck waiting on a dead chain.
    expect(claimAnalysisChain('ev-threw')).not.toBeNull();
  });

  it('an explicit re-trigger still invokes while a chain is outstanding (the retry floor)', async () => {
    // Deliberate: the sections' "Try analysis" is an owner action and must never
    // be swallowed by a claim. Only callers that await the chain FIRST defer to
    // it; a direct trigger always calls.
    const claim = claimAnalysisChain('ev-retry');
    mockInvoke.mockResolvedValue({ error: null });
    await triggerVomitAnalysis('ev-retry');
    expect(mockInvoke).toHaveBeenCalledTimes(1);
    claim!.settle(true);
  });
});

// ── Home hears about every chain, including one it never sampled (F1 on #912) ──
// Home samples the working fact when it reads and rereads on the settle of a chain it
// sampled. A chain claimed after that sample was invisible to it, so every claim is
// announced, and `lib/analysis.ts` turns the announcement into the tick Home rereads on.
describe('a claimed chain is announced, and Home hears it (F1 on #912)', () => {
  const tick = () => useSyncStore.getState().hydrationTick;

  it('every new claim moves hydrationTick once; a second claim of the same chain and its settle do not', () => {
    const before = tick();
    const claim = claimAnalysisChain('ev-f1-claim');
    expect(claim).not.toBeNull();
    expect(tick()).toBe(before + 1);
    expect(claimAnalysisChain('ev-f1-claim')).toBeNull();
    claim?.settle(true);
    expect(tick()).toBe(before + 1);
  });

  it('a trigger that claims its own chain announces it', async () => {
    mockInvoke.mockReset().mockResolvedValue({ error: null });
    const before = tick();
    await triggerVomitAnalysis('ev-f1-trigger');
    expect(tick()).toBe(before + 1);
  });

  it('a trigger holding no claim, landing after the owner settled, tells Home itself (second pass on #912)', async () => {
    // The owner replaced the photo (its chain) and the owner tapped Re-run while it ran:
    // the re-run's trigger found the claim taken. The owner's read landed and settled
    // first; the re-run lands after, with nobody left to settle, so it must tick.
    const owner = claimAnalysisChain('ev-f1-rerun');
    let release!: (v: { error: null }) => void;
    mockInvoke.mockReset().mockReturnValue(new Promise((r) => { release = r; }));
    mockRefreshReadCopy.mockReset().mockResolvedValue(true);
    const rerun = triggerVomitAnalysis('ev-f1-rerun');
    owner?.settle(true);
    const before = tick();
    release({ error: null });
    await rerun;
    expect(tick()).toBe(before + 1);
    mockRefreshReadCopy.mockReset().mockResolvedValue(false);
  });

  it('no landing tick where a settle will release Home: inside an outstanding chain, or from a trigger that owns its claim', async () => {
    mockInvoke.mockReset().mockResolvedValue({ error: null });
    mockRefreshReadCopy.mockReset().mockResolvedValue(true);
    // The log path's nested call: its owner settles after the trigger returns.
    const owner = claimAnalysisChain('ev-f1-nested');
    let before = tick();
    await triggerVomitAnalysis('ev-f1-nested');
    expect(tick()).toBe(before);
    owner?.settle(true);
    // A trigger that claimed its own chain: its claim's announcement, and nothing more.
    before = tick();
    await triggerStoolAnalysis('ev-f1-owned');
    expect(tick()).toBe(before + 1);
    // A landing that changed nothing, after the owner settled: nothing to tell.
    const settled = claimAnalysisChain('ev-f1-unchanged');
    let release!: (v: { error: null }) => void;
    mockInvoke.mockReset().mockReturnValue(new Promise((r) => { release = r; }));
    mockRefreshReadCopy.mockReset().mockResolvedValue(false);
    const rerun = triggerVomitAnalysis('ev-f1-unchanged');
    settled?.settle(true);
    before = tick();
    release({ error: null });
    await rerun;
    expect(tick()).toBe(before);
  });

  it('a listener runs with the chain already outstanding, and unsubscribes', () => {
    const seen: boolean[] = [];
    const off = onAnalysisChainClaimed((id) => seen.push(analysisChainOutstanding(id)));
    claimAnalysisChain('ev-f1-listener-a')?.settle(false);
    off();
    claimAnalysisChain('ev-f1-listener-b')?.settle(false);
    expect(seen).toEqual([true]);
  });

  it('a listener that throws cannot fail the claim that keeps a photo to one read', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const off = onAnalysisChainClaimed(() => {
      throw new Error('listener broke');
    });
    try {
      const claim = claimAnalysisChain('ev-f1-throws');
      expect(claim).not.toBeNull();
      expect(analysisChainOutstanding('ev-f1-throws')).toBe(true);
      expect(claimAnalysisChain('ev-f1-throws')).toBeNull();
      expect(warn).toHaveBeenCalledWith('[analysis-chain] a claim listener failed:', expect.any(Error));
      claim?.settle(false);
    } finally {
      off();
      warn.mockRestore();
    }
  });
});

// ── A landed read reaches the phone's copy before the chain settles (HV-5) ─────
// Home rereads the verdict when the chain settles, from the copy, and never through a
// watch. So the ORDER is the contract: a waiter released by the settle must find the
// copy already saved. Each case takes its waiter before the chain can settle (a freed
// key answers false whatever happened, the reason the claim tests above do the same).
describe('the chain saves its read to the phone’s copy before it settles (HV-5 / CUL-1162)', () => {
  beforeEach(() => {
    mockInvoke.mockReset();
    mockRefreshReadCopy.mockReset().mockResolvedValue(false);
  });

  it.each([
    ['vomit', triggerVomitAnalysis],
    ['stool', triggerStoolAnalysis],
  ])('%s: the waiter released by the settle finds the copy already saved', async (_kind, trigger) => {
    // The save FINISHES on a later macrotask, so "called before the settle" is not
    // enough to pass: only a save the trigger awaited to completion is (a first draft
    // checked the call alone, and a settle-then-save mutant passed it).
    let saved = false;
    mockRefreshReadCopy.mockImplementation(
      () => new Promise<boolean>((r) => setTimeout(() => { saved = true; r(true); }, 0)),
    );
    let release!: (v: { error: null }) => void;
    mockInvoke.mockReturnValue(new Promise((r) => { release = r; }));
    const id = `ev-copy-${_kind}`;
    const triggering = trigger(id);
    let savedWhenReleased: boolean | null = null;
    const waiter = awaitAnalysisChain(id).then((invoked) => {
      savedWhenReleased = saved;
      return invoked;
    });
    release({ error: null });
    await triggering;
    await expect(waiter).resolves.toBe(true);
    expect(savedWhenReleased).toBe(true);
    expect(mockRefreshReadCopy).toHaveBeenCalledWith(id);
  });

  it('a refused invoke still pulls: the server may have written the failure row the copy must hear', async () => {
    let release!: (v: { error: { message: string } }) => void;
    mockInvoke.mockReturnValue(new Promise((r) => { release = r; }));
    const triggering = triggerVomitAnalysis('ev-copy-refused');
    const waiter = awaitAnalysisChain('ev-copy-refused');
    release({ error: { message: 'capped' } });
    await expect(triggering).resolves.toEqual({ error: 'capped' });
    await expect(waiter).resolves.toBe(false);
    expect(mockRefreshReadCopy).toHaveBeenCalledWith('ev-copy-refused');
  });

  it('a save that throws never breaks the trigger’s contract: it resolves { error } and settles', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      mockRefreshReadCopy.mockRejectedValueOnce(new Error('contract broken'));
      let release!: (v: { error: null }) => void;
      mockInvoke.mockReturnValue(new Promise((r) => { release = r; }));
      const triggering = triggerStoolAnalysis('ev-copy-throws');
      const waiter = awaitAnalysisChain('ev-copy-throws');
      release({ error: null });
      await expect(triggering).resolves.toEqual({ error: null });
      await expect(waiter).resolves.toBe(true);
      expect(warn).toHaveBeenCalledWith('[analysis] landed read not copied:', expect.any(Error));
    } finally {
      warn.mockRestore();
    }
  });
});

// ── watchAnalysisRow: realtime watch over event_ai_analysis (CUL-171) ──────────
// The per-incident sections wait for the analyze-* Edge Function to write the
// row. This replaces a 3s×12 poll with a filtered realtime subscription plus a
// bounded fallback. These pin the plumbing the components mock out.
describe('watchAnalysisRow — realtime watch (CUL-171)', () => {
  type Chan = {
    name: string;
    pgHandler: ((p: unknown) => void) | null;
    subCb: ((status: string) => void) | null;
    on: jest.Mock;
    subscribe: jest.Mock;
  };
  const chans = () =>
    (supabase as unknown as { __channels: Chan[] }).__channels;
  const flush = () => new Promise((r) => setTimeout(r, 0));

  beforeEach(() => {
    chans().length = 0;
    (supabase.channel as jest.Mock).mockClear();
    (supabase.removeChannel as jest.Mock).mockClear();
  });

  it('subscribes filtered to this event row and reconciles once SUBSCRIBED', async () => {
    const check = jest.fn().mockResolvedValue(false);
    const teardown = watchAnalysisRow('ev-1', check, jest.fn());
    const ch = chans().at(-1)!;

    expect(supabase.channel).toHaveBeenCalledWith('event_ai_analysis:ev-1');
    expect(ch.on).toHaveBeenCalledWith(
      'postgres_changes',
      expect.objectContaining({ table: 'event_ai_analysis', filter: 'event_id=eq.ev-1' }),
      expect.any(Function),
    );
    // Nothing is read until the socket is confirmed live — realtime only carries
    // changes after SUBSCRIBED, so the reconcile is what closes the race.
    expect(check).not.toHaveBeenCalled();

    ch.subCb!('SUBSCRIBED');
    await flush();
    expect(check).toHaveBeenCalledTimes(1);
    teardown();
  });

  it('resolves and removes the channel when a change moves the row off pending', async () => {
    const check = jest.fn().mockResolvedValue(true); // resolved on re-read
    const onGiveUp = jest.fn();
    watchAnalysisRow('ev-2', check, onGiveUp);
    const ch = chans().at(-1)!;

    ch.pgHandler!({ new: { status: 'completed' } });
    await flush();

    expect(check).toHaveBeenCalledTimes(1);
    expect(supabase.removeChannel).toHaveBeenCalledWith(ch);
    expect(onGiveUp).not.toHaveBeenCalled();
  });

  it('saves the event’s verdict to the phone’s copy BEFORE each check (HV-5)', async () => {
    // Home's check reads the copy, so it can only see a landing the tick already saved.
    // Finished, not merely started: the save completes on a later macrotask, and the
    // check must not run until it has.
    let saved = false;
    mockRefreshReadCopy.mockReset().mockImplementation(
      () => new Promise<boolean>((r) => setTimeout(() => { saved = true; r(true); }, 0)),
    );
    let savedAtCheck: boolean | null = null;
    const check = jest.fn(async () => { savedAtCheck = saved; return true; });
    watchAnalysisRow('ev-copy-watch', check, jest.fn());
    const ch = chans().at(-1)!;
    ch.subCb!('SUBSCRIBED');
    await flush();
    await flush();
    expect(mockRefreshReadCopy).toHaveBeenCalledWith('ev-copy-watch');
    expect(check).toHaveBeenCalledTimes(1);
    expect(savedAtCheck).toBe(true);
    mockRefreshReadCopy.mockReset().mockResolvedValue(false);
  });

  it('a watch torn down while its tick is saving runs no check (HV-5)', async () => {
    let finishSave!: (changed: boolean) => void;
    mockRefreshReadCopy.mockReset().mockReturnValue(new Promise<boolean>((r) => { finishSave = r; }));
    const check = jest.fn().mockResolvedValue(false);
    const teardown = watchAnalysisRow('ev-copy-teardown', check, jest.fn());
    chans().at(-1)!.subCb!('SUBSCRIBED');
    teardown();
    finishSave(false);
    await flush();
    expect(check).not.toHaveBeenCalled();
    mockRefreshReadCopy.mockReset().mockResolvedValue(false);
  });

  it('tells Home when its save CHANGED the copy, and only then, even when torn down mid-save (F1 on #912)', async () => {
    const tick = () => useSyncStore.getState().hydrationTick;
    // A save that changed nothing: no tick.
    mockRefreshReadCopy.mockReset().mockResolvedValue(false);
    const quiet = watchAnalysisRow('ev-f1-quiet', jest.fn().mockResolvedValue(true), jest.fn());
    let before = tick();
    chans().at(-1)!.subCb!('SUBSCRIBED');
    await flush();
    expect(tick()).toBe(before);
    quiet();
    // A save that changed the copy: one tick, even though the watch was torn down while
    // it was saving (the copy moved either way, and Home reads the copy).
    let finishSave!: (changed: boolean) => void;
    mockRefreshReadCopy.mockReset().mockReturnValue(new Promise<boolean>((r) => { finishSave = r; }));
    const moved = watchAnalysisRow('ev-f1-moved', jest.fn().mockResolvedValue(true), jest.fn());
    before = tick();
    chans().at(-1)!.subCb!('SUBSCRIBED');
    moved();
    finishSave(true);
    await flush();
    expect(tick()).toBe(before + 1);
    mockRefreshReadCopy.mockReset().mockResolvedValue(false);
  });

  it('teardown removes the channel and is safe to call twice', () => {
    const teardown = watchAnalysisRow('ev-3', jest.fn().mockResolvedValue(false), jest.fn());
    const ch = chans().at(-1)!;
    teardown();
    teardown(); // idempotent — no throw, no double remove
    expect(supabase.removeChannel).toHaveBeenCalledTimes(1);
    expect(supabase.removeChannel).toHaveBeenCalledWith(ch);
  });

  it('cancelAllAnalysisWatches stops every LIVE watch once, and a finished one never again (CUL-1127)', async () => {
    // Start from an empty set, whatever an earlier test left running.
    cancelAllAnalysisWatches();
    const giveUpA = jest.fn();
    const checkA = jest.fn().mockResolvedValue(false);
    watchAnalysisRow('ev-a', checkA, giveUpA);
    const chA = chans().at(-1)!;
    watchAnalysisRow('ev-b', jest.fn().mockResolvedValue(false), jest.fn());
    const chB = chans().at(-1)!;
    const tornDown = watchAnalysisRow('ev-c', jest.fn().mockResolvedValue(false), jest.fn());
    tornDown(); // its owner unmounted first: it leaves the set with its own teardown
    (supabase.removeChannel as jest.Mock).mockClear();

    cancelAllAnalysisWatches();
    expect((supabase.removeChannel as jest.Mock).mock.calls).toEqual([[chA], [chB]]);

    // Cancelled means done: a late realtime delivery runs no check and gives up on nothing.
    chA.pgHandler?.({});
    await flush();
    expect(checkA).not.toHaveBeenCalled();
    expect(giveUpA).not.toHaveBeenCalled();

    // The set is empty now: a second sign-out removes nothing twice.
    cancelAllAnalysisWatches();
    expect(supabase.removeChannel).toHaveBeenCalledTimes(2);
  });

  it('a failing check() is logged, not fatal — keeps watching, no give-up', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const check = jest.fn().mockRejectedValue(new Error('transient read failure'));
      const onGiveUp = jest.fn();
      const teardown = watchAnalysisRow('ev-5', check, onGiveUp);
      const ch = chans().at(-1)!;

      ch.subCb!('SUBSCRIBED'); // reconcile tick → check rejects
      await flush();

      expect(check).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith('[analysis-watch] check failed:', expect.any(Error));
      // A transient failure is neither a resolution nor a give-up — still watching.
      expect(onGiveUp).not.toHaveBeenCalled();
      expect(supabase.removeChannel).not.toHaveBeenCalled();
      teardown();
    } finally {
      warn.mockRestore();
    }
  });

  it('gives up exactly once after the fallback schedule if realtime never delivers', async () => {
    jest.useFakeTimers();
    try {
      const check = jest.fn().mockResolvedValue(false); // never resolves
      const onGiveUp = jest.fn();
      watchAnalysisRow('ev-4', check, onGiveUp);
      const ch = chans().at(-1)!;

      await jest.advanceTimersByTimeAsync(ANALYSIS_WATCH_FALLBACK_DELAYS_MS.at(-1)!);

      // one re-read per fallback delay, then a single give-up + teardown — the
      // same "give up → manual retry" floor the old 36s poll had.
      expect(check).toHaveBeenCalledTimes(ANALYSIS_WATCH_FALLBACK_DELAYS_MS.length);
      expect(onGiveUp).toHaveBeenCalledTimes(1);
      expect(supabase.removeChannel).toHaveBeenCalledWith(ch);
    } finally {
      jest.useRealTimers();
    }
  });
});

// ── A landed read the save could not copy is watched until it is (CUL-1198 item 2) ──
// Before, the chain settled, Home reread a copy that did not hold the read, and the read
// arrived only on the next sync cycle: hours, with the app open. Now a FAILED save after
// an invoke that ran starts a watch whose ticks save again and tell Home when the copy moved.
describe('a landed read that failed to copy is watched until it lands (CUL-1198 item 2)', () => {
  const outcome = refreshReadCopyOutcome as jest.Mock;
  const chans = () => (supabase as unknown as { __channels: { name: string }[] }).__channels;
  const watchesFor = (id: string) => chans().filter((c) => c.name === `event_ai_analysis:${id}`).length;
  const hydration = () => useSyncStore.getState().hydrationTick;
  // Each call answers the next queued outcome; once the queue is empty, `unchanged`.
  const answers = (...queue: string[]) => outcome.mockImplementation(async () => queue.shift() ?? 'unchanged');

  beforeEach(() => {
    jest.useFakeTimers();
    chans().length = 0;
    mockInvoke.mockReset().mockResolvedValue({ error: null });
  });
  afterEach(() => {
    cancelAllAnalysisWatches();
    jest.useRealTimers();
    outcome.mockReset().mockImplementation(async (id: string) => ((await mockRefreshReadCopy(id)) ? 'changed' : 'unchanged'));
  });

  it('an invoked read whose save FAILED is watched; the first save that lands tells Home and ends the watch', async () => {
    // The chain's save fails; the first fallback tick's save lands.
    answers('failed', 'changed');
    await triggerVomitAnalysis('ev-copy-lost');
    expect(watchesFor('ev-copy-lost')).toBe(1);
    const before = hydration();
    await jest.advanceTimersByTimeAsync(ANALYSIS_WATCH_FALLBACK_DELAYS_MS[0]);
    // Home heard the read land, within the first fallback, not at the next sync cycle.
    expect(hydration()).toBe(before + 1);
    const asked = outcome.mock.calls.length;
    await jest.advanceTimersByTimeAsync(ANALYSIS_WATCH_FALLBACK_DELAYS_MS.at(-1)!);
    // Answered: no further tick asks again.
    expect(outcome.mock.calls.length).toBe(asked);
  });

  it('keeps asking while the save keeps failing, then gives up silently to the next sync cycle', async () => {
    outcome.mockImplementation(async () => 'failed');
    await triggerStoolAnalysis('ev-copy-down');
    await jest.advanceTimersByTimeAsync(ANALYSIS_WATCH_FALLBACK_DELAYS_MS.at(-1)!);
    // The chain's save, then a save and a check per fallback tick.
    expect(outcome.mock.calls.length).toBe(1 + 2 * ANALYSIS_WATCH_FALLBACK_DELAYS_MS.length);
    // Given up: a later landing of the same read may watch again.
    await triggerStoolAnalysis('ev-copy-down');
    expect(watchesFor('ev-copy-down')).toBe(2);
  });

  it.each([
    ['a save that answered with nothing new', 'unchanged', true],
    ['a save that changed the copy', 'changed', true],
    ['no session (or a sign-out mid-save)', 'skipped', true],
    ['a refused invoke: no read was written to wait for', 'failed', false],
  ])('no watch after %s', async (_label, answer, invokeOk) => {
    answers(answer);
    mockInvoke.mockReset().mockResolvedValue({ error: invokeOk ? null : { message: 'capped' } });
    await triggerVomitAnalysis(`ev-copy-${answer}-${String(invokeOk)}`);
    expect(watchesFor(`ev-copy-${answer}-${String(invokeOk)}`)).toBe(0);
  });

  it('an invoke that THREW in transit may still have been written: a failed save is watched', async () => {
    answers('failed');
    mockInvoke.mockReset().mockRejectedValue(new Error('network request failed'));
    await expect(triggerVomitAnalysis('ev-copy-threw')).resolves.toEqual({ error: 'network request failed' });
    expect(watchesFor('ev-copy-threw')).toBe(1);
  });

  it('two landings of one read start one watch, and a sign-out clears it', async () => {
    outcome.mockImplementation(async () => 'failed');
    await triggerVomitAnalysis('ev-copy-twice');
    await triggerVomitAnalysis('ev-copy-twice');
    expect(watchesFor('ev-copy-twice')).toBe(1);
    cancelAllAnalysisWatches();
    const asked = outcome.mock.calls.length;
    await jest.advanceTimersByTimeAsync(ANALYSIS_WATCH_FALLBACK_DELAYS_MS.at(-1)!);
    expect(outcome.mock.calls.length).toBe(asked);
    // The cleared id is free for the next landing.
    await triggerVomitAnalysis('ev-copy-twice');
    expect(watchesFor('ev-copy-twice')).toBe(2);
  });
});

// CUL-2678: the copy now mirrors the read's sign columns, so an owner's edit to one refreshes
// it at once; a list chip never waits a sync cycle to say the floor over blood the owner added.
// CUL-3630: the phone keeps no copy of a photo's details, so Record's written summary is told only that they
// moved. It comes down before the write, and none is kept until the write lands.
describe('a photo’s details take the written summary down (CUL-3630)', () => {
  const slot = { petId: 'p' } as unknown as SummarySlot;
  const up = () => useRecordSummaryStore.getState().slot !== null;
  const put = () => useRecordSummaryStore.getState().put(slot);
  beforeEach(() => {
    usePhotoMarkStore.getState().reset();
    put();
  });
  afterEach(() => usePhotoMarkStore.getState().reset());

  const V = (e: object) => () => saveVomitFieldEdits('ev-1', e as VomitEditableFields, {}, null);
  const S = (e: object) => () => saveStoolFieldEdits('ev-1', e as StoolEditableFields, {}, null);
  const saves: [string, () => Promise<unknown>][] = [
    ['vomit blood', V({ blood_present: 'fresh_red' })],
    ['vomit color', V({ colour: 'pink_red' })],
    ['vomit foreign material', V({ foreign_material_present: 'yes' })],
    ['vomit foreign material words', V({ foreign_material_note: 'red thread' })],
    ['vomit words', V({ description: 'streaks of blood' })],
    ['stool blood', S({ stool_blood_present: 'yes' })],
    ['stool blood type', S({ stool_blood_type: 'dark_tarry' })],
    ['stool color', S({ stool_colour: 'black_tarry' })],
    ['stool foreign material', S({ foreign_material_present: 'yes' })],
    ['stool words', S({ description: 'streaks of blood' })],
  ];
  it.each(saves)('%s: it goes as Save is pressed, and one may be kept once the save has landed', async (_name, save) => {
    editChain(null);
    expect(up()).toBe(true);
    const done = save();
    expect(up()).toBe(false);
    put();
    expect(up()).toBe(false);
    await done;
    expect(up()).toBe(false);
    put();
    expect(up()).toBe(true);
  });

  it.each(saves)('%s: a save that failed leaves none up, until one of that entry lands', async (_name, save) => {
    editChain({ message: 'offline' });
    await save();
    put();
    expect(up()).toBe(false);
    // Another entry's says nothing of this one.
    editChain(null);
    await saveVomitFieldEdits('ev-2', {} as VomitEditableFields, {}, null);
    put();
    expect(up()).toBe(false);
    await save();
    put();
    expect(up()).toBe(true);
  });

  it('two saves of one photo that overlap: the one that lands answers for none pressed after it', async () => {
    const { marked, saved } = usePhotoMarkStore.getState();
    const first = marked('ev-1');
    const second = marked('ev-1');
    saved(first);
    put();
    expect(up()).toBe(false);
    saved(second);
    put();
    expect(up()).toBe(true);
    // The later one landing answers for the one before it, which may have failed.
    const slow = marked('ev-1');
    saved(marked('ev-1'));
    put();
    expect(up()).toBe(true);
    saved(slow);
    expect(usePhotoMarkStore.getState().unsaved.size).toBe(0);
  });

  it.each([['vomit', triggerVomitAnalysis], ['stool', triggerStoolAnalysis]])('AI’s own read of a %s photo takes it down as it lands, and holds nothing back', async (_kind, trigger) => {
    (refreshReadCopyOutcome as jest.Mock).mockResolvedValueOnce('changed');
    await trigger('ev-3');
    expect(up()).toBe(false);
    put();
    expect(up()).toBe(true);
  });
});

describe('an owner edit refreshes the read copy (CUL-2678)', () => {
  const update = (error: { message: string } | null) => editChain(error);
  beforeEach(() => (refreshReadCopyOutcome as jest.Mock).mockClear());

  it.each([
    ['vomit', () => saveVomitFieldEdits('ev-1', { blood_present: 'fresh_red' } as VomitEditableFields, {}, null)],
    ['stool', () => saveStoolFieldEdits('ev-1', { stool_blood_present: 'yes' } as StoolEditableFields, {}, null)],
  ])('a saved %s edit re-pulls that event, and a refused one does not', async (_kind, save) => {
    update(null);
    expect(await save()).toEqual({ outcome: 'written', error: null });
    expect(refreshReadCopyOutcome).toHaveBeenCalledWith('ev-1');
    (refreshReadCopyOutcome as jest.Mock).mockClear();
    update({ message: 'denied' });
    expect(await save()).toEqual({ outcome: 'failed', error: 'denied' });
    expect(refreshReadCopyOutcome).not.toHaveBeenCalled();
  });
});

// ── CUL-1105: the Signal is rebuilt when a read lands or an edit saves ─────────────
// `generate-signal` builds the red-flag card from the server's analysis row, so the rebuild
// armed at log time saw a pending read. Every landing that moved the copy, and every saved
// edit, arms one more rebuild for the event's own pet, never the active one (C-9).
describe('a landed read rebuilds the Signal for its record’s pet (CUL-1105)', () => {
  const outcome = refreshReadCopyOutcome as jest.Mock;
  const flush = () => new Promise((r) => setTimeout(r, 0));
  // Each call answers the next queued outcome; once the queue is empty, `unchanged`.
  const answers = (...queue: string[]) => outcome.mockImplementation(async () => queue.shift() ?? 'unchanged');
  const update = (error: { message: string } | null) => editChain(error);

  beforeEach(() => {
    mockRegen.mockReset();
    mockEventPetId.mockReset().mockResolvedValue('pet-of-record');
    mockInvoke.mockReset().mockResolvedValue({ error: null });
  });
  afterEach(() => {
    cancelAllAnalysisWatches();
    jest.useRealTimers();
    outcome.mockReset().mockImplementation(async (id: string) => ((await mockRefreshReadCopy(id)) ? 'changed' : 'unchanged'));
  });

  it.each([
    ['vomit', triggerVomitAnalysis],
    ['stool', triggerStoolAnalysis],
  ])('%s: a read that landed and moved the copy rebuilds once, for the event’s pet', async (_kind, trigger) => {
    answers('changed');
    await trigger(`ev-land-${_kind}`);
    await flush();
    expect(mockEventPetId).toHaveBeenCalledWith(`ev-land-${_kind}`);
    expect(mockRegen).toHaveBeenCalledTimes(1);
    expect(mockRegen).toHaveBeenCalledWith('pet-of-record');
  });

  it('a landing that moved nothing rebuilds nothing (the log’s own rebuild already saw it)', async () => {
    answers('unchanged');
    await triggerVomitAnalysis('ev-land-same');
    await flush();
    expect(mockRegen).not.toHaveBeenCalled();
  });

  it('a read the WATCH saved (it landed after the chain returned) rebuilds too', async () => {
    jest.useFakeTimers();
    answers('changed');
    watchAnalysisRow('ev-land-late', async () => true, () => {});
    await jest.advanceTimersByTimeAsync(ANALYSIS_WATCH_FALLBACK_DELAYS_MS[0]);
    expect(mockRegen).toHaveBeenCalledTimes(1);
    expect(mockRegen).toHaveBeenCalledWith('pet-of-record');
  });

  it('a read whose first save failed rebuilds when the copy watch lands it', async () => {
    jest.useFakeTimers();
    answers('failed', 'changed');
    await triggerStoolAnalysis('ev-land-retry');
    expect(mockRegen).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(ANALYSIS_WATCH_FALLBACK_DELAYS_MS[0]);
    expect(mockRegen).toHaveBeenCalledTimes(1);
  });

  it('an event with no local row rebuilds nothing: an unknown pet is never guessed', async () => {
    mockEventPetId.mockResolvedValue(null);
    answers('changed');
    await triggerVomitAnalysis('ev-land-orphan');
    await flush();
    expect(mockRegen).not.toHaveBeenCalled();
  });

  it('a sign-out between the lookup and the arm drops the rebuild (CUL-642’s class)', async () => {
    let release!: (v: string) => void;
    mockEventPetId.mockReturnValue(new Promise<string>((r) => { release = r; }));
    answers('changed');
    await triggerVomitAnalysis('ev-land-signout');
    notifySignedOut();
    release('pet-of-previous-owner');
    await flush();
    expect(mockRegen).not.toHaveBeenCalled();
  });

  it.each([
    ['vomit', () => saveVomitFieldEdits('ev-edit', { blood_present: 'none' } as VomitEditableFields, {}, null)],
    ['stool', () => saveStoolFieldEdits('ev-edit', { stool_blood_present: 'no' } as StoolEditableFields, {}, null)],
  ])('a saved %s edit rebuilds (it can clear the card), a refused one does not', async (_kind, save) => {
    update(null);
    expect(await save()).toEqual({ outcome: 'written', error: null });
    await flush();
    expect(mockEventPetId).toHaveBeenCalledWith('ev-edit');
    expect(mockRegen).toHaveBeenCalledTimes(1);
    expect(mockRegen).toHaveBeenCalledWith('pet-of-record');
    mockRegen.mockReset();
    update({ message: 'denied' });
    expect(await save()).toEqual({ outcome: 'failed', error: 'denied' });
    await flush();
    expect(mockRegen).not.toHaveBeenCalled();
  });
});

// ── CUL-1356: an edit on a stale screen never writes the old read over a newer one ──────
// A fake PostgREST over ONE stored row that really applies the filters the write sends,
// so the test is about what lands in the record, not which methods were called.
describe('an owner edit writes only over the read the owner saw (CUL-1356)', () => {
  type Row = Record<string, unknown>;
  let stored: Row;
  let writes: Row[];

  function serve(): void {
    (supabase.from as jest.Mock).mockImplementation(() => {
      let patch: Row = {};
      const conds: ((r: Row) => boolean)[] = [];
      const chain: Record<string, unknown> = {
        update: (p: Row) => { patch = p; return chain; },
        eq: (c: string, v: string) => { conds.push((r) => r[c] === v); return chain; },
        is: (c: string) => { conds.push((r) => r[c] === null || r[c] === undefined); return chain; },
        filter: (c: string, op: string, v: string) => {
          expect(op).toBe('eq');
          conds.push((r) => Array.isArray(r[c]) && pgTextArray(r[c] as string[]) === v);
          return chain;
        },
        select: () => {
          if (!conds.every((f) => f(stored))) return Promise.resolve({ data: [], error: null });
          stored = { ...stored, ...patch };
          writes.push(patch);
          return Promise.resolve({ data: [{ event_id: stored.event_id }], error: null });
        },
      };
      return chain;
    });
  }

  // W0: what the screen shows. R1: what landed underneath after the photo was replaced.
  const W0: Row = {
    event_id: 'ev-stale', recommendation: 'monitor', read_text: 'Nothing obviously concerning on its own.',
    tier: null, description: 'Yellow foam.', colour: 'yellow', consistency: 'foamy', contents: ['foam'],
    blood_present: 'none_visible', foreign_material_present: 'no', foreign_material_note: null,
    contextual_flags: null, visual_flags: null, edited_at: null,
  };
  const R1: Row = {
    ...W0, recommendation: 'worth_a_call', read_text: 'Fresh red blood is worth a call to your vet.',
    description: 'Foam streaked with fresh red blood.', blood_present: 'fresh_red', visual_flags: ['fresh_blood'],
  };
  const S0: Row = {
    event_id: 'ev-stale', recommendation: 'monitor', read_text: 'Nothing obviously concerning on its own.',
    tier: null, description: 'Formed brown stool.', stool_consistency: 'formed', stool_colour: 'brown',
    stool_content: null, stool_blood_present: 'no', stool_blood_type: null, stool_mucus_present: 'no',
    foreign_material_present: 'no', foreign_material_note: null, contextual_flags: null, visual_flags: null, edited_at: null,
  };
  const S1: Row = {
    ...S0, recommendation: 'worth_a_call', read_text: 'Fresh red blood is worth a call to your vet.',
    stool_blood_present: 'yes', stool_blood_type: 'fresh_red', visual_flags: ['fresh_blood'],
  };
  const vomitEdits = (r: Row): VomitEditableFields => ({
    colour: r.colour as string, consistency: r.consistency as string, contents: r.contents as string[],
    blood_present: r.blood_present as string, foreign_material_present: r.foreign_material_present as string,
    foreign_material_note: r.foreign_material_note as string | null, description: r.description as string,
  });
  const stoolEdits = (r: Row): StoolEditableFields => ({
    stool_consistency: r.stool_consistency as string, stool_colour: r.stool_colour as string,
    stool_content: r.stool_content as string[] | null, stool_blood_present: r.stool_blood_present as string,
    stool_blood_type: r.stool_blood_type as string | null, stool_mucus_present: r.stool_mucus_present as string,
    foreign_material_present: r.foreign_material_present as string,
    foreign_material_note: r.foreign_material_note as string | null, description: r.description as string,
  });

  beforeEach(() => {
    writes = [];
    (refreshReadCopyOutcome as jest.Mock).mockClear();
    mockRegen.mockReset();
    serve();
  });
  afterEach(() => (supabase.from as jest.Mock).mockReset());

  it('vomit: a Colour edit made on W0 matches nothing once R1 landed, and fresh red survives unedited', async () => {
    stored = { ...R1 };
    const result = await saveVomitFieldEdits('ev-stale', { ...vomitEdits(W0), colour: 'clear' }, shownRead(W0, VOMIT_DISMISSAL_COLUMNS), null);
    expect(result).toEqual({ outcome: 'read_changed', error: null });
    expect(writes).toEqual([]);
    expect(stored.blood_present).toBe('fresh_red');
    expect(stored.edited_at).toBeNull();
    expect(stored.recommendation).toBe('worth_a_call');
    // Nothing changed, so nothing is refreshed or rebuilt over the record.
    expect(refreshReadCopyOutcome).not.toHaveBeenCalled();
    await new Promise((r) => setTimeout(r, 0));
    expect(mockRegen).not.toHaveBeenCalled();
  });

  it('stool: the same sequence leaves the new fresh-red finding and its type alone', async () => {
    stored = { ...S1 };
    const result = await saveStoolFieldEdits('ev-stale', { ...stoolEdits(S0), stool_colour: 'yellow' }, shownRead(S0, STOOL_DISMISSAL_COLUMNS), null);
    expect(result).toEqual({ outcome: 'read_changed', error: null });
    expect(writes).toEqual([]);
    expect(stored.stool_blood_present).toBe('yes');
    expect(stored.stool_blood_type).toBe('fresh_red');
    expect(stored.edited_at).toBeNull();
  });

  it('the same edit over the read still on screen writes, and stamps it as the owner’s', async () => {
    stored = { ...W0 };
    const result = await saveVomitFieldEdits('ev-stale', { ...vomitEdits(W0), colour: 'clear' }, shownRead(W0, VOMIT_DISMISSAL_COLUMNS), null);
    expect(result).toEqual({ outcome: 'written', error: null });
    expect(stored.colour).toBe('clear');
    expect(typeof stored.edited_at).toBe('string');
    expect(refreshReadCopyOutcome).toHaveBeenCalledWith('ev-stale');
    stored = { ...S0 };
    expect((await saveStoolFieldEdits('ev-stale', { ...stoolEdits(S0), stool_colour: 'yellow' }, shownRead(S0, STOOL_DISMISSAL_COLUMNS), null)).outcome).toBe('written');
    expect(stored.stool_colour).toBe('yellow');
  });

  it.each([
    ['blood only', { blood_present: 'fresh_red' }],
    ['the words only', { read_text: 'Worth a call: there is blood in it.' }],
    ['the contents only', { contents: ['foam', 'blood'] }],
    ['an edit from another device', { colour: 'green', edited_at: '2026-11-14T10:00:00.000Z' }],
  ])('a read that moved %s under the screen refuses the edit', async (_label, moved) => {
    stored = { ...W0, ...moved };
    const result = await saveVomitFieldEdits('ev-stale', { ...vomitEdits(W0), consistency: 'liquid' }, shownRead(W0, VOMIT_DISMISSAL_COLUMNS), null);
    expect(result.outcome).toBe('read_changed');
    expect(writes).toEqual([]);
  });

  // The compare holds every pre-edit value only because the shown columns contain every
  // editable one. A field added to the editor and not to the compare would be written
  // blind again, so the subset is pinned in both kinds.
  it('every editable column is compared before the edit writes it', () => {
    expect(EDITABLE_VOMIT_FIELDS.filter((f) => !(VOMIT_DISMISSAL_COLUMNS as readonly string[]).includes(f))).toEqual([]);
    expect(EDITABLE_STOOL_FIELDS.filter((f) => !(STOOL_DISMISSAL_COLUMNS as readonly string[]).includes(f))).toEqual([]);
  });
});


// ── CUL-1104: "Unclear" never clears a photo's red flag ───────────────────────
// Every reader (Home's red-flag card, the vet report's safety line, Ask) counts a flag
// PRESENT only off the current column, so the write is where an owner's "I can't tell"
// must not become a "no". Each fixture below wrote the non-answer before the fix.
describe('CUL-1104 — an owner non-answer never lowers a red flag', () => {
  const NOW = '2026-12-15T10:00:00.000Z';
  // The photo read, as the editor's row carries it (ai_raw_payload).
  const vomitPhoto = (over: Record<string, unknown>) =>
    extractEditableFromPayload({ colour: 'pink_red', blood_present: 'none_visible', foreign_material_present: 'no', ...over });
  const stoolPhoto = (over: Record<string, unknown>) =>
    extractStoolEditableFromPayload({ consistency: 'type_5_soft_blobs', blood_present: 'no', foreign_material_present: 'no', ...over });
  // The floor the save builds when the row still holds the photo's values.
  const vf = (photo: VomitEditableFields | null) => vomitRedFlagFloor(photo, photo);
  const sf = (photo: StoolEditableFields | null) => stoolRedFlagFloor(photo, photo);

  it.each([
    ['fresh_red', 'unsure'],
    ['fresh_red', null],
    ['coffee_ground', 'unsure'],
    ['coffee_ground', null],
  ])('vomit blood: photo %s, owner %s → the write keeps the photo value', (photoValue, ownerValue) => {
    const photo = vomitPhoto({ blood_present: photoValue });
    const w = buildVomitEditWrite({ ...photo!, blood_present: ownerValue }, NOW, vf(photo));
    expect(w.blood_present).toBe(photoValue);
    expect(w.edited_at).toBe(NOW);
  });

  it('vomit foreign material: photo yes, owner Unclear → yes, the photo note kept unless the owner wrote one', () => {
    const photo = vomitPhoto({ foreign_material_present: 'yes', foreign_material_note: 'a strand of thread' });
    const kept = buildVomitEditWrite({ ...photo!, foreign_material_present: 'unsure', foreign_material_note: null }, NOW, vf(photo));
    expect(kept.foreign_material_present).toBe('yes');
    expect(kept.foreign_material_note).toBe('a strand of thread');
    const ownWords = buildVomitEditWrite({ ...photo!, foreign_material_present: null, foreign_material_note: ' hair tie ' }, NOW, vf(photo));
    expect(ownWords.foreign_material_present).toBe('yes');
    expect(ownWords.foreign_material_note).toBe('hair tie');
  });

  it('stool blood: photo yes + type, owner Unclear or cleared → yes with the photo type', () => {
    const photo = stoolPhoto({ blood_present: 'yes', blood_type: 'dark_tarry' });
    for (const owner of ['unsure', null]) {
      const w = buildStoolEditWrite({ ...photo!, stool_blood_present: owner, stool_blood_type: null }, NOW, sf(photo));
      expect(w.stool_blood_present).toBe('yes');
      expect(w.stool_blood_type).toBe('dark_tarry');
    }
  });

  it('stool foreign material: photo yes, owner Unclear → yes', () => {
    const photo = stoolPhoto({ foreign_material_present: 'yes' });
    const w = buildStoolEditWrite({ ...photo!, foreign_material_present: 'unsure' }, NOW, sf(photo));
    expect(w.foreign_material_present).toBe('yes');
  });

  it('a definite negative still changes the value (disputing a flag is CUL-1101, not this rule)', () => {
    const vp = vomitPhoto({ blood_present: 'fresh_red', foreign_material_present: 'yes' });
    const v = buildVomitEditWrite({ ...vp!, blood_present: 'none_visible', foreign_material_present: 'no' }, NOW, vf(vp));
    expect(v.blood_present).toBe('none_visible');
    expect(v.foreign_material_present).toBe('no');
    const sp = stoolPhoto({ blood_present: 'yes', blood_type: 'fresh_red' });
    const s = buildStoolEditWrite({ ...sp!, stool_blood_present: 'no' }, NOW, sf(sp));
    expect(s.stool_blood_present).toBe('no');
    expect(s.stool_blood_type).toBeNull();
  });

  it('an owner who raises a flag the photo missed is never touched', () => {
    const photo = vomitPhoto({ blood_present: 'unsure' });
    expect(buildVomitEditWrite({ ...photo!, blood_present: 'coffee_ground' }, NOW, vf(photo)).blood_present).toBe('coffee_ground');
  });

  // Adversarial pass 1: a positive can sit on the column with no positive in the payload.
  it('the CUL-2808 presence write: column fresh_red over a none_visible payload, owner Unclear → fresh_red, said as the record', () => {
    const photo = vomitPhoto({ blood_present: 'none_visible' });
    const opened = { ...photo!, blood_present: 'fresh_red' };
    const floor = vomitRedFlagFloor(photo, opened);
    expect(floor?.source.blood).toBe('record');
    expect(buildVomitEditWrite({ ...opened, blood_present: 'unsure' }, NOW, floor).blood_present).toBe('fresh_red');
    // No payload at all (a first read whose write-back failed): the column still holds.
    expect(buildVomitEditWrite({ ...opened, blood_present: null }, NOW, vomitRedFlagFloor(null, opened)).blood_present).toBe('fresh_red');
  });

  it('an owner-raised positive is not lowered by their later Unclear either', () => {
    const photo = vomitPhoto({ blood_present: 'unsure' });
    const opened = { ...photo!, blood_present: 'coffee_ground' };
    expect(buildVomitEditWrite({ ...opened, blood_present: 'unsure' }, NOW, vomitRedFlagFloor(photo, opened)).blood_present)
      .toBe('coffee_ground');
  });

  it('stool presence write: column yes + type over a no payload → held with the column type', () => {
    const photo = stoolPhoto({ blood_present: 'no' });
    const opened = { ...photo!, stool_blood_present: 'yes', stool_blood_type: 'fresh_red' };
    const w = buildStoolEditWrite({ ...opened, stool_blood_present: 'unsure', stool_blood_type: null }, NOW, stoolRedFlagFloor(photo, opened));
    expect(w.stool_blood_present).toBe('yes');
    expect(w.stool_blood_type).toBe('fresh_red');
  });

  it('the row wins over the photo on which positive is held, and the source follows it', () => {
    const photo = vomitPhoto({ blood_present: 'fresh_red' });
    const opened = { ...photo!, blood_present: 'coffee_ground' };
    const floor = vomitRedFlagFloor(photo, opened);
    expect(floor?.values.blood_present).toBe('coffee_ground');
    expect(floor?.source.blood).toBe('record');
    // The bad state the repair targets: Unclear on the row over a photo positive.
    const bad = vomitRedFlagFloor(photo, { ...photo!, blood_present: 'unsure' });
    expect(bad?.values.blood_present).toBe('fresh_red');
    expect(bad?.source.blood).toBe('photo');
  });

  it('no positive anywhere leaves the edit exactly as written', () => {
    const edits = { ...blank(), blood_present: 'unsure', foreign_material_present: 'unsure' };
    expect(vomitRedFlagFloor(null, null)).toBeNull();
    expect(holdVomitRedFlags(edits, null)).toBe(edits);
    expect(holdVomitRedFlags(edits, vf(vomitPhoto({ blood_present: 'unsure' })))).toBe(edits);
    const se = { ...blankStool(), stool_blood_present: 'unsure' };
    expect(holdStoolRedFlags(se, null)).toBe(se);
    expect(heldVomitRedFlags(edits, null)).toEqual([]);
    expect(heldStoolRedFlags(se, sf(stoolPhoto({ blood_present: 'unsure' })))).toEqual([]);
  });

  it('the held value is the photo value, so the field never shows a false "edited" mark', () => {
    const photo = vomitPhoto({ blood_present: 'fresh_red' });
    const written = holdVomitRedFlags({ ...photo!, blood_present: 'unsure' }, vf(photo));
    expect(deriveEditedFields(written, photo)).toEqual([]);
  });

  it('names the held fields for the form line', () => {
    const photo = vomitPhoto({ blood_present: 'fresh_red', foreign_material_present: 'yes' });
    expect(heldVomitRedFlags({ ...photo!, blood_present: 'unsure', foreign_material_present: null }, vf(photo)))
      .toEqual(['blood', 'foreign_material']);
    expect(heldVomitRedFlags({ ...photo!, blood_present: 'none_visible' }, vf(photo))).toEqual([]);
  });

  it('the save floors off the photo AND the value it overwrites (`shown`), end to end', async () => {
    const lastUpdate = () =>
      ((supabase.from as jest.Mock).mock.results.at(-1)!.value as { update: jest.Mock }).update.mock.calls[0][0];
    editChain(null);
    const photo = vomitPhoto({ blood_present: 'fresh_red' });
    await saveVomitFieldEdits('ev-1104', { ...photo!, blood_present: 'unsure' }, {}, photo);
    expect(lastUpdate().blood_present).toBe('fresh_red');
    // Presence write: payload none_visible, the screen opened on fresh_red.
    editChain(null);
    const calm = vomitPhoto({ blood_present: 'none_visible' });
    await saveVomitFieldEdits('ev-1104', { ...calm!, blood_present: 'unsure' }, { blood_present: 'fresh_red' }, calm);
    expect(lastUpdate().blood_present).toBe('fresh_red');
    editChain(null);
    const stoolCalm = stoolPhoto({ blood_present: 'no' });
    await saveStoolFieldEdits(
      'ev-1104', { ...stoolCalm!, stool_blood_present: null },
      { stool_blood_present: 'yes', stool_blood_type: 'dark_tarry' }, stoolCalm,
    );
    expect(lastUpdate().stool_blood_present).toBe('yes');
    expect(lastUpdate().stool_blood_type).toBe('dark_tarry');
  });
});
