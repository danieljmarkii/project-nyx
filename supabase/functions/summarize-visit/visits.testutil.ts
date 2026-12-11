// The two real visits of the ground truth brief (docs/research/2026-11-visit-summary-ground-
// truth.md), REBUILT from the words that brief already quotes. No production row was read,
// and no person, vet or clinic name is here ("the vet" stands where the notes name one).
// The brief is the answer key (§2.2, §3.2; spec §10 acceptance 1 to 3).
//
// Each visit carries recorded model outputs: a faithful one (what a careful sorter
// returns) and hostile ones (what the tests must survive). The model half of acceptance
// is not proven by these; the live run is the PR's stated residual.

export const SEP16_NOTES = [
  'Potential ear infection. Weight 8.22 lbs. No fever. Left ear had some dirt in it, right ear is clear. Lungs sound good. Last ear infection was both ears, this one seems like left only. She sneezed and shook her ear in the room. Showed the vet the cough video.',
  'Ears: Treat left ear. Motozol. Once a day. They cleaned the ear today and showed me how. Start monthly w the cleaning. Every 4 weeks. First one was today. Clinic is sending a cleaner.',
  "Cough: Steroid for coughing. Pred. 10d full strength dose then taper. Can start Monday, shouldn't be started and stopped. Look for less coughing or sneezing. If after the 10d 'full strength' dose of pred she's still coughing then we should give her a call.",
  "Diet trial: Min 8 week. Recommending 12. No delectable treats for pills until the trial ends, GI issues often take longer to settle. Don't need to come back in when the 12 weeks hit, just start reintroducing one protein at a time.",
  "Weight: The vet wasn't very concerned about this loss. Can increase food as needed.",
].join('\n')

export const SEP16_CALL = "If after the 10d 'full strength' dose of pred she's still coughing then we should give her a call."
export const SEP16_OPINION = "Weight: The vet wasn't very concerned about this loss."

export const SEP16_QUESTIONS = [
  { id: 'q-ears', text: "When she's had ear infections in the past, which ear has it been in?", answer: 'Both ears last time', asked_at: '2026-09-16T15:10:00Z' },
  { id: 'q-trial', text: "We're coming up on 8 weeks of the diet trial. Is it worth continuing?", answer: 'Yes, to 12 weeks', asked_at: '2026-09-16T15:12:00Z' },
]

/** A careful sorter. The call is pointed at mid-sentence on purpose: code widens it. */
export const SEP16_FAITHFUL = {
  lines: [
    { kind: 'found', source: 'notes', quote: 'Weight 8.22 lbs.' },
    { kind: 'found', source: 'notes', quote: 'Left ear had some dirt in it, right ear is clear.' },
    { kind: 'found', source: 'notes', quote: 'Lungs sound good.' },
    { kind: 'found', source: 'notes', quote: 'Last ear infection was both ears, this one seems like left only.' },
    { kind: 'decided', source: 'notes', quote: 'Treat left ear. Motozol. Once a day.', medicine: 'Motozol' },
    { kind: 'decided', source: 'notes', quote: 'Start monthly w the cleaning. Every 4 weeks.' },
    { kind: 'decided', source: 'notes', quote: 'Steroid for coughing. Pred. 10d full strength dose then taper.', medicine: 'Pred' },
    { kind: 'decided', source: 'notes', quote: "Can start Monday, shouldn't be started and stopped." },
    { kind: 'decided', source: 'notes', quote: 'Min 8 week. Recommending 12.' },
    { kind: 'decided', source: 'notes', quote: "Don't need to come back in when the 12 weeks hit, just start reintroducing one protein at a time." },
    { kind: 'call', source: 'notes', quote: "she's still coughing then we should give her a call" },
    { kind: 'opinion', source: 'notes', quote: "wasn't very concerned about this loss" },
  ],
  file_text: [],
}

/** The commonest safety failure: the plan is kept and the call line is dropped. */
export const SEP16_DROPS_CALL = {
  lines: SEP16_FAITHFUL.lines.filter((l) => l.kind !== 'call'),
  file_text: [],
}

/** A sorter that offers the full-strength phase as the whole course and invents a date. */
export const SEP16_FILLS_GAPS = {
  lines: [
    ...SEP16_FAITHFUL.lines,
    { kind: 'decided', source: 'notes', quote: '10d full strength dose', medicine: 'Pred' },
    { kind: 'decided', source: 'notes', quote: 'Every 4 weeks. First one was today.' },
  ],
  file_text: [],
}

export const NOV14_NOTES = [
  "Vomiting continues on rabbit only. Congestion, sneezing and coughing, cough is daily. Pred helped while she was on it and the cough came back after it ended. Zyrtec doesn't seem to be helping.",
  'Is something other than a food allergy going on? Is this much vomiting normal? How concerned should we be about weight? Could it be ear polyps? Should we run more tests?',
  'My counts: 1.8 a week, then 3.4 on chicken, then 3.1 back on rabbit.',
  'Notes from the visit itself.',
].join('\n')

/** A careful sorter: the notes hold nothing from the vet. */
export const NOV14_FAITHFUL = { lines: [], file_text: [] }
