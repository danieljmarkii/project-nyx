// Links PR-04 (CUL-3182): the card's words, pinned. Spec docs/nyx-links-requirements.md
// §2.1, §2.3, §5.1, §5.2; criteria 9 and 11.

import {
  ADDED_TOAST_HISTORY,
  LINKS_PER_LOG_MAX,
  addedDayLine,
  addedDaySpoken,
  cardAccessibilityLabel,
  linkCardModel,
  linkMenuModel,
  mayAddMore,
  shortAddress,
  showsLinksSection,
  undoRowWords,
} from './linkCards';
import type { LiveEventLink } from './liveClips';

const DRIVE = 'https://drive.google.com/file/d/1AbCdEfGhIjK/view?usp=sharing';

// Local components, never a UTC literal: the card prints the LOCAL day (B-514).
const NOW = new Date(2026, 11, 14, 9, 0);
const ADDED = new Date(2026, 11, 14, 8, 30).toISOString();

function row(over: Partial<LiveEventLink> = {}): LiveEventLink {
  return {
    id: 'l1', event_id: 'e1', pet_id: 'p1', source: 'link', url: DRIVE, title: null, label: null,
    site_name: 'Google Drive', kind: 'unknown', preview_status: 'private', duration_s: null,
    device_kind: null, holder_id: null, local_uri: null, thumb_local_uri: null, created_at: ADDED,
    ...over,
  };
}

describe('the day added (D-L5, criterion 9)', () => {
  it('reads Added {weekday} {day} {month}', () => {
    expect(addedDayLine(ADDED, NOW)).toBe('Added Mon 14 Dec');
  });
  it('carries the year when it is not this year', () => {
    expect(addedDayLine(new Date(2025, 0, 3, 12).toISOString(), NOW)).toBe('Added Fri 3 Jan 2025');
  });
  it('is spoken in full', () => {
    expect(addedDaySpoken(ADDED, NOW)).toBe('Added Monday 14 December');
  });
  it('prints nothing for an unreadable stamp', () => {
    expect(addedDayLine('not a date', NOW)).toBeNull();
  });
  it('shows on every card, a link and a clip alike', () => {
    expect(linkCardModel(row(), null, NOW).addedLine).toBe('Added Mon 14 Dec');
    expect(linkCardModel(row({ source: 'device', url: null, device_kind: 'iPhone' }), null, NOW).addedLine)
      .toBe('Added Mon 14 Dec');
  });
});

describe('the name (§5.1, T-14, criterion 9)', () => {
  it('the note leads until the owner names it (D-V3)', () => {
    const card = linkCardModel(row(), 'Three rounds of honking, then she settled on the rug.', NOW);
    expect(card.name).toBe('“Three rounds of honking, then she…”');
    expect(card.named).toBe(false);
  });
  it('a name leads the card', () => {
    const card = linkCardModel(row({ label: 'Cough before the vomit' }), 'A note', NOW);
    expect(card.name).toBe('Cough before the vomit');
    expect(card.named).toBe(true);
  });
  it('clearing the name restores the display name', () => {
    expect(linkCardModel(row({ label: null }), 'A note', NOW).name).toBe('“A note”');
  });
  it('with no note or name a private Drive link is called by its host', () => {
    expect(linkCardModel(row(), null, NOW).name).toBe('Google Drive link');
  });
  it('a fetched page title never stands as the name, only marked as the page’s', () => {
    const card = linkCardModel(
      row({ url: 'https://www.youtube.com/watch?v=abcdefg', title: 'Call 555 now', preview_status: 'ok', kind: 'video' }),
      null,
      NOW,
    );
    expect(card.name).toBe('YouTube video');
    expect(card.pageTitle).toBe('Call 555 now');
    expect(cardAccessibilityLabel(card)).toContain('From the page: Call 555 now');
  });
  it('a private or pending read never titles a card', () => {
    expect(linkCardModel(row({ title: 'Sign in', preview_status: 'private' }), null, NOW).pageTitle).toBeNull();
    expect(linkCardModel(row({ title: 'x', preview_status: 'pending' }), null, NOW).pageTitle).toBeNull();
  });
  it('a file host’s file name names the card once, not twice', () => {
    const card = linkCardModel(row({ title: 'IMG_4821.MOV', preview_status: 'ok' }), null, NOW);
    expect(card.name).toBe('IMG_4821.MOV');
    expect(card.pageTitle).toBeNull();
  });
});

describe('the host is the address’s (T-5)', () => {
  it('a listed host opens in its app', () => {
    expect(linkCardModel(row(), null, NOW).whereLine).toBe('Google Drive · opens in Drive');
  });
  it('an unlisted host names the bare host', () => {
    const card = linkCardModel(row({ url: 'https://www.example.com/clip' }), null, NOW);
    expect(card.whereLine).toBe('example.com · opens in your browser');
    expect(card.mark).toBe('↗');
  });
  it('a look-alike never draws Drive', () => {
    const card = linkCardModel(row({ url: 'https://drive.google.com.evil.example/x' }), null, NOW);
    expect(card.hostName).not.toBe('Google Drive');
  });
});

describe('the address is never drawn in full (§6)', () => {
  it('shortens to the host and the path’s ends, dropping the query', () => {
    expect(shortAddress(DRIVE)).toBe('drive.google.com/file/…');
    expect(shortAddress('https://dropbox.com/s/abc')).toBe('dropbox.com/s/…');
    expect(shortAddress('https://www.example.com?key=secret')).toBe('example.com/…');
    expect(shortAddress('https://www.example.com')).toBe('example.com');
  });
  it('never draws a path that is the key: an unlisted Vimeo hash, a YouTube id', () => {
    expect(shortAddress('https://vimeo.com/123456789/a1b2c3d4e5')).toBe('vimeo.com/…');
    expect(shortAddress('https://youtu.be/dQw4w9WgXcQ')).toBe('youtu.be/…');
    expect(shortAddress('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe('youtube.com/…');
    expect(shortAddress('https://example.com/secretkey/x')).toBe('example.com/…');
  });
  it('no card string holds the address', () => {
    const card = linkCardModel(row(), null, NOW);
    expect(cardAccessibilityLabel(card)).not.toContain('1AbCdEfGhIjK');
    expect(linkMenuModel(card).address).not.toContain('usp=sharing');
  });
});

describe('the menu and the Undo row (§5.2)', () => {
  it('a link offers Open, Rename, Copy link and Remove link, and says what Remove does', () => {
    const menu = linkMenuModel(linkCardModel(row(), null, NOW));
    expect(menu.rows.map((r) => r.label)).toEqual(['Open in Drive', 'Rename', 'Copy link', 'Remove link']);
    expect(menu.message).toBe('Remove takes it off this log. The video stays in Google Drive.');
  });
  it('the Undo row says the video is still in its host', () => {
    expect(undoRowWords(linkCardModel(row(), null, NOW))).toEqual({
      lead: 'Link removed.', detail: 'The video is still in Google Drive.',
    });
  });
  it('a clip held elsewhere shows where, and its menu has no Copy link', () => {
    const card = linkCardModel(row({ source: 'device', url: null, device_kind: 'iPhone' }), null, NOW);
    expect(card.whereLine).toBe('Saved on an iPhone, not this one');
    expect(linkMenuModel(card).rows.map((r) => r.key)).toEqual(['rename', 'remove']);
  });
});

describe('the section’s reach and cap (§2.1)', () => {
  it('every symptom, cough and sneeze included, Other and meals', () => {
    for (const t of ['vomit', 'diarrhea', 'lethargy', 'itch', 'cough', 'sneeze', 'other', 'meal']) {
      expect(showsLinksSection(t)).toBe(true);
    }
  });
  it('doses, weight, looks and unknown types get none', () => {
    for (const t of ['medication', 'weight_check', 'check_in', 'future_leaf', null]) {
      expect(showsLinksSection(t)).toBe(false);
    }
  });
  it('offers no door at the cap', () => {
    expect(mayAddMore(LINKS_PER_LOG_MAX - 1)).toBe(true);
    expect(mayAddMore(LINKS_PER_LOG_MAX)).toBe(false);
    expect(mayAddMore(LINKS_PER_LOG_MAX + 2)).toBe(false);
  });
});

describe('the add toast (D-L3, G9, criterion 11)', () => {
  it('PR-04 ships the History form only: it never names a visit', () => {
    expect(ADDED_TOAST_HISTORY).toBe('Added. At the vet, find it in History under With a video or link.');
    expect(ADDED_TOAST_HISTORY).not.toMatch(/visit|day’s|today/i);
  });
});
