import { GENERIC_MARK, LINK_HOSTS, isSignInAddress, kindFromAddress, linkHostFor } from './linkHosts';

describe('linkHostFor', () => {
  it.each([
    ['https://drive.google.com/file/d/1/view', 'google_drive'],
    ['https://DRIVE.GOOGLE.COM/file/d/1/view', 'google_drive'],
    ['https://photos.app.goo.gl/abc', 'google_photos'],
    ['https://photos.google.com/share/abc', 'google_photos'],
    ['https://www.dropbox.com/scl/fi/abc', 'dropbox'],
    ['https://dropbox.com/s/abc', 'dropbox'],
    ['https://www.icloud.com/photos/#abc', 'icloud'],
    ['https://share.icloud.com/photos/abc', 'icloud'],
    ['https://1drv.ms/v/s!abc', 'onedrive'],
    ['https://onedrive.live.com/?id=1', 'onedrive'],
    ['https://youtu.be/dQw4w9WgXcQ', 'youtube'],
    ['https://m.youtube.com/watch?v=dQw4w9WgXcQ', 'youtube'],
    ['https://player.vimeo.com/video/76979871', 'vimeo'],
    ['https://example.com/a', 'web'],
  ] as const)('%s → %s', (address, id) => {
    expect(linkHostFor(address)?.id).toBe(id);
  });

  // A look-alike never draws a listed host's mark: the suffix match is on a dot
  // boundary, and every unlisted host draws one fixed tile.
  it.each([
    'https://drive.google.com.evil.example/file/d/1/view',
    'https://evildrive.google.com/file/d/1/view',
    'https://drive-google.com/file/d/1/view',
    'https://xn--drve-google-0pb.com/a',
    'https://notyoutube.com/watch?v=dQw4w9WgXcQ',
    'https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ',
    'https://dropbox.com-share.example/s/abc',
    'https://icloud.co/photos',
    'https://vimeo.co/76979871',
    'https://drіve.google.com/file/d/1/view', // Cyrillic і
  ])('%s draws the generic tile and its own host', (address) => {
    const host = linkHostFor(address);
    expect(host?.id).toBe('web');
    expect(host?.mark).toBe(GENERIC_MARK);
    expect(host?.name).toBe(address.split('/')[2].replace(/^www\./, '').toLowerCase());
  });

  it('names an unlisted host without www', () => {
    expect(linkHostFor('https://www.example.com/a')?.name).toBe('example.com');
  });

  it('gives every listed host its own mark, never the generic one', () => {
    const marks = LINK_HOSTS.map((h) => h.mark);
    expect(new Set(marks).size).toBe(marks.length);
    expect(marks).not.toContain(GENERIC_MARK);
  });

  it('lists no domain under two hosts', () => {
    const all = LINK_HOSTS.flatMap((h) => h.domains);
    expect(new Set(all).size).toBe(all.length);
  });
});

describe('isSignInAddress', () => {
  it.each([
    ['https://accounts.google.com/ServiceLogin?continue=x', true],
    ['https://login.live.com/login.srf', true],
    ['https://idmsa.apple.com/appleauth/auth/signin', true],
    ['https://www.dropbox.com/login?cont=x', true],
    ['https://vimeo.com/log_in', true],
    ['https://www.dropbox.com/scl/fi/login-video.mov', false],
    ['https://accounts.google.com.evil.example/x', false],
    ['https://example.com/login', false],
  ] as const)('%s → %s', (address, signIn) => {
    expect(isSignInAddress(address)).toBe(signIn);
  });
});

describe('kindFromAddress', () => {
  it.each([
    ['https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'video'],
    ['https://www.youtube.com/watch?feature=share&v=dQw4w9WgXcQ', 'video'],
    ['https://youtube.com/shorts/dQw4w9WgXcQ', 'video'],
    ['https://youtu.be/dQw4w9WgXcQ', 'video'],
    ['https://www.youtube.com/@RickAstleyYT', 'unknown'],
    ['https://vimeo.com/76979871', 'video'],
    ['https://player.vimeo.com/video/76979871', 'video'],
    ['https://vimeo.com/staff', 'unknown'],
    ['https://drive.google.com/file/d/1/view', 'unknown'],
    ['https://example.com/watch?v=dQw4w9WgXcQ', 'unknown'],
  ] as const)('%s → %s', (address, kind) => {
    expect(kindFromAddress(address)).toBe(kind);
  });
});

describe('a generic host name', () => {
  it('drops bidi and invisible characters, so it cannot draw as another name', () => {
    expect(linkHostFor('https://‮drive.google.com/x')?.name).toBe('drive.google.com');
    expect(linkHostFor('https://‮drive.google.com/x')?.mark).toBe(GENERIC_MARK);
    expect(linkHostFor('https://ex​ample.com/x')?.name).toBe('example.com');
  });
});
