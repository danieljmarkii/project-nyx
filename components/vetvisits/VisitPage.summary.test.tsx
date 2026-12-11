// Acceptance 7 on the visit page itself (CUL-3026; pm-feature-review blocking 2; C-36): with the
// flag off the page is the page WITHOUT the feature, compared against the slot's absence, never
// against a flag-on render. The slot here is the real VisitSummarySlot over a fixture that would
// answer if it were asked (C-41), so the absence proves the gate.

import type { ComponentProps } from 'react';
import { act, render } from '@testing-library/react-native';

let mockFlag = false;
const mockInvoke = jest.fn();
jest.mock('@react-native-community/datetimepicker', () => ({ __esModule: true, default: () => null }));
jest.mock('../../hooks/useAppConfig', () => ({ useAllowlistFlag: (key: string) => (key === 'visit_summary' ? mockFlag : false) }));
jest.mock('../../hooks/useIsOnline', () => ({ useIsOnline: () => true }));
jest.mock('../../lib/supabase', () => ({ supabase: { functions: { invoke: (...a: unknown[]) => mockInvoke(...a) } } }));
jest.mock('../../lib/db', () => ({ getDb: () => ({ getAllAsync: jest.fn().mockResolvedValue([]) }) }));
jest.mock('expo-router', () => ({ useFocusEffect: () => undefined }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));

import { VisitPage } from './VisitPage';
import { sep16Visit } from './visitPageFixture';
import { VisitSummarySlot } from '../visitSummary/VisitSummarySlot';
import { summaryFixture } from '../visitSummary/fixtures.testutil';

type PageProps = ComponentProps<typeof VisitPage>;

beforeEach(() => {
  mockInvoke.mockReset();
  mockInvoke.mockResolvedValue({ data: { ok: true, summary: summaryFixture() }, error: null });
});

function page(summary?: PageProps['summary']) {
  const detail = sep16Visit();
  const props: PageProps = {
    face: 'visited',
    detail,
    petName: 'Nyx',
    recheckBooking: null,
    careAnswers: [],
    onShowOnHomeAgain: jest.fn(),
    onEditNotes: jest.fn(),
    onEditFact: jest.fn(),
    onAddToVisit: jest.fn(),
    onOpenRecheck: jest.fn(),
    onBookRecheck: jest.fn(),
    courseDoor: () => null,
    trialDoor: () => null,
    onOpenDocument: jest.fn(),
    onResultsArrived: jest.fn(),
    pdfAvailable: true,
    onOpenQuestion: jest.fn(),
    summary,
  };
  return render(<VisitPage {...props} />);
}

function slot() {
  const detail = sep16Visit();
  return (
    <VisitSummarySlot
      visitId={detail.visit.id}
      petId={detail.visit.pet_id}
      petName="Nyx"
      notes={detail.visit.notes}
      questions={{ total: detail.questions.length, asked: detail.questions.length }}
      dateShort="Sep 16"
      titleOfDocument={(d) => d.title ?? 'Document'}
      onOpenSummary={jest.fn()}
      onOpenQuote={jest.fn()}
      onOpenSettings={jest.fn()}
    />
  );
}

it('flag off: the page with the slot equals the page without it, and nothing was requested', async () => {
  mockFlag = false;
  const absent = page().toJSON();
  const withSlot = page(slot());
  await act(async () => { await Promise.resolve(); });
  // Non-vacuity: the page drew something to compare.
  expect(absent).not.toBeNull();
  // Compared as serialised trees: each render hands the page fresh jest.fn() callbacks, which
  // never compare equal, and the props a callback lands on are the same keys either way.
  expect(JSON.stringify(withSlot.toJSON())).toBe(JSON.stringify(absent));
  expect(mockInvoke).not.toHaveBeenCalled();
});

it('flag on: the same fixture draws the summary card under the header (the absence above proves the gate)', async () => {
  mockFlag = true;
  const { findByTestId } = page(slot());
  expect(await findByTestId('summary-card')).toBeTruthy();
  expect(mockInvoke).toHaveBeenCalled();
});
