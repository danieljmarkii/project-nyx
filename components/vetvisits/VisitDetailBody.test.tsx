import { render } from '@testing-library/react-native';
import { VisitDetailBody, visitDocumentLabel } from './VisitDetailBody';
import type { VetVisitDetail } from '../../lib/vetVisits';

function detail(over: Partial<VetVisitDetail> = {}): VetVisitDetail {
  return {
    visit: {
      id: 'v-sep', pet_id: 'pet-a', visited_at: '2026-09-16', clinic_name: 'Completely Cat Clinic',
      vet_name: null, reason: null, notes: null, next_visit_at: null, deleted_at: null,
    },
    links: { medicationNames: [], trialCount: 0, documentCount: 0, hasNextVisit: false },
    questions: [],
    medications: [],
    trials: [],
    documents: [],
    ...over,
  };
}

// Since Correct the visit row 02 (CUL-2817) a clinic visit is the one page's Visited face
// (`VisitPage.test.tsx` holds its cases). What this body still answers for is a call, text
// or email (`VetContactsRecord.test.tsx`), and the document label both pages share.
describe('VisitDetailBody — a clinic visit is not drawn here', () => {
  it('renders nothing for an exam or for a row whose channel was never learned', () => {
    for (const channel of ['in_clinic', null, undefined]) {
      const d = detail();
      const view = render(
        <VisitDetailBody
          detail={{ ...d, visit: { ...d.visit, channel } }}
          petName="Nyx"
          onOpenDocument={jest.fn()}
          onAddToPlan={jest.fn()}
          courseDoor={() => null}
          trialDoor={() => null}
          onResultsArrived={jest.fn()}
          pdfAvailable
        />,
      );
      expect(view.toJSON()).toBeNull();
      view.unmount();
    }
  });
});

describe('visitDocumentLabel', () => {
  it('names an untitled result as results, and keeps an owner’s title', () => {
    // This year's date, so the label carries no year whatever day the suite runs (C-29).
    const day = `${new Date().getFullYear()}-09-20`;
    expect(visitDocumentLabel({ title: null, kind: 'lab_result', documentDate: day })).toBe('Results — Sep 20');
    expect(visitDocumentLabel({ title: null, kind: 'lab_result', documentDate: null })).toBe('Results');
    expect(visitDocumentLabel({ title: '  Senior panel ', kind: 'lab_result', documentDate: day })).toBe('Senior panel');
    expect(visitDocumentLabel({ title: null, kind: 'other', documentDate: day })).toBe('Document — Sep 20');
  });
});

// CUL-2822 (CV-06.2): a call's page is a reader of the recheck too. Set, it names the date;
// cleared, it says nothing about one; past, it stays a date and never becomes an ask.
describe('VisitDetailBody — the recheck on a call, set, cleared and past', () => {
  function call(nextVisitAt: string | null) {
    const d = detail();
    return render(
      <VisitDetailBody
        detail={{ ...d, visit: { ...d.visit, channel: 'phone', next_visit_at: nextVisitAt } }}
        petName="Nyx"
        onOpenDocument={jest.fn()}
        onAddToPlan={jest.fn()}
        courseDoor={() => null}
        trialDoor={() => null}
        onResultsArrived={jest.fn()}
        pdfAvailable
      />,
    );
  }
  const year = new Date().getFullYear();

  it('set: names the date', () => {
    expect(call(`${year}-10-28`).getByText('Recheck around Oct 28')).toBeTruthy();
  });

  it('cleared: no recheck line at all', () => {
    const view = call(null);
    expect(view.queryByText(/Recheck around/)).toBeNull();
    expect(view.queryByText('Next visit')).toBeNull();
  });

  it('past: still the date the vet named, with no ask and no "booked"', () => {
    const view = call(`${year - 1}-10-28`);
    expect(view.getByText(`Recheck around Oct 28, ${year - 1}`)).toBeTruthy();
    expect(view.queryByText(/Booked|Did .* happen/i)).toBeNull();
  });
});
