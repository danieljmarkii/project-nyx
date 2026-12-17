// The one address rule for a pasted link (docs/nyx-links-requirements.md §3.2
// item 3, §4.2). The field and the database read the SAME pattern: the
// migration CHECKs on `event_links.url` (PR-01) and `food_items.link_url`
// (PR-07) carry `LINK_ADDRESS_PATTERN` verbatim with `~` and
// `char_length(...) <= 2048`, and `guards/linkAddressPattern.test.ts` fails the
// build when one drifts. That is why the pattern is written in the subset that
// JS RegExp and Postgres ARE read identically: no flags (case is spelled out),
// no \s \d \w classes, no lookaround, no lazy quantifiers.
//
// Nothing here logs, reports or returns an address anywhere but to its caller:
// an address can be the key to the clip (§6).

export const LINK_ADDRESS_MAX = 2048;

// scheme · authority (no user@, no backslash, no space, tab or line break, an
// optional numeric port) · then an optional path, query or fragment with none
// of those. This exact text is migration 132's CHECK on `event_links.url`
// (PR-01); change one and the guard reds until the other matches.
export const LINK_ADDRESS_PATTERN =
  '^[Hh][Tt][Tt][Pp]([Ss])?://[^ \\t\\r\\n/?#@:\\\\]+(:[0-9]{1,5})?([/?#][^ \\t\\r\\n]*)?$';

const ADDRESS_RE = new RegExp(LINK_ADDRESS_PATTERN);

/** Whether a string holds a NUL or a lone surrogate: Postgres refuses either at input, before any CHECK. */
function unstorable(s: string): boolean {
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charCodeAt(i);
    if (c === 0) return true;
    if (c >= 0xd800 && c <= 0xdbff) {
      const n = s.charCodeAt(i + 1);
      if (!(n >= 0xdc00 && n <= 0xdfff)) return true;
      i += 1;
    } else if (c >= 0xdc00 && c <= 0xdfff) {
      return true;
    }
  }
  return false;
}

/**
 * The database's rule, exactly: the pattern, the length cap, and what Postgres
 * text cannot hold at all (so a stored address never wedges the push queue).
 */
export function matchesLinkAddressRule(address: string): boolean {
  return address.length <= LINK_ADDRESS_MAX && !unstorable(address) && ADDRESS_RE.test(address);
}

export type LinkAddressRefusal = 'empty' | 'not_web' | 'has_login' | 'too_long' | 'duplicate';

export type LinkAddressCheck =
  | { ok: true; address: string }
  | { ok: false; reason: LinkAddressRefusal };

// Host-neutral words (§3.2): the refusal never names a host or echoes the address.
export const LINK_ADDRESS_REFUSAL_COPY: Record<LinkAddressRefusal, string> = {
  empty: 'Paste a link to add it.',
  not_web: 'This doesn’t look like a web link. In the app that holds the video, try Share, then Copy link.',
  has_login: 'This link has a sign-in name in it, so Culprit won’t keep it.',
  too_long: 'This link is too long to keep. The app’s Share, then Copy link, usually gives a shorter one.',
  duplicate: 'This link is already on this log.',
};

const SCHEME_RE = /^([A-Za-z][A-Za-z0-9+.-]*):/;

/**
 * Check a pasted address for the field. On `ok` the returned address is what
 * gets stored: the paste trimmed, and `https://` added to a bare host, nothing
 * else (a link opens exactly as pasted, §6). Its last gate is the database's
 * own rule, so the field never accepts what the CHECK would refuse.
 */
export function checkLinkAddress(
  input: string,
  liveOnThisLog: readonly string[] = [],
): LinkAddressCheck {
  const trimmed = input.trim();
  if (trimmed.length === 0) return { ok: false, reason: 'empty' };

  let address = trimmed;
  // Only a LEADING scheme counts: `example.com/?u=https://x` is a bare host.
  if (!/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(trimmed)) {
    const scheme = SCHEME_RE.exec(trimmed);
    // `mailto:`, `tel:`, `javascript:` are schemes; `example.com:8080` is a port.
    if (scheme && !/^[0-9]/.test(trimmed.slice(scheme[0].length))) {
      return { ok: false, reason: 'not_web' };
    }
    // A bare host needs a dot before its path, so a typed word is not a link.
    const hostPart = trimmed.split(/[/?#]/, 1)[0];
    // A pasted email address is not a link with a sign-in name in it.
    if (hostPart.includes('@')) return { ok: false, reason: 'not_web' };
    if (!hostPart.includes('.') || hostPart.startsWith('.') || hostPart.endsWith('.')) {
      return { ok: false, reason: 'not_web' };
    }
    address = `https://${trimmed}`;
  }

  const scheme = SCHEME_RE.exec(address);
  if (!scheme || !/^https?$/i.test(scheme[1])) return { ok: false, reason: 'not_web' };
  const authority = address.slice(scheme[0].length + 2).split(/[/?#]/, 1)[0];
  if (authority.includes('@')) return { ok: false, reason: 'has_login' };
  if (address.length > LINK_ADDRESS_MAX) return { ok: false, reason: 'too_long' };
  if (!matchesLinkAddressRule(address)) return { ok: false, reason: 'not_web' };
  if (liveOnThisLog.includes(address)) return { ok: false, reason: 'duplicate' };
  return { ok: true, address };
}

/**
 * The lower-cased host of an address that passed the rule, without a trailing
 * dot; null for anything else. Hand-rolled rather than `new URL()`: RN's URL
 * polyfill has been incomplete (see lib/authDeepLink.ts), and the rule above
 * already fixes where the host sits.
 */
export function linkAddressHost(address: string): string | null {
  if (!matchesLinkAddressRule(address)) return null;
  const rest = address.slice(address.indexOf('://') + 3);
  const host = rest.split(/[/?#:]/, 1)[0].toLowerCase().replace(/\.$/, '');
  return host.length > 0 ? host : null;
}

// A host the reader may request: plain ASCII letters, digits, dots and hyphens.
// Anything else (a percent escape, full-width digits, an IDN in Unicode) can be
// normalised by the phone's URL stack into a different host, an IP literal
// included, so it keeps the host card. A punycode (`xn--`) host stays readable.
const PLAIN_HOST_RE = /^[a-z0-9.-]+$/;

// Last labels that name a private network rather than the public web. This is
// a string gate and has a stated limit: a public name that resolves to a home
// address (`192.168.1.1.sslip.io`, attacker DNS) passes, because the phone
// cannot resolve and pin a name before its request goes out (CUL-3237). It
// holds for every request the reader makes: the pasted link, each redirect hop
// and the thumbnail. The worst case is a cookieless https request from the
// owner's own phone; a home device without a trusted certificate for that name
// sees only the TLS handshake, and nothing is returned to whoever made the link.
// `private`, `gateway` and `router` are home-router endings that no public
// registry delegates (CUL-3255). `.box` (`fritz.box`) and `mshome.net` stay out
// on purpose: both are real public names, so a string block would refuse public
// sites; they fall under the name-lookup limit above.
const PRIVATE_LAST_LABELS: ReadonlySet<string> = new Set([
  'localhost',
  'local',
  'localdomain',
  'internal',
  'intranet',
  'corp',
  'home',
  'lan',
  'arpa',
  'private',
  'gateway',
  'router',
]);

/**
 * Whether the phone's reader may request this address (§4.2): `https` only,
 * never an IP literal, a single-label host or one ending in a private-network
 * label (`PRIVATE_LAST_LABELS`, and its stated name-lookup limit). An `http`
 * link is still saved; it just always keeps the host card.
 */
export function isReadableAddress(address: string): boolean {
  if (!matchesLinkAddressRule(address)) return false;
  if (!/^https:\/\//i.test(address)) return false;
  const host = linkAddressHost(address);
  if (!host) return false;
  if (!PLAIN_HOST_RE.test(host)) return false;
  if (!host.includes('.')) return false;
  const labels = host.split('.');
  // An all-numeric or hex last label is an IP literal in some spelling.
  const last = labels[labels.length - 1];
  if (/^[0-9]+$/.test(last) || /^0x[0-9a-f]*$/.test(last) || labels.some((l) => l.length === 0)) return false;
  if (PRIVATE_LAST_LABELS.has(last)) return false;
  return true;
}

/**
 * Resolve a redirect's `Location` against the address that answered it, under
 * the same rules; null when it may not be followed. The reader (PR-03b) follows
 * at most three, by hand.
 */
export function resolveRedirect(location: string, from: string): string | null {
  const loc = location.trim();
  let next: string;
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(loc)) {
    next = loc;
  } else if (loc.startsWith('//')) {
    next = `https:${loc}`;
  } else {
    if (!linkAddressHost(from)) return null;
    const origin = from.slice(0, from.indexOf('://') + 3) + from.slice(from.indexOf('://') + 3).split(/[/?#]/, 1)[0];
    const fromPath = from.slice(origin.length).split(/[?#]/, 1)[0] || '/';
    if (loc.startsWith('?')) {
      next = origin + fromPath + loc;
    } else if (loc.startsWith('#')) {
      next = origin + from.slice(origin.length).split('#', 1)[0] + loc;
    } else if (loc.startsWith('/')) {
      next = origin + withoutDotSegments(loc);
    } else {
      const dir = fromPath.slice(0, fromPath.lastIndexOf('/') + 1) || '/';
      next = origin + withoutDotSegments(dir + loc);
    }
  }
  return isReadableAddress(next) ? next : null;
}

/** RFC 3986 §5.2.4 on a path that may carry a query or fragment. */
function withoutDotSegments(pathAndRest: string): string {
  const cut = pathAndRest.search(/[?#]/);
  const path = cut === -1 ? pathAndRest : pathAndRest.slice(0, cut);
  const rest = cut === -1 ? '' : pathAndRest.slice(cut);
  const out: string[] = [];
  const parts = path.split('/');
  parts.forEach((seg, i) => {
    const lastSeg = i === parts.length - 1;
    if (seg === '..') {
      if (out.length > 1) out.pop();
      if (lastSeg) out.push('');
    } else if (seg === '.') {
      if (lastSeg) out.push('');
    } else {
      out.push(seg);
    }
  });
  const joined = out.join('/');
  return (joined.startsWith('/') ? joined : `/${joined}`) + rest;
}
