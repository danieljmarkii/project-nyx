// The CI failure triage pilot's I/O half (CUL-3012), run by ci-rerun.yml's `triage` job.
// Each subcommand is one step's worth, so no step holds both the Claude key and a GitHub
// token (the workflow gives each step only the secret it needs):
//
//   node --experimental-strip-types scripts/ci/failureTriageCli.ts trim <raw.log>
//     Prints the trimmed log Claude reads (failureTriage.ts § trimLog).
//   node --experimental-strip-types scripts/ci/failureTriageCli.ts prompt|schema
//     Prints the prompt, or the JSON schema for `claude --json-schema`.
//   node --experimental-strip-types scripts/ci/failureTriageCli.ts render <claude.json> <run url> <sha> <branch>
//     Prints the one comment, or prints nothing and exits 3 when Claude's answer is not a
//     usable verdict (the post step then posts nothing).

import * as fs from 'node:fs';
import { renderComment, sanitizeTriage, TRIAGE_PROMPT, TRIAGE_SCHEMA, trimLog } from './failureTriage.ts';

const [cmd, ...args] = process.argv.slice(2);

switch (cmd) {
  case 'trim':
    process.stdout.write(trimLog(fs.readFileSync(args[0], 'utf8')));
    break;
  case 'prompt':
    process.stdout.write(TRIAGE_PROMPT);
    break;
  case 'schema':
    process.stdout.write(JSON.stringify(TRIAGE_SCHEMA));
    break;
  case 'render': {
    const [file, url, sha, branch] = args;
    const t = sanitizeTriage(fs.readFileSync(file, 'utf8'));
    if (!t || !url || !sha || !branch) {
      process.stderr.write('no usable verdict in the Claude output; posting nothing\n');
      process.exit(3);
    }
    process.stdout.write(renderComment(t, { url, sha, branch }));
    break;
  }
  default:
    process.stderr.write(`usage: failureTriageCli.ts trim <log> | prompt | schema | render <json> <url> <sha> <branch>\n`);
    process.exit(2);
}
