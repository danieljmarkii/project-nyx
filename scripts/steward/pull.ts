// One PR as GitHub holds it (CUL-2925, shared for CUL-2994): rollback-cli.ts reads a
// rollback's body and the reverted PR with it; selfMerge-cli.ts reads the body whose
// `Review:` lines decide the merge. Never a file the session saved: the body GitHub holds
// is the one the PM sees.

import { spawnSync } from 'node:child_process';

export type Pull = { title: string; body: string | null; state?: string; merged?: boolean; mergeable?: boolean | null; base?: { ref?: string }; head: { sha: string; ref: string; repo?: { full_name?: string } | null }; merge_commit_sha: string | null };

/** One PR as GitHub holds it, through the `gh api` merge-check already uses; a string says why not. */
export function readPull(repo: string, n: number): Pull | string {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return `no repository to read it from (${repo || 'none'})`;
  if (!Number.isInteger(n) || n < 1) return `#${n} is no PR number`;
  const r = spawnSync('gh', ['api', `repos/${repo}/pulls/${n}`], { encoding: 'utf8', maxBuffer: 1 << 26 });
  if (r.error || r.status !== 0) return (r.stderr || r.error?.message || `gh exited ${r.status}`).trim().slice(0, 160);
  let p: unknown;
  try {
    p = JSON.parse(r.stdout);
  } catch {
    return 'gh returned no JSON';
  }
  const q = p as Partial<Pull> & { number?: unknown };
  if (q.number !== n || typeof q.title !== 'string' || !(q.body === null || typeof q.body === 'string') || typeof q.head?.sha !== 'string' || typeof q.head?.ref !== 'string') {
    return `gh returned no PR #${n}`;
  }
  return q as Pull;
}
