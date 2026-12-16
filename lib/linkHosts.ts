// The host table (docs/nyx-links-requirements.md §4.2, §5.1). A link's host is
// read from its ADDRESS, never from the page (T-5): `og:site_name` never names
// a host. A host matches by exact name or a dot-boundary suffix, so
// `drive.google.com.evil.example` and `evildrive.google.com` never draw
// Drive's mark. The mark is a lettered tile until PR-12 draws real logos and
// the PM picks.

import { linkAddressHost } from './linkAddress';

export type LinkHostId =
  | 'google_drive'
  | 'google_photos'
  | 'dropbox'
  | 'icloud'
  | 'onedrive'
  | 'youtube'
  | 'vimeo'
  | 'web';

export interface LinkHost {
  id: LinkHostId;
  /** The name a card shows: "Google Drive", or the bare host for a generic page. */
  name: string;
  /** The lettered tile, a placeholder until PR-12. */
  mark: string;
  /** Exact names, each also matched as a dot-boundary suffix. */
  domains: readonly string[];
  /**
   * A file host's page title is the app's own chrome unless it is the file's
   * name, so only `og:title` may title its card, never `<title>`.
   */
  ogTitleOnly: boolean;
  /** Titles the host's app shell serves for every link: never a card's title. */
  shellTitles: readonly string[];
  /** A trailing piece the host appends to a file's title (" - Google Drive"). */
  titleSuffixes: readonly string[];
}

export const LINK_HOSTS: readonly LinkHost[] = [
  {
    id: 'google_drive',
    name: 'Google Drive',
    mark: 'D',
    domains: ['drive.google.com'],
    ogTitleOnly: true,
    shellTitles: ['Google Drive', 'Google Drive: Sign-in'],
    titleSuffixes: [' - Google Drive'],
  },
  {
    id: 'google_photos',
    name: 'Google Photos',
    mark: 'P',
    domains: ['photos.google.com', 'photos.app.goo.gl'],
    ogTitleOnly: true,
    shellTitles: ['Google Photos', 'Dynamic Link Not Found'],
    titleSuffixes: [' - Google Photos'],
  },
  {
    id: 'dropbox',
    name: 'Dropbox',
    mark: 'Db',
    domains: ['dropbox.com', 'db.tt'],
    ogTitleOnly: true,
    shellTitles: ['Dropbox', 'Dropbox - Invalid Link - Simplify your life'],
    titleSuffixes: [],
  },
  {
    id: 'icloud',
    name: 'iCloud',
    mark: 'iC',
    domains: ['icloud.com'],
    ogTitleOnly: true,
    // Captured 2026-12-16: iCloud serves one client-rendered shell for every
    // shared link, with this og:title. It must not title a card.
    shellTitles: ['iCloud Photos - Apple iCloud', 'iCloud', 'iCloud Drive - Apple iCloud'],
    titleSuffixes: [],
  },
  {
    id: 'onedrive',
    name: 'OneDrive',
    mark: 'O',
    domains: ['onedrive.live.com', '1drv.ms'],
    ogTitleOnly: true,
    shellTitles: ['OneDrive', 'Microsoft OneDrive'],
    titleSuffixes: [],
  },
  {
    id: 'youtube',
    name: 'YouTube',
    mark: 'Y',
    domains: ['youtube.com', 'youtu.be', 'youtube-nocookie.com'],
    ogTitleOnly: false,
    shellTitles: ['YouTube'],
    titleSuffixes: [' - YouTube'],
  },
  {
    id: 'vimeo',
    name: 'Vimeo',
    mark: 'V',
    domains: ['vimeo.com'],
    ogTitleOnly: false,
    shellTitles: ['Vimeo'],
    titleSuffixes: [' on Vimeo'],
  },
];

/** Hosts whose pages are sign-in walls: landing on one means the link is private. */
export const SIGN_IN_HOSTS: readonly string[] = [
  'accounts.google.com',
  'login.live.com',
  'login.microsoftonline.com',
  'idmsa.apple.com',
  'appleid.apple.com',
];

/** Sign-in pages that live on a host's own name, by path. */
const SIGN_IN_PATHS: readonly { domain: string; path: RegExp }[] = [
  { domain: 'dropbox.com', path: /^\/(login|signin)\b/i },
  { domain: 'vimeo.com', path: /^\/(log_in|login)\b/i },
  { domain: 'youtube.com', path: /^\/signin\b/i },
];

function hostMatches(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

/** The tile every unlisted host draws. */
export const GENERIC_MARK = '↗';

// Control, bidi and invisible format characters: a host name drawn with one of
// these can read as another host's name ("\u202Edrive.google.com").
const UNSHOWABLE_RE = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;

function genericHost(host: string): LinkHost {
  const bare = host.replace(UNSHOWABLE_RE, '').replace(/^www\./, '');
  return {
    id: 'web',
    name: bare,
    // One fixed tile for every unlisted host: a look-alike never borrows a listed host's letter.
    mark: GENERIC_MARK,
    domains: [],
    ogTitleOnly: false,
    shellTitles: [],
    titleSuffixes: [],
  };
}

/** The host entry for an address; a generic entry named by its host when unlisted; null when the address fails the rule. */
export function linkHostFor(address: string): LinkHost | null {
  const host = linkAddressHost(address);
  if (!host) return null;
  return LINK_HOSTS.find((h) => h.domains.some((d) => hostMatches(host, d))) ?? genericHost(host);
}

function pathOf(address: string): string {
  const rest = address.slice(address.indexOf('://') + 3);
  const slash = rest.search(/[/?#]/);
  return slash === -1 ? '/' : rest.slice(slash);
}

/** Whether an address is a sign-in page: the final answer of a private link. */
export function isSignInAddress(address: string): boolean {
  const host = linkAddressHost(address);
  if (!host) return false;
  if (SIGN_IN_HOSTS.some((d) => hostMatches(host, d))) return true;
  const path = pathOf(address);
  return SIGN_IN_PATHS.some((s) => hostMatches(host, s.domain) && s.path.test(path));
}

export type LinkKind = 'video' | 'page' | 'unknown';

/**
 * The kind the address alone proves. Only YouTube's and Vimeo's video paths
 * prove a video; every other address is `unknown` until a page says more.
 */
export function kindFromAddress(address: string): LinkKind {
  const host = linkHostFor(address);
  if (!host) return 'unknown';
  const path = pathOf(address);
  if (host.id === 'youtube') {
    const h = linkAddressHost(address) ?? '';
    if (hostMatches(h, 'youtu.be')) return /^\/[A-Za-z0-9_-]{6,}/.test(path) ? 'video' : 'unknown';
    if (/^\/watch\?(.*&)?v=[A-Za-z0-9_-]{6,}/.test(path)) return 'video';
    if (/^\/(shorts|live|embed)\/[A-Za-z0-9_-]{6,}/.test(path)) return 'video';
    return 'unknown';
  }
  if (host.id === 'vimeo') {
    return /^\/(video\/)?[0-9]+([/?#]|$)/.test(path) ? 'video' : 'unknown';
  }
  return 'unknown';
}
