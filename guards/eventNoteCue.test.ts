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
// EVERY OTHER BOX (CUL-3432). TEXT_BOXES lists every text field in the app with where its words
// go, so a new box fails here until someone has traced it to the report. The boxes it says are
// never printed are held to the report's own source.
//
// WHAT IT DOES NOT CLAIM. It is syntactic. The schedule-notes pin matches the column's name, so
// a copy under another name, or a `select('*')`, passes it. That the right TYPE reaches the cue is the screens'
// own suites (`app/log.test.tsx`, `SimpleEventConfirm.test.tsx`,
// `editEvent.leafContract.test.tsx`).

import * as fs from 'fs';
import * as path from 'path';

import { EVENT_TYPES } from '../constants/eventTypes';
import {
  CONDITION_NAME_CUE,
  DOSE_CUE,
  FOREIGN_MATERIAL_CUE,
  INDICATION_CUE,
  NOTE_AI_MAY_READ,
  NOTE_AI_READS,
  NOTE_MAY_PRINT,
  NOTE_MAY_PRINT_BY_FOOD,
  NOTE_NOT_PRINTED,
  NOTE_PRINTED,
  NOTE_MAY_PRINT_WITH_PHOTO,
  SCHEDULE_NOTE_CUE,
  TRIAL_VET_CUE,
  VISIT_REASON_CUE,
  VISIT_WHERE_CUE,
  eventNoteCue,
} from '../constants/eventNoteCue';
import { blankComments } from './blankComments';
import { createFixtureRoot, removeFixtureRoot, writeFixture } from './fixtureRoot';

const ROOT = path.resolve(__dirname, '..');
const SCAN_DIRS = ['app', 'components'];
const EVENT_CUE = /\beventNoteCue\(/;
/** Boxes that write another column and carry that column's own cue, each found by its `value`. */
const OWN_CUES: { file: string; writes: string; value: RegExp; cue: RegExp; boxes?: number }[] = [
  { file: 'app/edit-event.tsx', writes: 'looks.notes', value: /\bvalue=\{lookNote\b/, cue: /\bLOOK_NOTE_CUE\b/ },
  { file: 'components/profile/AddMedicationModal.tsx', writes: 'medications.schedule_notes', value: /\bvalue=\{scheduleNotes\}/, cue: /\bSCHEDULE_NOTE_CUE\b/ },
  { file: 'components/profile/AddMedicationModal.tsx', writes: 'medications.indication', value: /\bvalue=\{indication\}/, cue: /\bINDICATION_CUE\b/ },
  { file: 'components/profile/AddMedicationModal.tsx', writes: 'medications.dose_amount', value: /\bvalue=\{doseAmount\}/, cue: /\bDOSE_CUE\b/ },
  { file: 'components/event/VomitFieldsEditor.tsx', writes: 'event_ai_analysis.foreign_material_note', value: /\bvalue=\{draft\.foreign_material_note\b/, cue: /\bFOREIGN_MATERIAL_CUE\b/ },
  { file: 'components/profile/AddConditionModal.tsx', writes: 'conditions.condition_name', value: /\bvalue=\{conditionName\}/, cue: /\bCONDITION_NAME_CUE\b/ },
  { file: 'components/profile/StartTrialModal.tsx', writes: 'diet_trials.vet_name', value: /\bvalue=\{vetName\}/, cue: /\bTRIAL_VET_CUE\b/ },
  { file: 'components/vetvisits/VisitSheet.tsx', writes: 'vet_visits.reason', value: /\bvalue=\{reason\}/, cue: /\bVISIT_REASON_CUE\b/ },
  { file: 'components/vetvisits/AfterVisitBody.tsx', writes: 'vet_visits.reason', value: /\bvalue=\{fields\.reason\}/, cue: /\bVISIT_REASON_CUE\b/ },
  { file: 'components/vetvisits/AppointmentEditBody.tsx', writes: 'a booking’s reason, carried onto its visit', value: /\bvalue=\{fields\.reason\}/, cue: /\bVISIT_REASON_CUE\b/ },
  { file: 'components/vetvisits/BookVisitSheet.tsx', writes: 'vet_visits.reason', value: /\bvalue=\{reason\}/, cue: /\bVISIT_REASON_CUE\b/, boxes: 2 },
  // The clinic box sits directly above the vet's and shares its line (WHERE_BOXES holds the pair).
  { file: 'components/vetvisits/VisitSheet.tsx', writes: 'vet_visits.vet_name', value: /\bvalue=\{vet\}/, cue: /\bVISIT_WHERE_CUE\b/ },
  { file: 'components/vetvisits/AfterVisitBody.tsx', writes: 'vet_visits.vet_name', value: /\bvalue=\{fields\.vetName\}/, cue: /\bVISIT_WHERE_CUE\b/ },
  { file: 'components/vetvisits/AppointmentEditBody.tsx', writes: 'a booking’s vet, carried onto its visit', value: /\bvalue=\{fields\.vetName\}/, cue: /\bVISIT_WHERE_CUE\b/ },
  { file: 'components/vetvisits/BookVisitSheet.tsx', writes: 'vet_visits.vet_name', value: /\bvalue=\{vetName\}/, cue: /\bVISIT_WHERE_CUE\b/, boxes: 2 },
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
  'components/record/RecordSearch.tsx': { boxes: 1, writes: 'nothing: it searches notes' },
  'components/reportV2/SendSheet.tsx': { boxes: 1, writes: 'the email the owner is sending the vet' },
  'components/vetfiles/VetDocumentMetaSheets.tsx': { boxes: 1, writes: 'a vet document’s notes' },
  'components/vetvisits/AfterVisitBody.tsx': { boxes: 1, writes: 'vet_visits.notes' },
  'components/vetvisits/BookedFace.tsx': { boxes: 1, writes: 'the visit’s notes draft' },
  'components/vetvisits/TodayFace.tsx': { boxes: 1, writes: 'the visit’s notes draft' },
  'components/vetvisits/VisitSheet.tsx': { boxes: 1, writes: 'vet_visits.notes' },
};

/**
 * EVERY text box in the app, in the order each file draws them, by the value it binds, with where
 * its words go. To add a box: find what `generate-report` does with the column it writes, then
 *   line     it prints, and a line under it says so (held by the tests above, or OWN_CUES)
 *   says     it prints, and the screen says so in its own words (`copy`, found in `from`, else in
 *            the screen's own file)
 *   plain    it prints with no line: it asks for a name or a label fact the report exists to
 *            carry, so it is plainly for the vet (team call on CUL-3432). NEVER for a box that
 *            invites a sentence, or that names another clinic or vet: those take a line
 *   toVet    she is writing to the vet, on the sheet that sends it
 *   unread   the report never prints it (`column`; held below)
 *   part     a shared field other files draw. Under `components/`, every use of it by its file's
 *            name is then a box of its own, so a new wrapper's uses have to be listed too
 *   number   a number. `search` and `account` hold no record's words
 */
type Fate =
  | { is: 'line' | 'plain' | 'toVet' | 'number' | 'search' | 'account' | 'part' }
  | { is: 'says'; copy: string; from?: string }
  | { is: 'unread'; column: string };
const LINE: Fate = { is: 'line' };
const PLAIN: Fate = { is: 'plain' };
const NUMBER: Fate = { is: 'number' };
const SEARCH: Fate = { is: 'search' };
const ACCOUNT: Fate = { is: 'account' };
const PART: Fate = { is: 'part' };
const TO_VET: Fate = { is: 'toVet' };
const says = (copy: string, from?: string): Fate => ({ is: 'says', copy, from });
const unread = (column: string): Fate => ({ is: 'unread', column });

const TEXT_BOXES: Record<string, [value: string, fate: Fate][]> = {
  'app/(auth)/forgot-password.tsx': [['email', ACCOUNT]],
  'app/(auth)/login.tsx': [['email', ACCOUNT], ['password', ACCOUNT]],
  'app/(auth)/reset-password.tsx': [['password', ACCOUNT]],
  'app/(auth)/signup.tsx': [
    ['firstName', says('it goes on the vet report')],
    ['lastName', says('it goes on the vet report')],
    ['email', ACCOUNT],
    ['password', ACCOUNT],
  ],
  'app/ask.tsx': [['input', unread('a question to Ask')]],
  'app/dev/link-reader.tsx': [['address', PART]],
  'app/edit-event.tsx': [['notes', LINE], ['lookNote', LINE], ['weightLbsStr', NUMBER]],
  'app/food-capture.tsx': [['extractedBrand', PLAIN], ['extractedProduct', PLAIN]],
  'app/food/[id].tsx': [
    ['brand', PLAIN],
    ['productName', PLAIN],
    ['ingredients', unread('food_items.ingredients_notes')],
    ['barcode', unread('food_items.upc_barcode')],
  ],
  'app/log.tsx': [['notes', LINE], ['weightLbsStr', NUMBER]],
  'app/medication-capture.tsx': [
    ['genericName', PLAIN], ['strength', PLAIN], ['genericName', PLAIN], ['brandName', PLAIN], ['strength', PLAIN],
  ],
  'app/medication/[id].tsx': [['genericName', PLAIN], ['brandName', PLAIN], ['strength', PLAIN]],
  'app/onboarding/pet-age.tsx': [['years', NUMBER], ['months', NUMBER]],
  'app/onboarding/pet-breed.tsx': [['breed', PLAIN]],
  'app/onboarding/pet-name.tsx': [['name', PLAIN]],
  'app/settings/feedback.tsx': [['note', unread('an email to us')]],
  'app/settings/password.tsx': [['currentPassword', ACCOUNT], ['newPassword', ACCOUNT]],
  'app/vet-call/[id].tsx': [['note', unread('vet_calls.note')]],
  'components/event/LookRecordSection.tsx': [['draft', says('{LOOK_NOTE_CUE}')]],
  'components/event/StoolFieldsEditor.tsx': [
    ["draft.foreign_material_note ?? ''", unread('event_ai_analysis.foreign_material_note, for a stool')],
    ["draft.description ?? ''", unread('event_ai_analysis.description')],
  ],
  'components/event/VomitFieldsEditor.tsx': [
    ["draft.foreign_material_note ?? ''", LINE],
    ["draft.description ?? ''", unread('event_ai_analysis.description')],
  ],
  'components/food/FoodLinkSection.tsx': [['text', unread('a food’s web link')]],
  'components/food/ProteinPicker.tsx': [["value ?? ''", PLAIN]],
  'components/food/ProteinSetPicker.tsx': [['draft', PLAIN]],
  'components/historyV2/PinnedRow.tsx': [['', SEARCH]],
  'components/historyV2/SearchField.tsx': [['text', SEARCH]],
  'components/links/LinkSheets.tsx': [['value', unread('a saved link')], ['value', unread('a saved link’s name')]],
  'components/log/FoodPicker.tsx': [['search', SEARCH]],
  'components/log/MedicationPicker.tsx': [['search', SEARCH]],
  'components/log/MixSplitPanel.tsx': [['value', NUMBER]],
  'components/log/SimpleEventConfirm.tsx': [['notes', LINE]],
  'components/log/WeightConfirm.tsx': [['typed', NUMBER]],
  'components/pet/BreedPicker.tsx': [['query', SEARCH]],
  'components/pet/PetForm.tsx': [['name', PLAIN]],
  'components/profile/AddConditionModal.tsx': [['conditionName', LINE]],
  'components/profile/AddMedicationModal.tsx': [
    ['drugName', PLAIN],
    ['doseAmount', LINE],
    ['targetDuration', NUMBER],
    ['scheduleNotes', LINE],
    ['indication', LINE],
    ['prescribedBy', unread('medications.prescribed_by')],
  ],
  'components/profile/DeleteAccountSheet.tsx': [['typed', ACCOUNT], ['password', ACCOUNT]],
  'components/profile/EditPetModal.tsx': [['name', PLAIN], ['breed', PLAIN], ['weightStr', NUMBER]],
  'components/profile/OwnerNameRow.tsx': [['draft', says('Shown as the owner on the vet report.')]],
  'components/profile/StartTrialModal.tsx': [['duration', NUMBER], ['vetName', LINE]],
  'components/profile/TrialCompletionSheet.tsx': [
    ['notes', says("OUTCOME_NOTES_PLACEHOLDER = 'Anything you want your vet to know (optional)'", 'lib/dietTrialCompletion.ts')],
    ['notes', says('placeholder="Anything you want your vet to know (optional)"')],
  ],
  'components/profile/TrialWindowPanel.tsx': [['customDays', NUMBER]],
  'components/record/RecordSearch.tsx': [['text', SEARCH]],
  'components/reportV2/SendSheet.tsx': [['note', TO_VET], ['q', TO_VET]],
  'components/ui/NumberField.tsx': [['value', PART]],
  'components/ui/SearchField.tsx': [['value', PART]],
  'components/ui/TextField.tsx': [['value', PART]],
  'components/vetfiles/VetDocumentMetaSheets.tsx': [
    ['value', unread('vet_documents.title')],
    ['value', unread('vet_documents.notes')],
  ],
  'components/vetvisits/AddQuestionSheet.tsx': [['text', unread('a visit’s questions')]],
  'components/vetvisits/AfterVisitBody.tsx': [
    ['fields.clinicName', LINE],
    ['fields.vetName', LINE],
    ['fields.reason', LINE],
    ['fields.notes', unread('vet_visits.notes')],
  ],
  'components/vetvisits/AppointmentEditBody.tsx': [['fields.clinicName', LINE], ['fields.vetName', LINE], ['fields.reason', LINE]],
  'components/vetvisits/BookVisitSheet.tsx': [
    ['clinicName', LINE], ['vetName', LINE], ['reason', LINE], ['clinicName', LINE], ['vetName', LINE], ['reason', LINE],
  ],
  'components/vetvisits/BookedFace.tsx': [['draft', unread('the visit’s notes draft')]],
  'components/vetvisits/QuestionSheet.tsx': [
    ['text', unread('a visit’s questions')],
    ['answer', unread('a visit’s questions')],
  ],
  'components/vetvisits/TodayFace.tsx': [['draft', unread('the visit’s notes draft')]],
  'components/vetvisits/VisitSheet.tsx': [
    ['clinic', LINE], ['vet', LINE], ['reason', LINE], ['notes', unread('vet_visits.notes')],
  ],
};
/** The tags that draw a text box: the bare input, and each shared field by its file's name. */
const boxTags = (listed: typeof TEXT_BOXES): string[] => [
  'TextInput',
  ...new Set(Object.entries(listed)
    .filter(([rel, boxes]) => rel.startsWith('components/') && boxes.some(([, fate]) => fate.is === 'part'))
    .map(([rel]) => path.basename(rel, '.tsx'))),
];
/** A visit's clinic box: its line is the one under the vet box, which must be the very next field. */
const WHERE_BOXES = /^(?:fields\.)?clinic(?:Name)?$/;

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

export interface TextBox { value: string; tag: string; after: string }

/** Every text field a file draws, by the value it binds (`''` when it passes none). */
export function textBoxes(rawSource: string, tags = boxTags(TEXT_BOXES)): TextBox[] {
  const src = blankComments(rawSource);
  const found = [...src.matchAll(new RegExp(`<(?:\\w+\\.)*(?:\\w*TextInput|${tags.join('|')})(?=[\\s/>])`, 'g'))];
  return found.map((m, i) => {
    const end = tagEnd(src, m.index);
    const tag = src.slice(m.index, end);
    const next = found[i + 1]?.index ?? src.length;
    const open = /\bvalue=\{/.exec(tag);
    let value = '';
    if (open) {
      let depth = 1;
      let j = open.index + open[0].length;
      const from = j;
      while (j < tag.length && depth > 0) { if (tag[j] === '{') depth += 1; else if (tag[j] === '}') depth -= 1; j += 1; }
      value = tag.slice(from, j - 1).trim();
    }
    return { value, tag, after: src.slice(end, Math.min(end + CUE_WINDOW, next)) };
  });
}

/** What is wrong between the boxes a tree draws and the list of them. */
export function registerProblems(root: string, listed: typeof TEXT_BOXES): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const rel of sources(root)) {
    const drawn = textBoxes(fs.readFileSync(path.join(root, rel), 'utf8'), boxTags(listed)).map((b) => b.value);
    if (drawn.length === 0) continue;
    seen.add(rel);
    const known = (listed[rel] ?? []).map(([value]) => value);
    if (JSON.stringify(drawn) !== JSON.stringify(known)) {
      problems.push(
        `${rel} draws text boxes [${drawn.join(', ')}] and TEXT_BOXES lists [${known.join(', ')}]. ` +
        'Trace each new box to what the vet report prints, then list it with where its words go.',
      );
    }
  }
  for (const rel of Object.keys(listed)) if (!seen.has(rel)) problems.push(`${rel} is listed in TEXT_BOXES and draws no text box.`);
  return problems;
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

  it.each(OWN_CUES)('$file: the box that writes $writes carries its own cue', ({ file, value, cue, boxes: count = 1 }) => {
    const boxes = findNoteBoxes(fs.readFileSync(path.join(ROOT, file), 'utf8'), cue, value);
    expect(boxes.map((b) => b.hasOwnCue)).toEqual(Array(count).fill(true));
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

describe('every text box says where its words go, or is listed with why not (CUL-3432)', () => {
  const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
  const listed = Object.entries(TEXT_BOXES).flatMap(([file, boxes]) => boxes.map(([value, fate], i) => ({ file, value, fate, i })));

  it('the list is every text box in the app', () => {
    expect(registerProblems(ROOT, TEXT_BOXES)).toEqual([]);
  });

  it.each(listed.filter((b) => b.fate.is === 'line'))('$file: $value has its line under it', ({ file, value, i }) => {
    const boxes = textBoxes(read(file));
    // The clinic shares the line under the vet box straight after it.
    const holder = file.startsWith('components/vetvisits/') && WHERE_BOXES.test(value) ? boxes[i + 1] : boxes[i];
    expect(holder.after).toMatch(/\{(?:eventNoteCue\(\w+, noteAiReads\)|[A-Z_]+_CUE|[^{}]*\bLOOK_NOTE_CUE\b[^{}]*)\}/);
    if (holder !== boxes[i]) {
      expect(holder.value).toMatch(/^(?:fields\.)?vet(?:Name)?$/);
      expect(holder.after).toContain('{VISIT_WHERE_CUE}');
    }
  });

  it.each(listed.filter((b) => b.fate.is === 'says'))('$file: $value is spoken for by the screen', ({ file, fate }) => {
    if (fate.is !== 'says') throw new Error('not a says entry');
    expect(blankComments(read(fate.from ?? file))).toContain(fate.copy);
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

  it('names AI only when AI reading is on, and every entry’s note box asks', () => {
    expect(eventNoteCue('vomit', true)).toBe(`${NOTE_PRINTED} ${NOTE_AI_READS}`);
    expect(eventNoteCue('other', true)).toBe(`${NOTE_NOT_PRINTED} ${NOTE_AI_READS}`);
    expect(eventNoteCue('vomit', 'unsure')).toBe(`${NOTE_PRINTED} ${NOTE_AI_MAY_READ}`);
    for (const rel of EVENT_NOTE_BOXES) {
      const src = blankComments(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
      expect(src).toMatch(/const noteAiReads = useNoteAiReads\(\);/);
      expect(src).toMatch(/eventNoteCue\(\w+, noteAiReads\)/);
      expect(src).not.toMatch(/eventNoteCue\(\w+\)/);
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

describe('a condition, a visit and a trial’s vet (CUL-3432)', () => {
  const DIR = path.join(ROOT, 'supabase/functions/generate-report');
  const walk = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((ent) => {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) return walk(full);
    return /\.ts$/.test(ent.name) && !/\.(?:test|testutil)\.ts$/.test(ent.name) ? [path.relative(DIR, full)] : [];
  });
  const code = Object.fromEntries(walk(DIR).map((rel) => [rel, blankComments(fs.readFileSync(path.join(DIR, rel), 'utf8'))]));
  const naming = (re: RegExp) => Object.keys(code).filter((rel) => re.test(code[rel])).sort();
  const render = code['render.ts'];

  it('the words are the ones the report earns', () => {
    expect([CONDITION_NAME_CUE, VISIT_REASON_CUE, TRIAL_VET_CUE]).toEqual([NOTE_PRINTED, NOTE_MAY_PRINT, NOTE_MAY_PRINT]);
    expect(VISIT_WHERE_CUE).toBe('The clinic and vet may be printed on the vet report.');
  });

  it('the report still prints each of them, a condition’s name with no test of its status or date', () => {
    expect(render).toContain("snap.provenance.conditions.map((c) => `${h(c.name)} (${h(c.status)})`).join('; ')");
    expect(code['report.ts']).toContain('conditions: input.conditions.map((c) => ({');
    expect(render).toContain('if (r.reason) parts.push(asSentence(r.reason))');
    expect(render).toContain('const who = [r.clinicName, r.vetName]');
    expect(render).toContain('if (t.vetName) identity.push(`Trial directed by ${h(t.vetName)}.`)');
  });

  // What holds every `unread` entry of TEXT_BOXES. A failure here means the report may have
  // started to print a box that has no line: trace it, give the box its line, then update this.
  it('the report reads these tables and no others', () => {
    const tables = Object.values(code).flatMap((src) =>
      [...src.matchAll(/\.from\(\s*'([a-z_]+)'/g)].map((m) => m[1]));
    expect([...new Set(tables)].sort()).toEqual([
      'ai_signals', 'app_config', 'capture_changes', 'conditions', 'diet_trials', 'event_ai_analysis',
      'event_attachments', 'events', 'feeding_arrangements', 'looks', 'medication_administrations',
      'medication_items', 'medications', 'pets', 'user_profiles', 'vet_documents', 'vet_reports',
      'vet_visits', 'weight_checks',
    ]);
  });

  it('it takes no unlisted column of an owner’s words from them', () => {
    const selects = (table: string) => [...code['index.ts'].matchAll(new RegExp(`\\.from\\(\\s*'${table}'\\s*\\)\\s*\\.select\\(\\s*((?:[^()]|\\([^()]*\\))*?)(?:,\\s*\\{|\\))`, 'g'))]
      .map((m) => m[1].replace(/'\s*\+\s*'/g, '').trim());
    expect(selects('vet_visits')).toEqual([
      "'id, visited_at, channel, reason, clinic_name, vet_name'",
      "'id, visited_at, clinic_name, vet_name, reason, channel'",
    ]);
    expect(selects('vet_documents')).toEqual(["'id, vet_visit_id'"]);
    // Nothing is taken wholesale, so a column cannot arrive unnamed.
    expect(naming(/\.select\(\s*(?:['"`]\s*\*|\))/)).toEqual([]);
    expect(naming(/\bupc_barcode\b|\bbarcode\b|\blink_(?:url|title)\b/)).toEqual([]);
    expect(code['index.ts']).not.toMatch(/\bdescription\b/);
  });

  it('two it does read stay off the page: who prescribed a medicine, and the ingredients typed in', () => {
    expect(naming(/\b(?:prescribedBy|prescribed_by)\b/)).toEqual(['index.ts', 'report.ts']);
    // Read only to decide whether a protein list is complete.
    expect(naming(/\b(?:ingredientsNotes|ingredients_notes)\b/)).toEqual(['index.ts', 'report.ts', 'trial.ts']);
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

  it('lists each field by its value, with only its own trailing text', () => {
    const src = '<View><TextField\n  value={a ?? { b: "}" }.b}\n/><T>{X_CUE}</T><MoneyTextInput value={c} /></View>{/* <TextInput value={d} /> */}<TextInputMode />';
    const boxes = textBoxes(src);
    expect(boxes.map((b) => b.value)).toHaveLength(2);
    expect(boxes[1].value).toBe('c');
    expect(boxes[0].after).toContain('X_CUE');
    expect(textBoxes('<TextInput defaultValue={x} />').map((b) => b.value)).toEqual(['']);
  });

  it('a new shared field, once listed as a part, has each of its uses listed too', () => {
    const root = createFixtureRoot('text-box-parts', SCAN_DIRS);
    try {
      writeFixture(root, 'components/ui/NoteField.tsx', '<TextInput value={value} />');
      writeFixture(root, 'app/uses.tsx', '<NoteField value={reason} />');
      const problems = registerProblems(root, { 'components/ui/NoteField.tsx': [['value', PART]] });
      expect(problems.map((p) => p.split(' ')[0])).toEqual(['app/uses.tsx']);
    } finally {
      removeFixtureRoot(root);
    }
  });

  it('reds a new box, a swapped one, a missing one and a stale file', () => {
    const root = createFixtureRoot('text-boxes', SCAN_DIRS);
    try {
      writeFixture(root, 'app/new.tsx', '<TextInput value={secret} />');
      writeFixture(root, 'app/swapped.tsx', '<TextInput value={b} />');
      writeFixture(root, 'app/second.tsx', '<TextInput value={a} /><TextInput value={a} />');
      writeFixture(root, 'app/fine.tsx', '<TextInput value={a} />');
      const one: [string, Fate][] = [['a', PLAIN]];
      const problems = registerProblems(root, { 'app/swapped.tsx': one, 'app/second.tsx': one, 'app/fine.tsx': one, 'app/gone.tsx': one });
      expect(problems.map((p) => p.split(' ')[0])).toEqual(['app/new.tsx', 'app/second.tsx', 'app/swapped.tsx', 'app/gone.tsx']);
    } finally {
      removeFixtureRoot(root);
    }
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
