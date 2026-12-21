// Linear writes stay off the claude.ai connector (CUL-2909).
//
// WHY THIS FILE EXISTS. A connector tool's "Always allow" is stored on claude.ai, outranks
// every repo allow rule and reverted five times between 2026-11-25 and 2026-12-19; each
// revert left dispatched children sitting on a prompt, five of them overnight on 12-19.
// No session can read or reset that setting. So every write goes through
// `scripts/linear/linear.sh`, a shell command the repo's own allow list governs.
//
// The fix only holds while the files sessions read keep naming the script. One command
// file that says "post it with the connector" puts a child back on the prompt, and a trim
// that drops the allow rule turns every write into a shell prompt. This guard reds on both.
//
// SCOPE BOUNDARY: it reads the instructions, not the sessions. A session that reaches for
// a connector write anyway is caught by the prompt it lands on, not here. `operating-kit/`
// is a template for other trackers and is not read.
//
// MUTATION PROOF (C-18). `problems` is pure over the texts it is handed; each rule has a
// mutant below, built in memory from the REAL files, that must produce a problem.

import * as fs from 'fs';
import * as path from 'path';

const ROOT = path.resolve(__dirname, '..');
const ALLOW_RULE = 'Bash(scripts/linear/linear.sh *)';
const MANUAL_RULE = 'Every Linear write is `scripts/linear/linear.sh`, never a connector tool';

// The connector's write tools, by the names it has carried: the 2026-11 `save_*` set and
// the verbs it renamed them to in 2026-12.
const CONNECTOR_WRITE = /\b(save_issue|save_comment|save_project|save_status_update|delete_comment|mcp__Linear__(Create|Update|Post|Delete|Edit|Upsert|Bulk|Merge)\w*)\b/g;

function markdownUnder(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'worktrees') out.push(...markdownUnder(full));
    } else if (entry.name.endsWith('.md')) out.push(full);
  }
  return out;
}

// A script that prints "apply this with <tool>" instructs a session as surely as a command
// file does (scripts/steward/rollback.ts, scripts/groom/weekly.ts), so sources are read too.
// Tests are not: this guard's own mutants and scripts/linear's WHY name the old tools.
function sourcesUnder(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'linear' && entry.name !== 'node_modules') out.push(...sourcesUnder(full));
    } else if (/\.(ts|mjs|sh)$/.test(entry.name) && !/\.test\.ts$/.test(entry.name)) out.push(full);
  }
  return out;
}

const INSTRUCTION_FILES = [
  path.join(ROOT, 'CLAUDE.md'),
  path.join(ROOT, 'docs', 'ruling-sheet.md'),
  ...markdownUnder(path.join(ROOT, '.claude')),
  ...sourcesUnder(path.join(ROOT, 'scripts')),
];

type Inputs = { docs: Record<string, string>; settings: string };

function problems({ docs, settings }: Inputs): string[] {
  const out: string[] = [];
  for (const [file, text] of Object.entries(docs)) {
    const found = [...new Set(text.match(CONNECTOR_WRITE) ?? [])];
    if (found.length) out.push(`${file} sends a Linear write to the connector (${found.join(', ')}): name the scripts/linear/linear.sh command instead`);
  }
  if (!Object.entries(docs).some(([file, text]) => file === 'CLAUDE.md' && text.includes(MANUAL_RULE))) {
    out.push('CLAUDE.md no longer carries the rule that every Linear write is scripts/linear/linear.sh');
  }
  const allow: string[] = (JSON.parse(settings) as { permissions: { allow: string[] } }).permissions.allow;
  if (!allow.includes(ALLOW_RULE)) out.push(`.claude/settings.json no longer allows ${ALLOW_RULE}: every Linear write would stop on a shell prompt`);
  const allowedWrites = allow.filter((rule) => rule.match(CONNECTOR_WRITE));
  if (allowedWrites.length) out.push(`.claude/settings.json allows a connector write (${allowedWrites.join(', ')}): it cannot take effect and reads as if it did`);
  return out;
}

const real: Inputs = {
  docs: Object.fromEntries(INSTRUCTION_FILES.map((file) => [path.relative(ROOT, file), fs.readFileSync(file, 'utf8')])),
  settings: fs.readFileSync(path.join(ROOT, '.claude', 'settings.json'), 'utf8'),
};

describe('Linear writes go through scripts/linear/linear.sh (CUL-2909)', () => {
  it('reads the manual, the commands and the skills', () => {
    // Non-vacuity: a scan that found no files would pass everything below.
    expect(Object.keys(real.docs)).toEqual(expect.arrayContaining(['CLAUDE.md', '.claude/commands/dispatch.md', '.claude/commands/wrap.md', '.claude/skills/backlog-groomer/SKILL.md', 'scripts/steward/rollback.ts', 'scripts/groom/weekly.ts']));
  });

  it('finds no connector write in any instruction file, and the allow rule in place', () => {
    expect(problems(real)).toEqual([]);
  });

  it('ships the command the rule names, executable', () => {
    const script = path.join(ROOT, 'scripts', 'linear', 'linear.sh');
    expect(fs.statSync(script).mode & 0o111).not.toBe(0);
  });

  describe('mutants', () => {
    const withDoc = (file: string, edit: (text: string) => string): Inputs => ({ ...real, docs: { ...real.docs, [file]: edit(real.docs[file]) } });
    const withAllow = (edit: (allow: string[]) => string[]): Inputs => {
      const parsed = JSON.parse(real.settings) as { permissions: { allow: string[] } };
      parsed.permissions.allow = edit(parsed.permissions.allow);
      return { ...real, settings: JSON.stringify(parsed) };
    };

    it.each([
      ['an old connector name in a command', withDoc('.claude/commands/wrap.md', (t) => `${t}\nPost it with \`save_comment\`.`), 'wrap.md sends a Linear write'],
      ['a renamed connector tool in a skill', withDoc('.claude/skills/backlog-groomer/SKILL.md', (t) => `${t}\nUse mcp__Linear__PostComment.`), 'SKILL.md sends a Linear write'],
      ['a script that prints a connector write', withDoc('scripts/sweep/cli.ts', (t) => `${t}\nsay('post it (save_status_update)');`), 'sweep/cli.ts sends a Linear write'],
      ['the rule trimmed from the manual', withDoc('CLAUDE.md', (t) => t.replace(MANUAL_RULE, 'Linear writes')), 'CLAUDE.md no longer carries the rule'],
      ['the allow rule dropped', withAllow((a) => a.filter((r) => r !== ALLOW_RULE)), 'no longer allows'],
      ['a connector write allowed', withAllow((a) => [...a, 'mcp__Linear__UpdateIssue']), 'allows a connector write'],
    ])('reds on %s', (_name, mutant, expected) => {
      expect(problems(mutant).join('\n')).toContain(expected);
    });

    it('lets a connector read through', () => {
      expect(problems(withDoc('.claude/commands/kickoff.md', (t) => `${t}\nRead with mcp__Linear__RetrieveEntities and \`list_issues\`.`))).toEqual([]);
    });
  });
});
