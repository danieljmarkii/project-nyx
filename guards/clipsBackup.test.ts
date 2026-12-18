// CUL-3231 instance 6 (ruled (A), 2026-12-18): the phone clips folder is kept out of Android
// Auto Backup by a config plugin, and the rest of the app's backup stays exactly as it was.
//
// "As it was" is expo-secure-store's two rules files, which its own plugin points the manifest
// at: this suite reads those shipped files and requires Culprit's copies to hold every one of
// their rules, unchanged, plus the clips exclusion and nothing else. It also runs the two
// plugins' manifest mods in app.json's order, so the registration order that lets ours win is
// pinned too (registered after secure-store, ours would run first and secure-store would meet
// foreign rules, back off and warn at every prebuild).

import fs from 'fs';
import os from 'os';
import path from 'path';

type ModConfig = Record<string, unknown> & { modResults: unknown; modRequest: Record<string, unknown> };
type ModFn = (config: ModConfig) => Promise<ModConfig>;
type Config = Record<string, unknown> & { mods?: { android?: Record<string, ModFn> } };
type Plugin = ((config: Config) => Config) & Record<string, string>;
type PluginEntry = string | [string, Record<string, unknown>];

const ROOT = path.join(__dirname, '..');
const app = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8')) as { expo: { plugins: PluginEntry[] } };
const names = app.expo.plugins.map((p) => (typeof p === 'string' ? p : p[0]));
const plugin = jest.requireActual<Plugin>('../plugins/withClipsBackupExcluded');
const SECURE_STORE_XML = path.join(ROOT, 'node_modules', 'expo-secure-store', 'android', 'src', 'main', 'res', 'xml');
const CLIPS_EXCLUDE = '<exclude domain="file" path="clips/"/>';

/** The rule lines of one section (an <include>/<exclude> each), in order. */
function rules(xml: string, sectionTag: string): string[] {
  const m = new RegExp(`<${sectionTag}>([\\s\\S]*?)</${sectionTag}>`).exec(xml);
  if (!m) throw new Error(`no <${sectionTag}> in the rules`);
  return [...m[1].matchAll(/<(include|exclude)\b[^>]*\/>/g)].map((r) => r[0].replace(/\s+/g, ' '));
}

describe('the clips backup rule (CUL-3231 instance 6)', () => {
  it('is registered, before expo-secure-store so its manifest mod runs after it', () => {
    const ours = names.indexOf('./plugins/withClipsBackupExcluded');
    const secureStore = names.indexOf('expo-secure-store');
    expect(ours).toBeGreaterThan(-1);
    expect(secureStore).toBeGreaterThan(-1);
    expect(ours).toBeLessThan(secureStore);
  });

  it.each([
    ['full-backup-content', 'secure_store_backup_rules.xml', 'BACKUP_RULES_XML'],
    ['cloud-backup', 'secure_store_data_extraction_rules.xml', 'EXTRACTION_RULES_XML'],
    ['device-transfer', 'secure_store_data_extraction_rules.xml', 'EXTRACTION_RULES_XML'],
  ])('%s: expo-secure-store\'s rules unchanged, plus clips/ excluded, and nothing else', (tag, file, ours) => {
    const theirs = rules(fs.readFileSync(path.join(SECURE_STORE_XML, file), 'utf8'), tag);
    expect(theirs.length).toBeGreaterThan(0); // non-vacuous: secure-store still ships rules
    expect(rules(plugin[ours], tag)).toEqual([...theirs, CLIPS_EXCLUDE]);
  });

  it('the app\'s backup stays on: nothing turns allowBackup off', () => {
    const raw = fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8');
    expect(raw).not.toMatch(/"allowBackup"\s*:\s*false/);
  });

  it('in app.json\'s order, the manifest names Culprit\'s rules and the files are written', async () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const secureStore = jest.requireActual<{ default: (c: Config, p: Record<string, unknown>) => Config }>(
      'expo-secure-store/plugin/build/withSecureStore',
    ).default;
    // Registration order: ours, then expo-secure-store (each plugin wraps the config so far).
    let config: Config = { name: 'Culprit', slug: 'project-nyx' };
    config = plugin(config);
    config = secureStore(config, { faceIDPermission: false });
    const manifestMod = config.mods?.android?.manifest;
    expect(manifestMod).toBeDefined();
    const manifest = { manifest: { $: {}, application: [{ $: { 'android:name': '.MainApplication', 'android:allowBackup': 'true' } }] } };
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const out = await manifestMod!({
      ...config, modResults: manifest,
      modRequest: { platform: 'android', modName: 'manifest', projectRoot: ROOT, platformProjectRoot: ROOT, introspect: true },
    });
    // Ours ran after secure-store's mod and replaced its two paths: secure-store never met
    // foreign rules, so it never warned (registered the other way round, it would).
    expect(warn.mock.calls.flat().join(' ')).not.toMatch(/secure-store/i);
    warn.mockRestore();
    const appTag = (out.modResults as typeof manifest).manifest.application[0].$ as Record<string, string>;
    expect(appTag['android:fullBackupContent']).toBe(`@xml/${plugin.BACKUP_RULES}`);
    expect(appTag['android:dataExtractionRules']).toBe(`@xml/${plugin.EXTRACTION_RULES}`);
    expect(appTag['android:allowBackup']).toBe('true');

    const dangerous = config.mods?.android?.dangerous;
    expect(dangerous).toBeDefined();
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clips-backup-'));
    try {
      await dangerous!({
        ...config, modResults: {},
        modRequest: { platform: 'android', modName: 'dangerous', projectRoot: tmp, platformProjectRoot: tmp, introspect: false },
      });
      const xmlDir = path.join(tmp, 'app', 'src', 'main', 'res', 'xml');
      expect(fs.readFileSync(path.join(xmlDir, `${plugin.BACKUP_RULES}.xml`), 'utf8')).toBe(plugin.BACKUP_RULES_XML);
      expect(fs.readFileSync(path.join(xmlDir, `${plugin.EXTRACTION_RULES}.xml`), 'utf8')).toBe(plugin.EXTRACTION_RULES_XML);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
