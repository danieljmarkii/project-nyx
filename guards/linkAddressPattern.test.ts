// One address pattern serves the field and the database
// (docs/nyx-links-requirements.md §3.2 item 3, §7.1, §7.4; criterion 7).
//
// `lib/linkAddress.ts` owns `LINK_ADDRESS_PATTERN`. Every migration CHECK that
// judges a link's address must carry that string verbatim with `~` (never
// `~*`: case is spelled out in the pattern), so the field and the CHECK can
// never drift apart. PR-01 ([CUL-3179], migration 132, `event_links.url`)
// landed the first; PR-07 ([CUL-3188], migration 133, `food_items.link_url`)
// the second. A future pending column is asserted EMPTY
// (C-32's mirror): the PR that adds the CHECK reds this guard and moves its
// entry from PENDING to LANDED, so the rule is live from its first use.
//
// Also here: the link modules never log, report or track. An address can be
// the key to the clip (§6), and these modules hold nothing but addresses.

import fs from "node:fs";
import path from "node:path";

import { LINK_ADDRESS_MAX, LINK_ADDRESS_PATTERN } from "../lib/linkAddress";
import { blankComments } from "./blankComments";

const ROOT = path.join(__dirname, "..");
const MIGRATIONS = path.join(ROOT, "supabase", "migrations");

interface Column {
  table: string;
  column: string;
  issue: string;
}

const PENDING: readonly Column[] = [
];
const LANDED: readonly Column[] = [
  { table: "event_links", column: "url", issue: "CUL-3179 (PR-01, migration 132)" },
  { table: "food_items", column: "link_url", issue: "CUL-3188 (PR-07, migration 133)" },
];

function migrations(): { file: string; sql: string }[] {
  return fs
    .readdirSync(MIGRATIONS)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .map((file) => ({
      file,
      sql: fs.readFileSync(path.join(MIGRATIONS, file), "utf8"),
    }));
}

/** Every regex test on the column in one migration's SQL, when it names the table. */
function checksIn(sql: string, col: Column): { op: string; literal: string }[] {
  if (!new RegExp(`\\b${col.table}\\b`).test(sql)) return [];
  // A plain '…' literal is read and compared. Any other spelling after the
  // operator (E'…', $$…$$, a function call) cannot be read here, so it is
  // recorded as unreadable and fails the comparison rather than passing unseen.
  const out: { op: string; literal: string }[] = [];
  const re = new RegExp(`\\b${col.column}\\s*(~\\*?)\\s*(\\S)`, "g");
  for (const m of sql.matchAll(re)) {
    const start = (m.index ?? 0) + m[0].length - 1;
    const plain = /^'((?:[^']|'')*)'/.exec(sql.slice(start));
    const literal = plain ? plain[1].replace(/''/g, "'") : `<unreadable: ${sql.slice(start, start + 12)}>`;
    out.push({ op: m[1], literal });
  }
  return out;
}

/** Every regex test on the column across the migrations. */
function regexChecks(col: Column): { file: string; op: string; literal: string }[] {
  return migrations().flatMap(({ file, sql }) => checksIn(sql, col).map((c) => ({ file, ...c })));
}

describe("one address pattern serves the field and the database", () => {
  it("reads migrations at all (non-vacuity)", () => {
    expect(migrations().length).toBeGreaterThan(100);
  });

  // A loop, not it.each: with nothing pending the list is empty, and it.each
  // throws on an empty table.
  it("every PENDING column has no address CHECK yet; its PR lands it and moves the entry to LANDED", () => {
    for (const col of PENDING) {
      expect(regexChecks(col)).toEqual([]);
    }
  });

  it("every LANDED column checks with LINK_ADDRESS_PATTERN verbatim, under `~`, with the length cap", () => {
    for (const col of LANDED) {
      const checks = regexChecks(col);
      expect(checks.length).toBeGreaterThan(0);
      for (const c of checks) {
        expect(c.op).toBe("~");
        expect(c.literal).toBe(LINK_ADDRESS_PATTERN);
      }
      const lengthCap = new RegExp(
        `char_length\\(\\s*${col.column}\\s*\\)\\s*<=\\s*${LINK_ADDRESS_MAX}`,
      );
      expect(migrations().some(({ sql }) => lengthCap.test(sql))).toBe(true);
    }
  });

  it("the guard reads a CHECK, and an unreadable spelling fails (detector proof)", () => {
    const col: Column = { table: "event_links", column: "url", issue: "detector" };
    expect(checksIn(`CREATE TABLE event_links (url text CHECK (url ~ '${LINK_ADDRESS_PATTERN}'));`, col)).toEqual([
      { op: "~", literal: LINK_ADDRESS_PATTERN },
    ]);
    expect(checksIn(`CREATE TABLE event_links (url text CHECK (url ~* '^https?://'));`, col)).toEqual([
      { op: "~*", literal: "^https?://" },
    ]);
    const escaped = checksIn(`ALTER TABLE event_links ADD CHECK (url ~ E'^https?://');`, col);
    expect(escaped).toHaveLength(1);
    expect(escaped[0].literal).not.toBe(LINK_ADDRESS_PATTERN);
    expect(checksIn(`CHECK (url ~ $p$^https$p$)`, { ...col, table: "CHECK" })[0].literal).toMatch(/^<unreadable/);
    expect(checksIn(`CREATE TABLE pets (url text CHECK (url ~ 'x'));`, col)).toEqual([]);
  });
});

const LINK_MODULES = [
  "lib/linkAddress.ts",
  "lib/linkHosts.ts",
  "lib/linkPage.ts",
  "lib/clipName.ts",
];
const SINKS =
  /\bconsole\s*\.|\blogger\b|\bSentry\b|captureException|captureMessage|\btrack(Event)?\s*\(|\banalytics\b|from\s+'[^']*(analytics|crash|logger|sentry)[^']*'/;

describe("the link modules never log an address", () => {
  it.each(LINK_MODULES)("%s holds no log, crash or analytics call", (rel) => {
    const code = blankComments(fs.readFileSync(path.join(ROOT, rel), "utf8"));
    expect(code).not.toMatch(SINKS);
  });

  it("the scan sees a sink (detector proof)", () => {
    expect(blankComments(`console.warn('bad link', address);`)).toMatch(SINKS);
    expect(blankComments(`import { track } from './analytics';`)).toMatch(
      SINKS,
    );
  });
});
