import {
  LINK_ADDRESS_MAX,
  LINK_ADDRESS_PATTERN,
  LINK_ADDRESS_REFUSAL_COPY,
  checkLinkAddress,
  isReadableAddress,
  linkAddressHost,
  matchesLinkAddressRule,
  resolveRedirect,
} from './linkAddress';

// The corpus the pattern is judged on. The same list was run through a local
// Postgres 16 (`~` + `char_length <= 2048`) when this file landed; the PR body
// carries that run. Keep the two verdict columns honest: `db` is what the
// CHECK says about the string as stored.
const ADDRESS_CORPUS: readonly { input: string; db: boolean }[] = [
  { input: 'https://drive.google.com/file/d/1abc/view?usp=sharing', db: true },
  { input: 'http://example.com', db: true },
  { input: 'HTTPS://Example.COM/Path', db: true },
  { input: 'https://example.com:8443/a', db: true },
  { input: 'https://example.com/@user/video', db: true },
  { input: 'https://example.com?q=a@b', db: true },
  { input: 'https://example.com#frag', db: true },
  { input: 'https://localhost', db: true },
  { input: 'https://user@example.com', db: false },
  { input: 'https://user:pw@example.com/a', db: false },
  { input: 'https://evil.com\\@good.com', db: false },
  { input: 'ftp://example.com', db: false },
  { input: 'javascript:alert(1)', db: false },
  { input: 'https://', db: false },
  { input: 'https:///path', db: false },
  { input: 'https://exa mple.com', db: false },
  { input: 'https://example.com/a b', db: false },
  { input: 'https://example.com/a\nb', db: false },
  { input: 'https://example.com:99999999/a', db: false },
  { input: 'https://[::1]/a', db: false },
  { input: ' https://example.com', db: false },
  { input: `https://example.com/${'a'.repeat(LINK_ADDRESS_MAX - 20)}`, db: true },
  { input: `https://example.com/${'a'.repeat(LINK_ADDRESS_MAX)}`, db: false },
];

describe('LINK_ADDRESS_PATTERN', () => {
  it('stays in the subset JS and Postgres ARE read alike', () => {
    // No class shorthands, lookaround, lazy or possessive quantifiers, named
    // groups or backreferences; case is spelled out, so neither side needs a flag.
    expect(LINK_ADDRESS_PATTERN).not.toMatch(/\\[dDsSwWbB]|\(\?|\*\?|\+\?|\?\?|\}\?|\\[1-9]|\\k</);
    expect(LINK_ADDRESS_PATTERN.startsWith('^')).toBe(true);
    expect(LINK_ADDRESS_PATTERN.endsWith('$')).toBe(true);
    expect(LINK_ADDRESS_PATTERN).not.toContain("'");
  });

  it.each(ADDRESS_CORPUS.map((c) => [JSON.stringify(c.input).slice(0, 60), c] as const))('%s', (_l, c) => {
    expect(matchesLinkAddressRule(c.input)).toBe(c.db);
  });
});

describe('checkLinkAddress', () => {
  it('stores a pasted address as pasted, trimmed', () => {
    expect(checkLinkAddress('  https://www.dropbox.com/s/abc/IMG.MOV?dl=0 \n')).toEqual({
      ok: true,
      address: 'https://www.dropbox.com/s/abc/IMG.MOV?dl=0',
    });
  });

  it('gives a bare host https://', () => {
    expect(checkLinkAddress('youtu.be/dQw4w9WgXcQ')).toEqual({ ok: true, address: 'https://youtu.be/dQw4w9WgXcQ' });
    expect(checkLinkAddress('example.com:8080/x')).toEqual({ ok: true, address: 'https://example.com:8080/x' });
  });

  // CUL-3255: the reader's deny list never reaches the save rule.
  it('still saves a home-router address; only the reader refuses it', () => {
    for (const address of ['https://nas.private/a', 'https://my.gateway/a', 'https://setup.router/a']) {
      expect(checkLinkAddress(address)).toEqual({ ok: true, address });
    }
  });

  it('never treats a typed word as a link', () => {
    expect(checkLinkAddress('vomit')).toEqual({ ok: false, reason: 'not_web' });
    expect(checkLinkAddress('.com')).toEqual({ ok: false, reason: 'not_web' });
  });

  it.each([
    ['', 'empty'],
    ['   ', 'empty'],
    ['mailto:vet@example.com', 'not_web'],
    ['javascript:alert(1)', 'not_web'],
    ['file:///etc/passwd', 'not_web'],
    ['ftp://example.com/a', 'not_web'],
    ['https://example.com/a b', 'not_web'],
    ['https://me@example.com/a', 'has_login'],
    ['me:pw@example.com/a', 'not_web'],
    [`https://example.com/${'a'.repeat(LINK_ADDRESS_MAX)}`, 'too_long'],
  ] as const)('refuses %j as %s', (input, reason) => {
    expect(checkLinkAddress(input)).toEqual({ ok: false, reason });
  });

  it('refuses a duplicate of a live link on the same log', () => {
    expect(checkLinkAddress(' https://youtu.be/x123456 ', ['https://youtu.be/x123456'])).toEqual({ ok: false, reason: 'duplicate' });
    expect(checkLinkAddress('https://youtu.be/x123456', ['https://youtu.be/other00'])).toEqual({ ok: true, address: 'https://youtu.be/x123456' });
  });

  it('never accepts what the database would refuse', () => {
    for (const c of ADDRESS_CORPUS) {
      const r = checkLinkAddress(c.input);
      if (r.ok) expect(matchesLinkAddressRule(r.address)).toBe(true);
    }
  });

  it('says why in words that name no host and repeat no address', () => {
    for (const copy of Object.values(LINK_ADDRESS_REFUSAL_COPY)) {
      expect(copy).not.toMatch(/!|drive|dropbox|icloud|youtube|vimeo|google|onedrive/i);
    }
  });
});

describe('linkAddressHost', () => {
  it('lower-cases, drops the port and a trailing dot', () => {
    expect(linkAddressHost('HTTPS://WWW.YouTube.COM.:443/watch')).toBe('www.youtube.com');
  });
  it('is null for an address that fails the rule', () => {
    expect(linkAddressHost('https://user@example.com')).toBeNull();
  });
});

describe('isReadableAddress', () => {
  it.each([
    ['https://drive.google.com/file/d/1/view', true],
    ['http://example.com/a', false],
    ['https://127.0.0.1/a', false],
    ['https://2130706433/a', false],
    ['https://0x7f000001/a', false],
    ['https://localhost/a', false],
    ['https://api.localhost/a', false],
    ['https://printer.local/a', false],
    ['https://intranet/a', false],
    // CUL-3237: the remaining private-network endings.
    ['https://nas.localdomain/a', false],
    ['https://wiki.corp/a', false],
    ['https://hr.intranet/a', false],
    ['https://NAS.LocalDomain./a', false],
    // Only the last label counts: a public name that contains the word stays readable.
    ['https://corp.example.com/a', true],
    ['https://intranet.example.com/a', true],
    ['https://localdomain.example.org/a', true],
    // The stated limit: a public name that resolves to a home address is a DNS
    // fact, not a string one, so the gate lets it through (spec §4.2).
    ['https://192.168.1.1.sslip.io/a', true],
    // CUL-3255: the home-router endings, bare and as a subdomain. The bare
    // three fall to the single-label rule; the subdomains pin the set entries.
    ['https://private/a', false],
    ['https://gateway/a', false],
    ['https://router/a', false],
    ['https://nas.private/a', false],
    ['https://my.gateway/a', false],
    ['https://setup.router/a', false],
    ['https://Admin.Router./a', false],
    ['https://a.b.PRIVATE/a', false],
    // A lookalike that only contains the word stays readable.
    ['https://router.example.com/a', true],
    ['https://myrouter.com/a', true],
    ['https://privaterouter.net/a', true],
    ['https://gateway.example.org/a', true],
    ['https://private.gateway.example.org/a', true],
    // Real public names, left to the name-lookup limit (CUL-3255).
    ['https://fritz.box/a', true],
    ['https://pc.mshome.net/a', true],
  ] as const)('%s → %s', (address, readable) => {
    expect(isReadableAddress(address)).toBe(readable);
  });
});

describe('resolveRedirect', () => {
  const from = 'https://a.example.com/dir/page?x=1';
  it('resolves absolute, protocol-relative, root and relative locations', () => {
    expect(resolveRedirect('https://b.example.com/x', from)).toBe('https://b.example.com/x');
    expect(resolveRedirect('//b.example.com/x', from)).toBe('https://b.example.com/x');
    expect(resolveRedirect('/x?y=2', from)).toBe('https://a.example.com/x?y=2');
    expect(resolveRedirect('next', from)).toBe('https://a.example.com/dir/next');
  });
  it('refuses a hop the reader may not take', () => {
    expect(resolveRedirect('http://b.example.com/x', from)).toBeNull();
    expect(resolveRedirect('https://10.0.0.1/x', from)).toBeNull();
    expect(resolveRedirect('https://user@b.example.com/x', from)).toBeNull();
    expect(resolveRedirect('https://admin.gateway/x', from)).toBeNull();
  });
});

// The code review's probes (PR-03a), each pinned.
describe('review probes', () => {
  it.each([
    'https://%31%32%37.0.0.1/',
    'https://１２７.0.0.1/',
    'https://127.1/',
    'https://metadata.google.internal/',
    'https://router.home/',
    'https://1.0.0.127.in-addr.arpa/',
    'https://a..example.com/',
  ])('the reader never requests %s', (address) => {
    expect(isReadableAddress(address)).toBe(false);
  });

  it('keeps a punycode host readable', () => {
    expect(isReadableAddress('https://xn--bcher-kva.example/a')).toBe(true);
  });

  it.each(['https://a.com\u0000/x', 'https://a.com/\ud800x', 'https://a.com/x\udc00'])(
    'the rule refuses what Postgres text cannot hold, a NUL or a lone surrogate: %j',
    (address) => {
      expect(matchesLinkAddressRule(address)).toBe(false);
      expect(checkLinkAddress(address).ok).toBe(false);
    },
  );

  // Other control characters match the pattern on both sides alike (Postgres 16
  // agreed); they store, and the reader never requests their host. The pattern
  // is migration 132's literal, so it is not tightened here alone.
  it('judges another control character the same way the database does', () => {
    expect(matchesLinkAddressRule('https://a.com/\u000bx')).toBe(true);
    expect(isReadableAddress('https://a\u000b.com/x')).toBe(false);
  });

  it('keeps a real emoji in a path', () => {
    expect(matchesLinkAddressRule('https://a.com/🐈')).toBe(true);
  });

  it('reads a bare host with a scheme in its query as a bare host', () => {
    expect(checkLinkAddress('foo.com/?u=http://x')).toEqual({ ok: true, address: 'https://foo.com/?u=http://x' });
  });

  it('reads a pasted email address as not a link', () => {
    expect(checkLinkAddress('me@example.com')).toEqual({ ok: false, reason: 'not_web' });
  });

  it('resolves a query-only, fragment-only and dot-segment redirect', () => {
    const from = 'https://a.example.com/p/q?z=1';
    expect(resolveRedirect('?x=1', from)).toBe('https://a.example.com/p/q?x=1');
    expect(resolveRedirect('#f', from)).toBe('https://a.example.com/p/q?z=1#f');
    expect(resolveRedirect('../r/./s', from)).toBe('https://a.example.com/r/s');
    expect(resolveRedirect('/a/../../b', from)).toBe('https://a.example.com/b');
  });
});
