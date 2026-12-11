// The entry's tests (CUL-3045). Done when: "a deployed render-pdf-page returns page N of
// a fixture PDF as a JPEG with its page count and unseen". These drive the same handle()
// the deployed index.ts serves, through real Requests and the real renderer; the deploy's
// own smoke calls cover the gateway and the boot.

import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { handle, makeVerifyUser, parseParams, readCapped, toBase64 } from './handler.ts';
import { MAX_PDF_BYTES } from './pdfPages.ts';

const fixture = (name: string): Promise<Uint8Array> => Deno.readFile(new URL(`./fixtures/${name}`, import.meta.url));
const signedIn = { verifyUser: () => Promise.resolve(true) };
const signedOut = { verifyUser: () => Promise.resolve(false) };

function post(
  query: string,
  body: Uint8Array | string | ReadableStream<Uint8Array> | null,
  headers: Record<string, string> = { 'Content-Type': 'application/pdf', Authorization: 'Bearer user-jwt' },
): Request {
  // slice() gives the ArrayBuffer-backed view BodyInit's type asks for.
  const init = body instanceof Uint8Array ? body.slice() : body;
  return new Request(`https://x.supabase.co/functions/v1/render-pdf-page${query}`, { method: 'POST', headers, body: init });
}

function fromBase64(text: string): Uint8Array {
  return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
}

function isJpeg(bytes: Uint8Array): boolean {
  const n = bytes.length;
  return n > 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[n - 2] === 0xff && bytes[n - 1] === 0xd9;
}

Deno.test('page 2 of the 2 page lab fixture comes back as a JPEG with its page count, unseen and scale', async () => {
  const res = await handle(post('?page=2', await fixture('f01-lab-2p.pdf')), signedIn);
  assertEquals(res.status, 200);
  assertEquals(res.headers.get('Cache-Control'), 'private, no-store');
  const body = await res.json();
  assertEquals([body.pageNumber, body.pageCount, body.width, body.height], [2, 2, 1212, 1568]);
  assert(isJpeg(fromBase64(body.jpeg)), 'a whole JPEG, start and end markers');
  assertEquals(body.unseen, { comments: 0, attachments: 0, filledFields: 0 });
  assertEquals(typeof body.scale.smallPrint, 'boolean');
});

Deno.test('the long edge is honoured, and what a picture cannot show travels with it', async () => {
  const res = await handle(post('?page=1&longEdge=2576', await fixture('f10-form-value.pdf')), signedIn);
  assertEquals(res.status, 200);
  const body = await res.json();
  assertEquals(Math.max(body.width, body.height), 2576);
  assert(body.unseen.filledFields >= 1, 'a filled form field is counted, never dropped');
});

Deno.test('a wide page keeps its small print flag', async () => {
  const body = await (await handle(post('?page=1', await fixture('adv-wide-page.pdf')), signedIn)).json();
  assertEquals(body.scale.smallPrint, true);
});

Deno.test('a file the renderer refuses is a 422 naming the refusal', async () => {
  for (const [name, refusal] of [['f06-locked-aes.pdf', 'locked'], ['not-a-pdf.jpg.pdf', 'not_pdf'], ['f11-zero-pages.pdf', 'empty']]) {
    const res = await handle(post('?page=1', await fixture(name)), signedIn);
    assertEquals(res.status, 422, name);
    assertEquals(await res.json(), { error: 'refused', refusal }, name);
  }
});

Deno.test('a page past the end is a 400, not a 500', async () => {
  const res = await handle(post('?page=3', await fixture('f01-lab-2p.pdf')), signedIn);
  assertEquals(res.status, 400);
  assertEquals((await res.json()).error, 'page or piece is past the end of the file');
});

Deno.test('a piece past the end of its page is a 400 too', async () => {
  const res = await handle(post('?page=1&piece=2', await fixture('f01-lab-2p.pdf')), signedIn);
  assertEquals(res.status, 400);
  assertEquals((await res.json()).error, 'page or piece is past the end of the file');
});

Deno.test('inspect answers the page count and each read page\'s pieces, and draws nothing', async () => {
  const res = await handle(post('?inspect=1', await fixture('adv-wide-page.pdf')), signedIn);
  assertEquals(res.status, 200);
  const body = await res.json();
  assertEquals(body.pageCount, 1);
  assertEquals(body.embeddedFiles, 0);
  assertEquals(body.pages.length, 1);
  assert(body.pages[0].pieces > 1, `a 2,400 pt page is read in ${body.pages[0].pieces} pieces`);
  assertEquals(body.jpeg, undefined);
});

Deno.test('inspect refuses a locked file the same way a page request does', async () => {
  const res = await handle(post('?inspect=1', await fixture('f06-locked-aes.pdf')), signedIn);
  assertEquals(res.status, 422);
  assertEquals(await res.json(), { error: 'refused', refusal: 'locked' });
});

Deno.test('inspect takes no page or piece, and a piece must be a number', () => {
  assertEquals(parseParams(new URL('https://x/?inspect=1&page=2')).ok, false);
  assertEquals(parseParams(new URL('https://x/?inspect=yes')).ok, false);
  assertEquals(parseParams(new URL('https://x/?page=1&piece=0')).ok, false);
  assertEquals(parseParams(new URL('https://x/?inspect=1')), { ok: true, inspect: true, longEdge: 1568 });
  assertEquals(parseParams(new URL('https://x/?page=2&piece=3&longEdge=2576')), { ok: true, inspect: false, pageNumber: 2, piece: 3, longEdge: 2576 });
});

Deno.test('a file over the bucket limit is refused as too_large, declared or not', async () => {
  const big = new Uint8Array(MAX_PDF_BYTES + 10);
  big.set(new TextEncoder().encode('%PDF-1.7\n'));
  const declared = await handle(
    post('?page=1', big, { 'Content-Type': 'application/pdf', Authorization: 'Bearer u', 'Content-Length': String(big.length) }),
    signedIn,
  );
  assertEquals([declared.status, await declared.json()], [422, { error: 'refused', refusal: 'too_large' }]);
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      for (let i = 0; i < big.length; i += 1 << 20) c.enqueue(big.subarray(i, i + (1 << 20)));
      c.close();
    },
  });
  const undeclared = await handle(post('?page=1', stream), signedIn);
  assertEquals([undeclared.status, await undeclared.json()], [422, { error: 'refused', refusal: 'too_large' }]);
});

Deno.test('the caller is checked before anything else, and every refusal is the function talking', async () => {
  const bytes = await fixture('f01-lab-2p.pdf');
  // No JWT at all.
  const none = await handle(post('?page=1', bytes, { 'Content-Type': 'application/pdf' }), signedIn);
  assertEquals([none.status, await none.json()], [401, { error: 'Unauthorized' }]);
  // A JWT that is not a signed-in user: the anon key, or a service role key.
  const anon = await handle(post('?page=1', bytes), signedOut);
  assertEquals([anon.status, await anon.json()], [401, { error: 'Unauthorized' }]);
  // The deploy's anon smoke call: `{}` as JSON. A 4xx with a string `error` and no `code`.
  const smoke = await handle(post('', '{}', { 'Content-Type': 'application/json', Authorization: 'Bearer anon' }), signedOut);
  const smokeBody = await smoke.json();
  assertEquals(smoke.status, 401);
  assertEquals(typeof smokeBody.error, 'string');
  assert(!('code' in smokeBody));
  // An auth server that does not answer is a 503, never a pass.
  const down = await handle(post('?page=1', bytes), { verifyUser: () => Promise.reject(new Error('timeout')) });
  assertEquals(down.status, 503);
});

Deno.test('wrong method, wrong type, bad page or long edge: the function says which', async () => {
  const bytes = await fixture('f01-lab-2p.pdf');
  assertEquals((await handle(new Request('https://x/render-pdf-page?page=1'), signedIn)).status, 405);
  const json = await handle(post('?page=1', bytes, { 'Content-Type': 'application/json', Authorization: 'Bearer u' }), signedIn);
  assertEquals(json.status, 415);
  for (const q of ['', '?page=0', '?page=-1', '?page=1.5', '?page=abc', '?page=1&longEdge=2000', '?page=1&longEdge=1568.0']) {
    const res = await handle(post(q, bytes), signedIn);
    assertEquals(res.status, 400, q);
  }
});

Deno.test('a renderer crash is a 500 with no detail', async () => {
  const res = await handle(post('?page=1', new Uint8Array([1])), {
    ...signedIn,
    render: () => Promise.reject(new Error('wasm trap at 0xdeadbeef')),
  });
  assertEquals([res.status, await res.json()], [500, { error: 'The page could not be drawn' }]);
  // A WASM out-of-memory is a RangeError too; it is a 500, not "past the end".
  const oom = await handle(post('?page=1', new Uint8Array([1])), {
    ...signedIn,
    render: () => Promise.reject(new RangeError('WebAssembly.Memory.grow(): Maximum memory size exceeded')),
  });
  assertEquals(oom.status, 500);
});

Deno.test('parseParams defaults the long edge to 1,568', () => {
  assertEquals(parseParams(new URL('https://x/?page=4')), { ok: true, inspect: false, pageNumber: 4, piece: 1, longEdge: 1568 });
});

Deno.test('readCapped stops one byte past the limit', async () => {
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(new Uint8Array(6));
      c.enqueue(new Uint8Array(6));
      c.close();
    },
  });
  assertEquals((await readCapped(stream, 8)).length, 9);
  assertEquals((await readCapped(null, 8)).length, 0);
});

Deno.test('toBase64 round-trips across its chunk boundary', () => {
  const bytes = Uint8Array.from({ length: 0x8000 * 2 + 7 }, (_, i) => (i * 31) & 0xff);
  assertEquals(fromBase64(toBase64(bytes)), bytes);
});

Deno.test('makeVerifyUser passes a user with an id and nothing else', async () => {
  const seen: Request[] = [];
  const reply = (status: number, body: unknown) => (input: RequestInfo | URL, init?: RequestInit) => {
    seen.push(new Request(input, init));
    return Promise.resolve(new Response(JSON.stringify(body), { status }));
  };
  assertEquals(await makeVerifyUser('https://p.supabase.co', 'anon', reply(200, { id: 'u1' }))('jwt'), true);
  assertEquals(seen[0].url, 'https://p.supabase.co/auth/v1/user');
  assertEquals(seen[0].headers.get('Authorization'), 'Bearer jwt');
  assertEquals(seen[0].headers.get('apikey'), 'anon');
  assertEquals(await makeVerifyUser('https://p', 'anon', reply(401, { msg: 'no' }))('jwt'), false);
  assertEquals(await makeVerifyUser('https://p', 'anon', reply(200, {}))('jwt'), false);
  // An auth server in trouble throws, which handle() answers 503, never 401.
  for (const status of [500, 503, 429]) {
    const verify = makeVerifyUser('https://p', 'anon', reply(status, {}));
    let threw = false;
    try {
      await verify('jwt');
    } catch {
      threw = true;
    }
    assertEquals(threw, true, String(status));
  }
});
