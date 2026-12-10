// Save from this visit (CUL-3037): the state table and the CUL-3085 b confirm step.

import { fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { ProposalSection, type ProposalSectionProps } from './ProposalSection';
import { PROPOSALS_FOOT } from '../../constants/visitSummaryCopy';
import type { ProposalRowModel } from '../../lib/visitProposals';

const row = (over: Partial<ProposalRowModel>): ProposalRowModel => ({
  key: 'medicine:motozol',
  kind: 'course',
  name: 'Motozol',
  quote: 'Treat left ear. Motozol. Once a day.',
  pointer: { source: 'notes', start: 0, end: 10 },
  itemId: null,
  badge: null,
  action: 'make',
  verdict: null,
  ambiguous: false,
  waiting: false,
  disabled: null,
  ...over,
});

function renderSection(over: Partial<ProposalSectionProps> = {}) {
  const props: ProposalSectionProps = {
    rows: [row({})],
    contexts: {},
    petName: 'Nyx',
    staleLine: null,
    readFailed: false,
    busyKey: null,
    onConfirmStarted: jest.fn(),
    onAdd: jest.fn(),
    doorFor: () => null,
    ...over,
  };
  render(<ProposalSection {...props} />);
  return props;
}

beforeAll(() => {
  render(<ProposalSection rows={[row({})]} contexts={{}} petName="x" staleLine={null} readFailed={false} busyKey={null} onConfirmStarted={jest.fn()} onAdd={jest.fn()} doorFor={() => null} />).unmount();
}, 60000);

describe('the confirm step (CUL-3085 b)', () => {
  it('Add as a medication never opens the form: it shows the words as a button', () => {
    const p = renderSection();
    fireEvent.press(screen.getByTestId('proposal-medicine:motozol-make'));
    expect(p.onConfirmStarted).not.toHaveBeenCalled();
    expect(screen.getByText('Did Nyx start Motozol? Tap the words if so.')).toBeTruthy();
    expect(screen.getByTestId('proposal-medicine:motozol-started').props.accessibilityLabel)
      .toBe('“Treat left ear. Motozol. Once a day.”. Yes, Nyx started Motozol.');
  });

  it('only the tap on the words asks for the form, with that row', () => {
    const p = renderSection();
    fireEvent.press(screen.getByTestId('proposal-medicine:motozol-make'));
    fireEvent.press(screen.getByTestId('proposal-medicine:motozol-started'));
    expect(p.onConfirmStarted).toHaveBeenCalledTimes(1);
    expect((p.onConfirmStarted as jest.Mock).mock.calls[0][0]).toMatchObject({ key: 'medicine:motozol', name: 'Motozol' });
  });

  it('Not started closes the step and asks for nothing', () => {
    const p = renderSection();
    fireEvent.press(screen.getByTestId('proposal-medicine:motozol-make'));
    fireEvent.press(screen.getByTestId('proposal-medicine:motozol-not-started'));
    expect(p.onConfirmStarted).not.toHaveBeenCalled();
    expect(screen.queryByTestId('proposal-medicine:motozol-confirm')).toBeNull();
    expect(screen.getByTestId('proposal-medicine:motozol-make')).toBeTruthy();
  });

  it('a stale row cannot open the step: its action is disabled and its words stay', () => {
    const p = renderSection({ rows: [row({ disabled: 'stale' })], staleLine: 'Your notes changed after this was written. The summary here is the earlier one.' });
    const make = screen.getByTestId('proposal-medicine:motozol-make');
    expect(make.props.accessibilityState?.disabled).toBe(true);
    fireEvent.press(make);
    expect(screen.queryByTestId('proposal-medicine:motozol-confirm')).toBeNull();
    expect(p.onConfirmStarted).not.toHaveBeenCalled();
    expect(screen.getByText('“Treat left ear. Motozol. Once a day.”')).toBeTruthy();
    expect(screen.getByTestId('proposal-stale')).toBeTruthy();
  });
});

describe('a row that goes stale while its step is open (code review)', () => {
  it('shows its disabled action, and the step does not reopen once current again', () => {
    const base: ProposalSectionProps = {
      rows: [row({})], contexts: {}, petName: 'Nyx', staleLine: null, readFailed: false, busyKey: null,
      onConfirmStarted: jest.fn(), onAdd: jest.fn(), doorFor: () => null,
    };
    const el = (rows: ProposalRowModel[]): ReactElement => <ProposalSection {...base} rows={rows} />;
    const view = render(el([row({})]));
    fireEvent.press(screen.getByTestId('proposal-medicine:motozol-make'));
    expect(screen.getByTestId('proposal-medicine:motozol-confirm')).toBeTruthy();
    view.rerender(el([row({ disabled: 'stale' })]));
    expect(screen.queryByTestId('proposal-medicine:motozol-confirm')).toBeNull();
    expect(screen.getByTestId('proposal-medicine:motozol-make').props.accessibilityState?.disabled).toBe(true);
    view.rerender(el([row({})]));
    expect(screen.queryByTestId('proposal-medicine:motozol-confirm')).toBeNull();
  });
});

describe('the state table', () => {
  it('a course on record offers Add to this visit, which never opens a form', () => {
    const add = row({ key: 'medicine:pred', name: 'Prednisolone', action: 'add', itemId: 'c1', badge: 'on_record' });
    const p = renderSection({ rows: [add] });
    fireEvent.press(screen.getByTestId('proposal-medicine:pred-add'));
    expect(p.onAdd).toHaveBeenCalledTimes(1);
    expect(p.onConfirmStarted).not.toHaveBeenCalled();
    expect(screen.queryByTestId('proposal-medicine:pred-make')).toBeNull();
    expect(screen.queryByTestId('proposal-medicine:pred-confirm')).toBeNull();
  });

  it('a stale add is disabled; another add in flight holds this one', () => {
    renderSection({ rows: [row({ key: 'a', action: 'add', itemId: 'c1', disabled: 'stale' }), row({ key: 'b', action: 'add', itemId: 'c2' })], busyKey: 'x' });
    expect(screen.getByTestId('proposal-a-add').props.accessibilityState?.disabled).toBe(true);
    expect(screen.getByTestId('proposal-b-add').props.accessibilityState?.disabled).toBe(true);
  });

  it('on this visit (Linked, Saved here, You set it): a door at most, never a form or a write', () => {
    for (const badge of ['linked', 'saved_here', 'you_set_it'] as const) {
      const open = jest.fn();
      const p = renderSection({ rows: [row({ key: `k-${badge}`, action: null, itemId: 'c1', badge })], doorFor: () => open });
      expect(screen.queryByTestId(`proposal-k-${badge}-make`)).toBeNull();
      expect(screen.queryByTestId(`proposal-k-${badge}-add`)).toBeNull();
      fireEvent.press(screen.getByTestId(`proposal-k-${badge}-open`));
      expect(open).toHaveBeenCalledTimes(1);
      expect(p.onConfirmStarted).not.toHaveBeenCalled();
      expect(p.onAdd).not.toHaveBeenCalled();
      screen.unmount();
    }
  });

  it('a waiting row has no action until the record answers', () => {
    renderSection({ rows: [row({ action: null, waiting: true })] });
    expect(screen.queryByTestId('proposal-medicine:motozol-make')).toBeNull();
    expect(screen.getByTestId('proposal-medicine:motozol-waiting')).toBeTruthy();
  });

  it('there is no add all, and no count in the heading', () => {
    renderSection({ rows: [row({ key: 'a' }), row({ key: 'b', action: 'add', itemId: 'c1' })] });
    expect(screen.queryByText(/add all/i)).toBeNull();
    expect(screen.queryByText(/save all/i)).toBeNull();
    expect(screen.getByText('Save from this visit')).toBeTruthy();
    expect(screen.queryByText(/Save from this visit\s*\d/)).toBeNull();
  });

  it('the heading drops "Save" and the foot leaves once nothing can act', () => {
    renderSection({ rows: [row({ action: null, itemId: 'c1', badge: 'saved_here' })] });
    expect(screen.getByText('From this visit')).toBeTruthy();
    expect(screen.queryByTestId('proposal-foot')).toBeNull();
  });

  it('round 7 rule 8: the foot line, word for word', () => {
    renderSection();
    expect(screen.getByTestId('proposal-foot').props.children).toBe(PROPOSALS_FOOT);
    expect(PROPOSALS_FOOT).toBe('Adding to this visit saves when you tap it, with Undo. Everything else opens its own form.');
  });

  it('draws nothing with no rows', () => {
    renderSection({ rows: [] });
    expect(screen.queryByTestId('proposal-section')).toBeNull();
  });
});
