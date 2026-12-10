// The origin follows the link on the phone (CUL-3037, Visit summary PR-16; migration 130).
//
// WHAT THE RULE IS. `medications.visit_origin` and `diet_trials.visit_origin` say a row was
// confirmed from a visit summary's proposal ('summary_made' or 'summary_added'). Under the
// S4 split (CUL-3054) a `summary_made` course with no dose logged is left out of the engine's
// quieting uses. On the server, migration 130's trigger keeps the origin from outliving its
// link. The phone has no such trigger, and its push sends the whole row.
//
// WHY IT NEEDS A GUARD. A writer that moves or clears `vet_visit_id` and leaves the local
// origin standing does nothing wrong on its own push: the trigger clears the server's origin
// with the link. The harm comes on the NEXT link write. A course taken off its visit and later
// linked by hand pushes the new link AND the stale origin; both changed, and the trigger keeps
// what it was sent ("a write that changes both keeps both"). That course now reads as saved
// from a summary and stops quieting the findings it should. Each writer looks locally correct,
// so the rule is spelled here: every statement on these two tables that WRITES `vet_visit_id`
// also names `visit_origin`.
//
// HOW IT READS. Every template literal in the app source (tests and guards excepted) that is an
// UPDATE or an upsert and assigns `vet_visit_id`. Its table is the word after UPDATE or INSERT
// INTO. A table spelled `${...}` is treated as one of the two (every interpolated link writer
// today is); a literal table without the column is excused by name below. An INSERT that does
// not assign the link on conflict is not a link move, so plain INSERTs are not scanned.

import * as fs from 'fs';
import * as path from 'path';

const ROOT = path.resolve(__dirname, '..');
const SCANNED_DIRS = ['lib', 'store', 'hooks', 'components', 'app'];

/** Tables with a `vet_visit_id` and no `visit_origin`: excused because the column does not exist. */
const NO_ORIGIN_COLUMN = new Set(['vet_documents', 'vet_appointments', 'vet_visit_attachments', 'care_acknowledgements', 'care_answers']);

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  const abs = path.join(ROOT, dir);
  if (!fs.existsSync(abs)) return out;
  for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
    const rel = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === '__mocks__') continue;
      out.push(...sourceFiles(rel));
    } else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
      out.push(rel);
    }
  }
  return out;
}

export interface LinkWrite {
  file: string;
  line: number;
  table: string;
  namesOrigin: boolean;
}

/** Every link-writing statement in one source text. Exported shape for the fixture tests. */
export function linkWrites(file: string, text: string): LinkWrite[] {
  const out: LinkWrite[] = [];
  const literal = /`([^`]*)`/g;
  let m: RegExpExecArray | null;
  while ((m = literal.exec(text)) !== null) {
    const sql = m[1];
    const assigns = /\bvet_visit_id\s*=\s*(?!\s*=)/i.test(sql.replace(/WHERE[\s\S]*$/i, '')) || /vet_visit_id\s*=\s*excluded\.vet_visit_id/i.test(sql);
    if (!assigns) continue;
    const head = /\b(?:UPDATE|INSERT\s+INTO)\s+(\$\{[^}]*\}|[A-Za-z_]+)/i.exec(sql);
    if (!head) continue;
    const isUpdate = /^\s*UPDATE\b/i.test(sql.trim()) || /ON\s+CONFLICT[\s\S]*DO\s+UPDATE/i.test(sql);
    if (!isUpdate) continue;
    const table = head[1].startsWith('${') ? '${interpolated}' : head[1];
    out.push({
      file,
      line: text.slice(0, m.index).split('\n').length,
      table,
      namesOrigin: /\bvisit_origin\b/.test(sql),
    });
  }
  return out;
}

const ALL = SCANNED_DIRS.flatMap(sourceFiles).flatMap((f) => linkWrites(f, fs.readFileSync(path.join(ROOT, f), 'utf8')));

describe('visit origin writers (CUL-3037)', () => {
  it('finds the link writers it is meant to judge (non-vacuity)', () => {
    const files = new Set(ALL.filter((w) => !NO_ORIGIN_COLUMN.has(w.table)).map((w) => w.file));
    // Derived from the repository's known writers, never from the guard's own output.
    for (const f of ['lib/vetVisits.ts', 'lib/visitDelete.ts', 'lib/sync.ts']) expect(files).toContain(f);
  });

  it('every write of vet_visit_id on medications or diet_trials also writes visit_origin', () => {
    const bad = ALL.filter((w) => !NO_ORIGIN_COLUMN.has(w.table) && !w.namesOrigin);
    expect(bad.map((w) => `${w.file}:${w.line} (${w.table})`)).toEqual([]);
  });

  describe('the detector', () => {
    const one = (sql: string) => linkWrites('x.ts', `const q = \`${sql}\`;`);

    it('flags an interpolated link write that leaves the origin standing', () => {
      expect(one('UPDATE ${t} SET vet_visit_id = NULL, updated_at = ? WHERE id = ?')).toEqual([
        { file: 'x.ts', line: 1, table: '${interpolated}', namesOrigin: false },
      ]);
    });

    it('passes one that names it', () => {
      expect(one('UPDATE medications SET vet_visit_id = ?, visit_origin = ? WHERE id = ?')[0].namesOrigin).toBe(true);
    });

    it('reads an upsert that moves the link', () => {
      const w = one('INSERT INTO diet_trials (id) VALUES (?) ON CONFLICT(id) DO UPDATE SET vet_visit_id=excluded.vet_visit_id');
      expect(w).toEqual([{ file: 'x.ts', line: 1, table: 'diet_trials', namesOrigin: false }]);
    });

    it('ignores a statement that only filters on the link', () => {
      expect(one('UPDATE medications SET status = ? WHERE vet_visit_id = ?')).toEqual([]);
    });

    it('ignores a plain read and a plain insert', () => {
      expect(one('SELECT vet_visit_id FROM medications WHERE vet_visit_id = ?')).toEqual([]);
      expect(one('INSERT INTO medications (id, vet_visit_id) VALUES (?, ?)')).toEqual([]);
    });
  });
});
