// The HTTP rules for render-pdf-page (Visit summary PR-08c, CUL-3045). index.ts is the
// shell; everything that decides an answer lives here, so the tests drive it with real
// Requests and the fixtures, and no network.
//
// ONE PAGE PER REQUEST (the PM's renderer ruling on CUL-3028): the Edge CPU limit is 2 s
// and a whole file does not fit at 2,576 px. The caller asks for page 1, learns the page
// count from the reply, and asks for the rest one at a time.
//
// BYTES IN, PICTURE OUT (team call on CUL-3045). The PDF arrives in the body. This
// function reads no table, no bucket and no secret, so it opens no path to anyone's
// health data: whoever calls it already holds the file. It still requires a signed-in
// user, so the public anon key alone cannot use it as a free PDF renderer. A service
// role key is not a user either; a server caller forwards the owner's own JWT.
//
// What a picture cannot show travels with it unchanged: `unseen` (notes, attachments,
// filled form fields) and `scale.smallPrint`. What the summary does with them is the
// caller's (CUL-3046's ruling rides with PR-08b).

import { LONG_EDGES, type LongEdge, MAX_PDF_BYTES, type PdfPagePicture, renderPdfPage } from './pdfPages.ts';

export type VerifyUser = (jwt: string) => Promise<boolean>;
export type Render = (bytes: Uint8Array, pageNumber: number, longEdge: LongEdge) => Promise<PdfPagePicture>;

export interface Deps {
  verifyUser: VerifyUser;
  render?: Render;
}

const HEADERS = { 'Cache-Control': 'private, no-store' };

/** The one RangeError renderPdfPageRgba throws for a page past the end (pdfPages.ts). */
const PAST_THE_END = /^render-pdf-page: page \d+ of a \d+ page file$/;

/** Every answer but the picture is `{ error }`, the shape the deploy's smoke check reads as the function talking. */
function fail(status: number, error: string, extra: Record<string, unknown> = {}): Response {
  return Response.json({ error, ...extra }, { status, headers: HEADERS });
}

/** Chunked so a 1 MB JPEG never spreads into one call's argument list. */
export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

/**
 * The body, read up to `limit` bytes and no further. A longer body comes back as
 * limit + 1 bytes, which the renderer refuses as `too_large` before parsing, so an
 * oversize file meets the same refusal however it arrives.
 */
export async function readCapped(body: ReadableStream<Uint8Array> | null, limit: number): Promise<Uint8Array> {
  if (!body) return new Uint8Array();
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (size <= limit) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      size += value.length;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  const out = new Uint8Array(Math.min(size, limit + 1));
  let offset = 0;
  for (const chunk of chunks) {
    const take = Math.min(chunk.length, out.length - offset);
    out.set(chunk.subarray(0, take), offset);
    offset += take;
    if (offset === out.length) break;
  }
  return out;
}

type Params = { ok: true; pageNumber: number; longEdge: LongEdge } | { ok: false; error: string };

export function parseParams(url: URL): Params {
  const page = url.searchParams.get('page');
  if (page === null || !/^[1-9][0-9]{0,4}$/.test(page)) {
    return { ok: false, error: 'page must be a page number, starting at 1' };
  }
  const edge = url.searchParams.get('longEdge') ?? '1568';
  const longEdge = Number(edge);
  if (!/^[0-9]+$/.test(edge) || !(LONG_EDGES as readonly number[]).includes(longEdge)) {
    return { ok: false, error: `longEdge must be one of ${LONG_EDGES.join(', ')}` };
  }
  return { ok: true, pageNumber: Number(page), longEdge: longEdge as LongEdge };
}

/** A signed-in user, asked of the project's own auth server with the caller's JWT. */
export function makeVerifyUser(
  supabaseUrl: string,
  anonKey: string,
  fetchFn: typeof fetch = fetch,
): VerifyUser {
  return async (jwt: string) => {
    const res = await fetchFn(`${supabaseUrl}/auth/v1/user`, {
      headers: { Authorization: `Bearer ${jwt}`, apikey: anonKey },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      await res.body?.cancel();
      // The auth server failing is not the caller failing: a 503 the caller can retry.
      if (res.status >= 500 || res.status === 429) throw new Error(`auth server answered ${res.status}`);
      return false;
    }
    const user: unknown = await res.json().catch(() => null);
    return typeof user === 'object' && user !== null && typeof (user as { id?: unknown }).id === 'string';
  };
}

export async function handle(req: Request, deps: Deps): Promise<Response> {
  if (req.method !== 'POST') return fail(405, 'Method not allowed');

  // Who first: an unauthenticated caller learns nothing about what it sent.
  const jwt = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '').trim();
  if (!jwt) return fail(401, 'Unauthorized');
  let signedIn: boolean;
  try {
    signedIn = await deps.verifyUser(jwt);
  } catch (err) {
    console.error('[render-pdf-page] auth check failed:', err instanceof Error ? err.message : String(err));
    return fail(503, 'Could not check the caller');
  }
  if (!signedIn) return fail(401, 'Unauthorized');

  const type = (req.headers.get('Content-Type') ?? '').split(';')[0].trim().toLowerCase();
  if (type !== 'application/pdf') return fail(415, 'Send the file as application/pdf');

  const params = parseParams(new URL(req.url));
  if (!params.ok) return fail(400, params.error);

  // A declared length over the cap is refused before a byte is read; an undeclared or
  // false one is caught by the capped read.
  const declared = Number(req.headers.get('Content-Length') ?? NaN);
  if (Number.isFinite(declared) && declared > MAX_PDF_BYTES) {
    await req.body?.cancel();
    return fail(422, 'refused', { refusal: 'too_large' });
  }
  const bytes = await readCapped(req.body, MAX_PDF_BYTES);

  const render = deps.render ?? renderPdfPage;
  let picture: PdfPagePicture;
  try {
    picture = await render(bytes, params.pageNumber, params.longEdge);
  } catch (err) {
    // A page past the end is the caller's bug: it has the count from page 1. Matched by
    // pdfPages.ts's own message, never by class alone: a WASM out-of-memory is a
    // RangeError too, and must stay a logged 500.
    if (err instanceof RangeError && PAST_THE_END.test(err.message)) return fail(400, 'page is past the end of the file');
    console.error('[render-pdf-page] render failed:', err instanceof Error ? err.message : String(err));
    return fail(500, 'The page could not be drawn');
  }
  if (!picture.ok) return fail(422, 'refused', { refusal: picture.refusal });

  return Response.json(
    {
      pageNumber: picture.pageNumber,
      pageCount: picture.pageCount,
      width: picture.width,
      height: picture.height,
      jpeg: toBase64(picture.jpeg),
      unseen: picture.unseen,
      scale: picture.scale,
    },
    { status: 200, headers: HEADERS },
  );
}
