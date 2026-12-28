// Every note box says where the note goes (CUL-3334; ruled 2026-11-29).
//
// Two halves. The SCAN finds every text field in `app/` and `components/` that takes a note,
// and fails on one with no cue under it. The PIN holds the cue's words to every line of
// `generate-report/report.ts` that touches an event's note, and to the lists those lines filter
// by. The renderers are not pinned: they can print only what that file puts on the snapshot.
//
// WHAT COUNTS AS A NOTE BOX: a `<TextInput>` or `<TextField>` whose `value`, `placeholder`,
// `label`, `accessibilityLabel` or `onChangeText` says "note" or "notice". WHAT COUNTS AS A
// CUE: `eventNoteCue(` within CUE_WINDOW characters after the field closes, or the file's own
// cue from OWN_CUES (a look's note, a medicine's boxes, a vomit's *What was it?*). OWN_CUES names
// each box by the value it binds, so it also reaches one whose props never say "note". A screen that WRITES an event's typed note and is not
// one of the three is caught by the write, whatever its box says.
//
// WHAT IT DOES NOT CLAIM. It is syntactic. The schedule-notes pin matches the column's name, so
// a copy under another name, or a `select('*')`, passes it. That the right TYPE reaches the cue is the screens'
// own suites (`app/log.test.tsx`, `SimpleEventConfirm.test.tsx`,
// `editEvent.leafContract.test.tsx`).

import * as fs from 'fs';
import * as path from 'path';

import { EVENT_TYPES } from '../constants/eventTypes';
import {
  DOSE_CUE,
  FOREIGN_MATERIAL_CUE,
  INDICATION_CUE,
  NOTE_AI_READS,
  NOTE_MAY_PRINT,
  NOTE_MAY_PRINT_BY_FOOD,
  NOTE_NOT_PRINTED,
  NOTE_PRINTED,
  NOTE_MAY_PRINT_WITH_PHOTO,
  SCHEDULE_NOTE_CUE,
  eventNoteCue,
} from '../constants/eventNoteCue';
import { blankComments } from './blankComments';
import { createFixtureRoot, removeFixtureRoot, writeFixture } from './fixtureRoot';

const ROOT = path.resolve(__dirname, '..');
const SCAN_DIRS = ['app', 'components'];
const EVENT_CUE = /\beventNoteCue\(/;
/** Boxes that write another column and carry that column's own cue, each found by its `value`. */
const OWN_CUES: { file: string; writes: string; value: RegExp; cue: RegExp }[] = [
  { file: 'app/edit-event.tsx', writes: 'looks.notes', value: /\bvalue=\{lookNote\b/, cue: /\bLOOK_NOTE_CUE\b/ },
  { file: 'components/profile/AddMedicationModal.tsx', writes: 'medications.schedule_notes', value: /\bvalue=\{scheduleNotes\}/, cue: /\bSCHEDULE_NOTE_CUE\b/ },
  { file: 'components/profile/AddMedicationModal.tsx', writes: 'medications.indication', value: /\bvalue=\{indication\}/, cue: /\bINDICATION_CUE\b/ },
  { file: 'components/profile/AddMedicationModal.tsx', writes: 'medications.dose_amount', value: /\bvalue=\{doseAmount\}/, cue: /\bDOSE_CUE\b/ },
  { file: 'components/event/VomitFieldsEditor.tsx', writes: 'event_ai_analysis.foreign_material_note', value: /\bvalue=\{draft\.foreign_material_note\b/, cue: /\bFOREIGN_MATERIAL_CUE\b/ },
];
/** Any of a file's own cues. The per-box test below holds each box to its own one. */
const ownCueFor = (rel: string): RegExp | undefined => {
  const cues = OWN_CUES.filter((c) => c.file === rel).map((c) => c.cue.source);
  return cues.length > 0 ? new RegExp(cues.join('|')) : undefined;
};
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
  'components/event/StoolFieldsEditor.tsx': { boxes: 1, writes: 'event_ai_analysis.foreign_material_note (never printed for a stool, pinned below)' },
  'components/historyV2/SearchField.tsx': { boxes: 1, writes: 'nothing: it searches notes' },
  'components/profile/TrialCompletionSheet.tsx': { boxes: 2, writes: 'diet_trials.outcome_notes (prints on the vet report; the sheet says so)' },
  'components/reportV2/SendSheet.tsx': { boxes: 1, writes: 'the email the owner is sending the vet' },
  'components/vetfiles/VetDocumentMetaSheets.tsx': { boxes: 1, writes: 'a vet document’s notes' },
  'components/vetvisits/AfterVisitBody.tsx': { boxes: 1, writes: 'vet_visits.notes' },
  'components/vetvisits/BookedFace.tsx': { boxes: 1, writes: 'the visit’s notes draft' },
  'components/vetvisits/TodayFace.tsx': { boxes: 1, writes: 'the visit’s notes draft' },
  'components/vetvisits/VisitSheet.tsx': { boxes: 1, writes: 'vet_visits.notes' },
};

export interface NoteBox { line: number; hasEventCue: boolean; hasOwnCue: boolean }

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

const NOTE_PROP = /\b(?:value|placeholder|label|accessibilityLabel|onChangeText)=(?:"[^"]*(?:note|notic)|\{[^\n]*(?:note|notic))/i;

export function findNoteBoxes(rawSource: string, ownCue?: RegExp, isBox: RegExp = NOTE_PROP): NoteBox[] {
  const src = blankComments(rawSource);
  const out: NoteBox[] = [];
  const re = /<(?:TextInput|TextField)\b/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src)) !== null) {
    const end = tagEnd(src, m.index);
    if (!isBox.test(src.slice(m.index, end))) continue;
    // Stop at the next field, so one box can never borrow the cue under another.
    const next = src.slice(end).search(/<(?:TextInput|TextField)\b/);
    const after = src.slice(end, end + (next === -1 ? CUE_WINDOW : Math.min(CUE_WINDOW, next)));
    out.push({
      line: src.slice(0, m.index).split('\n').length,
      hasEventCue: EVENT_CUE.test(after),
      hasOwnCue: ownCue?.test(after) ?? false,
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
    const bare = findNoteBoxes(fs.readFileSync(path.join(root, rel), 'utf8'), ownCueFor(rel)).filter((b) => !b.hasEventCue && !b.hasOwnCue);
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
  });

  it.each(OWN_CUES)('$file: the box that writes $writes carries its own cue', ({ file, value, cue }) => {
    const boxes = findNoteBoxes(fs.readFileSync(path.join(ROOT, file), 'utf8'), cue, value);
    expect(boxes.map((b) => b.hasOwnCue)).toEqual([true]);
  });

  it('no other screen has a box for a column these cues speak for', () => {
    // A trial's `indication` is a chip row, not a text field, so it is not found here.
    const printed = /\bvalue=\{[^}\n]*(?:indication|doseAmount|dose_amount|scheduleNotes|schedule_notes|foreign_material_note)\b/;
    const found = sources(ROOT).flatMap((rel) =>
      findNoteBoxes(fs.readFileSync(path.join(ROOT, rel), 'utf8'), undefined, printed).map(() => rel));
    expect(found).toEqual([
      'components/event/StoolFieldsEditor.tsx', // no line: never printed, pinned below
      'components/event/VomitFieldsEditor.tsx',
      'components/profile/AddMedicationModal.tsx',
      'components/profile/AddMedicationModal.tsx',
      'components/profile/AddMedicationModal.tsx',
    ]);
  });
});

/** Files in the scanned tree whose event write carries a typed note (`notes`, not `notes: null`). */
export function noteWriters(root: string): string[] {
  return sources(root).filter((rel) => {
    const src = blankComments(fs.readFileSync(path.join(root, rel), 'utf8'));
    const re = /\b(?:insertSimpleEvent|insertMeal|insertMedicationDose|insertWeightCheck|saveWeight|updateEvent)\(/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(src)) !== null) {
      let depth = 0;
      let i = m.index + m[0].length - 1;
      do { if (src[i] === '(') depth += 1; else if (src[i] === ')') depth -= 1; i += 1; } while (depth > 0 && i < src.length);
      if (/\bnotes\b(?!\s*:\s*null\b)/.test(src.slice(m.index, i))) return true;
    }
    return false;
  });
}

describe('no other screen writes an event’s note', () => {
  it('the three boxes are every writer', () => {
    expect(noteWriters(ROOT)).toEqual(EVENT_NOTE_BOXES);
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
      stool_normal: NOTE_MAY_PRINT_WITH_PHOTO,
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
    // Every line of the file that says `notes`. A new or moved one (the regular meal's note,
    // once built) can make a cue untrue: check the line for that type, then update this list.
    expect(report.split('\n').filter((l) => /\bnotes\b/.test(l)).map((l) => l.trim())).toEqual([
      'notes: string | null',
      // `dedupeEvents`: a doubled log keeps either twin's note.
      'const note = rep.notes ?? cluster.find((e) => e.notes != null)?.notes ?? null',
      'survivors.push({ ...rep, severity, notes: note, meal, dupCount: cluster.length, memberEventIds })',
      'notes: string | null',
      'notes: string | null',
      'notes: e.notes,', // the symptom log
      'note: e.notes,', // an off-diet meal
      'note: e.notes,', // an off-diet mixed bowl
      'notes: e.notes,', // a photo's caption
    ]);
    expect(report).toMatch(/const REPORT_SYMPTOM_SET = new Set<string>\(REPORT_SYMPTOM_TYPES\)/);
    // A photo card needs a photo.
    expect(report).toMatch(/if \(atts\.length === 0\) continue/);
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

describe('a medicine’s schedule notes', () => {
  const FUNCTIONS = path.join(ROOT, 'supabase/functions');
  const naming = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((ent) => {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) return ent.name === 'node_modules' ? [] : naming(full);
      if (!/\.tsx?$/.test(ent.name) || ent.name.includes('.test.')) return [];
      return /\b(?:scheduleNotes|schedule_notes)\b/.test(blankComments(fs.readFileSync(full, 'utf8')))
        ? [path.relative(FUNCTIONS, full)]
        : [];
    });

  it('the report prints them in exactly the places "may be printed" speaks for', () => {
    expect(SCHEDULE_NOTE_CUE).toBe(NOTE_MAY_PRINT);
    // Unlike an event's note, these reach the renderer whole, so the pin is on `render.ts`. A new
    // or moved line can make the cue untrue: check it, then update this list.
    const render = blankComments(fs.readFileSync(path.join(FUNCTIONS, 'generate-report/render.ts'), 'utf8'));
    expect(render.split('\n').filter((l) => /\bscheduleNotes\b/.test(l)).map((l) => l.trim())).toEqual([
      // A supplement's line on page 1: always.
      "`${h(m.drugName)}${m.scheduleNotes ? ` &middot; ${h(m.scheduleNotes)}` : ''} &middot; started ${h(",
      // An ended course's dosing span: only with undosed days inside it.
      'const notes = m.scheduleNotes?.trim()',
      // The appendix's adherence cell: only with days nothing was logged.
      ")}.${m.scheduleNotes?.trim() && m.courseDays.nothingLogged > 0 ? ` ${scheduleNoteBit(m.scheduleNotes.trim())}` : ''}`",
    ]);
    expect(render).toContain("const schedule = notes ? ` ${scheduleNoteBit(notes)}` : ''");
    expect(render).toMatch(/if \(days >= span\) return [^\n]*\n(?:\s*\n)*\s*const schedule = notes/);
  });

  it('no other server file reads them: a v2 layout, Ask or an AI prompt would need the line rechecked', () => {
    expect(naming(FUNCTIONS).sort()).toEqual([
      'generate-report/index.ts', // the pull
      'generate-report/render.ts', // the three places above
      'generate-report/report.ts', // carried onto the snapshot
    ]);
  });
});

describe('a medicine’s other boxes, and a vomit’s What was it?', () => {
  const source = (name: string) =>
    blankComments(fs.readFileSync(path.join(ROOT, 'supabase/functions/generate-report', name), 'utf8'));
  const lines = (src: string, re: RegExp) => src.split('\n').filter((l) => re.test(l)).map((l) => l.trim());

  it('each says it may be printed', () => {
    expect([INDICATION_CUE, DOSE_CUE, FOREIGN_MATERIAL_CUE]).toEqual([NOTE_MAY_PRINT, NOTE_MAY_PRINT, NOTE_MAY_PRINT]);
  });

  it('the report still prints each of them, so no line warns about nothing', () => {
    const render = source('render.ts');
    expect(render).toContain('m.indication ? `for ${h(m.indication)}` : null,');
    expect(lines(render, /\bdoseAmount\b/)).toEqual([
      'const doseBit = m.doseAmount && m.doseAmount !== m.strength ? h(m.doseAmount) : null',
    ]);
    expect(lines(render, /\bforeignNote\b/)).toHaveLength(1);
    expect(render).toContain("The owner&rsquo;s edit of the photo analysis reads'");
  });

  it('a stool’s is never printed; a report that starts to needs the line in StoolFieldsEditor', () => {
    const report = source('report.ts');
    // The column reaches the page only through the vomit union, and a stool's slot is null.
    expect(lines(report, /\bforeignMaterialNote\b/)).toEqual([
      'foreignMaterialNote: string | null',
      'if (foreignNote == null) foreignNote = a.foreignMaterialNote',
    ]);
    expect(report).toMatch(/kind: 'stool',[^}]*\bforeignNote: null,/);
    expect(lines(report, /\bunionPresentFlags\(/)).toEqual([
      'function unionPresentFlags(',
      'const present = unionPresentFlags(memberEventIds, analysisByEvent)', // after the stool branch has returned
      'const present = unionPresentFlags(e.memberEventIds, analysisByEvent)', // vomit incidents only
    ]);
    expect(report).toMatch(/const a = type === 'vomit' \? pickIncidentAnalysis/);
    expect(lines(report, /\bconst vomitIncidents\b/)).toEqual(["const vomitIncidents = windowEvents.filter((e) => e.type === 'vomit')"]);
    expect(report).toMatch(/for \(const e of vomitIncidents\) \{\s*const present = unionPresentFlags/);
    expect(lines(source('render.ts'), /\bforeignMaterialNote\b/)).toEqual([]);
  });
});

describe('the detector itself', () => {
  const box = '<TextField\n  placeholder="Add a note (optional)"\n  onChangeText={(t) => set(t > "" ? t : "")}\n/>';
  const cue = '<ThemedText>{eventNoteCue(type)}</ThemedText>';

  it('finds a box with no cue, and passes the same box with one', () => {
    expect(findNoteBoxes(box)).toEqual([{ line: 1, hasEventCue: false, hasOwnCue: false }]);
    expect(findNoteBoxes(`${box}\n${cue}`)[0].hasEventCue).toBe(true);
  });

  it('a cue in a comment, or under the next box, is not this box’s cue', () => {
    expect(findNoteBoxes(`${box}\n{/* ${cue} */}`)[0].hasEventCue).toBe(false);
    expect(findNoteBoxes(`${box}\n${box}\n${cue}`).map((b) => b.hasEventCue)).toEqual([false, true]);
  });

  it('finds a box by its value alone, and ignores a field that is not a note', () => {
    expect(findNoteBoxes('<TextInput value={notes} />')).toHaveLength(1);
    expect(findNoteBoxes('<TextInput value={draft} label="What did you notice?" />')).toHaveLength(1);
    expect(findNoteBoxes('<TextInput value={name} placeholder="Name" />')).toHaveLength(0);
  });

  it('finds a box by the value it binds, and not by another box’s cue', () => {
    const plain = '<TextInput value={indication} placeholder="e.g. Allergies" />';
    const value = /\bvalue=\{indication\}/;
    const own = /\bINDICATION_CUE\b/;
    expect(findNoteBoxes(plain, own)).toHaveLength(0);
    expect(findNoteBoxes(plain, own, value).map((b) => b.hasOwnCue)).toEqual([false]);
    expect(findNoteBoxes(`${plain}\n<T>{DOSE_CUE}</T>`, own, value).map((b) => b.hasOwnCue)).toEqual([false]);
    expect(findNoteBoxes(`${plain}\n<T>{INDICATION_CUE}</T>`, own, value).map((b) => b.hasOwnCue)).toEqual([true]);
  });

  it('reds a real tree: a bare box, a second box in a listed file, a stale entry', () => {
    const root = createFixtureRoot('event-note-cue', SCAN_DIRS);
    try {
      writeFixture(root, 'app/bare.tsx', box);
      writeFixture(root, 'components/listed.tsx', `${box}\n${box}`);
      writeFixture(root, 'components/fine.tsx', `${box}\n${cue}`);
      writeFixture(root, 'app/borrows.tsx', `${box}\n<T>{LOOK_NOTE_CUE}</T>`);
      writeFixture(root, 'app/writes.tsx', 'updateEvent(id, { at: f(x), notes });');
      writeFixture(root, 'app/writesNone.tsx', 'updateEvent(id, { notes: null });');
      const problems = noteBoxProblems(root, {
        'components/listed.tsx': { boxes: 1, writes: 'x' },
        'components/gone.tsx': { boxes: 1, writes: 'x' },
      });
      expect(problems.map((p) => p.split(/[: ]/)[0])).toEqual(['app/bare.tsx', 'app/borrows.tsx', 'components/listed.tsx', 'components/gone.tsx']);
      expect(noteWriters(root)).toEqual(['app/writes.tsx']);
    } finally {
      removeFixtureRoot(root);
    }
  });
});
