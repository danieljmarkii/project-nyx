// An answer typed in dispatch (CUL-3228): what it takes for one to count in the session that asked,
// and each thing that could stand in for it. Every refusal is held by its reason, so a case that is
// refused for some other cause fails here.

import { asksRead, asksShown, codeOf, makeAsk, noteOf, ownAsk, prove, readAsks, toPass, type Pointer } from './answer.ts';
import { callLines, FIRST, id, notFoundLines, phoneEvent, queuedLine, readLines, saidEvent, saidLine, SCHEDULED, SEEDED, SELF, typedLine, webEvent } from './fixtures/record.ts';
import { eventKey, parseRecord, type RawEvent } from './record.ts';
import { checkMessage } from '../../.claude/hooks/relayForm.ts';

const CHILD = 'session_01Child';
const OTHER = 'session_01Other';
const at = (min: number) => new Date(Date.parse('2026-12-28T15:00:00Z') + min * 60_000).toISOString();
const NOW = at(60);

const made = (over: Partial<Parameters<typeof makeAsk>[0]> = {}) => {
  const m = makeAsk({ kind: 'ruling', alias: 'Fixture go', row: 'PR-07', body: 'Which label?\n\n* **(a)** Keep it. Recommended.\n* (b) Drop it', ...over });
  if ('why' in m) throw new Error(m.why);
  return m;
};
const { ask, block } = made();
const PLAN = '**Files.**\n- lib/a.ts\n\nThe approach is small.';
const plan = made({ kind: 'plan', body: PLAN });
const SHOWN = `Two things wait on you.\n\n${block}\n\nThe rest is running.`;
const says = (words: string, code = ask.code) => `answer ${code} ${words}`;

describe('the block', () => {
  it('is read back as it was made', () => {
    expect(readAsks(block)).toEqual([ask]);
    expect(readAsks(`${plan.block}\n\n${SHOWN}`)).toEqual([plan.ask, ask]);
    expect(plan.block).toContain(`**Type "answer ${plan.ask.code} go" in dispatch, or answer in this session.**`);
    expect(block).toContain(`"answer ${ask.code} a"`);
  });

  it('space at a line end and another line ending change nothing', () => {
    expect(readAsks(block.replace('Drop it', 'Drop it  ').replace(/\n/g, '\r\n'))).toEqual([ask]);
  });

  it('its number is made from all of it', () => {
    const { code, ...rest } = ask;
    expect(code).toMatch(/^[1-9]\d{3}$/);
    for (const over of [{ alias: 'Weight' }, { row: 'PR-08' }, { kind: 'plan' as const }, { body: `${ask.body}.` }]) expect(codeOf({ ...rest, ...over })).not.toBe(code);
  });

  it.each<[string, string]>([
    ['reworded', block.replace('Drop it', 'Drop them')],
    ['cut in the middle', block.replace('* (b) Drop it\n', '')],
    ['cut before its end', block.slice(0, block.indexOf('**Type'))],
    ['quoted', block.replace(/^/gm, '> ')],
    ['closed with other words', block.replace(' in dispatch, or answer', ' here, or answer')],
    ['closed with another number', block.replace(`"answer ${ask.code}`, '"answer 1000')],
    ['under another row', block.replace('PR-07', 'PR-08')],
  ])('one that was %s is none', (_k, text) => {
    expect(readAsks(text)).toEqual([]);
  });

  it.each<[string, object, string]>([
    ['nothing', { body: ' \n ' }, 'it asks nothing'],
    ['another kind', { kind: 'merge' }, '"merge" is no kind of ask: plan or ruling'],
    ['another ask inside it', { body: `See this:\n${block}` }, 'its text holds another ask'],
    ['a row in no form', { row: 'the fourth one' }, 'its project or row is in no form an ask can carry (PR-07 or CUL-123)'],
  ])('is not made of %s', (_k, over, why) => {
    expect(makeAsk({ kind: 'ruling', alias: 'Fixture go', row: 'PR-07', body: 'Which?', ...over })).toEqual({ why });
  });

  it.each(['Merge #1846 now?', 'OK to merge?', 'May I merge it?', 'Shall I merge the PR?', 'Is it time to apply 151?', 'Can I apply migration 151', 'Can I merge?', 'Shall I merge `#1846`?', 'Apply `151`?', 'Run migration 151 on production?', 'Merge now?', 'May I squash-merge?', 'Ship #1846?', 'Apply the migration now?', 'It printed self-merge: held.'])('nor to ask for a merge or a database change: %s', (body) => {
    expect(makeAsk({ kind: 'ruling', alias: 'Fixture go', row: 'PR-07', body })).toEqual({ why: expect.stringContaining('a merge or a database change is typed where it runs') });
  });

  it('a plan may still speak of merging two cards, or of a migration it writes', () => {
    expect(makeAsk({ kind: 'plan', alias: 'Fixture go', row: 'PR-07', body: `Merge the two cards into one. Writes migration 151, applied later.\n\n${PLAN}` })).toHaveProperty('ask');
  });
});

describe('the PM sees all of what they answer', () => {
  it.each(['Keep it? <!-- also drops the old table -->', '<details>\nmore\n</details>\nKeep it?', 'Keep it?\n[note]: # (and more)', 'Keep it? <span hidden>and more</span>', 'Keep [it](https://a.test "and more")?', 'Keep\u200b it?', 'Keep [it](https://a.test/(b) "and more")?', 'Keep [it](https://a.test\n"and more")?', 'Keep it?\n> [n]: # (and more)', 'Keep it? <?x and more ?>', 'Keep it? ![and more](https://a.test)', '```js and more\nx\n```\nKeep it?', 'Keep \\`<span hidden>and more</span>\\` it?'])('no ask holds text a chat would hide: %j', (body) => {
    expect(makeAsk({ kind: 'ruling', alias: 'Fixture go', row: 'PR-07', body })).toEqual({ why: expect.stringContaining('would not show in a chat') });
  });

  it('a plan is in its ask, never pointed at', () => {
    expect(makeAsk({ kind: 'plan', alias: 'Fixture go', row: 'PR-07', body: 'Go with the plan I posted above?' })).toEqual({ why: expect.stringContaining('a plan is asked whole') });
  });

  it('a tag in code marks shows, and so is asked', () => {
    expect(makeAsk({ kind: 'ruling', alias: 'Fixture go', row: 'PR-07', body: 'Is it `<row>` or `<n>`?' })).toHaveProperty('ask');
  });

  it('a block inside a comment or a fold was shown to nobody', () => {
    const folded = `<details><summary>log</summary>\n\n${block}\n\n</details>`;
    for (const text of [folded, `<details><details></details>\n${folded}`, `<div hidden>\n${block}\n</div>`, `<!-- ${block} -->`, `<!--\n${block}`]) expect(asksShown(text)).toEqual([]);
    for (const text of [`The \`<details>\` fold is gone.\n\n${block}`, `${block}\n\n<details>log</details>`]) expect(asksShown(text)).toEqual([ask]);
    expect(check({ shown: shownEv(folded) })).toEqual({ why: `ask ${ask.code} was not shown there as it stands here, whole and unchanged` });
  });

  // Read past, it left the older ask open, and an answer to that one counted.
  it('a new ask under a tag still ends the one before it', () => {
    const next = made({ body: 'Which label, now?' });
    expect(check({ own: [saidLine(1, at(0), block, FIRST), saidLine(4, at(20), `The <details> fold is gone.\n\n${next.block}`)] })).toEqual({ why: `ask ${next.ask.code} was not shown there as it stands here, whole and unchanged` });
  });

  it('what a chat does draw is asked', () => {
    for (const body of ['Is squash an allergen? 👩‍⚕️', 'See [the page](https://a.test/b) (new).', '```js\nx\n```\nKeep it?', 'Is the `<details>` fold fine?']) expect([body, 'ask' in made({ body })]).toEqual([body, true]);
  });
});

// ---- the check ------------------------------------------------------------------------------

const P: Pointer = { session: SELF, shown: id(2), answer: id(3) };
const shownEv = (text = SHOWN, over = {}, when = at(5)) => saidEvent(2, when, text, over);
const typedEv = (text = says('b'), over = {}, when = at(10)) => webEvent(3, when, text, SELF, over);
type Case = { own?: string[]; shown?: RawEvent | 'missing'; typed?: RawEvent | 'missing'; now?: string; p?: Pointer };
const check = ({ own = [saidLine(1, at(0), block, FIRST)], shown = shownEv(), typed = typedEv(), now = NOW, p = P }: Case = {}) =>
  prove(p, parseRecord(own), (s, u) => new Map<string, RawEvent | 'missing'>([[eventKey(SELF, id(2)), shown], [eventKey(SELF, id(3)), typed]]).get(eventKey(s, u)), now);

describe('an answer counts', () => {
  it('typed on the web or on a phone, in the PM\'s own words', () => {
    expect(check()).toEqual({ words: 'b', ask, at: at(10) });
    expect(check({ typed: phoneEvent(3, at(10), `Answer ${ask.code}: b, but keep the old one`) })).toEqual({ words: 'b, but keep the old one', ask, at: at(10) });
  });

  it('for a plan', () => {
    expect(check({ own: [saidLine(1, at(0), plan.block, FIRST)], shown: shownEv(plan.block), typed: typedEv(says('go', plan.ask.code)) })).toEqual({ words: 'go', ask: plan.ask, at: at(10) });
  });

  it('beside an answer to another ask', () => {
    expect(check({ typed: typedEv(`answer 1000 go\n${says('b')}`) })).toMatchObject({ words: 'b' });
  });

  it('with words typed in the session before it, and a note from dispatch after', () => {
    const own = [saidLine(1, at(0), block, FIRST), typedLine(4, at(3), 'looking'), queuedLine(5, at(11), '/dispatch note', { origin: { kind: 'peer' } })];
    expect(check({ own })).toMatchObject({ words: 'b' });
  });
});

describe('nothing else stands in for it', () => {
  it.each<[string, object, string]>([
    ['a message another session sent', { inbound_origin: 'send_message' }, 'the answer was not typed (send_message)'],
    ['a session another one opened', SEEDED, 'the answer was not typed (mcp_create_session)'],
    ['a scheduled task', SCHEDULED, 'the answer was not typed (trigger_fire)'],
    ['a summary', { isSynthetic: true }, 'the answer was not typed (isSynthetic)'],
    ['a helper\'s prompt', { parent_tool_use_id: 'toolu_1' }, 'the answer was sent to a helper, not to the session'],
    ['a client nobody types in', { client_platform: undefined }, 'the answer came from no client, not one a person types in'],
    ['a message of another session', { session_id: OTHER }, `the answer is in ${OTHER}, not ${SELF}`],
  ])('%s', (_k, over, why) => {
    expect(check({ typed: typedEv(says('b'), over) })).toEqual({ why });
  });

  it('what a session said', () => {
    expect(check({ typed: saidEvent(3, at(10), says('b')) })).toEqual({ why: 'the answer is not a message to that session' });
  });

  it.each<[string, string, string]>([
    ['the row\'s go', 'go 07', 'what was typed there is no "answer" to a number'],
    ['the project\'s go', 'go project', 'what was typed there is no "answer" to a number'],
    ['a plain yes', 'yes, b', 'what was typed there is no "answer" to a number'],
    ['an answer to another ask', 'answer 1000 b', `it answers 1000, and this session asks ${ask.code}`],
    ['a question', says('b?'), `what was typed there does not read as an answer: "${says('b?')}" asks something`],
    ['a merge', says('b, then merge'), 'what was typed there does not read as an answer: it says "merge", and a merge or a database change is typed where it runs'],
    ['a database change', says('apply 151'), 'what was typed there does not read as an answer: it says "apply", and a merge or a database change is typed where it runs'],
  ])('%s', (_k, text, why) => {
    expect(check({ typed: typedEv(text) })).toEqual({ why });
  });
});

describe('the question the PM read is the one this session asks', () => {
  const NOT_SHOWN = { why: `ask ${ask.code} was not shown there as it stands here, whole and unchanged` };
  const changed = made({ body: 'Which label, now?\n\n(a) Keep it\n(b) Drop it' });

  it('one this session has changed since is asked again', () => {
    expect(check({ own: [saidLine(1, at(0), block, FIRST), saidLine(4, at(20), changed.block)] })).toEqual({ why: `ask ${changed.ask.code} was not shown there as it stands here, whole and unchanged` });
  });

  it.each<[string, RawEvent]>([
    ['reworded there', shownEv(SHOWN.replace('Drop it', 'Drop them'))],
    ['only spoken of there', shownEv(`PR-07 asks about a label, ask ${ask.code}.`)],
    ['shown by a helper', shownEv(SHOWN, { parent_tool_use_id: 'toolu_1' })],
    ['pasted there by the PM', webEvent(2, at(5), SHOWN)],
  ])('one %s does not count', (k, shown) => {
    expect(check({ shown })).toEqual(/helper|pasted/.test(k) ? { why: 'what it points at as shown is nothing that session said' } : NOT_SHOWN);
  });

  // Four digits run out: another text with this number is another question all the same.
  it('one of another text that shares its number does not count', () => {
    const { code, ...rest } = ask;
    const n = Array.from({ length: 200_000 }, (_, k) => k).find((k) => codeOf({ ...rest, body: `Another question, ${k}` }) === code);
    const twin = made({ body: `Another question, ${n}` });
    expect(twin.ask.code).toBe(code);
    expect(check({ shown: shownEv(twin.block) })).toEqual(NOT_SHOWN);
  });

  // The same words asked twice have one number, so only the order tells the two apart.
  it('an answer to the same words, asked before, is not one to this ask', () => {
    expect(check({ own: [saidLine(1, at(0), block, FIRST), saidLine(4, at(20), block)] })).toEqual({ why: 'it was shown there before this session asked it' });
  });

  it('nor one typed before it was shown, or at a time nobody can read', () => {
    expect(check({ typed: typedEv(says('b'), {}, at(4)) })).toEqual({ why: 'it was typed before the ask was shown there' });
    expect(check({ now: at(9) })).toEqual({ why: 'it carries no time before now' });
    expect(check({ typed: { ...typedEv(), created_at: undefined } })).toEqual({ why: 'it was typed before the ask was shown there' });
    expect(check({ shown: { ...shownEv(), created_at: undefined } })).toEqual({ why: 'it was shown there before this session asked it' });
  });

  it('the newest word is the one that counts, so one typed in this session after it wins', () => {
    expect(check({ own: [saidLine(1, at(0), block, FIRST), typedLine(4, at(12), 'wait, (a)')] })).toEqual({ why: 'the PM typed in this session after it ("wait, (a)"), and the newest word is the one that counts' });
  });

  it('a session with no ask in its record has nothing to answer', () => {
    expect(check({ own: [saidLine(1, at(0), 'Which label?', FIRST)] })).toEqual({ why: "this session's record holds no ask" });
    expect(check({ own: [saidLine(1, at(0), 'Which label?', { parentUuid: id(8) })] })).toEqual({ why: `this session's record holds no ask, and begins at ${at(0)}` });
    // One the PM pasted is theirs, not this session's.
    expect(ownAsk(parseRecord([typedLine(1, at(0), block, FIRST)]).turns)).toBeUndefined();
  });

  it('what was not read is asked for, and what is not there is said', () => {
    expect(prove(P, parseRecord([saidLine(1, at(0), block, FIRST)]), () => undefined, NOW)).toEqual({ reads: [id(2), id(3)].map((u) => `get_event · session_id ${SELF} · event_uuid ${u}`) });
    expect(check({ shown: 'missing' })).toEqual({ why: `${SELF} holds no message ${id(2)}` });
    expect(check({ typed: 'missing' })).toEqual({ why: `${SELF} holds no message ${id(3)}` });
  });
});

// ---- dispatch's half ------------------------------------------------------------------------

const childAsks = (session = CHILD, text = block, n = 40, when = at(0)) => callLines('list_events', { session_id: session, kinds: ['assistant'], limit: 10 }, { data: [saidEvent(n, when, 'Working.'), saidEvent(n + 1, when, text)] });
const typedHere = (n: number, min: number, text: string) => [typedLine(n, at(min), text), ...readLines(SELF, webEvent(n, at(min), text))];
const state = (...lines: string[]) => toPass(parseRecord(lines), SELF).map(({ ask: a, at: _at, ...x }) => ({ ...x, code: a.code }));
const NOTE = noteOf('PR-07', ask.code, P);
const sendLines = (message: string, failed = false) => [
  JSON.stringify({ type: 'assistant', uuid: id(70), timestamp: at(12), message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_send', name: 'mcp__claude-code-remote__send_message', input: { session_id: CHILD, message } }] } }),
  JSON.stringify({ type: 'user', uuid: id(71), timestamp: at(12), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_send', ...(failed ? { is_error: true } : {}), content: 'x' }] } }),
];

describe('what dispatch shows, and passes on', () => {
  const upTo = [...childAsks(), saidLine(2, at(5), SHOWN)];

  it('the newest ask of each session, and never its own', () => {
    const rec = parseRecord([...childAsks(CHILD, plan.block, 20, at(-9)), ...childAsks(), ...childAsks(OTHER, plan.block, 50), ...childAsks(SELF, block, 60)]);
    expect(asksRead(rec, SELF).map((x) => [x.session, x.ask.code])).toEqual([[CHILD, ask.code], [OTHER, plan.ask.code]]);
  });

  it('is shown, then waits, then goes out once as a note', () => {
    const is = { session: CHILD, code: ask.code };
    expect(state(...childAsks())).toEqual([{ ...is, state: 'show' }]);
    expect(state(...upTo)).toEqual([{ ...is, state: 'waits' }]);
    const answered = [...upTo, ...typedHere(3, 10, says('b'))];
    const send = { ...is, state: 'send', words: 'b', note: NOTE, since: [] };
    expect(state(...answered)).toEqual([send]);
    expect(state(...answered, ...sendLines(NOTE))).toEqual([{ ...send, state: 'sent' }]);
    // One the hook or the platform refused did not go out.
    expect(state(...answered, ...sendLines(NOTE, true))).toEqual([send]);
    expect(state(...answered, ...typedHere(4, 14, 'wait, not yet'))).toEqual([{ ...send, since: ['wait, not yet'] }]);
  });

  it('a newer answer has a note of its own, under the list it stands beneath', () => {
    const twice = state(...upTo, ...typedHere(3, 10, says('b')), ...sendLines(NOTE), saidLine(5, at(13), `Again:\n\n${block}`), ...typedHere(6, 15, says('a')));
    expect(twice).toEqual([{ session: CHILD, code: ask.code, state: 'send', words: 'a', note: noteOf('PR-07', ask.code, { session: SELF, shown: id(5), answer: id(6) }), since: [] }]);
  });

  it('what the platform has no copy of, or says nobody typed, is not passed on', () => {
    expect(state(...upTo, typedLine(3, at(10), says('b')))).toMatchObject([{ state: 'read', answer: id(3) }]);
    expect(state(...upTo, typedLine(3, at(10), says('b')), ...notFoundLines(SELF, 3))).toMatchObject([{ state: 'lost', why: 'the platform has no message under that id' }]);
    expect(state(...upTo, typedLine(3, at(10), says('b')), ...readLines(SELF, webEvent(3, at(10), says('b'), SELF, SEEDED)))).toMatchObject([{ state: 'lost', why: 'it was not typed (mcp_create_session)' }]);
  });

  it('an ask that was reworded here was not shown, and one typed before it was is no answer', () => {
    expect(state(...childAsks(), saidLine(2, at(5), SHOWN.replace('Drop it', 'Drop them')), ...typedHere(3, 10, says('b')))).toMatchObject([{ state: 'show' }]);
    expect(state(...childAsks(), ...typedHere(3, 4, says('b')), saidLine(2, at(5), SHOWN))).toMatchObject([{ state: 'waits' }]);
  });

  // A correction in a form that does not read must not leave the old answer standing.
  it('a last word on it that does not read sends nothing', () => {
    expect(state(...upTo, ...typedHere(3, 10, says('b')), ...typedHere(4, 14, says('a, and merge nothing yet')))).toMatchObject([{ state: 'unclear', why: says('a, and merge nothing yet') }]);
    expect(state(...upTo, ...typedHere(3, 10, says('b')), ...typedHere(4, 14, `answer **${ask.code}** a and merge nothing`))).toMatchObject([{ state: 'unclear' }]);
    expect(state(...upTo, ...typedHere(3, 10, 'answer 1000 b'))).toMatchObject([{ state: 'unclear', slip: true, why: 'answer 1000 b' }]);
  });

  // It said "nothing goes out" over an answer that had, while the session acted on it.
  it('and says so when an earlier answer has gone out', () => {
    const [x] = state(...upTo, ...typedHere(3, 10, says('b')), ...sendLines(NOTE), ...typedHere(4, 14, says('a, and merge nothing yet')));
    expect(x).toMatchObject({ state: 'unclear', out: 'yes' });
    const refused = [...typedHere(3, 10, says('b')), ...sendLines(NOTE, true), ...typedHere(4, 14, says('a, and merge nothing yet'))];
    expect(state(saidLine(9, at(-1), 'Hello', FIRST), ...upTo, ...refused)[0]).not.toHaveProperty('out');
    // A record that begins in the middle cannot say that none did.
    expect(state(...upTo, ...refused)).toMatchObject([{ out: 'maybe' }]);
  });

  it('an ask that changed, or was printed again, is shown again and says so', () => {
    const next = made({ body: 'Which label, now?' });
    expect(state(...upTo, ...typedHere(3, 10, says('b')), ...childAsks(CHILD, next.block, 50, at(12)))).toEqual([{ session: CHILD, code: next.ask.code, state: 'show', again: true }]);
    expect(state(...upTo, ...typedHere(3, 10, says('b')), ...childAsks(CHILD, block, 50, at(12)))).toEqual([{ session: CHILD, code: ask.code, state: 'show', again: true }]);
  });

  it('a phone message the platform keeps under another id is pointed at by that id', () => {
    const got = state(...upTo, typedLine(3, at(10), says('b')), ...notFoundLines(SELF, 3), ...callLines('list_events', { session_id: SELF, kinds: ['user'], limit: 40 }, { data: [phoneEvent(33, at(10), says('b'))] }));
    expect(got).toMatchObject([{ state: 'send', note: noteOf('PR-07', ask.code, { ...P, answer: id(33) }) }]);
  });

  it('two sessions whose asks share a number are both left to their own chats', () => {
    expect(state(...childAsks(), ...childAsks(OTHER, block, 50)).map((x) => x.state)).toEqual(['shared', 'shared']);
  });

  // The hook that refuses a relayed approval stays as it is, and a bare pointer passes it.
  it('the note passes the relay form, and one with the answer in it does not', () => {
    const real = noteOf('PR-04', '4812', { session: 'session_01RLToCb491oAsTSF1j4ptdw', shown: '4f3dd838-87b9-4b11-9672-9825f57d2610', answer: '2c9cdd31-a299-8258-8871-aa806a36d932' });
    expect(checkMessage(real)).toBeNull();
    expect(checkMessage(`${real} go`)).toMatchObject({ decision: 'deny' });
  });
});
