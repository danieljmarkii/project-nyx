import { signalUnreadCopy } from './signalUnread';

it('says what was not read, whose it is, and that it is no all-clear', () => {
  expect(signalUnreadCopy('Nyx')).toBe("Couldn't read everything in Nyx's Signal just now, so this isn't an all-clear.");
});
