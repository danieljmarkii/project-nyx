import fs from 'node:fs';
import path from 'node:path';

import { fetch as expoFetch } from 'expo/fetch';

import { linkCardFields, type PageAnswer, type ReadFailure } from './linkPage';
import {
  PAGE_MAX_BYTES,
  READER_USER_AGENT,
  READ_TIMEOUT_MS,
  THUMBNAIL_MAX_BYTES,
  decodeUtf8,
  mayRequest,
  readLinkPreview,
  readLinkThumbnail,
  type ReadHop,
} from './linkPreview';

jest.mock('expo/fetch', () => ({ fetch: jest.fn() }));

const written: { uri: string; bytes: number }[] = [];
jest.mock('expo-file-system', () => {
  class Directory {
    uri: string;
    constructor(...parts: (string | { uri: string })[]) {
      this.uri = parts.map((p) => (typeof p === 'string' ? p : p.uri)).join('/');
    }
    create(): void {}
  }
  class File {
    uri: string;
    constructor(dir: { uri: string }, name: string) {
      this.uri = `${dir.uri}/${name}`;
    }
    writeSync(bytes: Uint8Array): void {
      written.push({ uri: this.uri, bytes: bytes.byteLength });
    }
  }
  return { Directory, File, Paths: { cache: { uri: 'cache' }, document: { uri: 'doc' } } };
});

const fetchMock = expoFetch as unknown as jest.Mock;

// ── A scripted network ────────────────────────────────────────────────────────

interface Served {
  pulled: number;
  cancelled: boolean;
}

/**
 * A response whose body streams in chunks and records how much of it the reader
 * actually pulled, so a test can prove the rest never crossed the network.
 */
function response(
  status: number,
  headers: Record<string, string>,
  body: Uint8Array,
  chunk = 64 * 1024,
): { res: unknown; served: Served } {
  const served: Served = { pulled: 0, cancelled: false };
  let at = 0;
  const reader = {
    read: async () => {
      if (served.cancelled || at >= body.byteLength) return { done: true, value: undefined };
      const value = body.subarray(at, Math.min(at + chunk, body.byteLength));
      at += value.byteLength;
      served.pulled += value.byteLength;
      return { done: false, value };
    },
    cancel: async () => {
      served.cancelled = true;
    },
  };
  const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  const res = {
    status,
    headers: { get: (k: string) => lower[k.toLowerCase()] ?? null },
    body: {
      getReader: () => reader,
      cancel: async () => {
        served.cancelled = true;
      },
    },
  };
  return { res, served };
}

const utf8 = (s: string): Uint8Array => new Uint8Array(Buffer.from(s, 'utf8'));

function answerResponse(a: PageAnswer): { res: unknown; served: Served } {
  const headers: Record<string, string> = {};
  if (a.contentType) headers['content-type'] = a.contentType;
  if (a.location) headers.location = a.location;
  // A fixture marked truncated stood for a body past the cap: serve one.
  const body = a.truncated ? new Uint8Array(PAGE_MAX_BYTES * 4).fill(0x20) : utf8(a.body ?? '');
  return response(a.status, headers, body);
}

/** Never answers; rejects as expo/fetch does when its signal aborts. */
function hangUntilAborted(_url: string, init: { signal: AbortSignal }): Promise<never> {
  return new Promise((_resolve, reject) => {
    init.signal.addEventListener('abort', () => reject(new Error('AbortError')));
  });
}

beforeEach(() => {
  fetchMock.mockReset();
  written.length = 0;
});

// ── Every PR-03a fixture, through the real reader ─────────────────────────────

interface Fixture {
  name: string;
  address: string;
  read: 'page' | 'oembed';
  answers?: PageAnswer[];
  failure?: ReadFailure;
  expect: ReturnType<typeof linkCardFields>;
}

const DIR = path.join(__dirname, '__fixtures__', 'linkPage');
const FIXTURES: Fixture[] = fs
  .readdirSync(DIR)
  .filter((f) => f.endsWith('.json'))
  .sort()
  .map((f) => JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')) as Fixture);

describe('readLinkPreview over the host fixtures', () => {
  it('covers every fixture PR-03a ships', () => {
    expect(FIXTURES.length).toBeGreaterThanOrEqual(30);
  });

  // A fixture with no answers and a `pending` card only pins the address's host (a
  // lookalike): the reader must read it as a plain page, never through oEmbed.
  const scripted = FIXTURES.filter((f) => !f.failure && !(f.answers === undefined && f.expect?.previewStatus === 'pending'));
  const hostOnly = FIXTURES.filter((f) => !f.failure && f.answers === undefined && f.expect?.previewStatus === 'pending');

  it.each(hostOnly.map((f) => [f.name, f] as const))('%s: read as a plain page, never through oEmbed', async (_name, fx) => {
    fetchMock.mockResolvedValue(response(404, { 'content-type': 'text/html' }, utf8('')).res);
    const { preview } = await readLinkPreview(fx.address);
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual([fx.address]);
    expect(linkCardFields(fx.address, preview)).toEqual({ ...fx.expect, previewStatus: 'none' });
  });

  it.each(scripted.map((f) => [f.name, f] as const))(
    '%s: requests exactly the scripted addresses and yields the card fields',
    async (_name, fx) => {
      const answers = fx.answers ?? [];
      const asked: string[] = [];
      fetchMock.mockImplementation(async (url: string) => {
        const a = answers[asked.length];
        // The wire never carries a fragment; the fixture records what was sent.
        asked.push(url);
        if (!a) throw new Error(`unscripted request #${asked.length}`);
        return answerResponse(a).res;
      });
      const { preview } = await readLinkPreview(fx.address);
      expect(asked).toEqual(answers.map((a) => a.address));
      expect(linkCardFields(fx.address, preview)).toEqual(fx.expect);
    },
  );

  it('the timeout fixture: no answer in 5 seconds is the host card', async () => {
    const fx = FIXTURES.find((f) => f.name === 'timeout');
    if (!fx) throw new Error('timeout fixture missing');
    jest.useFakeTimers();
    try {
      fetchMock.mockImplementation(hangUntilAborted);
      const pending = readLinkPreview(fx.address);
      await jest.advanceTimersByTimeAsync(READ_TIMEOUT_MS);
      const result = await pending;
      expect(result.failure).toBe('timeout');
      expect(linkCardFields(fx.address, result.preview)).toEqual(fx.expect);
    } finally {
      jest.useRealTimers();
    }
  });
});

// ── The limits (§4.2), each proven against the streaming transport ────────────

describe('the reader’s limits', () => {
  it('an oversize body is cut at 512 KB: the rest is never pulled, and the card is the host card', async () => {
    const big = utf8(`<html><head><meta property="og:title" content="Big"></head><body>${'x'.repeat(5 * 1024 * 1024)}</body></html>`);
    const { res, served } = response(200, { 'content-type': 'text/html' }, big);
    fetchMock.mockResolvedValue(res);
    const hops: ReadHop[] = [];
    const { preview } = await readLinkPreview('https://www.example.com/big', { onHop: (h) => hops.push(h) });
    expect(preview.status).toBe('none');
    expect(served.cancelled).toBe(true);
    // One chunk past the cap at most, never the whole five megabytes.
    expect(served.pulled).toBeLessThanOrEqual(PAGE_MAX_BYTES + 64 * 1024);
    expect(hops).toEqual([expect.objectContaining({ truncated: true, bytes: PAGE_MAX_BYTES })]);
  });

  it('a body of exactly 512 KB is read whole', async () => {
    const head = '<html><head><meta property="og:title" content="Exactly at the cap"></head><body>';
    const tail = '</body></html>';
    const body = utf8(head + ' '.repeat(PAGE_MAX_BYTES - head.length - tail.length) + tail);
    expect(body.byteLength).toBe(PAGE_MAX_BYTES);
    fetchMock.mockResolvedValue(response(200, { 'content-type': 'text/html' }, body).res);
    const { preview } = await readLinkPreview('https://www.example.com/at-cap');
    expect(preview).toEqual(expect.objectContaining({ status: 'ok', title: 'Exactly at the cap' }));
  });

  it('a slow host: a body still streaming at 5 seconds is the host card', async () => {
    jest.useFakeTimers();
    try {
      fetchMock.mockImplementation(async (_url: string, init: { signal: AbortSignal }) => ({
        status: 200,
        headers: { get: (k: string) => (k === 'content-type' ? 'text/html' : null) },
        body: {
          cancel: async () => undefined,
          getReader: () => ({
            read: () =>
              new Promise((_res, rej) => {
                init.signal.addEventListener('abort', () => rej(new Error('AbortError')));
              }),
            cancel: async () => undefined,
          }),
        },
      }));
      const pending = readLinkPreview('https://www.example.com/slow');
      await jest.advanceTimersByTimeAsync(READ_TIMEOUT_MS - 1);
      let settled = false;
      void pending.then(() => {
        settled = true;
      });
      await Promise.resolve();
      expect(settled).toBe(false);
      await jest.advanceTimersByTimeAsync(1);
      const result = await pending;
      expect(result.failure).toBe('timeout');
      expect(result.preview.status).toBe('none');
    } finally {
      jest.useRealTimers();
    }
  });

  it('the 5 seconds is one budget for the whole read, redirects included', async () => {
    jest.useFakeTimers();
    try {
      let n = 0;
      fetchMock.mockImplementation((url: string, init: { signal: AbortSignal }) => {
        n += 1;
        if (n === 1) {
          // The first hop answers after 4 seconds with a redirect…
          return new Promise((resolve) => {
            setTimeout(() => resolve(response(302, { location: 'https://www.example.com/b' }, utf8('')).res), 4000);
          });
        }
        // …and the second has only the one second left.
        return hangUntilAborted(url, init);
      });
      const pending = readLinkPreview('https://www.example.com/a');
      await jest.advanceTimersByTimeAsync(READ_TIMEOUT_MS);
      const result = await pending;
      expect(n).toBe(2);
      expect(result.failure).toBe('timeout');
    } finally {
      jest.useRealTimers();
    }
  });

  it.each([
    ['an IPv4 literal', 'https://192.168.1.1/admin'],
    ['localhost', 'https://localhost/'],
    ['a .local name', 'https://printer.local/'],
    ['a single-label host', 'https://router/'],
    ['plain http', 'http://www.example.com/'],
    ['an out-of-range port', 'https://www.example.com:99999/'],
  ])('a redirect to %s is never requested', async (_what, target) => {
    fetchMock.mockResolvedValueOnce(response(302, { location: target }, utf8('')).res);
    const { preview } = await readLinkPreview('https://short.example.com/r');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('https://short.example.com/r');
    expect(preview.status).toBe('none');
  });

  it.each([
    ['plain http', 'http://www.example.com/'],
    ['an IP literal', 'https://10.0.0.1/'],
    ['a port past 65535', 'https://a.example.com:99999/'],
    ['port zero', 'https://a.example.com:0/'],
  ])('a pasted %s makes no request at all', async (_what, address) => {
    const result = await readLinkPreview(address);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.preview.status).toBe('none');
  });

  it('follows at most three redirects', async () => {
    let n = 0;
    fetchMock.mockImplementation(async () => {
      n += 1;
      return response(302, { location: `https://www.example.com/${n}` }, utf8('')).res;
    });
    const { preview } = await readLinkPreview('https://www.example.com/0');
    expect(fetchMock).toHaveBeenCalledTimes(4); // the link, then three redirects
    expect(preview.status).toBe('none');
  });

  it('every request: no cookies, manual redirects, the one fixed user agent', async () => {
    fetchMock.mockResolvedValueOnce(response(302, { location: '/next' }, utf8('')).res);
    fetchMock.mockResolvedValueOnce(
      response(200, { 'content-type': 'text/html' }, utf8('<title>Reverse sneezing in dogs</title>')).res,
    );
    await readLinkPreview('https://www.example.com/start');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    for (const [, init] of fetchMock.mock.calls) {
      expect(init).toEqual(
        expect.objectContaining({ method: 'GET', redirect: 'manual', credentials: 'omit' }),
      );
      expect(init.headers['User-Agent']).toBe(READER_USER_AGENT);
      expect(Object.keys(init.headers).map((k: string) => k.toLowerCase())).not.toContain('cookie');
    }
    expect(fetchMock.mock.calls[1][0]).toBe('https://www.example.com/next');
  });

  it('a non-HTML answer is dropped unread: a video link never downloads the video', async () => {
    const { res, served } = response(200, { 'content-type': 'video/mp4' }, new Uint8Array(50 * 1024 * 1024));
    fetchMock.mockResolvedValue(res);
    const { preview } = await readLinkPreview('https://cdn.example.net/clips/nyx.mp4');
    expect(preview.status).toBe('none');
    expect(served.pulled).toBe(0);
    expect(served.cancelled).toBe(true);
  });

  it('a 401 is private, and its body is never read', async () => {
    const { res, served } = response(401, { 'content-type': 'text/html' }, utf8('<title>Sign in</title>'));
    fetchMock.mockResolvedValue(res);
    const { preview } = await readLinkPreview('https://drive.google.com/file/d/abc/view');
    expect(preview.status).toBe('private');
    expect(served.pulled).toBe(0);
  });

  it('a network error is the host card, never a throw', async () => {
    fetchMock.mockRejectedValue(new Error('offline'));
    const result = await readLinkPreview('https://www.example.com/');
    expect(result).toEqual({ preview: expect.objectContaining({ status: 'none' }), failure: 'network' });
  });

  it('the hop trace carries no address: a redirect names its host only', async () => {
    const secret = 'https://accounts.google.com/ServiceLogin?continue=https://drive.google.com/file/d/SECRETID/view';
    fetchMock.mockResolvedValue(response(302, { location: secret }, utf8('')).res);
    const hops: ReadHop[] = [];
    const { preview } = await readLinkPreview('https://drive.google.com/file/d/SECRETID/view', { onHop: (h) => hops.push(h) });
    expect(preview.status).toBe('private');
    expect(hops).toEqual([
      { kind: 'page', status: 302, contentType: null, bytes: 0, truncated: false, redirectHost: 'accounts.google.com' },
    ]);
    expect(JSON.stringify(hops)).not.toContain('SECRETID');
  });
});

// ── The thumbnail ─────────────────────────────────────────────────────────────

describe('readLinkThumbnail', () => {
  it('caches an image under the caller’s key, never the address', async () => {
    fetchMock.mockResolvedValue(response(200, { 'content-type': 'image/jpeg' }, new Uint8Array(20 * 1024)).res);
    const result = await readLinkThumbnail('https://img.example.com/SECRETID/thumb.jpg', 'link_123');
    expect(result).toEqual({ uri: 'cache/transient/link-thumbs/link_123.jpg', failure: null });
    expect(written).toEqual([{ uri: 'cache/transient/link-thumbs/link_123.jpg', bytes: 20 * 1024 }]);
    expect(fetchMock.mock.calls[0][1]).toEqual(expect.objectContaining({ credentials: 'omit', redirect: 'manual' }));
  });

  it('an image past 1 MB is dropped: the rest is never pulled, nothing is written', async () => {
    const { res, served } = response(200, { 'content-type': 'image/png' }, new Uint8Array(8 * 1024 * 1024));
    fetchMock.mockResolvedValue(res);
    const result = await readLinkThumbnail('https://img.example.com/huge.png', 'link_1');
    expect(result).toEqual({ uri: null, failure: 'too_large' });
    expect(served.cancelled).toBe(true);
    expect(served.pulled).toBeLessThanOrEqual(THUMBNAIL_MAX_BYTES + 64 * 1024);
    expect(written).toEqual([]);
  });

  it('a thumbnail that is not an image is never read or written', async () => {
    const { res, served } = response(200, { 'content-type': 'text/html' }, utf8('<html></html>'));
    fetchMock.mockResolvedValue(res);
    const result = await readLinkThumbnail('https://img.example.com/x.jpg', 'link_1');
    expect(result.uri).toBeNull();
    expect(served.pulled).toBe(0);
    expect(written).toEqual([]);
  });

  it('a thumbnail redirect to a private address is never requested', async () => {
    fetchMock.mockResolvedValueOnce(response(302, { location: 'https://169.254.169.254/latest' }, utf8('')).res);
    const result = await readLinkThumbnail('https://img.example.com/x.jpg', 'link_1');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ uri: null, failure: 'refused_address' });
  });

  it('a key that could be an address or a path is refused before any request', async () => {
    for (const key of ['../etc', 'https://x', 'a/b', '']) {
      expect(await readLinkThumbnail('https://img.example.com/x.jpg', key)).toEqual({ uri: null, failure: 'bad_key' });
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

// ── The small pieces ──────────────────────────────────────────────────────────

describe('mayRequest', () => {
  it.each([
    ['https://www.example.com/', true],
    ['https://www.example.com:443/', true],
    ['https://www.example.com:65535/', true],
    ['https://www.example.com:65536/', false],
    ['https://www.example.com:0/', false],
    ['http://www.example.com/', false],
    ['https://127.0.0.1/', false],
  ])('%s → %s', (address, ok) => {
    expect(mayRequest(address)).toBe(ok);
  });
});

describe('decodeUtf8 without TextDecoder', () => {
  const saved = (globalThis as { TextDecoder?: unknown }).TextDecoder;
  beforeAll(() => {
    (globalThis as { TextDecoder?: unknown }).TextDecoder = undefined;
  });
  afterAll(() => {
    (globalThis as { TextDecoder?: unknown }).TextDecoder = saved;
  });

  it('decodes one-, two-, three- and four-byte characters', () => {
    const s = 'Bá—🐕 coughing';
    expect(decodeUtf8(utf8(s))).toBe(s);
  });

  it('replaces malformed and overlong sequences, never throws', () => {
    expect(decodeUtf8(new Uint8Array([0x41, 0xc0, 0xaf, 0x42, 0xe0, 0x80, 0x80, 0xff]))).toBe('A��B����');
  });
});

// ── Nothing logs an address (§4.2, §6) ─────────────────────────────────────────

describe('the reader never writes an address anywhere', () => {
  // Comments may name what is banned; only code counts.
  const source = fs
    .readFileSync(path.join(__dirname, 'linkPreview.ts'), 'utf8')
    .replace(/\/\/[^\n]*/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '');
  it('has no console, crash-report or analytics call', () => {
    expect(source).not.toMatch(/\bconsole\s*\./);
    expect(source).not.toMatch(/Sentry|captureException|captureMessage|analytics|track\(/i);
  });
  it('a mutation that adds a log reds the check', () => {
    const mutant = source.replace('return { preview, failure: null };', 'console.warn(address); return { preview, failure: null };');
    expect(mutant).not.toBe(source);
    expect(mutant).toMatch(/\bconsole\s*\./);
  });
});
