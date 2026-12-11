// The visit summary's own words on the phone (CUL-3026; spec docs/nyx-visit-summary-requirements.md
// §4.1, §4.2, §4.5, §7.1; round 6 of docs/culprit-visit-summary-mockups.html).
//
// The summary's CONTENT (its headings, tally keys, gap lines, the footer) is drawn by the server
// (supabase/functions/summarize-visit/draw.ts) and arrives as text: it is never re-worded here.
// These are the strings around it: the row, the card's chrome, the sheets, the states.
//
// The permission's words are versioned (§7.1). VISIT_SUMMARY_COPY_VERSION names them and must equal
// the server's constant of the same name (gate.ts); `lib/visitSummaryConsent.test.ts` pins the two
// together. A string in VISIT_SUMMARY_PERMISSION that changes meaning bumps both in one commit.

export const VISIT_SUMMARY_COPY_VERSION = '2026-12-08';

// ── B1 · the first use permission ─────────────────────────────────────────────
// A placeholder until the privacy policy text is written (spec §7.5, PR-10), as B1 says.
export const VISIT_SUMMARY_PERMISSION = {
  title: 'Before your first summary',
  body: "Culprit sends what you tick to Anthropic's AI, which writes the summary: this visit's notes, your questions and the files filed under it.",
  people: 'Paperwork can name the people who wrote it. Nothing is sent until you tap Summarize.',
  settings: 'You can turn this off in Settings.',
  allow: 'Allow summaries',
  notNow: 'Not now',
  writeFailed: "That didn't save. Check your connection and try again.",
} as const;

// ── A1, E5 to E8 · the row on the visit page ──────────────────────────────────
export const ROW_TITLE = 'Summarize this visit';
export const ROW_OFFLINE_DETAIL = 'Needs a connection. Your notes are saved on this phone.';
export const ROW_OFFLINE_FOOT = "A summary you already have shows here again when you're back online.";
// CUL-3051: a summary this phone asked for is still being written (the owner left C1 early).
export const ROW_WRITING_TITLE = 'The summary is being written';
export const ROW_WRITING_DETAIL = "Started on this phone. It shows here when it's done.";
export const ROW_OFF_TITLE = 'Summaries are off';
export const ROW_OFF_DETAIL = 'You turned off AI reads.';
export const ROW_OFF_FOOT = 'A summary written before you turned it off stays here, and you can still delete it.';
export const ROW_NOT_ASKED_TITLE = 'Summaries need AI reading';
export const ROW_NOT_ASKED_DETAIL = 'Turn on AI reading in Settings first.';
export const ROW_SETTINGS = 'Settings';
export const ROW_CAP_TITLE = "That's today's summaries";
export const ROW_CAP_DETAIL = 'More tomorrow. Your notes are here as you wrote them.';
export const ROW_NOT_ENTITLED_TITLE = "Summaries aren't on your account";
export const ROW_NOT_ENTITLED_DETAIL = 'Your notes, questions and files are all here, as you wrote them.';
export const ROW_NOT_ENTITLED_FOOT = 'A summary you already have stays readable.';

/** A1's detail: what the sheet will offer, counted from the visit as it is. */
export function rowDetail(parts: { notes: boolean; questions: number; files: number }): string {
  const bits: string[] = [];
  if (parts.notes) bits.push('Your notes');
  if (parts.questions > 0) bits.push(parts.questions === 1 ? '1 question' : `${parts.questions} questions`);
  if (parts.files > 0) bits.push(parts.files === 1 ? '1 file' : `${parts.files} files`);
  if (bits.length === 0) return '';
  if (!parts.notes) bits[0] = `Your ${bits[0]}`;
  return bits.length === 1 ? bits[0] : `${bits.slice(0, -1).join(', ')} and ${bits[bits.length - 1]}`;
}

// ── A2 to A4, E3, E10 to E12 · the card ───────────────────────────────────────
export const CARD_READ = 'Read the summary';
export const CARD_UPDATE = 'Update the summary';
export const CARD_READ_EARLIER = 'Read the earlier one';
export const CARD_FROM_NOTES = 'From your notes';
export const CARD_FROM_FILE = 'From the file';
export const CARD_FROM_QUESTION = 'From your noted answer';
export const CARD_QUOTE_HINT = 'Opens your notes at these words.';
export const CARD_LOAD_FAILED = "Couldn't load the summary.";
export const CARD_TRY_AGAIN = 'Try again';
/** E12: the disclosure under the card (the PM's reaction to round 6: B). */
export function cardFooter(petName: string, read: { notes: boolean; questions: number; files: number }): string {
  const bits: string[] = [];
  if (read.notes) bits.push('your notes');
  if (read.questions > 0) bits.push('your questions');
  if (read.files > 0) bits.push(read.files === 1 ? '1 file' : `${read.files} files`);
  const from = bits.length === 0 ? '' : ` from ${bits.length === 1 ? bits[0] : `${bits.slice(0, -1).join(', ')} and ${bits[bits.length - 1]}`}`;
  // Paperwork is not something the owner wrote: "written down" covers both, as the server's
  // footer says (pm-feature-review pass 2).
  return `Written by AI${from}. It sorts what was written down. It can't tell you how ${petName} is doing.`;
}

/** The stale line always carries both of its sentences (build rule 7). */
export const STALE_EARLIER = 'The summary here is the earlier one.';
export function staleLine(change: { kind: 'file'; title: string } | { kind: 'notes' } | { kind: 'questions' }): string {
  // Team call (Designer, CUL-3027): a change to the questions, or to the booking that holds
  // them, says so in the questions' own words; the notes line would name the wrong thing.
  const first = change.kind === 'file'
    ? `${change.title} was added after this was written.`
    : change.kind === 'questions'
      ? 'Your questions changed after this was written.'
      : 'Your notes changed after this was written.';
  return `${first} ${STALE_EARLIER}`;
}

/** A2's eyebrow: what this summary read, from the drawn summary itself. */
export function cardEyebrow(read: { notes: boolean; questions: number; files: number }): string {
  const bits: string[] = [];
  if (read.notes) bits.push('your notes');
  if (read.questions > 0) bits.push(read.questions === 1 ? '1 question' : `${read.questions} questions`);
  if (read.files > 0) bits.push(read.files === 1 ? '1 file' : `${read.files} files`);
  return bits.length > 0 ? `Summary · from ${bits.join(', ')}` : 'Summary';
}

export const TALLY_WORDS = {
  found: 'found',
  decided: 'decided',
  questions: 'questions',
  question: 'question',
  not_written_down: 'not written down',
} as const;

// ── B2, B3 · the sheet ────────────────────────────────────────────────────────
export function sheetTitle(dateShort: string): string {
  return `Summarize ${dateShort}`;
}
export const SHEET_LEAD = 'Culprit will read:';
// ── B4 · the Update sheet (CUL-3027) ──────────────────────────────────────────
export function updateSheetTitle(dateShort: string): string {
  return `Update ${dateShort}`;
}
export const SHEET_UPDATE = 'Update';
export const SHEET_UPDATE_FOOT = "The earlier summary stays until this one is written. Counts toward today's summaries.";
export const TICK_NEW = 'New';
export const TICK_LEFT_OUT = 'left out last time';
export const SHEET_SUMMARIZE = 'Summarize';
export const SHEET_CANCEL = 'Cancel';
export const SHEET_NONE_TICKED = 'Tick at least one thing to read.';
export const SHEET_PEOPLE = 'Paperwork can name the people who wrote it.';
export const TICK_NOTES = 'Your notes';
export const TICK_STATE_ON = 'ticked';
export const TICK_STATE_OFF = 'not ticked';
export const TICK_STATE_DIMMED = 'dimmed';
export function notesDetail(chars: number): string {
  const rounded = chars < 100 ? chars : Math.round(chars / 100) * 100;
  return `About ${rounded.toLocaleString('en-US')} characters`;
}
export function questionsTitle(n: number): string {
  return n === 1 ? 'Your question' : `Your ${n} questions`;
}
export function questionsDetail(asked: number, total: number): string {
  if (total === 1) return asked === 1 ? 'Marked asked' : 'Not marked asked';
  if (asked === total) return total === 2 ? 'Both marked asked' : `All ${total} marked asked`;
  return `${asked} of ${total} marked asked`;
}
export function photoDetail(pages: number): string {
  return pages === 1 ? 'Photo · 1 page' : `Photo · ${pages} pages`;
}
// A file the server cannot read is drawn unticked with its reason (the PM's reaction to round 6:
// A), so a tick always means sent. A PDF's reason comes from the server's plan (CUL-3029, mock B3).
export const REASON_NOT_UPLOADED = "Can't be read yet: it hasn't finished uploading.";
export const REASON_UNSUPPORTED = "Can't be read: this kind of file isn't supported.";
export const REASON_SIX_FILES = 'Six files a summary. Untick one to read this.';
export const REASON_PDF_CHECKING = 'Checking this PDF.';
export const REASON_PDF_LOCKED = "Can't be read: it's locked with a password.";
export const REASON_PDF_BROKEN = "Can't be read: the file looks damaged.";
export const REASON_PDF_EMPTY = "Can't be read: the file has no pages.";
export const REASON_PDF_FORM = "Can't be read: this kind of PDF form isn't supported.";
export const REASON_TOO_LARGE = "Can't be read: larger than 15 MB.";
export const REASON_NOT_WHAT_IT_SAYS = "Can't be read: the file isn't the kind it says it is.";
export const REASON_PDF_UNCHECKED = "Couldn't check this PDF. Close this and open it again to retry.";
export function pictureLimitReason(pages: number, pieces = false): string {
  // A small print page is read in parts (CUL-3046), so a PDF can take more of the 20 than its
  // page count: say so, never claim a page count the file doesn't have.
  return pieces
    ? "Won't fit: its small print is read up close, in parts, and that passes 20 pages a summary. Untick another file to make room."
    : `${pages} pages won't fit: 20 pages a summary. Untick another file to make room.`;
}
/** B3: a PDF's row detail. A long one says it is read to page 10, before the tap. */
export function pdfDetail(pagesRead: number, pageCount: number): string {
  if (pagesRead < pageCount) return `PDF · pages 1 to ${pagesRead} of ${pageCount}`;
  return pageCount === 1 ? 'PDF · 1 page' : `PDF · ${pageCount} pages`;
}
/** "Not in what was read": a long PDF's pages past 10 ("History, pages 11 to 40 were not read."). */
export const PAGES_NOT_READ = 'were not read.';
/** The foot's name for a PDF as it is sent (B3: "Lab results pages 1 to 10"). */
export function pdfSentTitle(title: string, pagesRead: number): string {
  return pagesRead === 1 ? `${title} page 1` : `${title} pages 1 to ${pagesRead}`;
}

/** B3's foot: built from the send set itself (build rule 2), so it can never name what isn't sent. */
export function sentToLine(sent: { notes: boolean; questions: boolean; files: readonly string[] }): string {
  const parts: string[] = [];
  if (sent.notes) parts.push('your notes');
  if (sent.questions) parts.push('your questions');
  parts.push(...sent.files);
  if (parts.length === 0) return '';
  const list = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
  return `Sent to Anthropic's AI to write the summary: ${list}. ${SHEET_PEOPLE}`;
}

// ── C1, E4 · reading and failed ───────────────────────────────────────────────
export const READING = 'Reading what you wrote down.';
export const READING_FOOT = 'Your visit stays exactly as you wrote it';
export const FAILED_TITLE = "Couldn't write the summary.";
export const FAILED_BODY = 'Your notes are as you left them.';
export const FAILED_FOOT = "Nothing half written is kept. A failed try isn't counted.";
export const FAILED_UPDATE_FOOT = 'The earlier summary is still here.';
export const FAILED_OFFLINE = "You're offline. Try again when you're connected.";
export const FAILED_SOURCE_GONE = 'Something it was reading was removed. Nothing was written.';
export const FAILED_FILE = "A file couldn't be read. Untick it and try again.";
export const FAILED_TOO_MANY = 'Too many files for one summary. Untick one and try again.';
export const BACK_TO_VISIT = 'Back to the visit';

// ── C2 to C4, E2, E9 · the summary screen's chrome ────────────────────────────
export const SUMMARY_DONE = 'Done';
export function summaryEyebrow(dateShort: string, vet: string | null): string {
  return vet ? `${dateShort} · ${vet} · in short` : `${dateShort} · in short`;
}
export const LINE_FROM_NOTES = 'Your notes';
export const LINE_FROM_QUESTION = 'Your question';
export const LINE_YOU_NOTED = 'You noted:';
export const ADD_WHAT_VET_SAID = 'Add what the vet said';
export const DELETE_SUMMARY = 'Delete this summary';
export const DELETE_CONFIRM_TITLE = 'Delete this summary?';
export const DELETE_CONFIRM_BODY = 'Your notes, questions and files stay as they are. You can write a new summary later.';
export const DELETE_CONFIRM = 'Delete';
export const DELETE_FAILED = "Couldn't delete the summary. Check your connection and try again.";
export const SUMMARY_GONE = "This summary isn't here any more. Something it read was changed or removed.";
export const SUMMARY_LOAD_FAILED = "Couldn't load the summary.";
export const SUMMARY_OFFLINE = "You're offline. The summary shows here when you're back online.";

// ── D1 to D3 · where a line came from ─────────────────────────────────────────
export const SOURCE_IN_YOUR_WORDS = 'In your words';
export function sourceNotesTitle(dateShort: string): string {
  return `Your notes from ${dateShort}`;
}
/** The summary's section headings (SummaryView), also the source screen's "The summary says
 *  {heading}:" for a quote opened from Ask (CUL-3033). */
export const SUMMARY_SECTION = {
  call: 'When to call',
  found: 'What you noted the vet found',
  decided: 'What you noted the vet decided',
  questions: 'Your questions',
  noted: 'You noted',
  /** CUL-3098 (round 6's E2): the owner's own reasons, drawn only when nothing from the vet is noted. */
  wentInWith: 'What you went in with',
} as const;

export const SOURCE_SAYS = 'The summary says';
export const SOURCE_SAYS_EARLIER = 'The earlier summary says';
export const SOURCE_MARKED = 'The marked words are where that line came from.';
export const SOURCE_REMOVED = 'These words were removed.';
/** The line's stash is gone (the app restarted): never claim the words were removed. */
export const SOURCE_REOPEN = 'Open this line from the summary again.';
export const SOURCE_QUESTION = 'Your question';
export const SOURCE_ANSWER = 'Your noted answer';
export const SOURCE_NO_ANSWER = 'No answer noted';
export const SOURCE_FILE_PHOTO = 'Read from a photo. Check it against the paper.';
export const SOURCE_OPEN_FILE = 'Open the file';
/** D2: a line from a PDF names its page and opens there. */
export function sourcePdfPage(page: number): string {
  return `Read from a picture of page ${page}. Check it against the paper.`;
}
export function sourceOpenPdfAt(page: number): string {
  return `Open the PDF at page ${page}`;
}

// ── The headline (round 6: "The headline is now a fixed line in code") ────────
// The server's headline is the call instruction itself (draw.ts); the screens lead with this fixed
// line and quote the instruction beneath it, in the owner's own words.
export const HEADLINE_CALL_NOTES = 'Your notes say when to call.';
export const HEADLINE_CALL_FILE = 'Your paperwork says when to call.';
export const ROW_CHECK_FAILED = "Couldn't check your AI setting. Try again.";

/** The source screen's eyebrow and title, by where the line came from (D1, D2). A clinic's paper
 *  is never headed as the owner's own words (pm-feature-review blocking 3). */
export function sourceHeads(
  source: 'notes' | 'question' | 'file',
  dateShort: string,
  fileTitle: string | null,
  page?: number,
): { eyebrow: string; title: string } {
  if (source === 'file') return { eyebrow: fileTitle ? `In ${fileTitle}` : 'In the file', title: page ? `PDF · page ${page}` : 'Photo' };
  if (source === 'question') return { eyebrow: SOURCE_IN_YOUR_WORDS, title: dateShort ? `Your questions for ${dateShort}` : 'Your questions' };
  return { eyebrow: SOURCE_IN_YOUR_WORDS, title: dateShort ? sourceNotesTitle(dateShort) : 'Your notes' };
}
export const CONSENT_CHANGED_TITLE = 'Summaries need your yes again';
export const CONSENT_CHANGED_BODY = 'Your AI setting changed. Go back to the visit and tap Summarize this visit to check it.';
export const DELETE_UNAVAILABLE = "Couldn't read this visit on the phone, so the summary can't be deleted from here yet.";

// ── Save from this visit (PR-16, CUL-3037; spec §6; mock §G, round 7 + G3b) ────────────────

/** S1 a: the section after *What was decided*, and its heading once nothing can act (rule 4). */
export const PROPOSALS_HEADING = 'Save from this visit';
export const PROPOSALS_HEADING_DONE = 'From this visit';
/** Round 7 rule 8: the foot line, pinned by a copy test. */
export const PROPOSALS_FOOT = 'Adding to this visit saves when you tap it, with Undo. Everything else opens its own form.';
export const PROPOSAL_MAKE = 'Add as a medication';
export const PROPOSAL_ADD = 'Add to this visit';
export const PROPOSAL_ADD_NOTE = 'Adding changes what this visit says, never the medication.';
export const PROPOSAL_OPEN_COURSE = 'Open the course';
export const PROPOSAL_OPEN_TRIAL = 'Open the trial';
export const PROPOSAL_WAITING = 'Checking your record.';
export const PROPOSAL_READ_FAILED = 'Your record didn’t load, so nothing here can be saved yet.';
export const PROPOSAL_AMBIGUOUS = 'More than one of your courses has this name. Add the right one from the visit.';
export const PROPOSAL_NOT_STARTED = 'Not started';
export const PROPOSAL_STARTED_CONFIRM = 'Yes, this was started';
export const PROPOSAL_ADD_FAILED = 'That didn’t save. Give it another try in a moment.';
/** The claim rule refused the add: the record changed since the row was drawn. */
export const PROPOSAL_ADD_REFUSED = 'That can’t go on this visit now. Your record changed since this loaded, so the list has been read again.';
/** The snackbar's Undo could not take the add back off. */
export function proposalUndoFailed(title: string): string {
  return `${title} is still on this visit. Take it off from the visit.`;
}
/** Rule 6's way forward: a stale summary's actions wait for an update. */
export const PROPOSALS_STALE_HINT = 'Update the summary to save from it.';
/** Flow 1's completion: the course the form saved, on the visit it came from. */
export function proposalSavedMessage(petName: string, name: string, visitDate: string): string {
  return `${petName}’s ${name} saved from the ${visitDate} visit.`;
}

/** Round 7 rule 4: one badge value per state. */
export const PROPOSAL_BADGE: Record<'on_record' | 'linked' | 'saved_here' | 'you_set_it', string> = {
  on_record: 'On record',
  linked: 'Linked',
  saved_here: 'Saved here',
  you_set_it: 'You set it',
};

/** G3b (CUL-3085 b): the confirm step's question, naming the record's pet and the medicine. */
export function proposalStartedQuestion(petName: string, name: string): string {
  return `Did ${petName} start ${name}? Tap the words if so.`;
}

/** G3b: the quote button's spoken label. */
export function proposalStartedSpoken(petName: string, name: string, quote: string): string {
  return `“${quote}”. Yes, ${petName} started ${name}.`;
}

/** G1: the old course named in the shipped claim words, and what the form would make. */
export function proposalEndedLine(name: string, claim: string): string {
  return `Your ${name}: ${lowerFirst(claim)}. This would be a new one.`;
}

/** G2: an item on record not yet on any visit, or on a visit this one may take it from. */
export function proposalOnRecordLine(claim: string, onNoVisit: boolean): string {
  return onNoVisit ? `${claim}. Not on any visit yet.` : `${claim}.`;
}

/** G3, G5: an item on this visit. */
export function proposalOnThisVisitLine(claim: string | null): string {
  return claim ? `On this visit. ${claim}.` : 'On this visit.';
}

/** G3: the snackbar after *Add to this visit*. */
export function proposalAddedMessage(petName: string, title: string, visitDate: string): string {
  return `${petName}’s ${title} added to the ${visitDate} visit.`;
}

// ── The medicine form in visit mode (round 7 rule 1, mock G4) ───────────────────────────────

export function visitFormTitle(petName: string): string {
  return `Add ${petName}’s medication`;
}
export function visitFormQuoteLabel(visitDate: string): string {
  return `From your ${visitDate} notes`;
}
export function visitFormFoot(visitDate: string): string {
  return `Adds it to the ${visitDate} visit if the day you pick allows it. Your notes stay in the visit.`;
}
export const VISIT_FORM_PICK_START = 'Pick the day you started';
export const VISIT_FORM_PICK_FREQUENCY = 'Pick how often';
export const VISIT_FORM_PICK_LENGTH = 'Pick one, or add the day it ended';
export const VISIT_FORM_ENDED = 'Ended (optional)';
export const VISIT_FORM_ADD_END = 'Add the day it ended';
export const VISIT_FORM_REMOVE_END = 'Remove';
/** S3 (PM, 2026-12-08): doses already logged with no course are shown, never moved. */
export function looseDosesLine(count: number, name: string, firstDate: string): string {
  return `${count} ${count === 1 ? 'dose' : 'doses'} of ${name} logged with no course, first ${firstDate}. Saving this won’t move them.`;
}

function lowerFirst(s: string): string {
  return s.length === 0 ? s : s[0].toLowerCase() + s.slice(1);
}
