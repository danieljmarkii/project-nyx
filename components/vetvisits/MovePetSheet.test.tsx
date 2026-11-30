import { Modal } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { MOVE_OFFLINE_NOTE, MovePetSheet, moveFailedNote, type MovePetSheetProps } from './MovePetSheet';

// CUL-2824 (spec §4.5 D5, CV-08.3, CV-08.4; mock D3) — the one confirm on a move.

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
const mockFocus = jest.fn();
jest.mock('../../lib/a11yFocus', () => ({ focusAccessibility: (node: unknown) => mockFocus(node) }));

const QUESTIONS = JSON.stringify([
  { id: 'q1', text: 'Is the ear still inflamed?', source: 'owner' },
  { id: 'q2', text: 'Can we stop the drops?', source: 'owner' },
  { id: 'r1', text: 'Vomited 3 times since Nov 1', source: 'record' },
]);

function props(over: Partial<MovePetSheetProps> = {}): MovePetSheetProps {
  return {
    visible: true,
    fromPetName: 'Nyx',
    candidates: [{ id: 'pet-b', name: 'Miso' }],
    prep: { questions: QUESTIONS, notesDraft: 'Left ear.' },
    online: true,
    onMove: jest.fn(async () => undefined),
    onClose: jest.fn(),
    ...over,
  };
}

beforeEach(() => {
  jest.useFakeTimers();
  mockFocus.mockClear();
});
afterEach(() => {
  jest.useRealTimers();
});

describe('MovePetSheet', () => {
  it('renders nothing, and no Modal, while closed', () => {
    render(<MovePetSheet {...props({ visible: false })} />);
    expect(screen.queryByTestId('move-pet-sheet')).toBeNull();
    expect(screen.UNSAFE_queryAllByType(Modal)).toHaveLength(0);
  });

  it('open: exactly one Modal, a modal layer, and focus goes to its title', () => {
    render(<MovePetSheet {...props()} />);
    expect(screen.UNSAFE_queryAllByType(Modal)).toHaveLength(1);
    expect(screen.getByTestId('move-pet-sheet').props.accessibilityViewIsModal).toBe(true);
    act(() => {
      jest.runOnlyPendingTimers();
    });
    expect(mockFocus).toHaveBeenCalledTimes(1);
  });

  it('one other pet: says what moves, and how many record rows stay, before anything is written', () => {
    const p = props();
    render(<MovePetSheet {...p} />);
    expect(screen.getByText('Move this appointment to Miso?')).toBeTruthy();
    expect(screen.getByText('Your 2 questions and your notes move with it.')).toBeTruthy();
    expect(screen.getByText('1 row that came from Nyx’s record stays behind, because it is about Nyx.')).toBeTruthy();
    expect(screen.getByText('Move to Miso')).toBeTruthy();
    expect(screen.queryByTestId('move-pet-offline')).toBeNull();
    expect(screen.queryByTestId('move-pet-failed')).toBeNull();
    expect(p.onMove).not.toHaveBeenCalled();
  });

  it('says nothing stays when nothing does', () => {
    render(<MovePetSheet {...props({ prep: { questions: null, notesDraft: null } })} />);
    expect(screen.getByText('Its date, clinic and reason move with it.')).toBeTruthy();
    expect(screen.queryByText(/stays? behind/)).toBeNull();
  });

  it('the confirm moves to that pet, once', async () => {
    const p = props();
    render(<MovePetSheet {...p} />);
    await act(async () => {
      fireEvent.press(screen.getByTestId('move-pet-confirm'));
    });
    expect(p.onMove).toHaveBeenCalledTimes(1);
    expect(p.onMove).toHaveBeenCalledWith('pet-b');
  });

  it('offline: says the move saves on this phone', () => {
    render(<MovePetSheet {...props({ online: false })} />);
    expect(screen.getByText(MOVE_OFFLINE_NOTE)).toBeTruthy();
    expect(MOVE_OFFLINE_NOTE).not.toContain('!');
  });

  it('failed: stays open, says the booking is still the first pet’s, and the button retries', async () => {
    const onMove = jest.fn<Promise<void>, [string]>().mockRejectedValueOnce(new Error('db down')).mockResolvedValueOnce(undefined);
    const p = props({ onMove });
    render(<MovePetSheet {...p} />);
    await act(async () => {
      fireEvent.press(screen.getByTestId('move-pet-confirm'));
    });
    const failed = screen.getByTestId('move-pet-failed');
    expect(failed.props.children).toBe(moveFailedNote('Nyx'));
    expect(failed.props.accessibilityRole).toBe('alert');
    expect(screen.queryByText(/db down/)).toBeNull();
    expect(p.onClose).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.press(screen.getByText('Try again'));
    });
    await waitFor(() => expect(onMove).toHaveBeenCalledTimes(2));
    expect(screen.queryByTestId('move-pet-failed')).toBeNull();
  });

  it('cannot be closed, or confirmed twice, while the move is in flight', async () => {
    let finish: () => void = () => undefined;
    const onMove = jest.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
    const p = props({ onMove });
    render(<MovePetSheet {...p} />);
    fireEvent.press(screen.getByTestId('move-pet-confirm'));
    fireEvent.press(screen.getByTestId('move-pet-confirm'));
    fireEvent.press(screen.getByTestId('move-pet-scrim', { includeHiddenElements: true }));
    fireEvent.press(screen.getByTestId('move-pet-back'));
    expect(onMove).toHaveBeenCalledTimes(1);
    expect(p.onClose).not.toHaveBeenCalled();
    await act(async () => {
      finish();
    });
  });

  it('Not now and the scrim close without moving', () => {
    const p = props();
    render(<MovePetSheet {...p} />);
    fireEvent.press(screen.getByText('Not now'));
    fireEvent.press(screen.getByTestId('move-pet-scrim', { includeHiddenElements: true }));
    expect(p.onClose).toHaveBeenCalledTimes(2);
    expect(p.onMove).not.toHaveBeenCalled();
  });

  it('two or more other pets: asks which first, in the same Modal, and can go back', () => {
    const p = props({ candidates: [{ id: 'pet-b', name: 'Miso' }, { id: 'pet-c', name: 'Pip' }] });
    render(<MovePetSheet {...p} />);
    expect(screen.getByText('Whose appointment is this?')).toBeTruthy();
    expect(screen.getByText('It is under Nyx now.')).toBeTruthy();
    expect(screen.queryByTestId('move-pet-confirm')).toBeNull();
    fireEvent.press(screen.getByLabelText('Move this appointment to Pip'));
    expect(screen.getByText('Move this appointment to Pip?')).toBeTruthy();
    expect(screen.UNSAFE_queryAllByType(Modal)).toHaveLength(1);
    fireEvent.press(screen.getByText('Pick another pet'));
    expect(screen.getByText('Whose appointment is this?')).toBeTruthy();
    expect(p.onMove).not.toHaveBeenCalled();
  });

  it('a re-open starts from the top: no pet picked, no stale failure', () => {
    const p = props({ candidates: [{ id: 'pet-b', name: 'Miso' }, { id: 'pet-c', name: 'Pip' }] });
    const view = render(<MovePetSheet {...p} />);
    fireEvent.press(screen.getByLabelText('Move this appointment to Pip'));
    view.rerender(<MovePetSheet {...p} visible={false} />);
    view.rerender(<MovePetSheet {...p} visible />);
    expect(screen.getByText('Whose appointment is this?')).toBeTruthy();
  });
});
