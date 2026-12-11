import type { VetVisitDetail } from '../../lib/vetVisits';

// The one fixture every Correct the visit row tests against (spec §4.5, "One fixture for
// every row"): Nyx's Sep 16, 2026 visit, the record the PM opened on 2026-11-19 and read as
// "only time, doctor and notes" (CUL-2817). 1,817 characters of notes, one ended trial
// linked to the visit, one document, two owner questions, both asked.
//
// Not a test file, so each row's suite imports the same record rather than retyping it.

/** The length the PM's real notes ran to. Asserted, so an edit here cannot shorten the case. */
export const SEP_16_NOTES_LENGTH = 1817;

export const SEP_16_NOTES =
  '8.22 lbs. Dr Miller isn\'t concerned about the weight and said we could increase her food intake as n' +
  'eeded. I explained that was tough to do given the circumstances. Nyxy both sneezed and shook her ear' +
  ' during the vet visit w dr miller. So she was able to see that in action. Showed dr miller the video' +
  ' of the cough. She looked in both ears and saw some redness in the left one but no discharge, so no ' +
  'swab today. We talked about the trial food and how long to keep going before we call it. She wants a' +
  ' minimum of eight weeks and is leaning toward twelve. If the ear shaking keeps up for more than a we' +
  'ek we should call and she will fit us in. She asked about treats and I said none since the start, on' +
  'ly the trial kibble and water. Vomiting has been about once a week, mostly in the morning before bre' +
  'akfast, and she thinks that pattern points at an empty stomach more than the food. Try a small late ' +
  'evening portion and see if the morning vomit stops. She looked in both ears and saw some redness in ' +
  'the left one but no discharge, so no swab today. We talked about the trial food and how long to keep' +
  ' going before we call it. She wants a minimum of eight weeks and is leaning toward twelve. If the ea' +
  'r shaking keeps up for more than a week we should call and she will fit us in. She asked about treat' +
  's and I said none since the start, only the trial kibble and water. Vomiting has been about once a w' +
  'eek, mostly in the morning before breakfast, and she thinks that pattern points at an empty stomach ' +
  'more than the food. Try a small late evening portion and see if the morning vomit stops. She looked ' +
  'in both ears and saw some redness in the left one but no discharge, so no swab today. We talked abou' +
  't the trial food and how long to keep going before we call it. She wants a minimum of eight weeks an' +
  'd is leaning towa';

export const SEP_16_PET_ID = 'pet-nyx';
export const SEP_16_VISIT_ID = 'visit-sep-16';
export const SEP_16_TRIAL_ID = 'trial-rc-sp';
export const SEP_16_QUESTIONS = [
  'Coming up on 8 weeks of the trial. Is it worth continuing?',
  'When she’s had ear infections in the past, which ear?',
] as const;

export function sep16Visit(over: Partial<VetVisitDetail> = {}): VetVisitDetail {
  return {
    visit: {
      id: SEP_16_VISIT_ID,
      pet_id: SEP_16_PET_ID,
      visited_at: '2026-09-16',
      clinic_name: 'Completely Cat Clinic',
      vet_name: 'Dr Miller',
      reason: 'Potential ear infection',
      notes: SEP_16_NOTES,
      next_visit_at: null,
      deleted_at: null,
      channel: 'in_clinic',
      contacted_at: null,
    },
    links: {
      medicationNames: [], trialCount: 1, documentCount: 1, hasNextVisit: false, nextVisitAt: null, nextVisitBooked: false,
    },
    questions: SEP_16_QUESTIONS.map((text, i) => ({
      id: `q${i + 1}`,
      text,
      source: 'owner' as const,
      source_ref: null,
      asked_at: '2026-09-16T15:00:00.000Z',
    })),
    medications: [],
    trials: [
      {
        id: SEP_16_TRIAL_ID,
        label: 'Royal Canin Selected Protein PR, Dry',
        status: 'completed',
        startedAt: '2026-08-04',
      },
    ],
    documents: [{ groupId: 'doc-invoice', title: 'Nyx - Invoice', kind: 'invoice', documentDate: '2026-09-16' }],
    ...over,
  };
}

/** A visit that is a date and a place and nothing else (frame F1). */
export function bareVisit(over: Partial<VetVisitDetail['visit']> = {}): VetVisitDetail {
  return {
    visit: {
      id: 'visit-nov-14', pet_id: SEP_16_PET_ID, visited_at: '2026-11-14', clinic_name: 'Completely Cat Clinic',
      vet_name: null, reason: null, notes: null, next_visit_at: null, deleted_at: null, channel: 'in_clinic',
      contacted_at: null, ...over,
    },
    links: {
      medicationNames: [], trialCount: 0, documentCount: 0, hasNextVisit: false, nextVisitAt: null, nextVisitBooked: false,
    },
    questions: [],
    medications: [],
    trials: [],
    documents: [],
  };
}
