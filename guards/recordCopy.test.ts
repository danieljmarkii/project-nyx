// The entry screen's Record parts state times, never a cause and never a verdict (CUL-3332;
// docs/nyx-record-requirements.md §9 criteria 7 and 10). A meal beside a vomit is two facts;
// the word that joins them is the claim the page may not make.
//
// HOW. Each file's comments are blanked and its strings are read off the TypeScript AST, so a
// comment explaining the rule is not a hit and a string breaking it is.
//
// BLIND SPOTS: a word assembled at run time, and any file not named here. The page's own guards
// join with the page (spec §8).

import * as fs from 'fs';
import * as path from 'path';
import * as ts from 'typescript';

const ROOT = path.resolve(__dirname, '..');
const FILES = ['components/record/AroundIt.tsx', 'components/record/EntryPager.tsx', 'lib/recordNeighbours.ts'];

const CAUSE = /\b(caus\w*|because|trigger\w*|led to|due to|react\w*|from eating|after eating|linked|related|suspect\w*|blame\w*)\b/i;
const VERDICT = /\b(better|worse|worsen\w*|improv\w*|normal|good|fine|healthy|okay|missed|picky|fussy)\b/i;

function stringsIn(source: string, file: string): string[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node)) return;
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node) || ts.isJsxText(node)) {
      if (node.text.trim() !== '') out.push(node.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

const breaks = (s: string) => CAUSE.test(s) || VERDICT.test(s) || s.includes('!');

it('the detector reads strings and JSX, and not comments', () => {
  const src = "// caused by food\nconst a = `${n} h, probably triggered`; const b = <T>Looks better</T>; const c = 'calm'; const d = 'Done!';";
  expect(stringsIn(src, 'probe.tsx').filter(breaks)).toHaveLength(3);
});

it.each(FILES)('%s names no cause and no verdict, and never shouts', (file) => {
  const strings = stringsIn(fs.readFileSync(path.join(ROOT, file), 'utf8'), file);
  expect(strings.length).toBeGreaterThan(10);
  expect(strings.filter(breaks)).toEqual([]);
});
