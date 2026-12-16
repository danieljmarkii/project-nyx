// The phone's preview reader (docs/nyx-links-requirements.md §4.2, PR-03b).
//
// PR-03a holds every rule that needs no network: the address rule
// (`lib/linkAddress.ts`), the host table (`lib/linkHosts.ts`) and the page
// parser (`lib/linkPage.ts`). This module is the transport they were written
// for, and adds only what a real request needs:
//
//   • One streaming GET per hop, cut at 512 KB; one 5 second budget for the
//     whole read, redirects included. A cut or late read is the host card.
//   • Every address is checked by `isReadableAddress` BEFORE a request leaves
//     the phone, redirect hops included: https only, never an IP literal,
//     `localhost`, `.local` or a single-label host. Redirects are followed by
//     hand (`redirect: 'manual'`), at most three, through PR-03a's `nextStep`.
//   • No cookies (`credentials: 'omit'`), one fixed generic user agent.
//   • `expo/fetch`, not the global fetch: React Native's fetch follows every
//     redirect itself and buffers the whole body, which breaks both rules above.
//
// The thumbnail is one more request under the same rules, image only, capped at
// 1 MB, written into the transient cache (cleared at sign-out, lib/transientFiles.ts)
// under the caller's key, never under the address. Nothing is uploaded.
//
// Nothing here logs, reports or stores an address (§4.2, §6): an address can be
// the key to the clip. Failures resolve to the host card and are returned to the
// caller as a reason, never written anywhere. `linkPreview.test.ts` pins that no
// console, Sentry or analytics call exists in this file.

import { fetch as expoFetch } from 'expo/fetch';
import { Directory, File } from 'expo-file-system';

import { isReadableAddress, linkAddressHost, resolveRedirect } from './linkAddress';
import { linkHostFor } from './linkHosts';
import {
  MAX_REDIRECTS,
  nextStep,
  oEmbedAddressFor,
  previewForFailure,
  readOEmbed,
  type LinkPreview,
  type PageAnswer,
  type ReadFailure,
} from './linkPage';
import { transientDirectory } from './transientFiles';

export const READ_TIMEOUT_MS = 5000;
export const PAGE_MAX_BYTES = 512 * 1024;
export const THUMBNAIL_MAX_BYTES = 1024 * 1024;

// Generic on purpose: it names no product and no device, so a host answers the
// reader as it answers any browser, and the request carries nothing about the owner.
export const READER_USER_AGENT = 'Mozilla/5.0 (compatible; LinkPreview/1.0)';

const PAGE_ACCEPT = 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1';
const OEMBED_ACCEPT = 'application/json';
const IMAGE_ACCEPT = 'image/jpeg,image/png,image/webp,image/gif;q=0.9';

export const THUMBNAIL_DIR = 'link-thumbs';

/**
 * One hop as the device harness shows it. No address: the redirect's HOST only,
 * so a pasted trace names Google's sign-in, never the file it guards.
 */
export interface ReadHop {
  kind: 'page' | 'oembed' | 'image';
  status: number;
  contentType: string | null;
  bytes: number;
  truncated: boolean;
  redirectHost: string | null;
}

export interface ReadOptions {
  /** Called once per answer, in order. For the device harness; never persisted. */
  onHop?: (hop: ReadHop) => void;
}

export interface ReadResult {
  preview: LinkPreview;
  /** Why no answer was read, when none was; the card is the host card either way. */
  failure: ReadFailure | null;
}

type FetchFn = typeof expoFetch;

/** Thrown only inside this module; every one ends as a ReadFailure. */
class ReadError extends Error {
  constructor(readonly failure: ReadFailure) {
    super(failure);
  }
}

/** A port the phone's URL stack would refuse (past 65535) is never requested. */
function hasValidPort(address: string): boolean {
  const authority = address.slice(address.indexOf('://') + 3).split(/[/?#]/, 1)[0];
  const colon = authority.lastIndexOf(':');
  if (colon === -1) return true;
  const port = Number(authority.slice(colon + 1));
  return Number.isInteger(port) && port >= 1 && port <= 65535;
}

/** The one gate every request passes, first hop or redirect. */
export function mayRequest(address: string): boolean {
  return isReadableAddress(address) && hasValidPort(address);
}

interface Deadline {
  signal: AbortSignal;
  expired: () => boolean;
  clear: () => void;
}

function startDeadline(ms: number): Deadline {
  const controller = new AbortController();
  let fired = false;
  const timer = setTimeout(() => {
    fired = true;
    controller.abort();
  }, ms);
  return {
    signal: controller.signal,
    expired: () => fired,
    clear: () => clearTimeout(timer),
  };
}

function contentTypeOf(headers: Headers): string | null {
  const v = headers.get('content-type');
  return v === null ? null : v;
}

function baseType(contentType: string | null): string {
  return (contentType ?? '').split(';')[0].trim().toLowerCase();
}

function isHtmlType(contentType: string | null): boolean {
  const t = baseType(contentType);
  return t === 'text/html' || t === 'application/xhtml+xml';
}

function isJsonType(contentType: string | null): boolean {
  const t = baseType(contentType);
  return t === 'application/json' || t === 'text/json' || t.endsWith('+json');
}

const IMAGE_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

interface BodyRead {
  bytes: Uint8Array;
  truncated: boolean;
}

/**
 * Read a body until it ends or passes `maxBytes`. Past the cap the stream is
 * cancelled at once: the rest of a video never crosses the network.
 */
async function readCapped(res: Response, maxBytes: number): Promise<BodyRead> {
  const stream = res.body;
  // expo/fetch always streams; a body-less answer reads as empty, never buffered whole.
  if (!stream) return { bytes: new Uint8Array(0), truncated: false };
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return { bytes: new Uint8Array(0), truncated: true };
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return { bytes: out, truncated: false };
}

/** Drop a body unread: a redirect's, an error's, or one of the wrong type. */
async function discard(res: Response): Promise<void> {
  try {
    await res.body?.cancel();
  } catch {
    // The connection is closing either way; nothing to report.
  }
}

/** UTF-8, replacing malformed sequences; Hermes's TextDecoder when present. */
export function decodeUtf8(bytes: Uint8Array): string {
  const TD = (globalThis as { TextDecoder?: typeof TextDecoder }).TextDecoder;
  if (TD) return new TD('utf-8').decode(bytes);
  let out = '';
  let i = 0;
  while (i < bytes.length) {
    const b = bytes[i];
    let cp = 0xfffd;
    let need = 0;
    if (b < 0x80) {
      cp = b;
    } else if (b >= 0xc2 && b < 0xe0) {
      need = 1;
      cp = b & 0x1f;
    } else if (b >= 0xe0 && b < 0xf0) {
      need = 2;
      cp = b & 0x0f;
    } else if (b >= 0xf0 && b < 0xf5) {
      need = 3;
      cp = b & 0x07;
    }
    let ok = true;
    for (let k = 1; k <= need; k += 1) {
      const c = bytes[i + k];
      if (c === undefined || (c & 0xc0) !== 0x80) {
        ok = false;
        break;
      }
      cp = (cp << 6) | (c & 0x3f);
    }
    if (!ok || (need > 0 && ((need === 2 && cp < 0x800) || (need === 3 && (cp < 0x10000 || cp > 0x10ffff)) || (cp >= 0xd800 && cp <= 0xdfff)))) {
      out += '�';
      i += 1;
      continue;
    }
    out += String.fromCodePoint(cp);
    i += need + 1;
  }
  return out;
}

function redirectHostOf(location: string | null, from: string): string | null {
  if (!location) return null;
  const loc = location.trim();
  const absolute = /^[A-Za-z][A-Za-z0-9+.-]*:/.test(loc) ? loc : loc.startsWith('//') ? `https:${loc}` : from;
  return linkAddressHost(absolute);
}

interface HopRequest {
  address: string;
  kind: ReadHop['kind'];
  accept: string;
  /** Whether a 2xx body of this type is worth reading at all. */
  wantsBody: (contentType: string | null) => boolean;
  maxBytes: number;
}

interface HopAnswer extends PageAnswer {
  raw: Uint8Array | null;
}

/** One request, never followed: the caller decides about a redirect. */
async function requestOnce(fetchFn: FetchFn, req: HopRequest, deadline: Deadline, opts: ReadOptions): Promise<HopAnswer> {
  if (!mayRequest(req.address)) throw new ReadError('refused_address');
  // A fragment never goes on the wire. Cut it here so the answer's address is what was
  // asked, and a relative redirect resolves against that.
  const address = req.address.split('#', 1)[0];
  let res: Response;
  try {
    res = (await fetchFn(address, {
      method: 'GET',
      redirect: 'manual',
      credentials: 'omit',
      headers: { 'User-Agent': READER_USER_AGENT, Accept: req.accept },
      signal: deadline.signal,
    })) as unknown as Response;
  } catch {
    throw new ReadError(deadline.expired() ? 'timeout' : 'network');
  }

  const status = res.status;
  const contentType = contentTypeOf(res.headers);
  const location = status >= 300 && status < 400 ? res.headers.get('location') : null;
  const report = (bytes: number, truncated: boolean): void => {
    opts.onHop?.({
      kind: req.kind,
      status,
      contentType: contentType === null ? null : baseType(contentType),
      bytes,
      truncated,
      redirectHost: redirectHostOf(location, address),
    });
  };

  const readable = status >= 200 && status < 300 && req.wantsBody(contentType);
  if (!readable) {
    await discard(res);
    report(0, false);
    return { address, status, location, contentType, body: null, truncated: false, raw: null };
  }

  let body: BodyRead;
  try {
    body = await readCapped(res, req.maxBytes);
  } catch {
    throw new ReadError(deadline.expired() ? 'timeout' : 'network');
  }
  report(body.truncated ? req.maxBytes : body.bytes.byteLength, body.truncated);
  return {
    address,
    status,
    location,
    contentType,
    body: body.truncated ? null : decodeUtf8(body.bytes),
    truncated: body.truncated,
    raw: body.truncated ? null : body.bytes,
  };
}

async function readPageChain(fetchFn: FetchFn, original: string, deadline: Deadline, opts: ReadOptions): Promise<LinkPreview> {
  let address = original;
  for (let hops = 0; ; hops += 1) {
    const answer = await requestOnce(
      fetchFn,
      { address, kind: 'page', accept: PAGE_ACCEPT, wantsBody: isHtmlType, maxBytes: PAGE_MAX_BYTES },
      deadline,
      opts,
    );
    const step = nextStep(original, answer, hops);
    if (step.step === 'done') return step.preview;
    // nextStep already applied the hop cap and the address rule; the gate is checked again
    // at the request, so a rule added to one place can never be skipped by the other.
    address = step.next;
  }
}

async function readOEmbedOnce(fetchFn: FetchFn, original: string, endpoint: string, deadline: Deadline, opts: ReadOptions): Promise<LinkPreview> {
  const answer = await requestOnce(
    fetchFn,
    { address: endpoint, kind: 'oembed', accept: OEMBED_ACCEPT, wantsBody: isJsonType, maxBytes: PAGE_MAX_BYTES },
    deadline,
    opts,
  );
  // An oEmbed endpoint that redirects is not followed: the host card.
  return readOEmbed(original, answer);
}

/**
 * Read a pasted address into its preview. Never throws: every failure is the
 * host card (`status: 'none'`), with the reason beside it for the harness.
 * An `http` link, or any address the reader may not request, makes no request.
 */
export async function readLinkPreview(address: string, opts: ReadOptions = {}, fetchFn: FetchFn = expoFetch): Promise<ReadResult> {
  if (!linkHostFor(address)) return { preview: previewForFailure(address, 'refused_address'), failure: 'refused_address' };
  if (!mayRequest(address)) return { preview: previewForFailure(address, 'refused_address'), failure: 'refused_address' };

  const deadline = startDeadline(READ_TIMEOUT_MS);
  try {
    const endpoint = oEmbedAddressFor(address);
    const preview = endpoint
      ? await readOEmbedOnce(fetchFn, address, endpoint, deadline, opts)
      : await readPageChain(fetchFn, address, deadline, opts);
    return { preview, failure: null };
  } catch (e) {
    const failure: ReadFailure = e instanceof ReadError ? e.failure : deadline.expired() ? 'timeout' : 'network';
    return { preview: previewForFailure(address, failure), failure };
  } finally {
    deadline.clear();
  }
}

/** A cache key safe as a file name: the caller's id, never an address. */
function safeKey(key: string): string | null {
  return /^[A-Za-z0-9_-]{1,128}$/.test(key) ? key : null;
}

export function thumbnailDirectory(): Directory {
  return new Directory(transientDirectory(), THUMBNAIL_DIR);
}

export interface ThumbnailResult {
  /** The cached file's uri, or null: the card keeps no thumbnail. */
  uri: string | null;
  failure: ReadFailure | 'not_image' | 'too_large' | 'bad_key' | 'write' | null;
}

/**
 * Fetch a preview's thumbnail under the reader's rules and cache it on the phone.
 * `cacheKey` is the link row's id: the file is named for it, never for the address.
 */
export async function readLinkThumbnail(
  imageUrl: string,
  cacheKey: string,
  opts: ReadOptions = {},
  fetchFn: FetchFn = expoFetch,
): Promise<ThumbnailResult> {
  const key = safeKey(cacheKey);
  if (!key) return { uri: null, failure: 'bad_key' };
  if (!mayRequest(imageUrl)) return { uri: null, failure: 'refused_address' };

  const deadline = startDeadline(READ_TIMEOUT_MS);
  try {
    let address = imageUrl;
    for (let hops = 0; ; hops += 1) {
      const answer = await requestOnce(
        fetchFn,
        {
          address,
          kind: 'image',
          accept: IMAGE_ACCEPT,
          wantsBody: (t) => baseType(t) in IMAGE_EXT,
          maxBytes: THUMBNAIL_MAX_BYTES,
        },
        deadline,
        opts,
      );
      if (answer.status >= 300 && answer.status < 400) {
        const next = answer.location ? resolveRedirect(answer.location, answer.address) : null;
        if (!next || hops >= MAX_REDIRECTS) return { uri: null, failure: next ? 'too_many_redirects' : 'refused_address' };
        address = next;
        continue;
      }
      if (answer.truncated) return { uri: null, failure: 'too_large' };
      if (answer.status < 200 || answer.status >= 300 || !answer.raw) return { uri: null, failure: 'not_image' };
      const ext = IMAGE_EXT[baseType(answer.contentType ?? null)];
      try {
        const dir = thumbnailDirectory();
        dir.create({ intermediates: true, idempotent: true });
        const file = new File(dir, `${key}.${ext}`);
        file.writeSync(answer.raw);
        return { uri: file.uri, failure: null };
      } catch {
        return { uri: null, failure: 'write' };
      }
    }
  } catch (e) {
    const failure: ReadFailure = e instanceof ReadError ? e.failure : deadline.expired() ? 'timeout' : 'network';
    return { uri: null, failure };
  } finally {
    deadline.clear();
  }
}
