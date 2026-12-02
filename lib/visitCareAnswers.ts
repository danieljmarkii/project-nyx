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

/** Under the page's heading, which asks the question. Says what the mark DOES before the tap,
 *  in the words the answered row uses after it, so the quieter side is never a surprise. */
export const CONCERN_OFFER_DETAIL = 'Home is raising this. Mark it if it came up, and Home counts it as discussed with your vet.';

/** A concern Home is still raising, as the visit page asks about it (CV-13.4). The sign's own
 *  name, never the Signal's title: that carries today's count, and a present number beside a
 *  past visit would date it to the visit (C-3). */
export function visitConcernLine(sign: string): { sign: string; title: string; detail: string } {
  return { sign, title: careSignName(sign), detail: CONCERN_OFFER_DETAIL };
}

/** The snackbar after *Talked about it*. Says what was recorded, never that Home went quiet:
 *  whether it does is the server's call on its next run. */
export function talkedAboutMessage(sign: string): string {
  return `${careSignName(sign)} is marked as talked about at this visit.`;
}

/** Said when *Talked about it* wrote nothing: the page was behind the record. */
export const TALKED_ABOUT_NOT_WRITTEN = {
  title: 'That wasn’t marked',
  body: 'Something about this visit, or what Home is raising, changed while this page was open. Look at the rows again and mark it if it still applies.',
} as const;
