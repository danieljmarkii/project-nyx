import { render } from '@testing-library/react-native';
import { CrossPetSafetyBanner } from './CrossPetSafetyBanner';
import { __resetOpeningForTest, useOpeningStore } from '../../store/openingStore';
import { usePetStore } from '../../store/petStore';

let mockBanner: object | null = null;
jest.mock('../../hooks/useSignal', () => ({ useCrossPetSafetyBanner: () => mockBanner }));
jest.mock('../../lib/storage', () => ({}));
jest.mock('../pet/PetAvatar', () => ({ PetAvatar: () => null }));

// CUL-3360: the opening waits for Home's photo, and a warning about another pet never waits
// behind it.
describe('the banner and the opening', () => {
  beforeEach(() => {
    __resetOpeningForTest({ stage: 'covering' });
    usePetStore.setState({ activePet: { id: 'p1', name: 'Nyx' } as never });
  });
  afterEach(() => __resetOpeningForTest());

  it('ends the wait for the photo when it has something to say, and not otherwise', () => {
    mockBanner = null;
    const view = render(<CrossPetSafetyBanner />);
    expect(useOpeningStore.getState().photoFor).toBeNull();
    mockBanner = { petId: 'p2', petName: 'Mochi', text: 'Mochi has eaten less than usual.' };
    view.rerender(<CrossPetSafetyBanner />);
    expect(useOpeningStore.getState().photoFor).toBe('p1');
  });
});
