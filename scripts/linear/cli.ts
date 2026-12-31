// The I/O shell for scripts/linear/api.ts (CUL-2909): argv in, one JSON line out.
//
//   scripts/linear/linear.sh <command> …      (see USAGE in api.ts, or run it bare)
//
// THE KEY. In a cloud session the Linear API key is a network secret on the environment:
// the session's proxy adds the Authorization header, so this file sends none and no key is
// ever in the repo, the chat or the process. Anywhere else, set LINEAR_API_KEY.
//
// curl, not fetch: curl already honours the session's HTTPS proxy and CA bundle, while
// Node's fetch needs NODE_USE_ENV_PROXY set before the process starts.

import { readFileSync, writeFileSync } from 'node:fs';
import { run, UsageError, USAGE } from './api.ts';
import { gql } from './transport.ts';
import { readOwnRecord, rulesUnread } from '../dispatch/record.ts';

const read = (path: string): string => readFileSync(path === '-' ? 0 : path, 'utf8');
// `wx`: an undo file is never written over an earlier one.
const write = (path: string, text: string): void => writeFileSync(path, text, { flag: 'wx' });

// A dispatcher whose chat was shortened writes nothing until it holds its rules again (CUL-3703): what
// was cut says what it may post. In 12 of 77 it wrote first, with the line that says so in front of it.
// Any other session, and any read, goes on.
const [verb, what] = process.argv.slice(2);
const own = verb === 'whoami' || (verb === 'issue' && what === 'get') ? undefined : readOwnRecord(process.env);
const left = own && rulesUnread(own, (name) => readFileSync(new URL(`../../.claude/commands/${name}`, import.meta.url), 'utf8'));
if (left) {
  process.stderr.write(`Nothing was written: ${left} Then run this again.\n`);
  process.exit(1);
}

run(process.argv.slice(2), { gql, read, write }).then(
  (result) => {
    process.stdout.write(`${JSON.stringify(result)}\n`);
  },
  (error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(error instanceof UsageError ? `${message}\n\n${USAGE}\n` : `${message}\n`);
    process.exit(error instanceof UsageError ? 2 : 1);
  },
);
