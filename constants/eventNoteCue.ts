import { SYMPTOM_TYPES, type EventTypeKey } from './eventTypes';

// What happens to a note typed on an entry (`events.notes`), said under the box it is typed
// in (CUL-3334, the ruling of 2026-11-29). The app never said that a note leaves on the vet
// report, so a sentence about a person could reach a clinic without a cue.
//
// THE LINE DIFFERS BY TYPE because the report does (`generate-report/report.ts`): a symptom's
// note always prints, a normal stool's only as a photo's caption, a meal's only when the
// food is a treat, human food or off the trial diet, and a dose, a weigh-in or an Other never.
// `guards/eventNoteCue.test.ts` pins these lines to that source, so a build that prints more
// notes has to change the line with it.
//
// Where the answer is not certain the line errs toward "may be printed", never toward "not":
// an extra warning costs a sentence, a missing one carries her words to a clinic unannounced.
// So a meal does not name its rule (which treats print also depends on the trial a report
// covers); a stool does not promise "if there's a photo" (the report merges two logged within
// a minute, so this entry's note can print under the OTHER one's photo); and a type this
// build does not know gets the same warning.
//
// A look's note is a different column with its own cue (`lib/lookCard.ts`).

export const NOTE_PRINTED = 'Printed on the vet report.';
export const NOTE_MAY_PRINT_WITH_PHOTO = 'May be printed on the vet report, with a photo.';
export const NOTE_MAY_PRINT_BY_FOOD = 'May be printed on the vet report, depending on the food.';
export const NOTE_NOT_PRINTED = 'Not printed on the vet report.';
export const NOTE_MAY_PRINT = 'May be printed on the vet report.';
export const NOTE_AI_READS = 'AI can read it too.';
/** The same where this phone can't reach the answer: said either way, a missing line being the
 *  one that sends her words out unannounced. */
export const NOTE_AI_MAY_READ = 'AI may read it too.';

/**
 * The line under a medicine's schedule notes (`medications.schedule_notes`, CUL-3417). "May",
 * because what the report does turns on facts the form cannot know when she types: a supplement
 * whose course overlaps the report's dates always prints it, any other medicine only beside days
 * with no dose, and a course outside those dates prints nothing.
 */
export const SCHEDULE_NOTE_CUE = NOTE_MAY_PRINT;

/**
 * Three more boxes that take her own words and print them (CUL-3421). "May" for the same reason,
 * a fact the form cannot know: a medicine's *What it's for* (`medications.indication`) needs a
 * course the report covers; its *Dose* (`medications.dose_amount`) prints only when it differs
 * from the strength, and never for a supplement; a vomit's *What was it?*
 * (`event_ai_analysis.foreign_material_note`) can lose to the other entry's when one bout was
 * logged twice.
 *
 * The stool editor writes that last column too and has no line: the report never prints a
 * stool's. The guard pins that, so a report that starts to has to add the line here.
 */
export const INDICATION_CUE = NOTE_MAY_PRINT;
export const DOSE_CUE = NOTE_MAY_PRINT;
export const FOREIGN_MATERIAL_CUE = NOTE_MAY_PRINT;

/**
 * The rest of the boxes that needed a line (CUL-3432). A condition's name always prints: the
 * report's diet history lists every one, whatever its status or date.
 *
 * A visit's reason, clinic and vet print in the report's list of vet contacts, which an account
 * gets only with `vet_contacts_enabled` on. The line does not read that switch: words typed while
 * it is off print once it is on, so hiding the line would leave exactly those unannounced. "May"
 * is true either way. The clinic and vet boxes always sit together and share one line. They get
 * one, where a food's or a medicine's name does not, because a name there can show one clinic
 * that she went to another; a trial's vet (`diet_trials.vet_name`) is the same.
 *
 * `guards/eventNoteCue.test.ts` lists every text box in the app with where its words go.
 */
export const CONDITION_NAME_CUE = NOTE_PRINTED;
export const VISIT_REASON_CUE = NOTE_MAY_PRINT;
export const VISIT_WHERE_CUE = 'The clinic and vet may be printed on the vet report.';
export const TRIAL_VET_CUE = NOTE_MAY_PRINT;

function printCue(type: string | null): string {
  if (SYMPTOM_TYPES.has(type as EventTypeKey)) return NOTE_PRINTED;
  switch (type) {
    case 'stool_normal':
      return NOTE_MAY_PRINT_WITH_PHOTO;
    case 'meal':
      return NOTE_MAY_PRINT_BY_FOOD;
    case 'medication':
    case 'weight_check':
    case 'other':
      return NOTE_NOT_PRINTED;
    default:
      return NOTE_MAY_PRINT;
  }
}

/**
 * The line under an entry's note box. `aiReads` is `useNoteAiReads`: true while a feature that
 * reads notes is on for the account and the owner has said yes to it, 'unsure' when that answer
 * could not be read.
 */
export function eventNoteCue(type: string | null, aiReads: boolean | 'unsure' = false): string {
  if (aiReads === false) return printCue(type);
  return `${printCue(type)} ${aiReads === true ? NOTE_AI_READS : NOTE_AI_MAY_READ}`;
}
