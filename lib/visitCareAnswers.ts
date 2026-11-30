import { EVENT_TYPES } from '../constants/eventTypes';
import type { VisitCareAnswer } from './careAnswers';
import { formatVisitDate } from './vetVisits';

// A *Talked about it* answer in the owner's words, for the visit page (Correct the visit,
// CV-02.4). Pure, so the wording is tested here and the page only draws it.
//
// ONLY WHAT THE ANSWER HOLDS: its sign and its day. The answer row stores no count and no
// card title, so the line never borrows one from today's Signal (C-3): a present number
// beside a past visit would date it to that visit.

/** The sign's own name, as the log and History say it; a sign this build does not know
 *  reads as what it is, a concern, never as some other sign. */
// The two signs a care answer may name that the log does not offer as tiles
// (`constants/eventTypes.ts`): `scratch` is the dormant twin of `itch`, and reads as it.
const UNLISTED_SIGN_NAMES: Record<string, string> = {
  scratch: 'Itch/Scratch',
  skin_reaction: 'Skin reaction',
};

export function careSignName(sign: string): string {
  if (UNLISTED_SIGN_NAMES[sign]) return UNLISTED_SIGN_NAMES[sign];
  const known = (EVENT_TYPES as Record<string, { label: string } | undefined>)[sign];
  return known?.label ?? 'A concern';
}

export interface VisitCareAnswerLine {
  id: string;
  title: string;
  detail: string;
}

export function visitCareAnswerLine(answer: VisitCareAnswer, now: Date = new Date()): VisitCareAnswerLine {
  return {
    id: answer.id,
    title: careSignName(answer.sign),
    // Says what the answer DOES, so *Show on Home again* has something to undo in the
    // owner's mind: without it the action reads as un-hiding a thing never hidden.
    detail: `Marked talked about on ${formatVisitDate(answer.anchorOn, now)}. Home counts it as discussed with your vet.`,
  };
}

/** The snackbar after *Show on Home again*. "Can raise", never "will show": Home raises a
 *  concern only if the record still holds one, on the server's next run. */
export function shownOnHomeAgainMessage(answer: VisitCareAnswer, petName: string): string {
  return `Home can raise ${careSignName(answer.sign)} for ${petName} again.`;
}
