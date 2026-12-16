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

// scheme · authority (no user@, no backslash, no whitespace, an optional
// numeric port) · then an optional path, query or fragment with no whitespace.
export const LINK_ADDRESS_PATTERN =
  '^[Hh][Tt][Tt][Pp]([Ss])?://[^ \\t\\r\\n/?#@:\\\\]+(:[0-9]{1,5})?([/?#][^ \\t\\r\\n]*)?$';

const ADDRESS_RE = new RegExp(LINK_ADDRESS_PATTERN);

/** The database's rule, exactly: the pattern plus the length cap. */
export function matchesLinkAddressRule(address: string): boolean {
  return address.length <= LINK_ADDRESS_MAX && ADDRESS_RE.test(address);
}

export type LinkAddressRefusal = 'empty' | 'not_web' | 'has_login' | 'too_long' | 'duplicate';

export type LinkAddressCheck =
  | { ok: true; address: string }
  | { ok: false; reason: LinkAddressRefusal };

// Host-neutral words (§3.2): the refusal never names a host or echoes the address.
export const LINK_ADDRESS_REFUSAL_COPY: Record<LinkAddressRefusal, string> = {
  empty: 'Paste a link to add it.',
  not_web: 'This doesn’t look like a web link. A link starts with https://',
  has_login: 'This link has a sign-in name in it, so Culprit won’t keep it.',
  too_long: 'This link is too long to keep.',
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
  if (!trimmed.includes('://')) {
    const scheme = SCHEME_RE.exec(trimmed);
    // `mailto:`, `tel:`, `javascript:` are schemes; `example.com:8080` is a port.
    if (scheme && !/^[0-9]/.test(trimmed.slice(scheme[0].length))) {
      return { ok: false, reason: 'not_web' };
    }
    // A bare host needs a dot before its path, so a typed word is not a link.
    const hostPart = trimmed.split(/[/?#]/, 1)[0];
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

const IPV4_RE = /^[0-9]+(\.[0-9]+){0,3}$/;

/**
 * Whether the phone's reader may request this address (§4.2): `https` only,
 * never an IP literal, `localhost`, `.local` or a single-label host. An `http`
 * link is still saved; it just always keeps the host card.
 */
export function isReadableAddress(address: string): boolean {
  if (!matchesLinkAddressRule(address)) return false;
  if (!/^https:\/\//i.test(address)) return false;
  const host = linkAddressHost(address);
  if (!host) return false;
  if (IPV4_RE.test(host) || /^0x/i.test(host)) return false;
  if (host === 'localhost' || host.endsWith('.localhost')) return false;
  if (host === 'local' || host.endsWith('.local')) return false;
  if (!host.includes('.')) return false;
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
    const host = linkAddressHost(from);
    if (!host) return null;
    const origin = from.slice(0, from.indexOf('://') + 3) + from.slice(from.indexOf('://') + 3).split(/[/?#]/, 1)[0];
    if (loc.startsWith('/')) {
      next = origin + loc;
    } else {
      const path = from.slice(origin.length).split(/[?#]/, 1)[0];
      const dir = path.slice(0, path.lastIndexOf('/') + 1) || '/';
      next = origin + dir + loc;
    }
  }
  return isReadableAddress(next) ? next : null;
}
