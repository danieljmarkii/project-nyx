import fs from 'node:fs';
import path from 'node:path';

import { MAX_REDIRECTS, linkCardFields, nextStep, oEmbedAddressFor, previewForFailure, readOEmbed, readPage, type LinkPreview, type PageAnswer, type ReadFailure } from './linkPage';

interface Fixture {
  name: string;
  provenance: 'captured' | 'synthetic' | 'pm-report';
  note: string;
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

// The reader's loop as PR-03b will run it, minus the network: each answer is
// handed over in order, and the loop must consume exactly the answers given.
function run(fx: Fixture): LinkPreview | undefined {
  if (fx.failure) return previewForFailure(fx.address, fx.failure);
  const answers = fx.answers;
  if (!answers) return undefined;
  if (fx.read === 'oembed') {
    expect(oEmbedAddressFor(fx.address)).toBe(answers[0].address);
    expect(answers).toHaveLength(1);
    return readOEmbed(fx.address, answers[0]);
  }
  expect(answers[0].address).toBeDefined();
  for (let i = 0; i < answers.length; i += 1) {
    const step = nextStep(fx.address, answers[i], i);
    if (step.step === 'done') {
      expect(i).toBe(answers.length - 1);
      return step.preview;
    }
    expect(answers[i + 1]?.address).toBe(step.next);
  }
  throw new Error(`${fx.name}: the answers ran out mid-redirect`);
}

describe('link page fixtures', () => {
  it('has the fixture set the done line names', () => {
    const names = new Set(FIXTURES.map((f) => f.name));
    for (const host of ['youtube', 'vimeo', 'drive', 'dropbox', 'icloud', 'google-photos', 'onedrive', 'generic']) {
      expect([...names].some((n) => n.startsWith(`${host}-`) && /public|shell/.test(n))).toBe(true);
      expect([...names].some((n) => n.startsWith(`${host}-`) && /private|shell/.test(n))).toBe(true);
    }
    for (const n of ['drive-private-401', 'drive-private-302', 'timeout', 'oversize', 'not-html', 'lookalike-drive', 'lookalike-youtube']) {
      expect(names.has(n)).toBe(true);
    }
  });

  it.each(FIXTURES.map((f) => [f.name, f] as const))('%s yields the right card fields', (_name, fx) => {
    expect(linkCardFields(fx.address, run(fx))).toEqual(fx.expect);
  });

  it('never titles a card that is not ok', () => {
    for (const fx of FIXTURES) {
      const fields = linkCardFields(fx.address, run(fx));
      if (fields && fields.previewStatus !== 'ok') {
        expect(fields.title).toBeNull();
        expect(fields.imageUrl).toBeNull();
      }
    }
  });
});

describe('readPage', () => {
  const addr = 'https://www.example.com/a';
  const page = (head: string, extra: Partial<PageAnswer> = {}): PageAnswer => ({
    address: addr,
    status: 200,
    contentType: 'text/html',
    body: `<html><head>${head}</head></html>`,
    ...extra,
  });

  it('reads og:title before <title>, decodes entities and strips markup', () => {
    const p = readPage(addr, page('<title>Fallback</title><meta property="og:title" content="Nyx &amp; the &lt;rug&gt; &#x1F408;">'));
    expect(p.title).toBe('Nyx & the <rug> 🐈');
  });

  it('caps a title at 200 characters', () => {
    const p = readPage(addr, page(`<title>${'a'.repeat(500)}</title>`));
    expect(Array.from(p.title ?? '')).toHaveLength(200);
    expect(p.title?.endsWith('…')).toBe(true);
  });

  it('drops control and bidi-override characters from a title', () => {
    const p = readPage(addr, page('<title>IMG_‮vom.MOV\u0007</title>'));
    expect(p.title).toBe('IMG_vom.MOV');
  });

  it('never shows og:site_name', () => {
    const p = readPage(addr, page('<meta property="og:site_name" content="Google Drive">'));
    expect(p.status).toBe('none');
  });

  it('keeps only a thumbnail the reader may fetch', () => {
    expect(readPage(addr, page('<title>t</title><meta property="og:image" content="http://img.example.com/a.jpg">')).imageUrl).toBeNull();
    expect(readPage(addr, page('<title>t</title><meta property="og:image" content="https://10.0.0.1/a.jpg">')).imageUrl).toBeNull();
    expect(readPage(addr, page('<title>t</title><meta property="og:image" content="//img.example.com/a.jpg">')).imageUrl).toBe('https://img.example.com/a.jpg');
  });

  it('reads a sign-in title as private', () => {
    expect(readPage(addr, page('<title>Log in to Example</title>')).status).toBe('private');
  });

  it('a 404 is the host card, not private', () => {
    expect(readPage(addr, page('<title>Not found</title>', { status: 404 })).status).toBe('none');
  });

  it('a 401 or 403 is private whatever the body says', () => {
    expect(readPage(addr, page('<meta property="og:title" content="Leaked">', { status: 403 }))).toEqual({
      status: 'private',
      title: null,
      imageUrl: null,
      kind: 'unknown',
    });
  });
});

describe('nextStep', () => {
  it('stops after the third redirect', () => {
    const hop = (n: number): PageAnswer => ({ address: `https://a.example.com/${n}`, status: 302, location: `/${n + 1}` });
    expect(nextStep('https://a.example.com/0', hop(MAX_REDIRECTS - 1), MAX_REDIRECTS - 1)).toEqual({ step: 'follow', next: `https://a.example.com/${MAX_REDIRECTS}` });
    expect(nextStep('https://a.example.com/0', hop(MAX_REDIRECTS), MAX_REDIRECTS).step).toBe('done');
  });

  it('reads a relative redirect onto a sign-in path as private', () => {
    const step = nextStep('https://www.dropbox.com/s/x', { address: 'https://www.dropbox.com/s/x', status: 302, location: '/login' }, 0);
    expect(step).toEqual({ step: 'done', preview: { status: 'private', title: null, imageUrl: null, kind: 'unknown' } });
  });
});

describe('readOEmbed', () => {
  const yt = 'https://youtu.be/dQw4w9WgXcQ';
  it('reads malformed JSON as the host card', () => {
    expect(readOEmbed(yt, { address: 'x', status: 200, body: '<html>' }).status).toBe('none');
  });
  it('builds no endpoint for a YouTube address that is not a video', () => {
    expect(oEmbedAddressFor('https://www.youtube.com/@RickAstleyYT')).toBeNull();
    expect(oEmbedAddressFor('https://example.com/watch?v=dQw4w9WgXcQ')).toBeNull();
  });
});

describe('linkCardFields', () => {
  it('is null for an address that fails the rule', () => {
    expect(linkCardFields('javascript:alert(1)')).toBeNull();
  });
});

describe('interstitials', () => {
  it.each(['Just a moment...', 'Access denied', 'Attention Required! | Cloudflare', 'Before you continue to YouTube', '404 Not Found', 'Verify you are human'])(
    '%s never titles a card',
    (title) => {
      const addr = 'https://www.example.com/a';
      expect(readPage(addr, { address: addr, status: 200, contentType: 'text/html', body: `<title>${title}</title>` }).status).toBe('none');
    },
  );
});

describe('real titles that start like an interstitial', () => {
  it.each([
    'Error codes for cats',
    'Forbidden foods for dogs',
    '404 ways to cook salmon',
    '500 calorie diets for dogs',
    'Not found in nature: wild cats',
    'One more step to a calmer cat',
    'Access denied to the dog park',
    'Just a moment of calm with your cat',
  ])('%s keeps its title', (title) => {
    const addr = 'https://www.example.com/a';
    expect(readPage(addr, { address: addr, status: 200, contentType: 'text/html', body: `<title>${title}</title>` })).toMatchObject({ status: 'ok', title });
  });

  it.each(['Error 404', '404 Not Found', 'Access denied | Example', 'Error - Example Site', 'Just a moment…', 'Forbidden'])('%s still reads as an interstitial', (title) => {
    const addr = 'https://www.example.com/a';
    expect(readPage(addr, { address: addr, status: 200, contentType: 'text/html', body: `<title>${title}</title>` }).status).toBe('none');
  });
});
