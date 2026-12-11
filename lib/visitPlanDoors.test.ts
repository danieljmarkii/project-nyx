import { visitCourseHref, visitTrialHref } from './visitPlanDoors';
import { profileFocusFromParams, resolveMedAnchorRegimenId, type ProfileFocusHref } from './profileFocus';
import { parseTrialRouteParams } from './trialRoute';

const NOW = 1_763_000_000_000;

describe('visitCourseHref (CUL-2759)', () => {
  it('opens the Pet tab on an active course, keyed so the tab lands on that row', () => {
    const href = visitCourseHref({
      course: { id: 'reg-1', status: 'active', medicationItemId: 'item-motozol' },
      visitPetId: 'pet-a',
      activePetId: 'pet-a',
      nowMs: NOW,
    }) as ProfileFocusHref;
    expect(href.pathname).toBe('/(tabs)/profile');
    expect(profileFocusFromParams(href.params)).toEqual({ focus: 'medications', petId: null });
    // Driven through the screen's own resolver: the key names this regimen, not a neighbour.
    const regimens = [
      { id: 'reg-0', medication_item_id: 'item-other', started_at: '2026-10-01T00:00:00.000Z' },
      { id: 'reg-1', medication_item_id: 'item-motozol', started_at: '2026-11-01T00:00:00.000Z' },
    ];
    expect(resolveMedAnchorRegimenId(regimens, href.params.med)).toBe('reg-1');
    expect(href.params.ts).toBe(String(NOW));
  });

  it('keys a course with no library item by its regimen', () => {
    const href = visitCourseHref({
      course: { id: 'reg-9', status: 'active', medicationItemId: null },
      visitPetId: 'pet-a',
      activePetId: 'pet-a',
      nowMs: NOW,
    }) as ProfileFocusHref;
    expect(resolveMedAnchorRegimenId(
      [{ id: 'reg-9', medication_item_id: null, started_at: '2026-11-01T00:00:00.000Z' }],
      href.params.med,
    )).toBe('reg-9');
  });

  it('never opens the Pet tab for a visit whose pet is not on screen (C-9)', () => {
    expect(visitCourseHref({
      course: { id: 'reg-1', status: 'active', medicationItemId: 'item-motozol' },
      visitPetId: 'pet-a',
      activePetId: 'pet-b',
      nowMs: NOW,
    })).toEqual({ pathname: '/medication/[id]', params: { id: 'item-motozol' } });
    expect(visitCourseHref({
      course: { id: 'reg-1', status: 'active', medicationItemId: null },
      visitPetId: 'pet-a',
      activePetId: null,
      nowMs: NOW,
    })).toBeNull();
  });

  it('opens an ended course on its medication, the Past medications door', () => {
    expect(visitCourseHref({
      course: { id: 'reg-1', status: 'completed', medicationItemId: 'item-motozol' },
      visitPetId: 'pet-a',
      activePetId: 'pet-a',
      nowMs: NOW,
    })).toEqual({ pathname: '/medication/[id]', params: { id: 'item-motozol' } });
  });

  it('leaves an ended course with no library item as text', () => {
    expect(visitCourseHref({
      course: { id: 'reg-1', status: 'stopped', medicationItemId: null },
      visitPetId: 'pet-a',
      activePetId: 'pet-a',
      nowMs: NOW,
    })).toBeNull();
  });
});

describe('visitTrialHref (CUL-2759)', () => {
  it('opens a running trial on the screen of the VISIT’s pet', () => {
    const href = visitTrialHref({ trial: { status: 'active' }, visitPetId: 'pet-a' });
    expect(href).not.toBeNull();
    const pet = href!.slice('/trial/'.length);
    expect(parseTrialRouteParams({ pet: decodeURIComponent(pet) })).toEqual({ petId: 'pet-a' });
  });

  it('leaves an ended trial as text when nobody has said which trial the screen shows', () => {
    expect(visitTrialHref({ trial: { id: 't1', status: 'completed' }, visitPetId: 'pet-a' })).toBeNull();
    expect(visitTrialHref({ trial: { id: 't1', status: 'abandoned' }, visitPetId: 'pet-a' })).toBeNull();
    expect(visitTrialHref({ trial: { id: 't1', status: 'completed' }, visitPetId: 'pet-a', screenTrialId: null })).toBeNull();
  });

  // CUL-2817 fork 1 (PM, 2026-11-29): the screen shows the pet's CURRENT trial, never one by
  // id, so an ended row opens it only when the screen would show this very trial.
  it('opens an ended trial only when the trial screen would show THAT trial', () => {
    const href = visitTrialHref({ trial: { id: 't1', status: 'completed' }, visitPetId: 'pet-a', screenTrialId: 't1' });
    expect(href).toBe(visitTrialHref({ trial: { status: 'active' }, visitPetId: 'pet-a' }));
    // The screen would show a different trial (a newer one is running): the row stays text.
    expect(visitTrialHref({ trial: { id: 't1', status: 'completed' }, visitPetId: 'pet-a', screenTrialId: 't2' })).toBeNull();
    // A trial with no id can never be matched to the screen's.
    expect(visitTrialHref({ trial: { status: 'completed' }, visitPetId: 'pet-a', screenTrialId: 't1' })).toBeNull();
  });
});
