// What a row's plan names (CUL-2993, moved here for CUL-2994): the reviews it names and the
// files it says it writes. The replay (candidateMerge.ts) and the merge gate (selfMerge.ts)
// read a plan the same way, so a plan cannot pass one and fail the other.
//
// Pure: no I/O. How each reader errs loud is in candidateMerge.ts's header ("HOW IT READS").

export type Review = 'adversarial-reviewer' | 'rls-privacy-reviewer' | 'code-reviewer' | 'pm-feature-review' | 'vet-report-cold-read';

export const sentences = (t: string) => t.split(/(?<=[.;])\s+(?=[A-Z*`(])|\n+/).map((s) => s.trim()).filter(Boolean);

// ---- the parts of a plan -------------------------------------------------------------------
export const REVIEW_NAMES: [Review, RegExp][] = [
  ['adversarial-reviewer', /adversarial(-reviewer|\s+(pass|review))/i],
  ['rls-privacy-reviewer', /rls-privacy-reviewer|\bprivacy (pass|review(er)?)\b/i],
  ['code-reviewer', /code-reviewer|\bcode review\b/i],
  ['pm-feature-review', /pm-feature-review|\bproduct review\b/i],
  ['vet-report-cold-read', /vet-report-cold-read|\bcold read\b/i],
];

// A part opens on a bold head at a line's start (`**Files.**`, `**Reviewers:**`) and runs
// to the next bold head that opens a line with no list marker, or to the comment's end.
// Every such part, in order: an amended plan's second Reviews part counts as much as its first
// (adversarial pass 1, CUL-2994), so the reviews named are their union.
function part(plan: string, head: RegExp): string | null {
  const out: string[] = [];
  let open = false;
  let found = false;
  for (const l of plan.split('\n')) {
    const bold = /^\s*\*\*([^*\n]+)\*\*/.exec(l);
    if (bold) {
      open = head.test(bold[1]);
      if (open) {
        found = true;
        out.push(l.slice(bold.index + bold[0].length));
        continue;
      }
    }
    if (/^<!-- comment |^\s*(---+|\*\*\*+)\s*$/.test(l)) open = false;
    if (open) out.push(l);
  }
  return found ? out.join('\n') : null;
}

/** The plan's **Reviews.** part, or null when it has none. */
export function reviewsPart(plan: string): string | null {
  return part(plan, /^Review(s|ers)?\b/i);
}

// The merge gate reads every review a plan mentions anywhere, in plain words too ("PM feature
// review", "RLS reviewer", "the Biostatistician's falsification"): naming one more holds more
// (adversarial pass 2, CUL-2994). The replay keeps namedReviews below.
const GATE_NAMES: [Review, RegExp][] = [
  ['adversarial-reviewer', /adversarial|falsif|biostatistic/i],
  ['rls-privacy-reviewer', /\brls\b|privacy[- ](pass|review)/i],
  ['code-reviewer', /code[- ]review/i],
  ['pm-feature-review', /pm[- ]feature|feature[- ]review|product[- ]review|pm[- ]review/i],
  ['vet-report-cold-read', /cold[- ]read|vet[- ]report[- ]cold/i],
];
export function gateReviews(plan: string): Review[] {
  return GATE_NAMES.filter(([r, re]) => re.test(plan) || namedReviews(plan).includes(r)).map(([r]) => r);
}

/** Each plan sentence that speaks of a review none of GATE_NAMES places ("the clinical
 *  audit", "a red-team"): the gate cannot tell which review it requires, so it holds. */
const REVIEW_WORD = /\breview(s|ed|er|ers|ing)?\b|\baudit|\bred[- ]team|falsif|\bsecond look\b/i;
// A plan's own title may say when it was written ("**Plan, revised after review**", #1862), and
// asks for no review there: those words alone, right behind "plan" and nowhere else on the line,
// since a plan on one line says what it asks for on the line it opens (CUL-3367). "Revised after
// review by the vet" goes on to say whose, so it may be one still to come.
const WRITTEN_AFTER = /^(\s*(?:\*\*|#{1,6} ))(?:(?:revised|updated|amended) plan,?|(?:(?:revised|updated|amended|new|second|third) )?plan[,(: ]+(?:revised|updated|amended)) after (?:the |its |both )?reviews?(?=\s*(?:\*\*|[.()]|round \d|$))/gim;
const untitled = (plan: string) => plan.replace(WRITTEN_AFTER, '$1plan');
// A file's name (`docs/app-review-notes.md`) and a link's address ask for nothing. A link's own words
// do, so its address goes before the file names, which would take `review](docs/a.md` as one.
// `clinical-reviewer.md` on its own is somebody's name.
const unlinked = (s: string) => s.replace(/\]\([^)\s]*\)|https?:\/\/[^\s)>]+/g, ' ').replace(A_FILE, (m) => (/^[\w-]*reviewer\.md$/i.test(m) ? m : ' '));
// Beside a review the gate knows (`@@` from here on), one it does not: what is left once the known
// one's own doing is out ("reviewed by the code-reviewer", "the rls-privacy-reviewer audits").
const KNOWN = new RegExp([...GATE_NAMES, ...REVIEW_NAMES].map(([, re]) => `(?:${re.source})\\w*(?:[- ]review(?:ers?|s)?\\b)?`).join('|'), 'gi');
const ITS_OWN = /\b(?:audit\w*|red[- ]team\w*|review(?:s|ed)?|second look) by:?[\s`*]*(?:(?:the|an?|one|fresh|isolated|un-anchored|[\w-]+['’]s),?\s+){0,4}[`*]*@@|@@[`*]* (?:audits?|red[- ]teams?)\b|@@[`*]* \((?:an? )?(?:[\w-]+ )?red[- ]team\)/gi;
// What an audit wrote or found ("the audit trail", "the codebase audit's finding") is no review to come.
const AUDIT = String.raw`(?<![/.]|\bcodebase )\baudit(?! (?:trail|log|table|finding)s?\b)`;
const KIND = String.raw`\b(?:clinical|security|medical|legal|vet|design|copy|voice|accessibility|statistical|data)[- ]review(?:er)?s?\b`;
// One named by its kind and then its name, "clinical review (`adversarial-reviewer`)", is one review.
const SAID_TWICE = new RegExp(String.raw`${KIND}(?: is (?:mandatory|required))? \([*\x60]*@@[*\x60]*\)(?! by\b)`, 'gi');
const ANOTHER = new RegExp(String.raw`${AUDIT}|\bred[- ]team|\breview(?:s|ed)? by\b|${KIND}|\bsecond look\b|\bvet(?:['’]s)? read\b`, 'i');
// A later comment may end by saying that who reads it stays as the plan had it ("The approach and
// the reviewers did not change.", #1949), which asks for nobody new (CUL-3708). It is left out only
// where nothing can make it ask for somebody (adversarial passes 1 and 2):
//   - it points at a list somewhere else, so the text opens on the plan itself, never an amended
//     one, and that first comment's Reviews part names its reviewers;
//   - it is the last paragraph, under no heading or colon, so nothing beside it takes it back;
//   - the plan speaks of no person, sign-off or merge. No pattern here places a person, and this
//     sentence was all that held such a plan. A person in words this misses, in a plan that never
//     speaks of its merge ("Nick reads the copy."), opens, as it does on a plan without the note.
const SAME_READERS = /\n[ \t]*\nThe (?:(?:approach|scope|files|file list|tests)(?:,? and |, )(?:the )?)*reviewers (?:did not change|have not changed|are unchanged)\.(?: No [\w ]+ was added\.)?\s*$/;
const SOMEBODY = /\b(?:pm|humans?|persons?|people|somebody|someone|vets?|veterinar\w*|clinic\w*|doctors?|dr|chen|lawyers?|attorneys?|counsel|designers?|experts?|sign\w*[- ](?:\w+ )?offs?|signoffs?|approv\w*|merg\w*)\b|```|~~~|<!--(?! comment )/i;
function sameReaders(plan: string): string {
  const note = SAME_READERS.exec(plan);
  if (!note || !/^\s*\*\*Plan\.?\*\*/.test(plan) || SOMEBODY.test(plan)) return plan;
  const before = plan.slice(0, note.index);
  const later = before.indexOf('\n**Plan');
  if (later < 0 || /(?::|\*\*)\s*$/.test(before)) return plan;
  return namedReviews(reviewsPart(before.slice(0, later))).length ? before : plan;
}
export function unplacedReviews(plan: string): string[] {
  return sentences(untitled(sameReaders(plan))).filter((s) => {
    const rest = s.replace(KNOWN, '@@');
    return rest === s ? REVIEW_WORD.test(unlinked(s)) : ANOTHER.test(unlinked(rest).replace(ITS_OWN, ' ').replace(SAID_TWICE, ' '));
  });
}

export function namedReviews(plan: string | null): Review[] {
  if (!plan) return [];
  const text = reviewsPart(plan)?.trim() || plan;
  return REVIEW_NAMES.filter(([, re]) => re.test(text)).map(([r]) => r);
}

// ---- the files a plan names ------------------------------------------------------------
const FILE_TOKEN = /[\w@.[\]()$+-]*(?:\/[\w@.[\]()$+-]+)*\.(?:tsx?|jsx?|mjs|json|md|sql|sh|ya?ml|html|txt|toml|patch|swift|podspec|m|h|kt|gradle|plist)\b/g;
// The same, never opening on a bracket: `review(docs/a.md)` is a word, then a file.
const A_FILE = new RegExp(FILE_TOKEN.source.replace('[\\w@.[\\]()$+-]*', '[\\w@.$+-]*'), 'g');
// A native module or config plugin lives under modules/ or plugins/ (CUL-3284): a path there
// is from the root, so it names that file alone and never a same-named file elsewhere.
const ROOTS = /^(app|components|constants|hooks|lib|store|supabase|widgets|scripts|guards|docs|modules|plugins|\.claude|\.github|patches|e2e)\//;
const UNTOUCHED = /\b(nothing in|untouched|not touched|not edited|no change to|no edit to|neither file|is not edited|stays? as (it is|is)|not changed|out of scope|stays? out|do not touch|don't touch|left alone|will not edit|won't edit|needs no change|outside my lane|not in this row|not this row's)\b|\bOptions?:/i;
const base = (f: string) => f.slice(f.lastIndexOf('/') + 1);
const dir = (f: string) => f.slice(0, f.lastIndexOf('/') + 1);
const stem = (f: string) => base(f).split('.')[0];
export const isTest = (f: string) => /\.test\.[jt]sx?$/.test(f);

// Parts that name files the row reads or leaves alone, never ones it writes.
const NOT_WRITTEN = /^(What I (read|found)|Not touched|Untouched|Not in this row|Out of scope|Residual|Scope note|Open PRs|Production today|Other instances|Where the)/i;
function withoutParts(plan: string): string {
  const out: string[] = [];
  let skip = false;
  for (const l of plan.split('\n')) {
    const bold = /^\s*(?:\*\*([^*\n]+)\*\*|__([^_\n]+)__|#{1,6}\s+(.+))/.exec(l);
    if (bold) skip = NOT_WRITTEN.test((bold[1] ?? bold[2] ?? bold[3]).trim());
    if (!skip) out.push(l);
  }
  return out.join('\n');
}

/** The files the plan names as written: the whole plan, a ruling inside it included, but for
 *  the parts and sentences that name what it read or left alone. Folders are prose. */
// The gate's reading (adversarial pass 2): any negation or read word in the sentence ("does
// not touch", "must not change", "which reads") and the files in it are not named as written.
// The words AROUND a path, never the path's own: `report-preview/reads.ts` in a plan's list of
// files hid that whole line, and #1857 waited for the PM over it (CUL-3367).
const NOT_WRITTEN_WORDS = /\b(not|no|never|none|nor|without|n't|cannot|read|reads|reading|untouched|unchanged|leave|leaves|left|keep|keeps|skip|skips)\b|n't\b/i;
const around = (s: string) => s.replace(FILE_TOKEN, ' ');
export function planFiles(plan: string, strict = false): string[] {
  const text = withoutParts(plan);
  const files = new Set<string>();
  for (const s of sentences(text).filter((x) => !UNTOUCHED.test(x) && !(strict && NOT_WRITTEN_WORDS.test(around(x))))) for (const m of s.matchAll(FILE_TOKEN)) files.add(m[0].replace(/^[./]+(?=\w)/, ''));
  return [...files].filter((f) => /\w/.test(stem(f) || base(f)));
}

/** The files a merge changed that its plan did not name. `tests`: how a co-located test of a
 *  named file counts. 'replay' is PR-36's reading; 'gate' (the merge gate, CUL-2994) counts it
 *  only beside a named file it can place in the same folder, never a bare name the diff does
 *  not carry; 'none' counts no test the plan does not name itself. */
export function outsidePlan(changed: string[], plan: string, tests: 'replay' | 'gate' | 'none' = 'replay', strict = false): string[] {
  const files = planFiles(plan, strict);
  const full = files.filter((f) => f.includes('/'));
  // A bare name (`BookingMenuSheet.tsx`) names the one changed file that carries it; a name
  // two changed files share names neither. A partial path (`vetvisits/X.tsx`) is a suffix;
  // a path from the root is the path itself.
  const bare = new Set(files.filter((f) => !f.includes('/')));
  const byBase = new Map<string, number>();
  for (const f of changed) byBase.set(base(f), (byBase.get(base(f)) ?? 0) + 1);
  const named = (f: string) => full.some((n) => n === f || (!ROOTS.test(n) && f.endsWith(`/${n}`))) || (bare.has(base(f)) && byBase.get(base(f)) === 1);
  return changed.filter((f) => {
    if (f.startsWith('docs/sessions/')) return false;
    if (named(f)) return false;
    // A co-located test of a named file: the same folder and the same first word.
    if (isTest(f) && tests !== 'none') {
      const src = files.filter((n) => !isTest(n) && stem(n) === stem(f));
      const here = (n: string) => changed.filter((c) => !isTest(c) && base(c) === n && dir(c) === dir(f)).length === 1;
      if (tests === 'gate' && src.some((n) => (n.includes('/') ? ROOTS.test(n) && dir(n) === dir(f) : here(n)))) return false;
      if (tests === 'replay' && src.some((n) => (n.includes('/') ? (ROOTS.test(n) ? dir(n) === dir(f) : dir(f).endsWith(dir(n))) : here(n) || !changed.some((c) => base(c) === n)))) return false;
    }
    return true;
  });
}
