// Who may read a clip or a link (Links PR-04, CUL-3182; spec docs/nyx-links-requirements.md
// §6, criterion 6, GAP-17, T-4).
//
// Nothing reads what a clip or a link shows: no engine, AI read, Ask, the Signal, the recap,
// a coverage line, the vet report or analytics. The only counts are the two §6 names, both
// through `lib/liveClips.ts`. This guard holds that three ways:
//
//   1. THE TABLE. Every source file that names `event_links` is on `PLUMBING` (the links
//      module and the sync plumbing that pushes, pulls, wipes and tombstones it). A new file
//      naming the table reds here. Registering one is a Trust & Safety and Data call, never a
//      way to go green: say in the PR why the file must touch the table itself.
//   2. THE READ. Every file importing the reader (`lib/liveClips`) or the writers
//      (`lib/eventLinks`) is on `PLUMBING` or is one of the two SANCTIONED readers, by name.
//   3. THE BANNED READERS, by name. Each pattern must match at least one real file (or the
//      ban guards nothing), and no banned file's local import closure may reach the links
//      module, so a helper in between cannot carry a read across.
//
// Comments and strings are blanked line-preservingly before the token scan (C-18), so a
// comment that mentions the table is not a reader, and a reader hiding in a template is.

import fs from 'fs';
import path from 'path';
import ts from 'typescript';

const ROOT = path.resolve(__dirname, '..');
const SCAN_DIRS = ['app', 'components', 'hooks', 'lib', 'store', 'widgets', 'supabase/functions'];

/** Files that may name the table: the links module and its sync plumbing. */
const PLUMBING: Record<string, string> = {
  'lib/liveClips.ts': 'the one predicate and the one reader (GAP-18)',
  'lib/eventLinks.ts': 'the writers: add, rename, preview, remove, Undo',
  'lib/sync.ts': 'push, pull, adoption and the removed-log scrub (PR-02)',
  'lib/syncQueue.ts': 'the push queue’s SQL and parent gate (PR-02)',
  'lib/hydration.ts': 'the local wipe and hydration order (PR-02)',
  'lib/localSchema.ts': 'the mirror’s DDL and the wipe set (PR-02)',
  'lib/db.ts': 'the one reversal tombstones a removed log’s items (G4)',
  'lib/linkPreviewRun.ts': 'the record’s preview writes, through the writers',
  'lib/linkCards.ts': 'the card’s words, over a row in hand (a type import)',
  'components/links/LinksSection.tsx': 'the record’s section (PR-04)',
  'components/links/AddToLogSheet.tsx':
    'Add to which log? (PR-15): adds the copied or shared link, and reads the picked log’s own items through the one reader so a duplicate or the cap is refused before the write',
  'lib/logItNow.ts':
    'Log it now (CUL-3247): adds the link the Add to which log? sheet handed over to the one new log the log flow just wrote, through the writers; it reads no item',
  'lib/phoneClips.ts':
    'the phone clip plumbing (PR-13): writes the marker row once its file exists, re-attaches a held clip’s row, and its sweep and sign-out count read which clip FILES a live row still names; it reads no address, title or name',
};

/**
 * Import edges the banned-reader walk does not follow, each named with why (PR-14, CUL-3223).
 * The sync plumbing and the sign-out wipe reach `lib/phoneClips.ts` for the clip FILES' sweep
 * and wipe, which delete files and hand nothing of a row back; every screen reaches sync, so
 * without these the vet report and the Signal would "reach" the writers through the wipe. Only
 * the EDGE is skipped: a banned file importing `lib/phoneClips` itself, or the links module by
 * any other way, still reds. Each edge must exist, or its exemption is stale.
 */
const WIPE_EDGES: readonly (readonly [string, string, string])[] = [
  ['lib/sync.ts', 'lib/phoneClips.ts', 'the post-pull settle of held clip files (C2)'],
  ['lib/session.ts', 'lib/phoneClips.ts', 'the sign-out wipe of clip files and its count (T-12, C2)'],
];

/**
 * The readers the spec sanctions, by name: §6's two counts, and §5.2's Remove confirm count
 * (CUL-3244). Each may import `lib/liveClips` and nothing else of the links module, and never
 * names the table. A row lands each; until then the path is absent and this list states where
 * it will be.
 */
const SANCTIONED: Record<string, string> = {
  'lib/visitClips.ts': 'the visit block’s membership and All N (PR-09)',
  'lib/historyLinksFilter.ts': 'History’s With a video or link count, in logs (PR-10)',
  'lib/removeLinkCounts.ts':
    'the Remove confirm’s count of what goes with a removed log, by source only (CUL-3244): spec §5.2’s last bullet names this count (“…and its 2 videos and links.”), so a removal is never silent about items it takes; it selects no address, title, name or site',
};

/** The banned readers (criterion 6). Each pattern must match a real file. */
const BANNED: { name: string; pattern: RegExp }[] = [
  { name: 'the detection engine', pattern: /^supabase\/functions\/generate-signal\// },
  { name: 'the vomit read', pattern: /^supabase\/functions\/analyze-vomit\// },
  { name: 'the stool read', pattern: /^supabase\/functions\/analyze-stool\// },
  { name: 'Ask, the server', pattern: /^supabase\/functions\/ask\// },
  { name: 'Ask, the phone', pattern: /^lib\/ask(Visit)?\.ts$/ },
  { name: 'the visit summary', pattern: /^supabase\/functions\/summarize-visit\// },
  { name: 'the vet report', pattern: /^supabase\/functions\/(generate-report|render-pdf-page|report-visit-link)\// },
  { name: 'the report on the phone', pattern: /^lib\/(pdf|report[A-Za-z]*)\.ts$/ },
  { name: 'the Signal', pattern: /^lib\/signal[A-Za-z]*\.ts$/ },
  { name: 'the recap', pattern: /^lib\/dailyRecapOffer\.ts$/ },
  { name: 'coverage lines', pattern: /^lib\/[a-z]*[cC]overage\.ts$/ },
  { name: 'analytics and crash reports', pattern: /^lib\/(analytics|crashHandlers)\.ts$/ },
];

/** The links module: a banned file's closure reaching any of these is a read. */
const LINKS_MODULE = /^(lib\/(liveClips|eventLinks|linkCards|linkPreviewRun)\.ts|components\/links\/)/;

const TABLE_RE = /\bevent_links\b/;

function walk(dir: string, out: string[]): void {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(abs, out);
    else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) && !entry.name.endsWith('.d.ts')) out.push(abs);
  }
}

const rel = (abs: string) => path.relative(ROOT, abs).split(path.sep).join('/');

function sourceFile(abs: string): ts.SourceFile {
  const src = fs.readFileSync(abs, 'utf8');
  return ts.createSourceFile(abs, src, ts.ScriptTarget.Latest, true, abs.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
}

/**
 * The file's code with comments blanked line-preservingly and string literals kept (a table
 * name in SQL is a string). Comment ranges come from the parse tree (the trivia ahead of each
 * token), never a scan over raw text, so a `//` inside a template is not read as a comment.
 */
function codeOnly(abs: string): string {
  const sf = sourceFile(abs);
  const src = sf.getFullText();
  const chars = src.split('');
  const blank = (pos: number) => {
    for (const r of ts.getLeadingCommentRanges(src, pos) ?? []) {
      for (let i = r.pos; i < r.end; i += 1) if (chars[i] !== '\n') chars[i] = ' ';
    }
  };
  const visit = (node: ts.Node) => {
    const kids = node.getChildren(sf);
    if (kids.length === 0) blank(node.getFullStart());
    else kids.forEach(visit);
  };
  visit(sf);
  blank(sf.endOfFileToken.getFullStart());
  return chars.join('');
}

function specifiers(abs: string): string[] {
  const out: string[] = [];
  const visit = (node: ts.Node) => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      out.push(node.moduleSpecifier.text);
    } else if (ts.isCallExpression(node) && node.arguments[0] && ts.isStringLiteral(node.arguments[0])
      && (node.expression.kind === ts.SyntaxKind.ImportKeyword
        || (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) {
      out.push((node.arguments[0] as ts.StringLiteral).text);
    }
    node.forEachChild(visit);
  };
  visit(sourceFile(abs));
  return out;
}

function resolve(fromAbs: string, spec: string): string | null {
  if (!spec.startsWith('.')) return null;
  const base = path.resolve(path.dirname(fromAbs), spec);
  const candidates = /\.tsx?$/.test(spec) ? [base] : [`${base}.ts`, `${base}.tsx`, path.join(base, 'index.ts'), path.join(base, 'index.tsx')];
  return candidates.find((c) => fs.existsSync(c) && fs.statSync(c).isFile()) ?? null;
}

function closure(entry: string, skip: readonly (readonly [string, string, string])[] = []): string[] {
  const seen = new Set<string>();
  const stack = [entry];
  while (stack.length) {
    const cur = stack.pop() as string;
    if (seen.has(cur)) continue;
    seen.add(cur);
    for (const s of specifiers(cur)) {
      const r = resolve(cur, s);
      if (!r || seen.has(r)) continue;
      if (skip.some(([from, to]) => rel(cur) === from && rel(r) === to)) continue;
      stack.push(r);
    }
  }
  return [...seen].map(rel);
}

const files: string[] = [];
for (const d of SCAN_DIRS) walk(path.join(ROOT, d), files);

describe('event_links readers (spec §6, criterion 6)', () => {
  it('scans a real tree', () => {
    expect(files.length).toBeGreaterThan(200);
    expect(files.map(rel)).toContain('lib/liveClips.ts');
  });

  it('only the plumbing names the table', () => {
    const naming = files.filter((f) => TABLE_RE.test(codeOnly(f))).map(rel);
    const strangers = naming.filter((f) => !(f in PLUMBING));
    expect(strangers).toEqual([]);
    // Non-vacuity: the reader itself is caught by the scan.
    expect(naming).toContain('lib/liveClips.ts');
  });

  it('only the plumbing and the sanctioned readers import the reader or the writers', () => {
    const importers = files
      .filter((f) => specifiers(f).some((s) => {
        const r = resolve(f, s);
        return r !== null && /^lib\/(liveClips|eventLinks)\.ts$/.test(rel(r));
      }))
      .map(rel);
    expect(importers.filter((f) => !(f in PLUMBING) && !(f in SANCTIONED))).toEqual([]);
    expect(importers).toContain('components/links/LinksSection.tsx');
  });

  it('a sanctioned reader reads through the predicate only, never the table or the writers', () => {
    for (const f of Object.keys(SANCTIONED)) {
      const abs = path.join(ROOT, f);
      if (!fs.existsSync(abs)) continue;
      expect(TABLE_RE.test(codeOnly(abs))).toBe(false);
      const reached = specifiers(abs).map((s) => resolve(abs, s)).filter((r): r is string => r !== null).map(rel);
      expect(reached.filter((r) => /^lib\/eventLinks\.ts$/.test(r))).toEqual([]);
    }
  });

  it('the wipe the walk skips reads no address, title, name or site of a row', () => {
    // The skipped edges trust lib/phoneClips.ts to read only which clip FILES a row names; this
    // holds that claim to its code, so a later read of an address there reds here.
    expect(codeOnly(path.join(ROOT, 'lib/phoneClips.ts')).match(/\b(url|title|label|site_name)\b/g)).toBeNull();
  });

  it('every wipe edge the walk skips is real, and a direct import is never skipped', () => {
    for (const [from, to] of WIPE_EDGES) {
      const abs = path.join(ROOT, from);
      const reached = specifiers(abs).map((s) => resolve(abs, s)).filter((r): r is string => r !== null).map(rel);
      expect({ from, reaches: reached.includes(to) }).toEqual({ from, reaches: true });
    }
    // Non-vacuity: the skip is what turns the report's walk green, so it is doing work...
    expect(closure(path.join(ROOT, 'lib/pdf.ts')).filter((r) => LINKS_MODULE.test(r)).length).toBeGreaterThan(0);
    // ...and only for the edge: starting AT the wipe's caller, the walk still finds the writers.
    expect(closure(path.join(ROOT, 'lib/phoneClips.ts'), WIPE_EDGES)).toContain('lib/eventLinks.ts');
  });

  for (const ban of BANNED) {
    it(`${ban.name} never reaches a clip or a link`, () => {
      const matched = files.map(rel).filter((f) => ban.pattern.test(f));
      // A ban that matches nothing guards nothing.
      expect(matched.length).toBeGreaterThan(0);
      for (const f of matched) {
        expect({ file: f, namesTable: TABLE_RE.test(codeOnly(path.join(ROOT, f))) }).toEqual({ file: f, namesTable: false });
        const leaks = closure(path.join(ROOT, f), WIPE_EDGES).filter((r) => LINKS_MODULE.test(r));
        expect({ file: f, leaks }).toEqual({ file: f, leaks: [] });
      }
    });
  }
});
