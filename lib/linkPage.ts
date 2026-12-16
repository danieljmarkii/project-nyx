// The page parser (docs/nyx-links-requirements.md §4.1, §4.2): one answer in,
// the card's preview fields out. No network here; the phone's reader
// (`lib/linkPreview.ts`, PR-03b) makes the requests, follows redirects by hand
// through `nextStep`, and hands each answer to this module.
//
// The card's base state is the host card. A preview only ever ADDS a title and
// a thumbnail, and a sign-in page never titles a card. Nothing here logs.

import { isReadableAddress, resolveRedirect } from './linkAddress';
import { isVideoFileName } from './clipName';
import { isSignInAddress, kindFromAddress, linkHostFor, type LinkHost, type LinkKind } from './linkHosts';

export type PreviewStatus = 'ok' | 'private' | 'none' | 'pending';

export interface LinkPreview {
  status: Exclude<PreviewStatus, 'pending'>;
  /** Plain text, at most TITLE_MAX characters; null unless status is ok. */
  title: string | null;
  /** An address the reader may fetch for the thumbnail; null unless status is ok. */
  imageUrl: string | null;
  kind: LinkKind;
}

/** One answer the reader got, as it got it. */
export interface PageAnswer {
  /** The address this answer came from. */
  address: string;
  status: number;
  location?: string | null;
  contentType?: string | null;
  /** The body as read, up to the reader's cap. */
  body?: string | null;
  /** The reader stopped at its size cap before the body ended. */
  truncated?: boolean;
}

/** A request that produced no answer: each resolves to the host card. */
export type ReadFailure = 'timeout' | 'network' | 'too_many_redirects' | 'refused_address';

export const TITLE_MAX = 200;
export const MAX_REDIRECTS = 3;

function none(address: string): LinkPreview {
  return { status: 'none', title: null, imageUrl: null, kind: kindFromAddress(address) };
}

function privateLink(address: string): LinkPreview {
  return { status: 'private', title: null, imageUrl: null, kind: kindFromAddress(address) };
}

export function previewForFailure(address: string, _failure: ReadFailure): LinkPreview {
  return none(address);
}

export type ReadStep = { step: 'follow'; next: string } | { step: 'done'; preview: LinkPreview };

/**
 * What to do with one answer. `original` is the link the owner pasted; the
 * answer may be for a redirect hop. `hops` is how many redirects were already
 * followed.
 */
export function nextStep(original: string, answer: PageAnswer, hops: number): ReadStep {
  const { status } = answer;
  if (status >= 300 && status < 400) {
    if (!answer.location) return { step: 'done', preview: none(original) };
    if (isSignInLocation(answer.location, answer.address)) {
      return { step: 'done', preview: privateLink(original) };
    }
    const next = resolveRedirect(answer.location, answer.address);
    if (!next || hops >= MAX_REDIRECTS) return { step: 'done', preview: none(original) };
    return { step: 'follow', next };
  }
  return { step: 'done', preview: readPage(original, answer) };
}

function isSignInLocation(location: string, from: string): boolean {
  const loc = location.trim();
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(loc)) return isSignInAddress(loc);
  if (loc.startsWith('//')) return isSignInAddress(`https:${loc}`);
  const resolved = resolveRedirect(loc, from);
  return resolved !== null && isSignInAddress(resolved);
}

/** A final (non-redirect) answer, read into the card's preview. */
export function readPage(original: string, answer: PageAnswer): LinkPreview {
  const host = linkHostFor(original);
  if (!host) return none(original);
  if (answer.status === 401 || answer.status === 403) return privateLink(original);
  if (isSignInAddress(answer.address)) return privateLink(original);
  if (answer.status < 200 || answer.status >= 300) return none(original);
  if (!isHtml(answer.contentType)) return none(original);
  if (answer.truncated) return none(original);
  const body = answer.body ?? '';

  const meta = readMeta(body);
  const docTitle = readTitleTag(body);
  if (isSignInShell(body, meta, docTitle)) return privateLink(original);

  if ([meta['og:title'], docTitle].some((t) => typeof t === 'string' && INTERSTITIAL_RE.test(collapse(t)))) {
    return none(original);
  }

  const rawTitle = meta['og:title'] ?? (host.ogTitleOnly ? null : docTitle);
  const titleText = rawTitle === null ? null : cleanTitle(rawTitle, host);
  if (titleText !== null && isShellTitle(titleText, host)) return none(original);
  if (rawTitle === null && docTitle !== null && isShellTitle(cleanTitle(docTitle, host) ?? '', host)) {
    return none(original);
  }

  const imageRaw = meta['og:image:secure_url'] ?? meta['og:image'] ?? null;
  const imageUrl = imageRaw ? readableImage(imageRaw, answer.address) : null;
  if (titleText === null && imageUrl === null) return none(original);
  // A file host's page with no file title is its own chrome (a logo on a shell),
  // never a preview of the clip.
  if (host.ogTitleOnly && titleText === null) return none(original);

  return { status: 'ok', title: titleText, imageUrl, kind: kindOf(original, host, meta, titleText) };
}

/** The public oEmbed endpoint for a YouTube or Vimeo video address; null for any other. */
export function oEmbedAddressFor(address: string): string | null {
  const host = linkHostFor(address);
  if (!host || kindFromAddress(address) !== 'video') return null;
  const q = encodeURIComponent(address);
  if (host.id === 'youtube') return `https://www.youtube.com/oembed?url=${q}&format=json`;
  if (host.id === 'vimeo') return `https://vimeo.com/api/oembed.json?url=${q}`;
  return null;
}

/** An oEmbed answer, read into the card's preview. */
export function readOEmbed(original: string, answer: PageAnswer): LinkPreview {
  const host = linkHostFor(original);
  if (!host) return none(original);
  if (answer.status === 401 || answer.status === 403) return privateLink(original);
  if (answer.status < 200 || answer.status >= 300 || answer.truncated) return none(original);
  let data: unknown;
  try {
    data = JSON.parse(answer.body ?? '');
  } catch {
    return none(original);
  }
  if (typeof data !== 'object' || data === null) return none(original);
  const record = data as Record<string, unknown>;
  const title = typeof record.title === 'string' ? cleanTitle(record.title, host) : null;
  const thumb = typeof record.thumbnail_url === 'string' ? readableImage(record.thumbnail_url, answer.address) : null;
  if (title === null && thumb === null) return none(original);
  const kind: LinkKind = record.type === 'video' ? 'video' : kindFromAddress(original);
  return { status: 'ok', title, imageUrl: thumb, kind };
}

function isHtml(contentType: string | null | undefined): boolean {
  if (!contentType) return false;
  const t = contentType.split(';')[0].trim().toLowerCase();
  return t === 'text/html' || t === 'application/xhtml+xml';
}

// Attribute reader: any order, double, single or no quotes.
const ATTR_RE = /([A-Za-z_:][-A-Za-z0-9_:.]*)\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;

function attrsOf(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of tag.matchAll(ATTR_RE)) {
    out[m[1].toLowerCase()] = m[3] ?? m[4] ?? m[5] ?? '';
  }
  return out;
}

const META_KEYS = new Set(['og:title', 'og:image', 'og:image:secure_url', 'og:type', 'og:video', 'og:video:url']);

/** The first value of each og key, from `property=` or `name=`. */
function readMeta(html: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
    const a = attrsOf(m[0]);
    const key = (a.property ?? a.name ?? '').toLowerCase();
    if (!META_KEYS.has(key) || key in out || a.content === undefined) continue;
    out[key] = decodeEntities(a.content);
  }
  return out;
}

function readTitleTag(html: string): string | null {
  const m = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  return m ? decodeEntities(m[1].replace(/<[^>]*>/g, '')) : null;
}

// Pages any host can serve in place of the one asked for: a bot check, a block,
// a consent wall, an error. None of them titles a card. Each phrase must be the
// whole title, or be followed only by a separator ("Access denied | Example"), so
// a real page that merely starts with the word ("Forbidden foods for dogs") keeps it.
const INTERSTITIAL_RE =
  /^(just a moment|attention required|access denied|forbidden|before you continue( to [^.!|:]+)?|verify (that )?you are (a )?human|are you a robot|one more step|checking your browser( before accessing)?|page not found|not found|error|too many requests|(error )?(403|404|410|429|500|502|503)( (forbidden|not found|gone|too many requests|internal server error|bad gateway|service unavailable))?)\s*(\.{1,3}|…)?\s*([!:|\-–—].*)?$/i;

const SIGN_IN_TITLE_RE = /^(sign[ -]?in|log[ -]?in)\b|\b(sign[ -]?in|log[ -]?in)$/i;

function isSignInShell(html: string, meta: Record<string, string>, docTitle: string | null): boolean {
  if (/<input\b[^>]*\btype\s*=\s*["']?password\b/i.test(html)) return true;
  const titles = [meta['og:title'], docTitle].filter((t): t is string => typeof t === 'string');
  return titles.some((t) => SIGN_IN_TITLE_RE.test(collapse(t)));
}

function isShellTitle(title: string, host: LinkHost): boolean {
  const t = title.toLowerCase();
  return host.shellTitles.some((s) => s.toLowerCase() === t);
}

function collapse(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

/** Plain text, one line, suffix stripped, at most TITLE_MAX characters; null when empty. */
function cleanTitle(raw: string, host: LinkHost): string | null {
  // Markup was stripped before entities were decoded, so `&lt;rug&gt;` stays text.
  let t = collapse(raw);
  // Control and bidi-override characters never reach a card.
  t = t.replace(/[\u0000-\u001f\u007f‪-‮⁦-⁩]/g, '');
  for (const suffix of host.titleSuffixes) {
    if (t.toLowerCase().endsWith(suffix.toLowerCase()) && t.length > suffix.length) {
      t = t.slice(0, t.length - suffix.length).trim();
    }
  }
  if (t.length === 0) return null;
  const chars = Array.from(t);
  return chars.length > TITLE_MAX ? `${chars.slice(0, TITLE_MAX - 1).join('').trimEnd()}…` : t;
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (whole, body: string) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? whole;
  });
}

function readableImage(raw: string, base: string): string | null {
  const resolved = /^[A-Za-z][A-Za-z0-9+.-]*:/.test(raw.trim())
    ? raw.trim()
    : resolveRedirect(raw, base);
  return resolved !== null && isReadableAddress(resolved) ? resolved : null;
}

function kindOf(original: string, host: LinkHost, meta: Record<string, string>, title: string | null): LinkKind {
  const fromAddress = kindFromAddress(original);
  if (fromAddress === 'video') return 'video';
  const type = (meta['og:type'] ?? '').toLowerCase();
  if (type.startsWith('video') || meta['og:video'] || meta['og:video:url']) return 'video';
  // Only a file host's title is a file's own name; on any other page it is just words.
  if (host.ogTitleOnly && title !== null && isVideoFileName(title)) return 'video';
  return type ? 'page' : 'unknown';
}

export interface LinkCardFields {
  /** The host's name from the address (T-5); also what `site_name` stores. */
  hostName: string;
  mark: string;
  previewStatus: PreviewStatus;
  title: string | null;
  imageUrl: string | null;
  kind: LinkKind;
}

/**
 * The card's fields for a saved address and its preview so far. An `http` link
 * (or any the reader may not request) is always the host card. Null when the
 * address fails the rule.
 */
export function linkCardFields(address: string, preview?: LinkPreview | null): LinkCardFields | null {
  const host = linkHostFor(address);
  if (!host) return null;
  const base = { hostName: host.name, mark: host.mark };
  if (!isReadableAddress(address)) {
    return { ...base, previewStatus: 'none', title: null, imageUrl: null, kind: kindFromAddress(address) };
  }
  if (!preview) {
    return { ...base, previewStatus: 'pending', title: null, imageUrl: null, kind: kindFromAddress(address) };
  }
  if (preview.status !== 'ok') {
    return { ...base, previewStatus: preview.status, title: null, imageUrl: null, kind: preview.kind };
  }
  return { ...base, previewStatus: 'ok', title: preview.title, imageUrl: preview.imageUrl, kind: preview.kind };
}
