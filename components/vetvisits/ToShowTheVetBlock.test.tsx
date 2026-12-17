import * as RN from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { VisitClipItem, VisitClipsRead } from '../../lib/visitClips';

// Links PR-09 (CUL-3190; spec docs/nyx-links-requirements.md §2.3 (A), criteria 8 and 12):
// *To show the vet* on the visit page.
//
// THE FLAG-OFF DIFFERENTIAL (C-36, C-41). With `links` off the block is compared with its
// ABSENCE: the Booked face holding the block equals the Booked face with no block at all,
// over a non-vacuous tree, AND the read is never issued over a fixture that would answer
// (the block's rows wait on an async read, which a first-frame tree cannot see).
//
// Only the READ is stubbed; every pure function in lib/visitClips.ts is the real one (C-34).

let mockFlag = false;
jest.mock('../../hooks/useAppConfig', () => ({ useAllowlistFlag: (key: string) => key === 'links' && mockFlag }));
jest.mock('../../hooks/useVetReminders', () => ({}));
jest.mock('../../lib/supabase', () => ({ supabase: {} }));
jest.mock('../../lib/storage', () => ({ uploadPhoto: jest.fn(), compressForUpload: jest.fn() }));

const mockRead = jest.fn<Promise<VisitClipsRead>, [string]>();
jest.mock('../../lib/visitClips', () => ({
  ...jest.requireActual('../../lib/visitClips'),
  readVisitClips: (petId: string) => mockRead(petId),
}));

import { BookedFace, type BookedFaceProps } from './BookedFace';
import { ToShowTheVetBlock } from './ToShowTheVetBlock';
import { pinSuiteClock } from '../../testUtils/pinnedClock';

// Fixtures here are 2026 dates, shown without a year only inside 2026: pin the year (CUL-3259).
pinSuiteClock();

const DRIVE = 'https://drive.google.com/file/d/abc/view';
const at = (d: number, h = 9) => new Date(2026, 11, d, h, 0).toISOString();

function item(id: string, over: Partial<VisitClipItem> = {}): VisitClipItem {
  return {
    id, event_id: `e-${id}`, source: 'link', url: DRIVE, title: null, label: null, kind: 'unknown',
    device_kind: null, local_uri: null, holder_id: null, created_at: at(14), event_type: 'cough', occurred_at: at(14),
    notes: null, intake_rating: null, food_type: null, position: 1, of: 1, ...over,
  };
}

const WINDOW = { kind: 'since_visit' as const, firstDay: '2026-11-03' };
const ready = (items: VisitClipItem[]): VisitClipsRead => ({ state: 'ready', window: WINDOW, items });

function bookedProps(over: Partial<BookedFaceProps> = {}): BookedFaceProps {
  return {
    petName: 'Nyx',
    eyebrow: 'Thursday · 10:30 am',
    spoken: 'Booked, Thursday, 10:30 am',
    subtitle: 'Riverside · Dr. Chen · recheck',
    worthRaising: { rows: [], signalUnavailable: false, intakeUnavailable: false },
    recordState: 'ready',
    onRetryRecord: jest.fn(),
    questions: [],
    onAddQuestion: jest.fn(),
    onOpenQuestion: jest.fn(),
    draft: '',
    onChangeDraft: jest.fn(),
    reminderStatus: 'on',
    reminderTimes: [],
    onOpenReminderSettings: jest.fn(),
    onOpenSystemSettings: jest.fn(),
    onOpenRundown: jest.fn(),
    onSendReport: jest.fn(),
    ...over,
  };
}

async function flush(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
  });
}

beforeEach(() => {
  mockFlag = false;
  mockRead.mockReset();
  // A fixture that WOULD answer: an absence below proves the gate only because this was there to leak.
  mockRead.mockResolvedValue(ready([item('a')]));
});

afterEach(() => jest.restoreAllMocks());

describe('flag off (criterion 8)', () => {
  it('the Booked face with the block equals the face with no block, and the read never runs', async () => {
    const withBlock = render(
      <BookedFace {...bookedProps({ showVet: <ToShowTheVetBlock petId="pet-1" onOpenLog={jest.fn()} /> })} />,
    );
    await flush();
    const on = JSON.stringify(withBlock.toJSON());
    withBlock.unmount();
    const absent = render(<BookedFace {...bookedProps()} />);
    const off = JSON.stringify(absent.toJSON());
    // Non-vacuity floor: the face itself drew.
    expect(off).toContain('booked-face');
    expect(on).toBe(off);
    expect(mockRead).not.toHaveBeenCalled();
  });

  it('the same block, flag on, draws and reads (the differential is not green over nothing)', async () => {
    mockFlag = true;
    render(<BookedFace {...bookedProps({ showVet: <ToShowTheVetBlock petId="pet-1" onOpenLog={jest.fn()} /> })} />);
    await flush();
    expect(mockRead).toHaveBeenCalledWith('pet-1');
    expect(screen.getByText('To show the vet')).toBeTruthy();
  });
});

describe('flag on (criterion 12)', () => {
  beforeEach(() => {
    mockFlag = true;
  });

  it('seats under To raise and above Notes on the Booked face', async () => {
    render(<BookedFace {...bookedProps({ showVet: <ToShowTheVetBlock petId="pet-1" onOpenLog={jest.fn()} /> })} />);
    await flush();
    const json = JSON.stringify(screen.toJSON());
    const raise = json.indexOf('"testID":"booked-section-raise"');
    const block = json.indexOf('"testID":"visit-show-vet"');
    const notes = json.indexOf('"testID":"booked-section-notes"');
    expect(raise).toBeGreaterThan(-1);
    expect(raise < block && block < notes).toBe(true);
  });

  it('is absent when empty and when the read failed, never an empty state', async () => {
    mockRead.mockResolvedValueOnce(ready([]));
    const empty = render(<ToShowTheVetBlock petId="pet-1" onOpenLog={jest.fn()} />);
    await flush();
    expect(empty.toJSON()).toBeNull();
    empty.unmount();
    mockRead.mockResolvedValueOnce({ state: 'failed' });
    const failed = render(<ToShowTheVetBlock petId="pet-1" onOpenLog={jest.fn()} />);
    await flush();
    expect(failed.toJSON()).toBeNull();
  });

  it('six rows, then All N; All N opens the rest in place until History\'s filter is its door', async () => {
    mockRead.mockResolvedValueOnce(ready(Array.from({ length: 8 }, (_, i) => item(`i${i}`))));
    render(<ToShowTheVetBlock petId="pet-1" onOpenLog={jest.fn()} />);
    await flush();
    expect(screen.getByText('Since the last visit, Tue 3 Nov')).toBeTruthy();
    expect(screen.getAllByTestId(/^visit-clip-open-/)).toHaveLength(6);
    fireEvent.press(screen.getByTestId('visit-show-vet-all'));
    expect(screen.getAllByTestId(/^visit-clip-open-/)).toHaveLength(8);
    expect(screen.queryByTestId('visit-show-vet-all')).toBeNull();
  });

  it('All N takes its door when the host hands one', async () => {
    mockRead.mockResolvedValueOnce(ready(Array.from({ length: 7 }, (_, i) => item(`i${i}`))));
    const onOpenAll = jest.fn();
    render(<ToShowTheVetBlock petId="pet-1" onOpenLog={jest.fn()} onOpenAll={onOpenAll} />);
    await flush();
    expect(screen.getByText('All 7')).toBeTruthy();
    fireEvent.press(screen.getByTestId('visit-show-vet-all'));
    expect(onOpenAll).toHaveBeenCalledTimes(1);
    expect(screen.getAllByTestId(/^visit-clip-open-/)).toHaveLength(6);
  });

  it('the row: History\'s line, the one display name (the note, never a page title), Added when it differs', async () => {
    mockRead.mockResolvedValueOnce(
      ready([
        item('m', {
          event_type: 'meal', intake_rating: 'refused', occurred_at: at(11, 18), created_at: at(13),
          notes: 'Sniffed it twice and left', title: 'Win a free iPhone',
        }),
      ]),
    );
    render(<ToShowTheVetBlock petId="pet-1" onOpenLog={jest.fn()} />);
    await flush();
    expect(screen.getByText('Meal · Fri 11 Dec, 6:00 PM · Refused')).toBeTruthy();
    expect(screen.getByText('“Sniffed it twice and left”')).toBeTruthy();
    expect(screen.getByText('Added Sun 13 Dec')).toBeTruthy();
    expect(screen.queryByText(/Win a free iPhone/)).toBeNull();
  });

  it('one tap opens a link exactly as saved', async () => {
    const open = jest.spyOn(RN.Linking, 'openURL').mockResolvedValue(undefined);
    render(<ToShowTheVetBlock petId="pet-1" onOpenLog={jest.fn()} />);
    await flush();
    fireEvent.press(screen.getByTestId('visit-clip-open-a'));
    expect(open).toHaveBeenCalledWith(DRIVE);
  });

  it('a link that will not open says so', async () => {
    jest.spyOn(RN.Linking, 'openURL').mockRejectedValue(new Error('no handler'));
    const alert = jest.spyOn(RN.Alert, 'alert').mockImplementation(() => undefined);
    render(<ToShowTheVetBlock petId="pet-1" onOpenLog={jest.fn()} />);
    await flush();
    fireEvent.press(screen.getByTestId('visit-clip-open-a'));
    await flush();
    expect(alert).toHaveBeenCalledWith('Couldn’t open that link.');
  });

  it('a phone clip held elsewhere says where it is and never pretends to play: its tap opens the log', async () => {
    mockRead.mockResolvedValueOnce(ready([item('d', { source: 'device', url: null, device_kind: 'iPhone' })]));
    const onOpenLog = jest.fn();
    render(<ToShowTheVetBlock petId="pet-1" onOpenLog={onOpenLog} />);
    await flush();
    expect(screen.getByText('Saved on an iPhone, not this one')).toBeTruthy();
    expect(screen.getByText('Video')).toBeTruthy();
    fireEvent.press(screen.getByTestId('visit-clip-open-d'));
    expect(onOpenLog).toHaveBeenCalledWith('e-d');
  });

  it('the visible ⋯ holds Open in {host} and Open the log', async () => {
    const original = RN.Platform.OS;
    RN.Platform.OS = 'ios';
    const sheet = jest.spyOn(RN.ActionSheetIOS, 'showActionSheetWithOptions').mockImplementation(() => undefined);
    const onOpenLog = jest.fn();
    try {
      render(<ToShowTheVetBlock petId="pet-1" onOpenLog={onOpenLog} />);
      await flush();
      fireEvent.press(screen.getByTestId('visit-clip-more-a'));
      const [opts, run] = sheet.mock.calls[0];
      expect(opts.options).toEqual(['Open in Google Drive', 'Open the log', 'Cancel']);
      run(1);
      expect(onOpenLog).toHaveBeenCalledWith('e-a');
    } finally {
      RN.Platform.OS = original;
    }
  });
});
