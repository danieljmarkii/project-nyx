import { useState } from 'react';
import { Image, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Redirect, router } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import { Directory, File, Paths } from 'expo-file-system';

import { theme } from '../../constants/theme';
import { Header, PrimaryButton, ThemedText, TextField } from '../../components/ui';
import { checkLinkAddress } from '../../lib/linkAddress';
import { linkHostFor } from '../../lib/linkHosts';
import { linkCardFields } from '../../lib/linkPage';
import { readLinkPreview, readLinkThumbnail, type ReadHop } from '../../lib/linkPreview';

// The device harness for Links PR-03b's research debt (docs/nyx-links-requirements.md
// §4.4, R-a to R-e). Dev builds only: in a release build `__DEV__` is false and the
// route draws nothing and reads nothing. Opened from the dev client at
// `nyx://dev/link-reader`; delete it once R-b's recordings are fixtures.
//
// It exists because no screen calls the reader until PR-04. What it shows is what the
// PM pastes back into the PR: the clipboard answers (R-a), each hop with no address in
// it (R-b), and a per-host tally of public reads (R-e). The address itself stays in
// this screen's state and is never logged or written.

interface Row {
  host: string;
  status: string;
  title: boolean;
  image: boolean;
  thumb: string;
  failure: string;
  hops: ReadHop[];
}

// Step 7 of the device script (CUL-3236): does the platform's own HTTP cache keep the
// address? Walks the cache folder for the files iOS's URLCache (Cache.db, its -wal,
// fsCachedData) and Android's OkHttp cache (http-cache) write, and searches their bytes
// for the address's path. Says only yes or no; never shows what it found.
function platformCacheHolds(address: string): string {
  const needle = address.replace(/^https?:\/\/[^/]+/i, '').split('#', 1)[0];
  if (needle.length < 8) return 'address too short to search';
  const want = Array.from(needle).map((c) => c.charCodeAt(0) & 0xff);
  const contains = (bytes: Uint8Array): boolean => {
    outer: for (let i = 0; i + want.length <= bytes.length; i += 1) {
      for (let j = 0; j < want.length; j += 1) if (bytes[i + j] !== want[j]) continue outer;
      return true;
    }
    return false;
  };
  let scanned = 0;
  const walk = (dir: Directory, depth: number, inCache: boolean): boolean => {
    if (depth > 4) return false;
    for (const entry of dir.list()) {
      if (entry instanceof Directory) {
        const cacheDir = inCache || entry.name === 'http-cache' || entry.name === 'fsCachedData';
        if (walk(entry, depth + 1, cacheDir)) return true;
      } else if (entry instanceof File && (inCache || entry.name.startsWith('Cache.db'))) {
        scanned += 1;
        if (entry.size > 0 && entry.size < 50 * 1024 * 1024 && contains(entry.bytesSync())) return true;
      }
    }
    return false;
  };
  try {
    return walk(Paths.cache, 0, false) ? 'yes, the address is in the platform cache' : `no (${scanned} cache files searched)`;
  } catch {
    return 'could not search';
  }
}

function hopLine(h: ReadHop): string {
  const to = h.redirectHost ? ` → ${h.redirectHost}` : '';
  const cut = h.truncated ? ' (cut at cap)' : '';
  return `${h.kind} ${h.status} ${h.contentType ?? '-'} ${h.bytes}B${cut}${to}`;
}

export default function LinkReaderHarness() {
  const [address, setAddress] = useState('');
  const [hasUrl, setHasUrl] = useState<string>('not asked');
  const [pasteKind, setPasteKind] = useState<string>('not pasted');
  const [busy, setBusy] = useState(false);
  const [rows, setRows] = useState<Row[]>([]);
  const [thumbUri, setThumbUri] = useState<string | null>(null);
  const [cacheCheck, setCacheCheck] = useState('not checked');

  // A release build keeps the route but never this screen: a stray deep link lands Home.
  if (!__DEV__) return <Redirect href="/" />;

  const askHasUrl = async (): Promise<void> => {
    try {
      setHasUrl((await Clipboard.hasUrlAsync()) ? 'yes' : 'no');
    } catch {
      setHasUrl('threw');
    }
  };

  const read = async (): Promise<void> => {
    const checked = checkLinkAddress(address);
    if (!checked.ok) {
      setRows((r) => [{ host: '-', status: `refused: ${checked.reason}`, title: false, image: false, thumb: '-', failure: '-', hops: [] }, ...r]);
      return;
    }
    setBusy(true);
    setThumbUri(null);
    try {
      const hops: ReadHop[] = [];
      const result = await readLinkPreview(checked.address, { onHop: (h) => hops.push(h) });
      const fields = linkCardFields(checked.address, result.preview);
      let thumb = '-';
      if (result.preview.status === 'ok' && result.preview.imageUrl) {
        // A fresh key per read, so the image cache never shows the last link's thumbnail.
        const t = await readLinkThumbnail(result.preview.imageUrl, `dev_harness_${Date.now()}`, { onHop: (h) => hops.push(h) });
        thumb = t.uri ? 'cached' : `none (${t.failure ?? '-'})`;
        setThumbUri(t.uri);
      }
      setRows((r) => [
        {
          host: linkHostFor(checked.address)?.name ?? '-',
          status: fields?.previewStatus ?? 'none',
          title: !!result.preview.title,
          image: !!result.preview.imageUrl,
          thumb,
          failure: result.failure ?? '-',
          hops,
        },
        ...r,
      ]);
    } finally {
      setBusy(false);
    }
  };

  const tally = rows.reduce<Record<string, { reads: number; ok: number }>>((acc, row) => {
    if (row.host === '-') return acc;
    const t = acc[row.host] ?? { reads: 0, ok: 0 };
    acc[row.host] = { reads: t.reads + 1, ok: t.ok + (row.status === 'ok' ? 1 : 0) };
    return acc;
  }, {});

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <Header title="Link reader (dev)" leading="back" onLeadingPress={() => router.back()} />
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <ThemedText variant="subheading">R-a · clipboard</ThemedText>
        <PrimaryButton label="Ask hasUrlAsync" variant="secondary" onPress={() => void askHasUrl()} />
        <ThemedText variant="body">hasUrlAsync: {hasUrl}</ThemedText>
        {Clipboard.isPasteButtonAvailable ? (
          <Clipboard.ClipboardPasteButton
            acceptedContentTypes={['url', 'plain-text']}
            displayMode="iconAndLabel"
            style={styles.paste}
            onPress={(data) => {
              setPasteKind(data.type);
              if (data.type === 'text') setAddress(data.text);
            }}
          />
        ) : (
          <ThemedText variant="body">Paste button not available on this device</ThemedText>
        )}
        <ThemedText variant="body">Paste button gave: {pasteKind}</ThemedText>

        <ThemedText variant="subheading">R-b, R-c, R-e · read a link</ThemedText>
        <TextField value={address} onChangeText={setAddress} placeholder="https://" accessibilityLabel="Link to read" />
        <PrimaryButton label="Read" loading={busy} disabled={busy || address.trim().length === 0} onPress={() => void read()} />
        {thumbUri ? <Image source={{ uri: thumbUri }} style={styles.thumb} accessibilityLabel="Fetched thumbnail" /> : null}

        <ThemedText variant="subheading">Step 7 · platform cache</ThemedText>
        <PrimaryButton
          label="Search the platform cache for this link"
          variant="secondary"
          disabled={address.trim().length === 0}
          onPress={() => setCacheCheck(platformCacheHolds(address.trim()))}
        />
        <ThemedText variant="body">Platform cache: {cacheCheck}</ThemedText>

        <ThemedText variant="subheading">Tally (R-e)</ThemedText>
        {Object.entries(tally).map(([host, t]) => (
          <ThemedText key={host} variant="body">
            {host}: {t.ok} of {t.reads} read as ok
          </ThemedText>
        ))}

        <ThemedText variant="subheading">Reads, newest first (paste into the PR)</ThemedText>
        {rows.map((row, i) => (
          <View key={`${rows.length - i}`} style={styles.row}>
            <ThemedText variant="bodyStrong">
              {row.host} · {row.status} · title {row.title ? 'yes' : 'no'} · image {row.image ? 'yes' : 'no'} · thumb {row.thumb} · failure {row.failure}
            </ThemedText>
            {row.hops.map((h, j) => (
              <ThemedText key={j} variant="caption">
                {hopLine(h)}
              </ThemedText>
            ))}
          </View>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.colorSurface },
  body: { padding: theme.space2, gap: theme.space1_5 },
  paste: { width: 160, height: theme.hitTarget },
  thumb: { width: 160, height: 90, borderRadius: theme.radiusSmall, backgroundColor: theme.colorSurfaceSubtle },
  row: { gap: theme.space0_5, paddingVertical: theme.space1, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.colorSurfaceSubtle },
});
