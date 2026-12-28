// The instructions and the script say the same thing (CUL-3367). dispatch.md sends the
// dispatcher to lines the script prints and gives it forms the script's readers take. A rename on
// either side leaves a sentence pointing at nothing, and nobody would see it before a run.
//
// STATED BLIND SPOT: this holds names and forms. Whether a sentence describes a line it names
// correctly is a reader's job.

import * as fs from 'node:fs';
import * as path from 'node:path';

import { makeAsk } from './answer.ts';
import { parsePage } from './page.ts';
import { closingLines } from './status.ts';
import { answersIn, readHeard } from './words.ts';

const read = (p: string) => fs.readFileSync(path.resolve(__dirname, '../..', p), 'utf8');
const MD = read('.claude/commands/dispatch.md');
const flat = (s: string) => s.replace(/\s+/g, ' ');

// The text from one landmark to the next. A landmark that moved fails here, so no check below
// passes on an empty string.
function part(from: string, to: string): string {
  const at = MD.indexOf(from);
  const end = MD.indexOf(to, at + from.length);
  if (at < 0 || end < 0) throw new Error(`dispatch.md no longer holds "${from}" before "${to}"`);
  return MD.slice(at, end);
}
const forms = (s: string) => [...s.matchAll(/`([^`]+)`/g)].map((m) => m[1]);

describe('the lines dispatch.md sends the dispatcher to are lines the script prints', () => {
  const CLI = read('scripts/dispatch/cli.ts');
  const code = CLI.slice(CLI.indexOf("import * as fs"));

  it.each(['Read again:', 'Start now', 'Not settled', 'Moved:', 'Paused:', 'Yours to put right', 'Slots:', 'Holding rows on you', 'Idle children', 'Permission prompts', 'Asked after its row merged', 'Memory against GitHub'])('%s', (label) => {
    expect(MD).toContain(label);
    expect(code).toContain(label);
  });

  it('each closing line it names is one the script writes', () => {
    const written = closingLines({ dispatcher: 'x', out: [], queued: [] }).map((l) => l.slice(0, l.indexOf(':') + 1));
    for (const key of ['Dispatcher:', 'Check-in:', 'Go:', 'Queued:']) {
      expect(MD).toContain(`\`${key}`);
      expect(written).toContain(key);
    }
    expect(written).toContain('Teach:');
    expect(MD).toContain('`Teach: PR-<NN>`');
  });
});

// The platform cuts a long command where its own limit falls, so the one line that says so stands
// at the top, and names the last heading there is.
it('a copy of dispatch.md that was cut says where the rest is', () => {
  const last = /^## (.+?)(?: \(|$)/m.exec(MD.slice(MD.lastIndexOf('\n## ') + 1))?.[1];
  expect(MD.slice(0, 2_000)).toContain(`\n\n**If this text stops before § ${last}, this chat was shortened: before you merge, apply, launch or post, read \`.claude/commands/dispatch.md\` from where it stops to its end.**\n`);
});

describe('the forms dispatch.md gives are forms the readers take', () => {
  const page = (over: { order?: string; after?: string; done?: string; note?: string }) =>
    parsePage(
      [
        '| PR | Issue(s) | What it is | After | Lane |',
        '|---|---|---|---|---|',
        ...['01', '02', '03', '09', '11b', '13a', '20', '21', '22', '23', '24'].map((n, i) => `| ${n} | CUL-9${n.slice(0, 2)}${i} | Row ${n} | ${n === '02' ? (over.after ?? '—') : '—'} | A |`),
        '',
        over.done ?? 'Done means (rows): 01, 02, 03',
        '',
        '## Never at the same time',
        '',
        `* ${over.order ?? 'PR-01 → PR-02'}`,
        '',
        '## Build notes',
        '',
        over.note ?? '',
      ].join('\n'),
    );
  const named = (form: string) => form.replace(/\b([ABC])\b/g, (_, x: string) => `PR-0${'ABC'.indexOf(x) + 1}`).replace('<why>', 'both edit the log screen');

  it('each rule about order', () => {
    const bullet = part('- **Never at the same time**', '\n');
    const rules = forms(bullet).filter((x) => x.includes('A'));
    expect(rules).toHaveLength(3);
    expect(rules.map((x) => page({ order: named(x) }).order.map((r) => r.kind))).toEqual([['chain'], ['one-at-a-time'], ['at-most']]);
    // The sentence that says what any other wording does is true of the reader.
    expect(bullet).toContain('Any other wording holds every start until rewritten.');
    expect(page({ order: 'PR-01 and PR-02 never together' }).order.map((r) => r.kind)).toEqual(['unread']);
    expect(bullet).toContain('**Allowed, and named** says which rows run together (`PR-05 and PR-06 run together`), or what one owns (`PR-05 owns <file>`), and no more.');
    const leave = (says: string) => page({ order: `**Allowed, and named:** ${says}` }).order.map((r) => r.kind);
    expect(leave('PR-01 and PR-02 may run together.')).toEqual(['allowed']);
    expect(leave('PR-01 and PR-02 may run together once PR-03 merges.')).toEqual(['unread']);
  });

  it('each thing a row can wait for', () => {
    const bullet = part('- **After** holds only', '\n');
    expect(bullet).toContain('`PR-NN` or `CUL-NNN merged`');
    expect(bullet).toContain('` ✓` settles the one item it follows');
    const after = (s: string) => page({ after: s }).rows.find((r) => r.id === '02')!.after.map((a) => a.kind);
    expect(after('PR-01, CUL-900 merged')).toEqual(['pr', 'issue-merged']);
    expect(after('ruling Q-1 (CUL-900) ✓, ruling Q-2 (CUL-901)')).toEqual(['satisfied', 'ruling']);
  });

  it('the finish line, and a note that opens the way it says', () => {
    const done = forms(part('- **`Done means (rows):`**', '\n')).find((x) => /\d/.test(x))!;
    const read = page({ done });
    expect(read.doneMeansUnread).toBeUndefined();
    expect(read.doneMeans).toEqual(['11b', '09', '13a', '20', '21', '22', '23', '24']);

    expect(part('- **Build notes**', '\n')).toContain('Each opens `**PR-NN · title.**`');
    const note = page({ note: '**PR-01 · Row 01.**\n\n* Done when: a row reads.\n* Mode: BUILD' }).rows.find((r) => r.id === '01')!;
    expect(note.noteUnread).toBeUndefined();
    expect(note.note).toContain('Done when: a row reads.');
  });

  it('each word it may write in `heard`', () => {
    const bullet = part('- **What the PM types, the script reads**', '\n');
    const said = forms(bullet.slice(bullet.indexOf('in the forms printed'), bullet.indexOf('run `plan` again')));
    expect(said).toEqual(['pause', 'skip 07', 'go 07 13', 'nothing']);
    for (const x of said) expect(readHeard(x, { alias: 'Fixture go', name: 'Fixture go: a project' })).toHaveProperty('said');
  });
});

describe('the sentences a run rests on', () => {
  it('one list starts a row, and nothing beside it does', () => {
    expect(MD).toContain("7. **Launch the script's `Start now` rows, and nothing else.**");
    expect(MD).toContain("**launches the script's `Start now` rows, with no word**");
    expect(MD).not.toMatch(/any ready queued row|exactly what was picked/);
  });

  it('a message nobody can place is a pause, never a go', () => {
    expect(part('- **What the PM types, the script reads**', '\n')).toContain('in doubt, it is a pause');
  });

  it("a research or design row waits for the PM's word before it lands", () => {
    const block = flat(part('<DISCOVERY rows:>', '<BUILD rows:>'));
    expect(block).toContain('The PM reacts before this lands.');
    expect(block).toContain("leave your PR open, and merge it only after the PM's words, typed in this session.");
  });

  it('dispatch rewrites the wording of a page, never its meaning', () => {
    const bullet = part("- **The page's meaning is the PM's; its wording is dispatch's.**", '\n');
    expect(bullet).toContain('meaning the same');
    expect(bullet).toContain("A line that could mean two things, and a scope question the issue leaves open, is the PM's.");
  });
});

// CUL-3228. A child's prompt and the dispatcher's rule are the two halves of one exchange.
describe('an answer typed in dispatch', () => {
  const child = flat(part('A plan go or a ruling can also be typed in dispatch', 'Report to the dispatcher with send_message'));
  const here = part('- **An answer typed here counts', '\n- **');

  it('each command the text gives is one the script takes, and it can be run as written', () => {
    const cli = read('scripts/dispatch/answerCli.ts');
    for (const [said, command] of [[child, 'ask'], [child, 'check'], [here, 'show']]) {
      expect(said).toMatch(new RegExp(`(?:answerCli\\.ts |\`)${command}\\b`));
      expect(cli).toContain(`command === '${command}'`);
    }
    expect(child).toContain('nothing by reference');
    // The gate's own paragraph is stricter, and a careful child follows the stricter line.
    expect(flat(part('<plan-gated rows:>', '<DISCOVERY rows:>'))).toContain('An answer proven by `answerCli.ts check` (below) is one typed here.');
    expect(child).toContain('`COUNTS`');
    expect(cli).toContain('`COUNTS: ');
    expect(cli).toMatch(/^#!\/usr\/bin\/env -S node --experimental-strip-types --no-warnings\n/);
    expect(fs.statSync(path.resolve(__dirname, 'answerCli.ts')).mode & 0o100).toBeTruthy();
  });

  it('the form it gives the PM is the form the reader takes, and the block says', () => {
    expect(here).toContain('`answer <number> <words>`');
    expect(answersIn('answer 4812 b, but keep it')).toEqual({ answers: [{ code: '4812', words: 'b, but keep it' }] });
    const made = makeAsk({ kind: 'plan', alias: 'Fixture go', row: 'PR-07', body: '**Files.** x' });
    const typed = /"(answer \d{4} go)"/.exec('block' in made ? made.block : '')![1];
    expect(answersIn(typed)).toHaveProperty('answers');
  });

  it('a merge and a database change stay typed where they run, in both halves', () => {
    expect(child).toContain('Never ask for a merge or an `apply` this way.');
    expect(here).toContain('a plan or a ruling, never a merge or an `apply`');
    expect(here).toContain('never write it for them');
  });
});
