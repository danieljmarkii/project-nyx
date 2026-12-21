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

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { run, UsageError, USAGE, type Gql } from './api.ts';

const ENDPOINT = 'https://api.linear.app/graphql';

// curl's config syntax: inside double quotes only `\\` and `"` need escaping, and
// JSON.stringify has already escaped every newline in the body.
const quoted = (value: string): string => `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

const gql: Gql = async (query, variables) => {
  // Everything goes to curl as a config on stdin, never as arguments: a key in argv shows
  // in the process list, and in the message of the error a failed command throws.
  const config = [`url = ${quoted(ENDPOINT)}`, 'request = "POST"', 'header = "content-type: application/json"'];
  // A personal key goes bare; Linear refuses one sent as `Bearer`.
  if (process.env.LINEAR_API_KEY) config.push(`header = ${quoted(`Authorization: ${process.env.LINEAR_API_KEY}`)}`);
  config.push(`data-binary = ${quoted(JSON.stringify({ query, variables }))}`);
  const result = spawnSync('curl', ['-sS', '--max-time', '60', '--config', '-'], { input: config.join('\n'), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (result.error) throw new Error(`Linear could not be reached: curl did not run (${result.error.name})`);
  if (result.status !== 0) throw new Error(`Linear could not be reached: curl exit ${result.status}: ${result.stderr.trim().slice(0, 300)}`);
  const raw = result.stdout;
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
