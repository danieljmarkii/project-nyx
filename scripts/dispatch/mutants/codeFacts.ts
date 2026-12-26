// What is read from the code, never from a facts file (codeFacts.test.ts).
import type { Mutant } from '../mutants.ts';

const F = 'codeFacts.ts';
export const CODE_FACTS: Mutant[] = [
  { check: 'a comment holds no key', file: F, from: '.replace(/\\/\\/.*$/gm, \'\')', to: '' },
  { check: 'the allowlist-read keys include the engine keys', file: F, from: '[...a, ...b]', to: '[...a]' },
  { check: 'half the allowlist keys are not the keys', file: F, from: 'return a && b && a.length && b.length ? [...new Set([...a, ...b])] : undefined;', to: 'return a && a.length ? [...new Set([...a, ...(b ?? [])])] : undefined;' },
  { check: 'an empty list is not read', file: F, from: 'a && b && a.length && b.length ?', to: 'a && b ?' },
  { check: 'a key in both lists counts once', file: F, from: '[...new Set([...a, ...b])]', to: '[...a, ...b]' },
  { check: 'main is fetched before its ledger is read', file: F, from: "(run(['fetch', '--quiet', 'origin', 'main']), main())", to: 'main()' },
  { check: 'a fetch that fails is not read, whatever older copy there is', file: F, from: "'main']), main())] :", to: "'main']), main()), main] :" },
  { check: "with no fetch, main's copy comes before this checkout's", file: F, from: '[main, () => fs.readFileSync(', to: '[() => fs.readFileSync(' },
  { check: "with no copy of main, this checkout's ledger stands in", file: F, from: ", () => fs.readFileSync(path.join(ROOT, ROLLBACKS), 'utf8')];", to: '];' },
  { check: 'a ledger nobody could read is never an empty one', file: F, from: '  }\n  return undefined;\n}', to: '  }\n  return [];\n}' },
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
];
