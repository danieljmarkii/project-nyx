import { gapReadFailedCopy, signalUnreadCopy } from './signalUnread';

it('says what was not read, whose it is, and that it is no all-clear', () => {
  expect(signalUnreadCopy('Nyx')).toBe("Couldn't read everything in Nyx's Signal just now, so this isn't an all-clear.");
});

it('says the vomiting check did not run, by name', () => {
  expect(gapReadFailedCopy('Nyx')).toBe("Couldn't check Nyx's vomiting pattern just now, so this isn't an all-clear.");
});
