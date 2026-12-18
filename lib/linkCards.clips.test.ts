// Links PR-14 (CUL-3223): a phone clip's card, menu, caption and where-line, pinned. Spec
// docs/nyx-links-requirements.md §5.1, §5.2, §5.4; criteria 1 and 4; rulings C1, C4, C5, C6.

import { CLIP_GONE_LINE, OTHER_IPHONE_PROVEN, clipElsewhereLine } from './clipPlace';
import { clipPlaceOf } from './clipWhere';
import {
  cardAccessibilityLabel,
  clipCaption,
  clipElsewhereTapLine,
  clipLengthLine,
  clipLengthSpoken,
  linkCardModel,
  linkMenuModel,
  numberSameNames,
  undoRowWords,
} from './linkCards';
import type { LiveEventLink } from './liveClips';

jest.mock('./phoneClips', () => ({ clipFile: jest.fn(), clipThumbFile: jest.fn(), existingHolderIdFor: jest.fn() }));
jest.mock('../store/authStore', () => ({ useAuthStore: { getState: () => ({ session: null }) } }));

const NOW = new Date(2026, 11, 14, 9, 0);
const ADDED = new Date(2026, 11, 14, 8, 30).toISOString();
const MINE = '8ba2548d-25b7-4761-9f93-1720ca5a73ad';
const THEIRS = '2f9d1c3e-6a1b-4c2d-9e8f-7a6b5c4d3e2f';

function clip(over: Partial<LiveEventLink> = {}): LiveEventLink {
  return {
    id: 'c1', event_id: 'e1', pet_id: 'p1', source: 'device', url: null, title: null, label: null,
    site_name: null, kind: 'video', preview_status: null, duration_s: 14, device_kind: 'iPhone',
    holder_id: MINE, local_uri: 'file:///old-container/Documents/clips/c1.mp4',
    thumb_local_uri: 'file:///old-container/Documents/clips/c1.jpg', created_at: ADDED, ...over,
  };
}

const HERE = { video: 'file:///doc/clips/c1.mp4', thumb: 'file:///doc/clips/c1.jpg' };
const NONE = { video: null, thumb: null };

describe('where a clip stands (C1, §5.4)', () => {
  it('a file this phone holds is here, whatever the stored path says', () => {
    expect(clipPlaceOf(clip({ local_uri: null }), HERE, null)).toEqual({ kind: 'here' });
  });
  it('a row naming a path here with no file is gone, not elsewhere', () => {
    expect(clipPlaceOf(clip(), NONE, MINE)).toEqual({ kind: 'gone' });
  });
  it('this install’s holder id and no file is gone, even with no stored path', () => {
    expect(clipPlaceOf(clip({ local_uri: null }), NONE, MINE)).toEqual({ kind: 'gone' });
  });
  it('another install’s holder id is elsewhere, holder named', () => {
    expect(clipPlaceOf(clip({ local_uri: null, holder_id: THEIRS }), NONE, MINE)).toEqual({ kind: 'elsewhere', holderOther: true });
  });
  it('no holder at all is elsewhere, holder unnamed', () => {
    expect(clipPlaceOf(clip({ local_uri: null, holder_id: null }), NONE, MINE)).toEqual({ kind: 'elsewhere', holderOther: false });
  });
});

describe('the marker’s words (C1, CUL-3232)', () => {
  it('ships proven since a chosen sign-out clears its holder id (CUL-3232): a named other holder says your other iPhone', () => {
    expect(OTHER_IPHONE_PROVEN).toBe(true);
    expect(clipElsewhereLine('iPhone', true)).toBe('On your other iPhone');
    expect(clipElsewhereLine('iPhone', false)).toBe('Saved on an iPhone, not this one');
  });
  it('once proven, a named other holder says your other iPhone, and only then', () => {
    expect(clipElsewhereLine('iPhone', true, true)).toBe('On your other iPhone');
    expect(clipElsewhereLine('iPhone', false, true)).toBe('Saved on an iPhone, not this one');
    expect(clipElsewhereLine('iPad', true, true)).toBe('On your iPad');
  });
  it('a tap says it in one line', () => {
    expect(clipElsewhereTapLine('Saved on an iPhone, not this one')).toBe('This video is saved on an iPhone, not this one.');
  });
});

describe('the card (§5.1, C4, C5)', () => {
  it('here: Only on this iPhone, its length, the day; a menu that plays', () => {
    const card = linkCardModel(clip(), null, NOW, { kind: 'here' });
    expect(card).toMatchObject({
      kind: 'clip_here', name: 'Video', whereLine: 'Only on this iPhone', lengthLine: '0:14',
      lengthSpoken: '14 seconds', addedLine: 'Added Mon 14 Dec', mark: null, hostName: null, address: null,
    });
    const menu = linkMenuModel(card);
    expect(menu.rows.map((r) => r.label)).toEqual(['Play', 'Rename', 'Remove video']);
    expect(menu.subtitle).toBe('Only on this iPhone · 0:14');
    expect(menu.message).toBe('Remove deletes Culprit’s copy. It isn’t saved to your account. Your Photos are untouched.');
  });
  it('the note leads the name until it is named (§5.1)', () => {
    expect(linkCardModel(clip(), 'Three rounds of honking', NOW, { kind: 'here' }).name).toBe('“Three rounds of honking”');
  });
  it('gone: the plain line, no length, Remove only', () => {
    const card = linkCardModel(clip(), null, NOW, { kind: 'gone' });
    expect(card).toMatchObject({ kind: 'clip_gone', whereLine: CLIP_GONE_LINE, lengthLine: null });
    expect(linkMenuModel(card).rows.map((r) => r.label)).toEqual(['Remove video']);
    expect(undoRowWords(card)).toEqual({ lead: 'Video removed.', detail: null });
  });
  it('elsewhere: never a length or Play; Rename and Remove video', () => {
    const card = linkCardModel(clip({ local_uri: null, holder_id: THEIRS }), null, NOW, { kind: 'elsewhere', holderOther: true });
    expect(card).toMatchObject({ kind: 'clip_elsewhere', whereLine: 'On your other iPhone', lengthLine: null });
    expect(linkMenuModel(card).rows.map((r) => r.label)).toEqual(['Rename', 'Remove video']);
  });
  it('VoiceOver reads the name, the length, where it lives and the day in full', () => {
    expect(cardAccessibilityLabel(linkCardModel(clip(), null, NOW, { kind: 'here' })))
      .toBe('Video. 14 seconds. Only on this iPhone. Added Monday 14 December');
  });
  it('the Undo row for a clip here says the Photos are untouched', () => {
    expect(undoRowWords(linkCardModel(clip(), null, NOW, { kind: 'here' }))).toEqual({
      lead: 'Video removed.', detail: 'Your Photos are untouched.',
    });
  });
});

describe('the length', () => {
  it.each([[0, '0:00', '0 seconds'], [14, '0:14', '14 seconds'], [60, '1:00', '1 minute'], [65, '1:05', '1 minute 5 seconds']])(
    '%s seconds', (s, line, spoken) => {
      expect(clipLengthLine(s)).toBe(line);
      expect(clipLengthSpoken(s)).toBe(spoken);
    },
  );
  it('unknown prints nothing', () => {
    expect(clipLengthLine(null)).toBeNull();
    expect(clipLengthSpoken(Number.NaN)).toBeNull();
  });
});

describe('two items under one name (the Designer’s rules on CUL-3223)', () => {
  it('two unnamed clips on one log are numbered in the order they were added', () => {
    const cards = numberSameNames([
      linkCardModel(clip({ id: 'a' }), 'Honking', NOW, { kind: 'here' }),
      linkCardModel(clip({ id: 'b' }), 'Honking', NOW, { kind: 'here' }),
      linkCardModel(clip({ id: 'c', label: 'The second one' }), 'Honking', NOW, { kind: 'here' }),
    ]);
    expect(cards.map((c) => c.name)).toEqual(['“Honking” · 1 of 2', '“Honking” · 2 of 2', 'The second one']);
    expect(linkMenuModel(cards[1]).title).toBe('“Honking” · 2 of 2');
  });
});

describe('the player’s caption (§5.2, C6)', () => {
  it('names the record’s pet, the log and its time, then the name and the day added', () => {
    expect(clipCaption({
      petName: 'Nyx', logName: 'Cough', occurredAt: new Date(2026, 11, 13, 15, 12).toISOString(),
      name: '“Three rounds of honking”', createdAt: ADDED,
    }, NOW)).toEqual({ line1: 'Nyx · Cough · Sun 13 Dec, 3:12 PM', line2: '“Three rounds of honking” · added Mon 14 Dec' });
  });
  it('a blank pet name leaves no gap', () => {
    expect(clipCaption({ petName: ' ', logName: 'Meal', occurredAt: ADDED, name: 'Video', createdAt: ADDED }, NOW).line1)
      .toBe('Meal · Mon 14 Dec, 8:30 AM');
  });
});
