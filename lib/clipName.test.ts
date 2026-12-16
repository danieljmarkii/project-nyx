import { NOTE_OPENING_MAX, clipDisplayName, isFileNameTitle, type ClipNameInput } from './clipName';

const link = (over: Partial<ClipNameInput> = {}): ClipNameInput => ({
  source: 'link',
  label: null,
  note: null,
  title: null,
  address: 'https://drive.google.com/file/d/1/view',
  kind: 'unknown',
  ...over,
});

describe('clipDisplayName', () => {
  it('leads with the owner’s name for it', () => {
    expect(clipDisplayName(link({ label: ' Rug cough ', note: 'Coughing again', title: 'IMG_1.MOV' }))).toEqual({ text: 'Rug cough', from: 'label' });
  });

  it('else quotes the opening of the note, verbatim', () => {
    expect(clipDisplayName(link({ note: '  Coughing on the rug\nthen slept' }))).toEqual({ text: '“Coughing on the rug”', from: 'note' });
  });

  it('cuts a long note at a word, and says it was cut', () => {
    const note = 'Hacking for about two minutes after breakfast then lay down';
    const name = clipDisplayName(link({ note })).text;
    expect(name).toBe('“Hacking for about two minutes after…”');
    expect(Array.from(name).length).toBeLessThanOrEqual(NOTE_OPENING_MAX + 3);
  });

  it('cuts a note with no space where it stands', () => {
    expect(clipDisplayName(link({ note: 'x'.repeat(60) })).text).toBe(`“${'x'.repeat(NOTE_OPENING_MAX)}…”`);
  });

  it('else takes a stored title only when it is a file’s own name', () => {
    expect(clipDisplayName(link({ title: 'IMG_4821.MOV' }))).toEqual({ text: 'IMG_4821.MOV', from: 'file_name' });
  });

  // T-14: a fetched page title never stands as the name.
  it('never names a card with a page title', () => {
    for (const title of ['Rick Astley - Never Gonna Give You Up', 'Example Spreadsheet', 'Reverse sneezing in dogs, explained', 'My dog.mov is fine, see']) {
      expect(clipDisplayName(link({ title })).from).toBe('fallback');
    }
  });

  it('falls back to the host’s name, "video" only when proven', () => {
    expect(clipDisplayName(link()).text).toBe('Google Drive link');
    expect(clipDisplayName(link({ kind: 'video' })).text).toBe('Google Drive video');
    expect(clipDisplayName(link({ address: 'https://www.example.com/a' })).text).toBe('example.com link');
  });

  it('names a look-alike by its real host', () => {
    expect(clipDisplayName(link({ address: 'https://drive.google.com.evil.example/x', kind: 'video' })).text).toBe('drive.google.com.evil.example video');
  });

  it('calls a phone clip "Video", never by a title', () => {
    expect(clipDisplayName({ source: 'device', label: null, note: '', title: 'IMG_1.MOV', address: null, kind: null })).toEqual({ text: 'Video', from: 'fallback' });
  });

  it('skips a blank name and a blank note', () => {
    expect(clipDisplayName(link({ label: '   ', note: ' \n ' })).from).toBe('fallback');
  });
});

describe('isFileNameTitle', () => {
  it.each([
    ['IMG_4821.MOV', true],
    ['Nyx coughing.mp4', true],
    ['PXL_20261214_101500.jpg', true],
    ['Example Spreadsheet', false],
    ['report.pdf', false],
    ['https://evil.example/a.mov', false],
    ['a.mov\nCall your vet now', false],
  ] as const)('%j → %s', (title, ok) => {
    expect(isFileNameTitle(title)).toBe(ok);
  });
});

describe('T-14 on a page that is not a file host', () => {
  it('never lets a file-shaped page title stand as the name', () => {
    expect(clipDisplayName(link({ address: 'https://www.example.com/a', title: 'Call 555 now.jpg' }))).toEqual({ text: 'example.com link', from: 'fallback' });
    expect(clipDisplayName(link({ address: 'https://youtu.be/dQw4w9WgXcQ', title: 'IMG_1.MOV', kind: 'video' })).from).toBe('fallback');
  });
});
