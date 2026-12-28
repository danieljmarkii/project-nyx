// The one way this repo's scripts reach Linear (CUL-2909; shared since CUL-3355, when the
// grooming pull needed the same call). cli.ts's header says where the key lives and why curl.

import { spawnSync } from 'node:child_process';
import type { Gql } from './api.ts';

const ENDPOINT = 'https://api.linear.app/graphql';

// curl's config syntax: inside double quotes only `\\` and `"` need escaping, and
// JSON.stringify has already escaped every newline in the body.
const quoted = (value: string): string => `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

/** `seconds` is the longest one call may take: a hook has less time to give than a person. */
export const gqlWithin = (seconds: number): Gql => async (query, variables) => {
  // Everything goes to curl as a config on stdin, never as arguments: a key in argv shows
  // in the process list, and in the message of the error a failed command throws.
  const config = [`url = ${quoted(ENDPOINT)}`, 'request = "POST"', 'header = "content-type: application/json"'];
  // A personal key goes bare; Linear refuses one sent as `Bearer`.
  if (process.env.LINEAR_API_KEY) config.push(`header = ${quoted(`Authorization: ${process.env.LINEAR_API_KEY}`)}`);
  config.push(`data-binary = ${quoted(JSON.stringify({ query, variables }))}`);
  const result = spawnSync('curl', ['-sS', '--max-time', String(seconds), '--config', '-'], { input: config.join('\n'), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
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

export const gql: Gql = gqlWithin(60);
