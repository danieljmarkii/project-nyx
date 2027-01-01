// A file as the code it says (CUL-3716): its tokens, comments and layout gone, strings kept, and
// what two versions of it differ in. reviewEvidence.ts asks with it whether a fix changed any code
// and whether what a fix took out is back.
//
// WHY TOKENS. Read line by line, with comments stripped by pattern, each rule was got round: a `/*`
// inside a `//` comment opened a comment that ran to the next `*/`, and a failed line split in two
// was no longer a line. So TypeScript and JavaScript are read by TypeScript's own parser, and any
// other language in one left to right pass that knows its strings.
//
// READ LOUD. Wherever two writings say the same, they are one here: quotes, a semicolon, an empty
// pair of braces, a comma before a closing bracket, how wide a space in a string is, and a whole `/* */` or `<!-- -->` inside a string
// (a page's or a query's own comment). A change this cannot see is no fix, and only holds a merge.

import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import { createRequire } from 'node:module';
import * as os from 'node:os';
import * as path from 'node:path';

import type * as TS from 'typescript';

/** `cut`: a `;` or a brace stood before it, so a new statement starts here. */
export type Token = { t: string; line: number; cut: boolean };
type Piece = { text: string; start: number; literal: boolean };

// Loaded when a round is first read: every other landing is checked with no package installed.
let loaded: typeof TS | null = null;
const parser = () => (loaded ??= createRequire(import.meta.url)('typescript') as typeof TS);

const spaces = (s: string) => s.replace(/[^\n]/g, ' ');

/** The leaves of a TypeScript or JavaScript file, or null when it does not parse. */
function parsed(text: string, f: string): Piece[] | null {
  const ts = parser();
  const kind = /\.[cm]?ts$/.test(f) ? ts.ScriptKind.TS : ts.ScriptKind.TSX;
  const sf = ts.createSourceFile(f, text, ts.ScriptTarget.Latest, true, kind);
  if ((sf as unknown as { parseDiagnostics?: unknown[] }).parseDiagnostics?.length) return null;
  const literal = new Set([ts.SyntaxKind.StringLiteral, ts.SyntaxKind.NoSubstitutionTemplateLiteral, ts.SyntaxKind.TemplateHead, ts.SyntaxKind.TemplateMiddle, ts.SyntaxKind.TemplateTail, ts.SyntaxKind.RegularExpressionLiteral]);
  const out: Piece[] = [];
  const visit = (n: TS.Node): void => {
    if (n.kind >= ts.SyntaxKind.FirstJSDocNode && n.kind <= ts.SyntaxKind.LastJSDocNode) return;
    const kids = n.getChildren(sf);
    if (kids.length) return kids.forEach(visit);
    const start = n.getStart(sf);
    let said = text.slice(start, n.end);
    if (n.kind === ts.SyntaxKind.StringLiteral || n.kind === ts.SyntaxKind.NoSubstitutionTemplateLiteral) said = `"${said.slice(1, -1)}"`;
    if (said) out.push({ text: said, start, literal: literal.has(n.kind) });
  };
  visit(sf);
  return out;
}

const DOUBLE = String.raw`"(?:\\.|[^"\\\n])*"`;
const SINGLE = String.raw`(?<![\p{L}\p{N}_])'(?:\\.|[^'\\\n])*'`;
/** Any other language: its strings, then its comments, whichever opens first. */
function scanned(text: string, f: string): Piece[] {
  const [strings, comments] = /\.(md|txt|html?|xml|plist|svg)$/.test(f) ? ['', '<!--[^]*?-->']
    : /\.sql$/.test(f) ? [String.raw`"[^"\n]*"|'(?:''|[^'\n])*'`, String.raw`--.*|/\*[^]*?\*/`]
    : /\.(sh|bash|zsh|ya?ml)$|(^|\/)Dockerfile$/.test(f) ? [`${DOUBLE}|${SINGLE}`, String.raw`(?<![^\s;&|(])#.*`]
    : /\.(py|rb|toml|podspec|properties)$|(^|\/)(Podfile|Gemfile|Makefile)$/.test(f) ? [`${DOUBLE}|${SINGLE}`, '#.*']
    : [`${DOUBLE}|${SINGLE}`, String.raw`//.*|/\*[^]*?\*/|<!--[^]*?-->`];
  const out: Piece[] = [];
  let at = 0;
  for (const m of text.matchAll(new RegExp(`${strings ? `(?<string>${strings})|` : ''}(?:${comments})`, 'gu'))) {
    out.push({ text: text.slice(at, m.index), start: at, literal: false });
    if (m.groups?.string) out.push({ text: m[0], start: m.index, literal: true });
    at = m.index + m[0].length;
  }
  out.push({ text: text.slice(at), start: at, literal: false });
  return out;
}

/** A file's tokens, or null when its language's parser cannot read it. */
export function tokens(text: string, f: string): Token[] | null {
  const pieces = /\.[cm]?[jt]sx?$/.test(f) ? parsed(text, f) : scanned(text, f);
  if (!pieces) return null;
  const raw: (Token & { code: boolean })[] = [];
  let line = 0;
  let from = 0;
  for (const p of pieces) {
    const said = p.literal ? p.text.replace(/\/\*[^]*?\*\/|<!--[^]*?-->/g, spaces) : p.text;
    for (const m of said.matchAll(/\$\{|[\p{L}\p{N}_$]+|\s+|[^]/gu)) {
      const space = /^\s/.test(m[0]);
      if (space && !p.literal) continue;
      const pos = p.start + m.index;
      for (; from < pos; from += 1) if (text[from] === '\n') line += 1;
      raw.push({ t: space ? ' ' : m[0], line, cut: false, code: !p.literal });
    }
  }
  const out: Token[] = [];
  let cut = true;
  for (let i = 0; i < raw.length; i += 1) {
    const { t, code, line: l } = raw[i];
    const next = raw[i + 1];
    const empty = code && t === '{' && next?.code && next.t === '}';
    if (empty) i += 1;
    if (empty || (code && t === ';')) {
      cut = true;
      continue;
    }
    if (code && t === ',' && next?.code && /^[)\]}]$/.test(next.t)) continue;
    const brace = code && (t === '{' || t === '}');
    out.push({ t, line: l, cut: cut || brace });
    cut = brace;
  }
  return out;
}

/** The tokens as one string, so a run of them is found wherever the lines break. */
export const stream = (of: Token[]) => `\n\u0002\n${of.map((x) => `${x.t}\n`).join('')}\u0003\n`;
export const isWord = (t: string) => /[\p{L}\p{N}_$]/u.test(t);

/** How often a run stands in a stream. */
export function count(where: string, run: string): number {
  let n = 0;
  for (let i = where.indexOf(run); i >= 0; i = where.indexOf(run, i + 1)) n += 1;
  return n;
}

export type Unit = { a: number; b: number; run: string };
/** The run from token `a` up to `b`, the spaces at a string's line ends aside. */
export function unit(of: Token[], a: number, b: number): Unit | null {
  let [x, y] = [a, b];
  while (x < y && of[x].t === ' ') x += 1;
  while (y > x && of[y - 1].t === ' ') y -= 1;
  return x < y ? { a: x, b: y, run: `\n${of.slice(x, y).map((k) => `${k.t}\n`).join('')}` } : null;
}

/** The file's lines, or its statements, as runs. */
export function units(of: Token[], by: 'line' | 'statement'): Unit[] {
  const out: Unit[] = [];
  let a = 0;
  for (let i = 1; i <= of.length; i += 1) {
    if (i < of.length && (by === 'line' ? of[i].line === of[i - 1].line : !of[i].cut)) continue;
    const u = unit(of, a, i);
    if (u) out.push(u);
    a = i;
  }
  return out;
}

/** What one list of tokens changed into another: [from, to) in each. */
export type Hunk = { a0: number; a1: number; b0: number; b1: number };

/** One token a line, in files git can compare. */
function onDisk<T>(lists: string[][], use: (paths: string[]) => T): T {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'code-tokens-'));
  try {
    return use(lists.map((l, i) => {
      const p = path.join(dir, String(i));
      fs.writeFileSync(p, l.map((t) => `${t}\n`).join(''));
      return p;
    }));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
const git = (args: string[], worst: number): string => {
  const r = spawnSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 28 });
  if (r.status === null || r.status < 0 || r.status > worst) throw new Error(`git ${args[0]} failed: ${r.stderr}`);
  return r.stdout;
};

export function hunks(a: Token[], b: Token[]): Hunk[] {
  const out = onDisk([a.map((x) => x.t), b.map((x) => x.t)], ([x, y]) => git(['diff', '--no-index', '--no-ext-diff', '--no-textconv', '--text', '--no-color', '--diff-algorithm=myers', '-U0', x, y], 1));
  return [...out.matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)].map((m) => {
    const side = (at: string, n: string | undefined) => {
      const len = n === undefined ? 1 : Number(n);
      const from = len ? Number(at) - 1 : Number(at); // an empty side names the line before it
      return [from, from + len];
    };
    const [[a0, a1], [b0, b1]] = [side(m[1], m[2]), side(m[3], m[4])];
    return { a0, a1, b0, b1 };
  });
}

/** `mine` with what `theirs` changed since `base` merged in; where both changed one place, mine stands, or both do. */
export const merged = (mine: string[], base: string[], theirs: string[], clash: 'ours' | 'union') =>
  onDisk([mine, base, theirs], ([x, y, z]) => git(['merge-file', '-p', '--quiet', `--${clash}`, x, y, z], 127));
