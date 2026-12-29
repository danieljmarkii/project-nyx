// Every door to a vet visit opens the one page, and the old screens are gone (Correct the
// visit row 13, CUL-2825; vet-visits spec §4.5 CV-13.1 and CV-13.2).
//
// ── WHAT RETIRED ─────────────────────────────────────────────────────────────────
//   Take notes       app/vet-visits/at-the-vet.tsx            removed
//   Get ready        /rundown?appointmentId=                   redirects to the page
//   How did it go?   app/vet-visits/after.tsx, for a visit     redirects to the page
// `after.tsx` stays as *What did the vet say?*, the screen a call, text or email has (the
// PM's go of 2026-12-02, option 1). So it is not "no sender": it is "exactly the two contact
// doors", and the file's own gate sends everything that is not a contact to the page.
//
// ── THREE HALVES ─────────────────────────────────────────────────────────────────
// A. NOTHING NAVIGATES TO A RETIRED ROUTE. A scan of every non-test source file, comments
//    blanked, for a navigation target naming one. `after` is allowed from the registered
//    contact doors only, and each registered file must still send there (a registry entry
//    that outlived its door is an exemption for nothing, C-32).
// B. THE DOORS ARE LISTED. Every file that hands the router the page is discovered by the
//    same scan and must equal `DOORS`, so a new door is registered, with what it is, the PR
//    it lands in. CV-13.1's doors are each asserted present by name.
// C. THE TWO REDIRECTS HOLD. The route gates are driven in their own suites
//    (`app/rundown.test.tsx`, `app/vet-visits/after.reopen.test.tsx`); here the files are
//    pinned to still carry them and the removed files to stay removed.
//
// ── STATED BLIND SPOTS (an undocumented limit reads as coverage) ─────────────────
//  • A target assembled from pieces (`'/vet-visits/' + name`) or handed over as data is not
//    seen. Every target in the tree today is a literal, a template or a `visitPageDoors`
//    helper, which is what the detectors read.
//  • The scan proves where a door POINTS, not what the page draws when it lands. The faces
//    are the page's own suites.

import * as fs from 'fs';
import * as path from 'path';
import { blankComments } from './blankComments';
import { VET_VISIT_REMINDER_ROUTE } from '../lib/notificationRouting';

const ROOT = path.resolve(__dirname, '..');
const SCAN_DIRS = ['app', 'components', 'lib', 'hooks', 'store', 'widgets'];

/** Files that must not exist: each was a retired screen or its body. */
const REMOVED = [
  'app/vet-visits/at-the-vet.tsx',
  'components/vetvisits/AtTheVetBody.tsx',
  'components/vetvisits/GetReadyHeader.tsx',
];

/** The only senders to `/vet-visits/after`, and why each is a CONTACT's door. */
const CONTACT_DOORS: Record<string, string> = {
  'app/vet-visits/index.tsx':
    'The add sheet, after saving a call, text or email: straight on to What did the vet say? (Vet contacts §4.3). Guarded by isRemoteChannel(input.channel).',
  'app/vet-visits/[id].tsx':
    'A saved contact’s *Add to the plan* (openContactPlan, taken only when editsAsContact).',
  'app/vet-visits/after.tsx':
    'The screen itself: its header comment aside, it names its own route nowhere, and is listed so a self-push is a decision.',
};

/**
 * Every file that hands the router the one page, and which door it is. CV-13.1's list is
 * `REQUIRED_DOORS` below; the rest are doors the page has always had.
 */
const DOORS: Record<string, string> = {
  'lib/visitPageDoors.ts': 'The helpers every other door calls.',
  'lib/notificationRouting.ts': 'A reminder’s tap (the route constant, asserted equal to the helpers’).',
  'components/vetvisits/AppointmentStrip.tsx': 'The Home strip: Get ready, Add a question, How did it go?.',
  'components/historyV2/HistoryList.tsx': 'The History visit row.',
  'components/record/RecordDay.tsx': 'The Record visit row (CUL-3327).',
  'app/vet-visits/index.tsx': 'The vet page’s rows, Waiting on you included.',
  'app/(tabs)/profile.tsx': 'The Pet tab’s Vet card: its next visit opens the page (the card itself opens the vet page).',
  'components/surfaces/signal/SignalRow.tsx': 'A Home concern whose booked visit has come: How did it go?.',
  'components/trialScreen/TrialScreen.tsx': 'The trial screen’s row for a booked recheck.',
  'app/medication/[id].tsx': 'A course’s source line, to the visit it came from.',
  'app/rundown.tsx': 'The retired Get ready route’s redirect.',
  'app/vet-visits/after.tsx': 'The retired How did it go? route’s redirect, and the saved moment’s Done.',
  'lib/askVisit.ts': 'Ask’s call line for a visit with no summary opens that visit (CUL-3082).',
};

/** CV-13.1, door by door: the file, and the call or literal that makes it a door. */
const REQUIRED_DOORS: Array<{ door: string; file: string; via: RegExp }> = [
  { door: 'Home strip: Get ready', file: 'components/vetvisits/AppointmentStrip.tsx', via: /\bvisitPageHref\(/ },
  { door: 'Home strip: Add a question', file: 'components/vetvisits/AppointmentStrip.tsx', via: /\baddQuestionHref\(/ },
  { door: 'Home strip: How did it go?', file: 'components/vetvisits/AppointmentStrip.tsx', via: /\bhowDidItGoHref\(/ },
  { door: 'A reminder’s tap', file: 'lib/notificationRouting.ts', via: /routeTo:\s*VET_VISIT_REMINDER_ROUTE/ },
  { door: 'The History visit row', file: 'components/historyV2/HistoryList.tsx', via: /pathname:\s*'\/vet-visits\/\[id\]'/ },
  { door: 'The Record visit row', file: 'components/record/RecordDay.tsx', via: /pathname:\s*'\/vet-visits\/\[id\]'/ },
  { door: 'The Pet tab card', file: 'app/(tabs)/profile.tsx', via: /\bvisitPageHref\(/ },
  { door: 'A Home concern with a visit that has come', file: 'components/surfaces/signal/SignalRow.tsx', via: /\bhowDidItGoHref\(/ },
  { door: 'The vet page’s rows', file: 'app/vet-visits/index.tsx', via: /\bvisitPageHref\(|`\/vet-visits\/\$\{/ },
  { door: 'The trial screen', file: 'components/trialScreen/TrialScreen.tsx', via: /\bvisitPageHref\(/ },
  { door: 'An old Get ready link', file: 'app/rundown.tsx', via: /<Redirect[\s\S]{0,200}VISIT_PAGE_ROUTE/ },
  { door: 'An old How did it go? link', file: 'app/vet-visits/after.tsx', via: /<Redirect href=\{visitPageHref\(visitId\)/ },
];

// ── The detectors ────────────────────────────────────────────────────────────────

/** A navigation target naming Take notes. */
export const TAKE_NOTES_TARGET = /\/vet-visits\/at-the-vet\b/;
/** A navigation target naming the after route. */
export const AFTER_TARGET = /\/vet-visits\/after\b/;
/**
 * Get ready: the rundown route handed an appointment. Either spelling: a query string, or
 * a `pathname: '/rundown'` whose `params` object names `appointmentId`.
 */
export function sendsToGetReady(code: string): boolean {
  if (/\/rundown\?[^'"`\n]*appointmentId/.test(code)) return true;
  for (const m of code.matchAll(/pathname:\s*['"`]\/rundown['"`]/g)) {
    // The object the pathname sits in: forward to the brace that closes `params`.
    const rest = code.slice(m.index ?? 0, (m.index ?? 0) + 400);
    const params = /params:\s*\{([^}]*)\}/.exec(rest);
    if (params && /\bappointmentId\b/.test(params[1])) return true;
  }
  return false;
}
/** Hands the router the one page: a helper call, the route literal, or the path template. */
export const PAGE_TARGET =
  /\b(?:visitPageHref|howDidItGoHref|takeNotesHref|addQuestionHref)\(|\bVISIT_PAGE_ROUTE\b|\bVET_VISIT_REMINDER_ROUTE\b|['"`]\/vet-visits\/\[id\]['"`]|`\/vet-visits\/\$\{/;

function walk(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      if (ent.name === 'node_modules' || ent.name === '__snapshots__') continue;
      walk(full, out);
    } else if (/\.tsx?$/.test(ent.name) && !/\.test\.tsx?$/.test(ent.name)) {
      out.push(path.relative(ROOT, full).split(path.sep).join('/'));
    }
  }
  return out;
}

const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const FILES = SCAN_DIRS.flatMap((d) => walk(path.join(ROOT, d))).sort();
const CODE = new Map(FILES.map((rel) => [rel, blankComments(read(rel))]));
const filesWhere = (test: (code: string) => boolean) => FILES.filter((rel) => test(CODE.get(rel) as string));

describe('A. nothing navigates to a retired route (CV-13.2)', () => {
  it('the scan reads the tree it was written for', () => {
    // A non-vacuity floor: an empty walk would pass every assertion below.
    expect(FILES.length).toBeGreaterThan(300);
    expect(FILES).toContain('app/vet-visits/[id].tsx');
    expect(FILES).toContain('components/vetvisits/AppointmentStrip.tsx');
  });

  it('the retired screens and their bodies stay removed', () => {
    expect(REMOVED.filter((rel) => fs.existsSync(path.join(ROOT, rel)))).toEqual([]);
  });

  it('no file sends to Take notes', () => {
    expect(filesWhere((c) => TAKE_NOTES_TARGET.test(c))).toEqual([]);
  });

  it('no file sends the rundown route an appointment (Get ready)', () => {
    expect(filesWhere(sendsToGetReady)).toEqual([]);
  });

  it('only the registered contact doors send to the after route, and each still does', () => {
    const senders = filesWhere((c) => AFTER_TARGET.test(c));
    // `after.tsx` is registered for a self-push it does not make; the other two must send.
    const mustSend = Object.keys(CONTACT_DOORS).filter((rel) => rel !== 'app/vet-visits/after.tsx');
    expect(senders.filter((rel) => !(rel in CONTACT_DOORS))).toEqual([]);
    expect(mustSend.filter((rel) => !senders.includes(rel))).toEqual([]);
  });

  it('each contact door is behind its contact check', () => {
    const page = CODE.get('app/vet-visits/[id].tsx') as string;
    expect(page).toMatch(/if \(detail && editsAsContact\) router\.push\(`\/vet-visits\/after\?visit=/);
    const list = CODE.get('app/vet-visits/index.tsx') as string;
    expect(list).toMatch(/isRemoteChannel\(input\.channel\)\) \{[\s\S]{0,400}\/vet-visits\/after\?visit=/);
  });
});

describe('B. every door to a visit is listed (CV-13.1)', () => {
  it('the files that open the page are exactly the registered doors', () => {
    expect(filesWhere((c) => PAGE_TARGET.test(c))).toEqual(Object.keys(DOORS).sort());
  });

  it.each(REQUIRED_DOORS)('$door opens the one page', ({ file, via }) => {
    expect(CODE.get(file)).toMatch(via);
  });

  it('the reminder’s route is the page’s route', () => {
    const { VISIT_PAGE_ROUTE } = jest.requireActual('../lib/visitPageDoors') as { VISIT_PAGE_ROUTE: string };
    expect(VET_VISIT_REMINDER_ROUTE).toBe(VISIT_PAGE_ROUTE);
    expect(VISIT_PAGE_ROUTE).toBe('/vet-visits/[id]');
    // And the page is there to open.
    expect(fs.existsSync(path.join(ROOT, 'app/vet-visits/[id].tsx'))).toBe(true);
  });
});

describe('C. the two retired routes redirect (CV-13.2)', () => {
  it('the rundown screen redirects on an appointmentId before it builds anything, and draws no Get ready', () => {
    const code = CODE.get('app/rundown.tsx') as string;
    const screen = code.slice(code.indexOf('export default function RundownScreen'));
    const redirect = screen.indexOf('<Redirect');
    expect(redirect).toBeGreaterThan(-1);
    expect(screen.slice(0, redirect)).toMatch(/typeof appointmentId === 'string' && appointmentId\.length > 0/);
    // Nothing of the old mode is left to draw.
    expect(code).not.toMatch(/GetReady|WorthRaisingList|AddQuestionSheet|buildForAppointment|readEditableAppointment/);
  });

  it('the after route decides before its screen mounts: only a record that says contact gets in', () => {
    const code = CODE.get('app/vet-visits/after.tsx') as string;
    expect(code).toMatch(/export default function AfterVisitRoute\(/);
    const gate = code.slice(code.indexOf('export default function AfterVisitRoute('), code.indexOf('function ContactAfterScreen('));
    expect(gate).toMatch(/isRemoteChannel\(channelOf\(detail\.visit\.channel\)\) \? 'contact' : 'page'/);
    // A failed read is the page's, never this screen's.
    expect(gate).toMatch(/catch\([\s\S]{0,160}setVerdict\('page'\)/);
    expect(gate).toMatch(/if \(!visitId\) return <Redirect/);
    expect(gate).toMatch(/if \(verdict === 'page'\) return <Redirect/);
    // The screen is rendered on the last line of the gate, after every other verdict returned.
    expect(gate.trimEnd().endsWith('return <ContactAfterScreen />;\n}'.trimEnd())).toBe(true);
    expect(code.match(/<ContactAfterScreen \/>/g)).toHaveLength(1);
  });

  it('the contact screen writes no care answer: Talked about it has one home (CUL-2941)', () => {
    const answerWriters = filesWhere((c) => /\b(?:answerConcernAtVisit|answerVisitConcern)\(/.test(c));
    // CUL-2957: Home's finding screen asks its visit question through the same door, so the press
    // re-reads the visit's day and type (it wrote through `recordCareAnswer` before).
    expect(answerWriters).toEqual(['app/vet-visits/[id].tsx', 'components/surfaces/signal/CareAnswers.tsx', 'lib/careAnswers.ts', 'lib/visitConcernAnswer.ts']);
    expect(CODE.get('app/vet-visits/after.tsx')).not.toMatch(/\brecordCareAnswer\b/);
  });

  it('a visit answer is written from two modules and no screen: a third writer is a decision', () => {
    // `lib/careAnswers.ts` (the page's *Talked about it*, and the restore of one taken back)
    // and `lib/careQuestions.ts` (Home's finding screen, its one question about a visit on
    // record, CUL-1418). The adversarial pass found the second while checking the first was
    // the only one; naming the source anywhere else reds here.
    expect(filesWhere((c) => /['"`]visit_answer['"`]/.test(c))).toEqual(['lib/careAnswers.ts', 'lib/careQuestions.ts']);
  });
});

describe('red-check: the detectors see what they forbid, and not what they allow', () => {
  it('Take notes and the after route, in a string or a template', () => {
    expect(TAKE_NOTES_TARGET.test("router.push(`/vet-visits/at-the-vet?appointment=${id}`)")).toBe(true);
    expect(AFTER_TARGET.test("router.replace(`/vet-visits/after?appointment=${id}`)")).toBe(true);
    expect(AFTER_TARGET.test("router.push('/vet-visits/after')")).toBe(true);
    // The page and the afternoon are neither.
    expect(AFTER_TARGET.test("router.push('/vet-visits/afterwards')")).toBe(false);
    expect(TAKE_NOTES_TARGET.test('router.push(visitPageHref(id))')).toBe(false);
  });

  it('Get ready, in both spellings, and never the plain rundown', () => {
    expect(sendsToGetReady("router.push({ pathname: '/rundown', params: { appointmentId: id } })")).toBe(true);
    expect(sendsToGetReady("router.push({ pathname: '/rundown', params: { appointmentId: id, ask: '1' } })")).toBe(true);
    expect(sendsToGetReady("router.push({\n  pathname: '/rundown',\n  params: { pet, appointmentId },\n})")).toBe(true);
    expect(sendsToGetReady('router.push(`/rundown?appointmentId=${id}`)')).toBe(true);
    expect(sendsToGetReady("router.push('/rundown')")).toBe(false);
    expect(sendsToGetReady("router.push({ pathname: '/rundown', params: { subject: petId } })")).toBe(false);
    // An appointment id used for something else beside a rundown door is not a Get ready door.
    expect(sendsToGetReady("const appointmentId = a.id;\nrouter.push('/rundown');")).toBe(false);
  });

  it('a door to the page, in each shape the tree uses', () => {
    for (const door of [
      'router.push(visitPageHref(id) as never)',
      'router.push(howDidItGoHref(id) as never)',
      'router.push(addQuestionHref(id))',
      "router.push({ pathname: '/vet-visits/[id]', params: { id } })",
      'router.push(`/vet-visits/${row.id}`)',
      'routeTo: VET_VISIT_REMINDER_ROUTE,',
    ]) {
      expect(PAGE_TARGET.test(door)).toBe(true);
    }
    // The vet page, the Change screen and a comment are not doors to a visit.
    expect(PAGE_TARGET.test("router.push('/vet-visits')")).toBe(false);
    expect(PAGE_TARGET.test('router.push(`/vet-visits/edit-appointment?appointment=${id}`)')).toBe(false);
    expect(PAGE_TARGET.test(blankComments('// router.push(visitPageHref(id))'))).toBe(false);
  });
});
