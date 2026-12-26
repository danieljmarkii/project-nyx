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

const read = (path: string): string => readFileSync(path === '-' ? 0 : path, 'utf8');
// `wx`: an undo file is never written over an earlier one.
const write = (path: string, text: string): void => writeFileSync(path, text, { flag: 'wx' });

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
