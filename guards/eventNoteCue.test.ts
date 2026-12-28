// Every note box says where the note goes (CUL-3334; ruled 2026-11-29).
//
// Two halves. The SCAN finds every text field in `app/` and `components/` that takes a note,
// and fails on one with no cue under it. The PIN holds the cue's words to what the vet report
// does with `events.notes`, so neither can change without the other.
//
// WHAT COUNTS AS A NOTE BOX: a `<TextInput>` or `<TextField>` whose `value`, `placeholder`,
// `label`, `accessibilityLabel` or `onChangeText` names a note. WHAT COUNTS AS A CUE: a call
// or constant in CUES within CUE_WINDOW characters after the field closes.
//
// WHAT IT DOES NOT CLAIM. It is syntactic: a note box whose props never say "note", or one
// built on another input component, is not found; the box count below catches the three this
// guard was written for going missing. That the right TYPE reaches the cue is the screens'
// own suites (`app/log.test.tsx`, `SimpleEventConfirm.test.tsx`,
// `editEvent.leafContract.test.tsx`).

import * as fs from 'fs';
import * as path from 'path';

import { EVENT_TYPES } from '../constants/eventTypes';
import {
  NOTE_AI_READS,
  NOTE_MAY_PRINT,
  NOTE_MAY_PRINT_BY_FOOD,
  NOTE_NOT_PRINTED,
  NOTE_PRINTED,
  NOTE_PRINTED_WITH_PHOTO,
  eventNoteCue,
} from '../constants/eventNoteCue';
import { blankComments } from './blankComments';
import { createFixtureRoot, removeFixtureRoot, writeFixture } from './fixtureRoot';

const ROOT = path.resolve(__dirname, '..');
const SCAN_DIRS = ['app', 'components'];
const CUES = /\beventNoteCue\(|\bLOOK_NOTE_CUE\b|\blookNoteCue\(/;
const CUE_WINDOW = 200;

/** The boxes that write `events.notes`. Each must be found AND carry `eventNoteCue`. */
const EVENT_NOTE_BOXES = ['app/edit-event.tsx', 'app/log.tsx', 'components/log/SimpleEventConfirm.tsx'];

/**
 * Note boxes that write some OTHER column, with how many each file holds. An entry here is an
 * exemption from this rule, not a ruling that the box needs no cue; the count means a new box
 * in a listed file still fails.
 */
const OTHER_NOTES: Record<string, { boxes: number; writes: string }> = {
  'app/settings/feedback.tsx': { boxes: 1, writes: 'an email to us, from the owner’s own mail app' },
  'app/vet-call/[id].tsx': { boxes: 1, writes: 'vet_calls (its own hint sits above the box)' },
  'components/event/LookRecordSection.tsx': { boxes: 1, writes: 'looks.notes (LOOK_NOTE_CUE, drawn at the section’s foot)' },
  'components/event/StoolFieldsEditor.tsx': { boxes: 1, writes: 'event_ai_analysis.foreign_material_note' },
  'components/event/VomitFieldsEditor.tsx': { boxes: 1, writes: 'event_ai_analysis.foreign_material_note' },
  'components/historyV2/SearchField.tsx': { boxes: 1, writes: 'nothing: it searches notes' },
  'components/profile/AddMedicationModal.tsx': { boxes: 1, writes: 'medications.schedule_notes' },
  'components/profile/TrialCompletionSheet.tsx': { boxes: 2, writes: 'diet_trials.outcome_notes' },
  'components/reportV2/SendSheet.tsx': { boxes: 1, writes: 'the email the owner is sending the vet' },
  'components/vetfiles/VetDocumentMetaSheets.tsx': { boxes: 1, writes: 'a vet document’s notes' },
  'components/vetvisits/AfterVisitBody.tsx': { boxes: 1, writes: 'vet_visits.notes' },
  'components/vetvisits/BookedFace.tsx': { boxes: 1, writes: 'the visit’s notes draft' },
  'components/vetvisits/TodayFace.tsx': { boxes: 1, writes: 'the visit’s notes draft' },
  'components/vetvisits/VisitSheet.tsx': { boxes: 1, writes: 'vet_visits.notes' },
};

export interface NoteBox { line: number; hasCue: boolean; hasEventCue: boolean }

/** Index just past the JSX tag opening at `start`: the first `>` outside braces and quotes. */
function tagEnd(src: string, start: number): number {
  let depth = 0;
  let quote: string | null = null;
  for (let i = start; i < src.length; i += 1) {
    const c = src[i];
    if (quote) {
      if (c === quote && src[i - 1] !== '\\') quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') quote = c;
    else if (c === '{') depth += 1;
    else if (c === '}') depth -= 1;
    else if (c === '>' && depth === 0) return i + 1;
  }
  return src.length;
}

const NOTE_PROP = /\b(?:value|placeholder|label|accessibilityLabel|onChangeText)=(?:"[^"]*note|\{[^\n]*note)/i;

export function findNoteBoxes(rawSource: string): NoteBox[] {
  const src = blankComments(rawSource);
  const out: NoteBox[] = [];
  const re = /<(?:TextInput|TextField)\b/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src)) !== null) {
    const end = tagEnd(src, m.index);
    if (!NOTE_PROP.test(src.slice(m.index, end))) continue;
    // Stop at the next field, so one box can never borrow the cue under another.
    const next = src.slice(end).search(/<(?:TextInput|TextField)\b/);
    const after = src.slice(end, end + (next === -1 ? CUE_WINDOW : Math.min(CUE_WINDOW, next)));
    out.push({
      line: src.slice(0, m.index).split('\n').length,
      hasCue: CUES.test(after),
      hasEventCue: /\beventNoteCue\(/.test(after),
    });
  }
  return out;
}

function sources(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    if (!fs.existsSync(dir)) return;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (/\.tsx$/.test(ent.name) && !ent.name.includes('.test.')) out.push(path.relative(root, full));
    }
  };
  for (const d of SCAN_DIRS) walk(path.join(root, d));
  return out.sort();
}

export function noteBoxProblems(root: string, others: typeof OTHER_NOTES): string[] {
  const problems: string[] = [];
  for (const rel of sources(root)) {
    const bare = findNoteBoxes(fs.readFileSync(path.join(root, rel), 'utf8')).filter((b) => !b.hasCue);
    const allowed = others[rel]?.boxes ?? 0;
    if (bare.length === allowed) continue;
    problems.push(
      bare.length > allowed
        ? `${rel}:${bare.map((b) => b.line).join(', ')} takes a note and does not say where it goes. ` +
          'If it writes events.notes, draw eventNoteCue(type) under it; if it writes another column, ' +
          'list it in OTHER_NOTES with that column.'
        : `${rel} is listed in OTHER_NOTES for ${allowed} box(es) and has ${bare.length}. Fix the entry.`,
    );
  }
  for (const rel of Object.keys(others)) {
    if (!fs.existsSync(path.join(root, rel))) problems.push(`${rel} is listed in OTHER_NOTES and is gone.`);
  }
  return problems;
}

describe('every note box says where the note goes', () => {
  it('no box is missing its cue', () => {
    expect(noteBoxProblems(ROOT, OTHER_NOTES)).toEqual([]);
  });

  it.each(EVENT_NOTE_BOXES)('%s has a box for the event’s own note, with the event’s cue', (rel) => {
    const boxes = findNoteBoxes(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
    expect(boxes.filter((b) => b.hasEventCue)).toHaveLength(1);
    expect(boxes.every((b) => b.hasCue)).toBe(true);
  });
});

describe('the cue is true for each type, by the report’s own source', () => {
  const report = blankComments(
    fs.readFileSync(path.join(ROOT, 'supabase/functions/generate-report/report.ts'), 'utf8'),
  );

  it('says the ruled line for every type an owner can log', () => {
    const cues = Object.fromEntries(
      Object.keys(EVENT_TYPES).filter((t) => t !== 'check_in').map((t) => [t, eventNoteCue(t)]),
    );
    // A new type fails here until someone says what the report does with its note.
    expect(cues).toEqual({
      vomit: NOTE_PRINTED,
      diarrhea: NOTE_PRINTED,
      cough: NOTE_PRINTED,
      sneeze: NOTE_PRINTED,
      lethargy: NOTE_PRINTED,
      itch: NOTE_PRINTED,
      stool_normal: NOTE_PRINTED_WITH_PHOTO,
      meal: NOTE_MAY_PRINT_BY_FOOD,
      medication: NOTE_NOT_PRINTED,
      weight_check: NOTE_NOT_PRINTED,
      other: NOTE_NOT_PRINTED,
    });
  });

  it('a type this build does not know is warned about, never told it stays off', () => {
    for (const t of ['skin_reaction', 'scratch', 'a_later_wave', '', null]) {
      expect(eventNoteCue(t)).toBe(NOTE_MAY_PRINT);
    }
  });

  it('"always printed" is exactly the report’s symptom list', () => {
    const list = /export const REPORT_SYMPTOM_TYPES = \[([^\]]*)\]/.exec(report)?.[1] ?? '';
    const symptoms = [...list.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
    expect(symptoms.length).toBeGreaterThan(5);
    const printed = Object.keys(EVENT_TYPES).filter((t) => eventNoteCue(t) === NOTE_PRINTED);
    expect(printed.sort()).toEqual(symptoms.filter((t) => t in EVENT_TYPES).sort());
  });

  it('the report puts an event’s note on the page in exactly the places the cue speaks for', () => {
    // The symptom log, the off-diet row, the off-diet mixed bowl and the photo caption. A
    // fifth (the regular meal's note, once built) makes a line above untrue: change it there.
    expect(report.match(/\bnotes?: e\.notes\b/g)).toHaveLength(4);
    // The merge of a doubled log's notes (`dedupeEvents`) is the only other read off an event.
    expect(report.match(/\be\.notes\b/g)).toHaveLength(5);
    expect(report).toMatch(/const symptomLog: SymptomLogEntry\[\] = windowEvents\s*\.filter\(\(e\) => REPORT_SYMPTOM_SET\.has\(e\.type\)\)/);
    expect(report).toMatch(/for \(const e of windowEvents\) \{\s*if \(!DEDUP_OBSERVATION_TYPES\.has\(e\.type\)\) continue\s*const atts/);
    expect(report).toMatch(/DEDUP_OBSERVATION_TYPES = new Set<string>\(\[\.\.\.REPORT_SYMPTOM_TYPES, STOOL_NORMAL_TYPE\]\)/);
  });

  it('names AI only when AI reading is on, and no screen turns that on yet', () => {
    expect(eventNoteCue('vomit', true)).toBe(`${NOTE_PRINTED} ${NOTE_AI_READS}`);
    expect(eventNoteCue('other', true)).toBe(`${NOTE_NOT_PRINTED} ${NOTE_AI_READS}`);
    for (const rel of EVENT_NOTE_BOXES) {
      const src = blankComments(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
      expect(src).toMatch(/eventNoteCue\(\w+\)/);
      expect(src).not.toMatch(/eventNoteCue\([^)]*,/);
    }
  });
});

describe('the detector itself', () => {
  const box = '<TextField\n  placeholder="Add a note (optional)"\n  onChangeText={(t) => set(t > "" ? t : "")}\n/>';
  const cue = '<ThemedText>{eventNoteCue(type)}</ThemedText>';

  it('finds a box with no cue, and passes the same box with one', () => {
    expect(findNoteBoxes(box)).toEqual([{ line: 1, hasCue: false, hasEventCue: false }]);
    expect(findNoteBoxes(`${box}\n${cue}`)[0].hasCue).toBe(true);
  });

  it('a cue in a comment, or under the next box, is not this box’s cue', () => {
    expect(findNoteBoxes(`${box}\n{/* ${cue} */}`)[0].hasCue).toBe(false);
    expect(findNoteBoxes(`${box}\n${box}\n${cue}`).map((b) => b.hasCue)).toEqual([false, true]);
  });

  it('finds a box by its value alone, and ignores a field that is not a note', () => {
    expect(findNoteBoxes('<TextInput value={notes} />')).toHaveLength(1);
    expect(findNoteBoxes('<TextInput value={name} placeholder="Name" />')).toHaveLength(0);
  });

  it('reds a real tree: a bare box, a second box in a listed file, a stale entry', () => {
    const root = createFixtureRoot('event-note-cue', SCAN_DIRS);
    try {
      writeFixture(root, 'app/bare.tsx', box);
      writeFixture(root, 'components/listed.tsx', `${box}\n${box}`);
      writeFixture(root, 'components/fine.tsx', `${box}\n${cue}`);
      const problems = noteBoxProblems(root, {
        'components/listed.tsx': { boxes: 1, writes: 'x' },
        'components/gone.tsx': { boxes: 1, writes: 'x' },
      });
      expect(problems.map((p) => p.split(/[: ]/)[0])).toEqual(['app/bare.tsx', 'components/listed.tsx', 'components/gone.tsx']);
    } finally {
      removeFixtureRoot(root);
    }
  });
});
