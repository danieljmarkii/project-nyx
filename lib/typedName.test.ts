import AsyncStorage from '@react-native-async-storage/async-storage';
import { dropTypedName, holdTypedName, readTypedName, TYPED_NAMES_KEY } from './typedName';

const ADA = { firstName: ' Ada ', lastName: 'Okafor' };

beforeEach(() => AsyncStorage.clear());
afterEach(() => jest.restoreAllMocks());

it('holds the last name typed for each email, trimmed, whatever the case', async () => {
  await holdTypedName(' Ada@Email.com', { firstName: 'Ada', lastName: 'Okafro' });
  await holdTypedName('ada@email.com', ADA);
  await holdTypedName('bo@email.com', { firstName: 'Bo', lastName: '' });
  expect(await readTypedName('ADA@email.com')).toEqual({ firstName: 'Ada', lastName: 'Okafor' });
  await dropTypedName('ada@email.com');
  expect(await readTypedName('ada@email.com')).toBeNull();
  expect(await readTypedName('bo@email.com')).toEqual({ firstName: 'Bo', lastName: '' });
  await dropTypedName('bo@email.com');
  expect(await AsyncStorage.getItem(TYPED_NAMES_KEY)).toBeNull();
});

it('a name no one claimed leaves the phone after 30 days', async () => {
  const now = Date.now();
  await holdTypedName('ada@email.com', ADA);
  const clock = jest.spyOn(Date, 'now').mockReturnValue(now + 29 * 86_400_000);
  expect(await readTypedName('ada@email.com')).not.toBeNull();
  clock.mockReturnValue(now + 31 * 86_400_000);
  expect(await readTypedName('someone@email.com')).toBeNull();
  expect(await AsyncStorage.getItem(TYPED_NAMES_KEY)).toBeNull();
});

it('unreadable storage reads as nothing held, and a failed write never stops a sign up', async () => {
  await AsyncStorage.setItem(TYPED_NAMES_KEY, '{oops');
  expect(await readTypedName('ada@email.com')).toBeNull();
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(AsyncStorage, 'setItem').mockRejectedValueOnce(new Error('full'));
  await expect(holdTypedName('ada@email.com', ADA)).resolves.toBeUndefined();
});
