// The weekly grooming pass's one command (CUL-928). Reads ONE facts file the pass wrote from
// its reads (WeeklyFacts, weekly.ts), and prints the writes to make, in order, then the report
// and the digest. It makes no network call and writes nothing itself.
//
//   node --experimental-strip-types scripts/groom/weeklyCli.ts <facts.json>
//
// Exit 0: writes printed. 2: the facts could not be read or were refused (fix the facts,
// never the rule). 3: the pass is disabled by its kill criterion; make no writes, and say so.

import * as fs from 'node:fs';

import { STANDING_ISSUE, isDisabled, parseMemory, runWeekly, type WeeklyFacts } from './weekly.ts';

const say = (s = '') => process.stdout.write(`${s}\n`);

function main(): number {
  const file = process.argv[2];
  if (!file || !fs.existsSync(file)) {
    say('usage: weeklyCli.ts <facts.json>');
    return 2;
  }
  let facts: WeeklyFacts;
  try {
    facts = JSON.parse(fs.readFileSync(file, 'utf8')) as WeeklyFacts;
    if (isDisabled(parseMemory(facts.standing.description))) {
      say(`${STANDING_ISSUE} says the pass is disabled: ${parseMemory(facts.standing.description).lastPass}`);
      say('No writes. A human decides whether anything replaces it.');
      return 3;
    }
  } catch (e) {
    say(`facts refused: ${(e as Error).message}`);
    return 2;
  }
  let r;
  try {
    r = runWeekly(facts);
  } catch (e) {
    say(`facts refused: ${(e as Error).message}`);
    return 2;
  }
  say(`=== writes (${r.writes.length}, in order) ===`);
  say(JSON.stringify(r.writes.map((w) => ('body' in w ? { ...w, body: `<${w.body === r.report ? 'report' : 'digest'} below>` } : w)), null, 2));
  say('=== report ===');
  say(r.report);
  say('=== digest ===');
  say(r.digest);
  say('=== verdict ===');
  say(`new findings ${r.newFindings} · complete ${r.complete ? 'yes' : 'no'} · killed ${r.killed ? 'yes' : 'no'}`);
  return 0;
}

process.exit(main());
