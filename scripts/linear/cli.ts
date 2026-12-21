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

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { run, UsageError, USAGE, type Gql } from './api.ts';

const ENDPOINT = 'https://api.linear.app/graphql';

const gql: Gql = async (query, variables) => {
  const headers = ['-H', 'content-type: application/json'];
  // A personal key goes bare; Linear refuses one sent as `Bearer`.
  if (process.env.LINEAR_API_KEY) headers.push('-H', `Authorization: ${process.env.LINEAR_API_KEY}`);
  let raw: string;
  try {
    raw = execFileSync('curl', ['-sS', '--max-time', '60', '-X', 'POST', ...headers, '--data-binary', '@-', ENDPOINT], {
      input: JSON.stringify({ query, variables }),
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
  } catch (error) {
    throw new Error(`Linear could not be reached: ${error instanceof Error ? error.message : String(error)}`);
  }
  let parsed: { data?: Record<string, unknown>; errors?: { message: string }[] };
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`Linear answered with something that is not JSON: ${raw.slice(0, 300)}`);
  }
  if (parsed.errors?.length) throw new Error(`Linear refused it: ${parsed.errors.map((e) => e.message).join('; ')}`);
  if (!parsed.data) throw new Error(`Linear answered with no data: ${raw.slice(0, 300)}`);
  return parsed.data;
};

const read = (path: string): string => readFileSync(path === '-' ? 0 : path, 'utf8');

run(process.argv.slice(2), { gql, read }).then(
  (result) => {
    process.stdout.write(`${JSON.stringify(result)}\n`);
  },
  (error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(error instanceof UsageError ? `${message}\n\n${USAGE}\n` : `${message}\n`);
    process.exit(error instanceof UsageError ? 2 : 1);
  },
);
