// The daily note (note.test.ts).
import type { Mutant } from '../mutants.ts';

const F = 'note.ts';
export const NOTE: Mutant[] = [
  { check: 'the note counts merges since the last one', file: F, from: 'ms(m.at) > from && ', to: '' },
  { check: 'it starts where the last one ended', file: F, from: 'f.last?.[part] ?? new Date(', to: 'new Date(' },
  { check: 'merges nobody could read are not passed over', file: F, from: "unread(f.merges) ? since(f, 'merged') : f.now", to: 'f.now' },
  { check: 'nor questions', file: F, from: "unread(f.asks) ? since(f, 'asked') : f.now", to: 'f.now' },
  { check: 'the next starts at the read, not the post', file: F, from: 'to?.[1] ?? note.createdAt', to: 'note.createdAt' },
  { check: 'an old ready pull request still reaches the phone', file: F, from: 'ready.now.length + ready.old ?', to: 'ready.now.length ?' },
  { check: "the build's own files are the app", file: F, from: '|(?:app\\.json|package\\.json|index\\.ts)$', to: '' },
  { check: 'a comment that only quotes a note is none', file: F, from: 'c.body.trimStart().startsWith(NOTE_HEAD)', to: 'c.body.includes(NOTE_HEAD)' },
  { check: 'the newest of them', file: F, from: '.sort((a, b) => ms(b.createdAt) - ms(a.createdAt))[0];', to: '[0];' },
  { check: 'a test file is no app change', file: F, from: ' && !/\\.test\\.tsx?$/.test(file)', to: '' },
  { check: 'what waits for its project is not asked', file: F, from: '.filter((a) => queueCount([a]).actionable === 1)', to: '.slice()' },
  { check: 'harm comes before priority', file: F, from: "a.labels.includes('Live harm') ? 0 : 1, ", to: '' },
  { check: 'new comes before harm', file: F, from: '[isNew(a) ? 0 : 1, ', to: '[' },
  { check: 'no priority goes last', file: F, from: 'a.priority || 5', to: 'a.priority' },
  { check: 'an old ready pull request is not listed', file: F, from: '<= READY_DAYS * DAY', to: '<= Infinity' },
  { check: 'a build nobody wrote down is said', file: F, from: "  if (!build) return { unread: `the newest phone build is not written on ${DEVICE_ISSUE}` };\n", to: "  if (!build) return { count: 0, build: { name: '?', day: '?' } };\n" },
  { check: 'only app changes are missing from a phone', file: F, from: 'm.app && dayOf', to: 'dayOf' },
  { check: "the build's last day is in it", file: F, from: 'dayOf(m.at) > build.day', to: 'dayOf(m.at) >= build.day' },
  { check: 'boxes in comments count', file: F, from: '[description, ...comments].reduce', to: '[description].reduce' },
  { check: 'a failure fits a notice', file: F, from: ".replace(/\\s+/g, ' ').slice(0, PHONE_MAX)", to: ".replace(/\\s+/g, ' ')" },
  { check: 'once a day', file: 'noteCli.ts', from: 'if (post && postedToday', to: 'if (false && postedToday', test: 'posts once a day' },
  { check: 'a dry run writes nothing', file: 'noteCli.ts', from: 'if (post) run(LINEAR', to: 'if (true) run(LINEAR', test: 'posts once a day' },
  { check: "a stranger's pull request is not put to the PM, nor a draft", file: 'noteCli.ts', from: '.filter((p) => !p.draft && p.head.repo?.full_name === repo)', to: '', test: 'posts once a day' },
  { check: 'what waits for its project is told from what does not', file: 'noteCli.ts', from: "!['backlog', 'planned'].includes(n.project.status.type)", to: 'true', test: 'reads every page' },
  { check: 'every page is read', file: 'noteCli.ts', from: 'if (!page.pageInfo.hasNextPage) return out;', to: 'return out;', test: 'reads every page' },
  { check: 'a failed note exits 1', file: 'noteCli.ts', from: '  process.exitCode = 1;\n', to: '', test: 'fails aloud' },
];
