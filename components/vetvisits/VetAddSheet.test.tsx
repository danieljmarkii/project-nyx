import { Modal } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { VetAddSheet } from './VetAddSheet';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

// The vet page's one add (CUL-2928, CV-09.4; round 6 §B3).

function renderSheet(over: Partial<Parameters<typeof VetAddSheet>[0]> = {}) {
  const props = {
    petName: 'Nyx',
    happenedLabel: 'A visit that already happened',
    showDocument: true,
    onChoose: jest.fn(),
    onClose: jest.fn(),
    ...over,
  };
  const view = render(<VetAddSheet {...props} />);
  return { props, view };
}

describe('VetAddSheet', () => {
  it('asks one question with three answers, and names the record’s pet', () => {
    renderSheet();
    expect(screen.getByText('Add to Nyx’s vet record')).toBeTruthy();
    expect(screen.getByLabelText('The next visit, a date, the clinic, what it’s for')).toBeTruthy();
    expect(screen.getByLabelText('A visit that already happened, what the vet said, the plan')).toBeTruthy();
    expect(screen.getByLabelText('A document, a photo, a PDF, the clinic’s email')).toBeTruthy();
  });

  it('hands back exactly the answer tapped', () => {
    const { props } = renderSheet();
    fireEvent.press(screen.getByTestId('vet-add-happened'));
    expect(props.onChoose).toHaveBeenCalledTimes(1);
    expect(props.onChoose).toHaveBeenLastCalledWith('happened');
    fireEvent.press(screen.getByTestId('vet-add-booked'));
    fireEvent.press(screen.getByTestId('vet-add-document'));
    expect(props.onChoose).toHaveBeenNthCalledWith(2, 'booked');
    expect(props.onChoose).toHaveBeenNthCalledWith(3, 'document');
    expect(props.onChoose).toHaveBeenCalledTimes(3);
    expect(props.onClose).not.toHaveBeenCalled();
  });

  it('draws no document row where a document cannot be added (C-7)', () => {
    renderSheet({ showDocument: false });
    expect(screen.queryByTestId('vet-add-document')).toBeNull();
    expect(screen.getByTestId('vet-add-booked')).toBeTruthy();
  });

  it('is a layer and never an RN Modal, so the booking sheet it opens is the only one (CUL-662)', () => {
    const { view } = renderSheet();
    expect(view.UNSAFE_queryAllByType(Modal)).toHaveLength(0);
    expect(screen.getByTestId('vet-add-sheet').props.accessibilityViewIsModal).toBe(true);
  });

  it('closes on the scrim and on Done', () => {
    const { props } = renderSheet();
    fireEvent.press(screen.getByTestId('vet-add-scrim', { includeHiddenElements: true }));
    fireEvent.press(screen.getByTestId('vet-add-done'));
    expect(props.onClose).toHaveBeenCalledTimes(2);
    expect(props.onChoose).not.toHaveBeenCalled();
  });

  it('every row is a full 44pt box', () => {
    renderSheet();
    for (const id of ['vet-add-booked', 'vet-add-happened', 'vet-add-document']) {
      const style = [screen.getByTestId(id).props.style].flat(Infinity).reduce((a: object, b: object) => ({ ...a, ...b }), {});
      expect((style as { minHeight: number }).minHeight).toBeGreaterThanOrEqual(44);
    }
  });
});
