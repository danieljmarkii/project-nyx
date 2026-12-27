import { render } from '@testing-library/react-native';
import { CrossPetSafetyBanner } from './CrossPetSafetyBanner';
import { __resetOpeningForTest, useOpeningStore } from '../../store/openingStore';
import { usePetStore } from '../../store/petStore';

let mockBanner: object | null = null;
jest.mock('../../hooks/useSignal', () => ({ useCrossPetSafetyBanner: () => mockBanner }));
jest.mock('../../lib/storage', () => ({}));
jest.mock('../pet/PetAvatar', () => ({ PetAvatar: () => null }));

// CUL-3360, CUL-3389: the opening waits for this pet's Signal and photo, and a warning about
// another pet never waits behind either.
describe('the banner and the opening', () => {
  beforeEach(() => {
    __resetOpeningForTest({ stage: 'covering' });
    usePetStore.setState({ activePet: { id: 'p1', name: 'Nyx' } as never });
  });
  afterEach(() => __resetOpeningForTest());

  it('ends both waits when it has something to say, and not otherwise', () => {
    mockBanner = null;
    const view = render(<CrossPetSafetyBanner />);
    expect(useOpeningStore.getState()).toMatchObject({ signalFor: null, photoFor: null });
    mockBanner = { petId: 'p2', petName: 'Mochi', text: 'Mochi has eaten less than usual.' };
    view.rerender(<CrossPetSafetyBanner />);
    expect(useOpeningStore.getState()).toMatchObject({ signalFor: 'p1', photoFor: 'p1' });
  });
});
