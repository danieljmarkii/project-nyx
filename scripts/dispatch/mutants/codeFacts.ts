// What is read from the code, never from a facts file (codeFacts.test.ts).
import type { Mutant } from '../mutants.ts';

const F = 'codeFacts.ts';
export const CODE_FACTS: Mutant[] = [
  { check: 'a comment holds no key', file: F, from: '.replace(/\\/\\/.*$/gm, \'\')', to: '' },
  { check: 'the allowlist-read keys include the engine keys', file: F, from: '[...a, ...b]', to: '[...a]' },
  { check: 'half the allowlist keys are not the keys', file: F, from: 'return a && b && a.length && b.length ? [...new Set([...a, ...b])] : undefined;', to: 'return a && a.length ? [...new Set([...a, ...(b ?? [])])] : undefined;' },
  { check: 'an empty list is not read', file: F, from: 'a && b && a.length && b.length ?', to: 'a && b ?' },
  { check: 'a key in both lists counts once', file: F, from: '[...new Set([...a, ...b])]', to: '[...a, ...b]' },
  { check: 'main is fetched before its ledger is read', file: F, from: "  if (o.fetch && tried(() => run(['fetch', '--quiet', 'origin', 'main'])) === undefined) return {};\n", to: '' },
  { check: 'a fetch that fails is not read, whatever older copy there is', file: F, from: ' === undefined) return {};\n', to: ') void 0;\n' },
  { check: "with no fetch, main's copy comes before this checkout's", file: F, from: "tried(() => of(run(['show', `origin/main:${file}`]))) ?? (o.fetch ? undefined : tried(() => of(fs.readFileSync(path.join(ROOT, file), 'utf8'))))", to: "(o.fetch ? undefined : tried(() => of(fs.readFileSync(path.join(ROOT, file), 'utf8')))) ?? tried(() => of(run(['show', `origin/main:${file}`])))" },
  { check: "with no copy of main, this checkout's ledger stands in", file: F, from: " ?? (o.fetch ? undefined : tried(() => of(fs.readFileSync(path.join(ROOT, file), 'utf8'))))", to: '' },
  { check: 'a ledger nobody could read is never an empty one', file: F, from: 'why: r.why }))),', to: 'why: r.why }))) ?? [],' },
  { check: 'every line of the ledger counts', file: F, from: 'rollbacks.map((r) =>', to: 'rollbacks.slice(0, 1).map((r) =>' },
  { check: 'an undone merge keeps its reason', file: F, from: 'why: r.why }', to: 'why: undefined }' },
  { check: 'a file that is not there is not read, and nothing crashes', file: F, from: '  if (!fs.existsSync(file)) return undefined;\n', to: '' },
  // The lib/ files production runs, against the deploy's own list (codeFacts.test.ts).
  { check: 'an import quoted in a comment is none', file: F, from: ".replace(COMMENT, '').matchAll(IMPORT)", to: '.matchAll(IMPORT)' },
  { check: 'a file reached through another counts', file: F, from: 'if (hit && !files.includes(hit)) files.push(hit);', to: "if (hit && !files.includes(hit) && file.endsWith('index.ts')) files.push(hit);" },
  { check: 'a component is found with no extension', file: F, from: ', `${at}.tsx`, path.join', to: ', path.join' },
  { check: "so is a folder's index", file: F, from: ", path.join(at, 'index.ts')].find", to: '].find' },
  { check: 'a bare import and a dynamic one count', file: F, from: '\\b(?:from|import)\\s*\\(?\\s*', to: '\\bfrom\\s*' },
  { check: 'only what is under lib/ is listed', file: F, from: ".filter((f) => f.startsWith('lib/')).sort();", to: '.sort();' },
  { check: 'a checkout with no function is not one that runs nothing', file: F, from: 'if (!files.length) return undefined;', to: '' },
  { check: 'nor is one with no functions folder', file: F, from: 'if (!fs.existsSync(dir)) return undefined;\n  const isFile', to: 'if (!fs.existsSync(dir)) return [];\n  const isFile' },
  // What main says now, where a dispatcher's own checkout may be days old.
  { check: 'main is fetched once, and only when asked', file: F, from: 'if (o.fetch && tried(', to: 'if (tried(' },
  { check: "once main could be read, this checkout's copy never stands in", file: F, from: '?? (o.fetch ? undefined : tried(', to: '?? (tried(' },
  { check: 'the first public build is read from main', file: F, from: 'read(GATE, (text) => {\n', to: "tried(() => {\n      const text = fs.readFileSync(path.join(ROOT, GATE), 'utf8');\n" },
  { check: 'one that nobody could read is not one that has not shipped', file: F, from: "says === undefined ? undefined : says === 'true'", to: "says === 'true'" },
  { check: 'a line in a comment is not the constant', file: F, from: '/^export const PUBLIC_BUILD_SHIPPED', to: '/export const PUBLIC_BUILD_SHIPPED' },
  { check: 'nor is something to work out', file: F, from: '= (true|false);/m', to: '= (\\w+)/m' },
  { check: "the PM's later yes is read from main", file: F, from: 'read(GO, (text) => {\n', to: "tried(() => {\n      const text = fs.readFileSync(path.join(ROOT, GO), 'utf8');\n" },
  { check: 'it is the line that says so, not a comment', file: F, from: '/^export const ONE_GO_AFTER_PUBLIC', to: '/export const ONE_GO_AFTER_PUBLIC' },
  { check: 'and no yes is none', file: F, from: 'return on && issue ? { on, issue } : undefined;', to: "return { on: on ?? '', issue: issue ?? '' };" },
];
