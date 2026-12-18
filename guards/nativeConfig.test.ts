// Native config for the 1.2.0 cut (CUL-1839): what app.json and its two plugins
// must leave in the binary. `npx expo config --type introspect` and a scratch
// prebuild are the real proof (the PR records both); this guard keeps the pieces
// that a later edit to app.json could silently undo.
//
// The load-bearing one is ORDER: config-plugin mods run in reverse registration
// order, so a plugin that edits what expo-widgets wrote must be registered BEFORE
// "expo-widgets". Moved after it, each still runs and still passes its own unit
// test, but expo-widgets then writes over its work.

import { readFileSync } from 'fs';
import { join } from 'path';

const ROOT = join(__dirname, '..');

type PluginEntry = string | [string, Record<string, unknown>];
interface AppJson {
  expo: {
    orientation?: string;
    userInterfaceStyle?: string;
    ios: {
      privacyManifests?: { NSPrivacyAccessedAPITypes?: AccessedApiType[] };
      infoPlist?: Record<string, unknown>;
      userInterfaceStyle?: string;
    };
    plugins: PluginEntry[];
  };
}
interface AccessedApiType {
  NSPrivacyAccessedAPIType: string;
  NSPrivacyAccessedAPITypeReasons: string[];
}
interface ModConfig {
  modResults: Record<string, unknown>;
}
type ModFn = (config: ModConfig) => Promise<ModConfig> | ModConfig;
interface ConfigWithMods {
  mods?: { ios?: Record<string, ModFn> };
}
type Plugin = (config: Record<string, unknown>) => ConfigWithMods;

const app = JSON.parse(readFileSync(join(ROOT, 'app.json'), 'utf8')) as AppJson;
const pluginNames = app.expo.plugins.map((p) => (typeof p === 'string' ? p : p[0]));
const pluginOptions = (name: string): Record<string, unknown> | undefined => {
  const entry = app.expo.plugins.find((p) => (typeof p === 'string' ? p : p[0]) === name);
  return Array.isArray(entry) ? entry[1] : undefined;
};

const USER_DEFAULTS = 'NSPrivacyAccessedAPICategoryUserDefaults';
const APP_GROUP_REASONS = ['1C8F.1', 'CA92.1'];

describe('the app is portrait; only exam-room mode turns (CUL-2298)', () => {
  // `orientation: "default"` lets the binary rotate so exam-room mode can unlock it. Without
  // the plugin's portrait default, every iOS screen would turn with the phone: the plist mask
  // is what holds them before any JavaScript runs (lib/screenOrientation.ts).
  it('a rotatable binary always carries the portrait default', () => {
    if (app.expo.orientation !== 'portrait') {
      expect(pluginNames).toContain('expo-screen-orientation');
      expect(pluginOptions('expo-screen-orientation')?.initialOrientation).toBe('PORTRAIT_UP');
    }
  });
});

describe('plugins that edit what expo-widgets wrote run after it', () => {
  const widgets = pluginNames.indexOf('expo-widgets');
  it.each(['./plugins/withoutPushEntitlement', './plugins/withWidgetIphoneOnly', './plugins/withoutLiveActivities', './plugins/withWidgetPrivacyManifest'])(
    '%s is registered before expo-widgets',
    (name) => {
      expect(widgets).toBeGreaterThan(-1);
      const at = pluginNames.indexOf(name);
      expect(at).toBeGreaterThan(-1);
      expect(at).toBeLessThan(widgets);
    },
  );
});

describe('app.json', () => {
  it('turns off the Face ID string expo-secure-store adds by default', () => {
    expect(pluginOptions('expo-secure-store')).toEqual(expect.objectContaining({ faceIDPermission: false }));
  });

  it("declares the App Group UserDefaults reasons in the app's privacy manifest", () => {
    const types = app.expo.ios.privacyManifests?.NSPrivacyAccessedAPITypes ?? [];
    const userDefaults = types.find((t) => t.NSPrivacyAccessedAPIType === USER_DEFAULTS);
    expect(userDefaults?.NSPrivacyAccessedAPITypeReasons).toEqual(expect.arrayContaining(APP_GROUP_REASONS));
  });

  // The PM approved these words on CUL-1839 (2026-10-16); they reuse the consent
  // copy's recipient line (constants/aiConsentCopy.ts AI_NAMED), so the iOS prompt
  // names the same AI the in-app sheet does.
  it('names vet paperwork and the AI recipient in both picker strings', () => {
    const picker = pluginOptions('expo-image-picker') ?? {};
    for (const key of ['cameraPermission', 'photosPermission']) {
      const text = String(picker[key]);
      expect(text).toContain('vet paperwork');
      expect(text).toContain('Claude, an AI made by Anthropic');
    }
    expect(picker.microphonePermission).toBe(false);
  });

  it('carries the photo save string Save Image needs', () => {
    expect(app.expo.ios.infoPlist?.NSPhotoLibraryAddUsageDescription).toBe(
      'Culprit saves a vet document to your photo library only when you choose Save Image.',
    );
  });

  // The app has no dark mode. On "automatic" (the scaffold's default) iOS handed every
  // native control the phone's appearance, and after dark the date pickers drew white
  // labels on our white sheets (CUL-2228). "light" keeps the night looking like the day
  // (CUL-2229). The ios key wins over the top level, and expo-splash-screen writes
  // Automatic over both whenever a dark splash is configured, at its root or under ios.
  it('tells iOS the app is light only, and nothing writes Automatic back', () => {
    expect(app.expo.ios.userInterfaceStyle ?? app.expo.userInterfaceStyle).toBe('light');
    const splash = pluginOptions('expo-splash-screen') ?? {};
    expect(splash.dark).toBeUndefined();
    expect((splash.ios as Record<string, unknown> | undefined)?.dark).toBeUndefined();
  });

  it('declares no Live Activities key by hand', () => {
    expect(Object.keys(app.expo.ios.infoPlist ?? {}).filter((k) => k.startsWith('NSSupportsLiveActivities'))).toEqual([]);
  });
});

describe('withoutLiveActivities', () => {
  it('removes both keys expo-widgets sets and leaves the rest', async () => {
    const plugin = jest.requireActual<Plugin>('../plugins/withoutLiveActivities');
    const config = plugin({ name: 'Culprit', slug: 'project-nyx' });
    const mod = config.mods?.ios?.infoPlist;
    expect(mod).toBeDefined();
    const out = await (mod as ModFn)({
      modResults: { NSSupportsLiveActivities: true, NSSupportsLiveActivitiesFrequentUpdates: false, ExpoWidgetsAppGroupIdentifier: 'group.com.projectnyx.app' },
    });
    expect(out.modResults).toEqual({ ExpoWidgetsAppGroupIdentifier: 'group.com.projectnyx.app' });
  });
});

describe('withWidgetPrivacyManifest', () => {
  interface WidgetPluginModule {
    WIDGET_PRIVACY_MANIFEST: { NSPrivacyTracking: boolean; NSPrivacyAccessedAPITypes: AccessedApiType[] };
    WIDGET_PRIVACY_MANIFEST_XML: string;
    addManifestToWidgetTarget: (project: FakeProject) => FakeProject;
  }
  const widgetPlugin = jest.requireActual<WidgetPluginModule>('../plugins/withWidgetPrivacyManifest');

  it("declares the same UserDefaults reasons as the app, and no tracking", () => {
    const manifest = widgetPlugin.WIDGET_PRIVACY_MANIFEST;
    expect(manifest.NSPrivacyTracking).toBe(false);
    expect(manifest.NSPrivacyAccessedAPITypes).toEqual([
      { NSPrivacyAccessedAPIType: USER_DEFAULTS, NSPrivacyAccessedAPITypeReasons: APP_GROUP_REASONS },
    ]);
  });

  it('writes XML that parses to exactly that manifest', () => {
    // A test-only parse: the plugin itself carries no plist dependency.
    const plist = jest.requireActual<{ default: { parse: (xml: string) => unknown } }>('@expo/plist').default;
    expect(plist.parse(widgetPlugin.WIDGET_PRIVACY_MANIFEST_XML)).toEqual(widgetPlugin.WIDGET_PRIVACY_MANIFEST);
  });

  // The slice of the `xcode` project API the plugin touches.
  interface FakeObjects {
    PBXNativeTarget: Record<string, { buildPhases: { value: string; comment: string }[] }>;
    PBXFileReference: Record<string, unknown>;
    PBXBuildFile: Record<string, unknown>;
    PBXGroup: Record<string, { children: { value: string; comment: string }[] }>;
    PBXResourcesBuildPhase?: Record<string, { files: { value: string; comment: string }[] } | string>;
  }
  interface FakeProject {
    hash: { project: { objects: FakeObjects } };
    findTargetKey: (name: string) => string | null;
    findPBXGroupKey: (q: { name: string }) => string | undefined;
    generateUuid: () => string;
  }
  function fakeProject(withTarget: boolean): FakeProject {
    let n = 0;
    const objects: FakeObjects = {
      PBXNativeTarget: { APP: { buildPhases: [] }, ...(withTarget ? { WIDGET: { buildPhases: [{ value: 'SRC', comment: 'Sources' }] } } : {}) },
      PBXFileReference: {},
      PBXBuildFile: {},
      PBXGroup: withTarget ? { WGROUP: { children: [] } } : {},
    };
    return {
      hash: { project: { objects } },
      findTargetKey: (name) => (withTarget && name === 'ExpoWidgetsTarget' ? 'WIDGET' : null),
      findPBXGroupKey: (q) => (withTarget && q.name === 'ExpoWidgetsTarget' ? 'WGROUP' : undefined),
      generateUuid: () => `U${++n}`,
    };
  }

  it("gives the widget target a Resources phase holding its own manifest, once", () => {
    const project = fakeProject(true);
    widgetPlugin.addManifestToWidgetTarget(project);
    widgetPlugin.addManifestToWidgetTarget(project); // a re-run over an existing ios/
    const objects = project.hash.project.objects;
    const phases = objects.PBXNativeTarget.WIDGET.buildPhases.filter((p) => p.comment === 'Resources');
    expect(phases).toHaveLength(1);
    const phase = objects.PBXResourcesBuildPhase?.[phases[0].value];
    expect(typeof phase === 'object' && phase.files.map((f) => f.comment)).toEqual(['PrivacyInfo.xcprivacy in Resources']);
    expect(objects.PBXGroup.WGROUP.children.map((c) => c.comment)).toEqual(['PrivacyInfo.xcprivacy']);
    // The app target is untouched: its manifest comes from ios.privacyManifests.
    expect(objects.PBXNativeTarget.APP.buildPhases).toEqual([]);
  });

  it('throws rather than ship an extension with no manifest when the target is missing', () => {
    expect(() => widgetPlugin.addManifestToWidgetTarget(fakeProject(false))).toThrow(/ExpoWidgetsTarget/);
  });
});

// Links PR-11 (CUL-3195): Share to Culprit's extension. A scratch prebuild is the real proof
// (the PR records it); this keeps the pieces a later edit could silently undo: the plugin is
// registered, the extension carries its own privacy manifest, it activates on one web URL and
// nothing else, the Swift gets the App Group and the open URL with no address in it, and its
// words are the ones lib/sharedLink.ts mirrors.
describe('withShareExtension', () => {
  interface SharePluginModule {
    TARGET_NAME: string;
    OPEN_PATH: string;
    ACTIVATION_RULE: Record<string, number>;
    SHARE_PRIVACY_MANIFEST: Record<string, unknown>;
    SHARE_PRIVACY_MANIFEST_XML: string;
    infoPlistXml: (displayName: string) => string;
    entitlementsXml: (group: string) => string;
    swiftSource: (config: Record<string, unknown>) => string;
    addShareTarget: (project: XcodeProject, opts: Record<string, unknown>) => XcodeProject;
    withShareExtensionEas: (config: Record<string, unknown>) => { extra: { eas: { build: { experimental: { ios: { appExtensions: Record<string, unknown>[] } } } } } };
  }
  interface XcodeProject {
    parseSync: () => XcodeProject;
    pbxTargetByName: (name: string) => { buildPhases: { value: string; comment: string }[]; productType: string } | null;
    hash: { project: { objects: Record<string, Record<string, unknown>> } };
    getFirstTarget: () => { uuid: string; firstTarget: { buildPhases: { value: string; comment: string }[] } };
  }
  const share = jest.requireActual<SharePluginModule>('../plugins/withShareExtension');
  const plist = jest.requireActual<{ default: { parse: (xml: string) => Record<string, unknown> } }>('@expo/plist').default;
  const GROUP = 'group.com.projectnyx.app';
  const config = {
    name: 'Culprit',
    scheme: 'nyx',
    version: '1.3.0',
    ios: { bundleIdentifier: 'com.projectnyx.app', entitlements: { 'com.apple.security.application-groups': [GROUP] } },
  };

  it('is registered in app.json', () => {
    expect(pluginNames).toContain('./plugins/withShareExtension');
  });

  it('gives the extension its own privacy manifest: nothing tracked, collected or reason-gated', () => {
    expect(plist.parse(share.SHARE_PRIVACY_MANIFEST_XML)).toEqual(share.SHARE_PRIVACY_MANIFEST);
    expect(share.SHARE_PRIVACY_MANIFEST).toEqual({
      NSPrivacyTracking: false,
      NSPrivacyTrackingDomains: [],
      NSPrivacyCollectedDataTypes: [],
      NSPrivacyAccessedAPITypes: [],
    });
  });

  it('activates on one web URL and nothing else, so a video from Photos never shows Culprit', () => {
    const info = plist.parse(share.infoPlistXml('Culprit')) as {
      CFBundleDisplayName: string;
      NSExtension: { NSExtensionPointIdentifier: string; NSExtensionAttributes: { NSExtensionActivationRule: unknown } };
    };
    expect(info.CFBundleDisplayName).toBe('Culprit');
    expect(info.NSExtension.NSExtensionPointIdentifier).toBe('com.apple.share-services');
    expect(info.NSExtension.NSExtensionAttributes.NSExtensionActivationRule).toEqual({
      NSExtensionActivationSupportsWebURLWithMaxCount: 1,
    });
  });

  it('is entitled to the app’s App Group and nothing else', () => {
    expect(plist.parse(share.entitlementsXml(GROUP))).toEqual({ 'com.apple.security.application-groups': [GROUP] });
  });

  it('fills in the App Group and an open URL that carries no address, and never logs', () => {
    const swift = share.swiftSource(config);
    expect(swift).not.toMatch(/<APP_GROUP_ID>|<OPEN_URL>/);
    expect(swift).toContain(`let appGroupId = "${GROUP}"`);
    expect(swift).toContain('let openUrl = "nyx:///add-link?src=share"');
    // The one URL it opens adds a random nonce and nothing else.
    expect(swift.match(/URL\(string:/g)).toHaveLength(1);
    expect(swift).toContain('URL(string: "\\(openUrl)&n=\\(UUID().uuidString)")');
    expect(swift).not.toMatch(/\bNSLog\(|\bprint\(|\bos_log\(|Logger\(/);
    // Its folder and files are the ones lib/sharedLink.ts reads.
    const sharedLink = readFileSync(join(ROOT, 'lib/sharedLink.ts'), 'utf8');
    for (const [swiftName, tsName] of [['shareDir', 'SHARE_DIR'], ['bindingFile', 'SHARE_BINDING_FILE'], ['linkFile', 'SHARE_LINK_FILE']]) {
      const value = new RegExp(`let ${swiftName} = "([^"]+)"`).exec(swift)?.[1];
      expect(value).toBeTruthy();
      expect(sharedLink).toContain(`export const ${tsName} = '${value}';`);
    }
  });

  it('never recreates a wiped share folder, and reads the token again after writing (CUL-3253)', () => {
    const swift = share.swiftSource(config);
    // A missing folder means a sign-out wiped it: recreating it let a record outlive the wipe.
    expect(swift).not.toMatch(/createDirectory\(/);
    // After the write, a token that went or changed removes the record and says sign in.
    const afterWrite = swift.slice(swift.indexOf('guard writeRecord(dir, token: token, address: address)'));
    const reread = /guard readBindingToken\(dir\) == token else \{\s*try\? FileManager\.default\.removeItem\(at: dir\.appendingPathComponent\(linkFile\)\)\s*say\(Words\.signInTitle, Words\.signInBody\)/;
    expect(afterWrite).toMatch(reread);
    // …and it runs before Culprit is opened.
    expect(afterWrite.search(reread)).toBeLessThan(afterWrite.indexOf('openContainingApp(url)'));
    // A write that fails into a wiped folder, with the token gone, is the signed-out refusal.
    expect(afterWrite).toMatch(/if readBindingToken\(dir\) == nil \{\s*say\(Words\.signInTitle, Words\.signInBody\)/);
    // An empty token is no token (the wipe blanks it first, CUL-3254).
    expect(swift).toContain('let token = json["token"] as? String, !token.isEmpty');
  });

  it('says what lib/sharedLink.ts says it says', () => {
    const swift = share.swiftSource(config);
    const { SHARE_EXTENSION_WORDS } = jest.requireActual<typeof import('../lib/sharedLink')>('../lib/sharedLink');
    for (const [key, words] of Object.entries(SHARE_EXTENSION_WORDS)) {
      expect(swift).toContain(`static let ${key} = "${words}"`);
    }
  });

  it('adds one app-extension target, with its manifest in Resources and its .appex embedded, once', () => {
    const xcode = jest.requireActual<{ project: (p: string) => XcodeProject }>('xcode');
    const project = xcode.project(
      join(ROOT, 'node_modules/@react-native-async-storage/async-storage/ios/RNCAsyncStorage.xcodeproj/project.pbxproj'),
    ).parseSync();
    const opts = { bundleId: 'com.projectnyx.app.CulpritShare', deploymentTarget: '16.4', marketingVersion: '1.3.0', buildNumber: '1' };
    share.addShareTarget(project, opts);
    share.addShareTarget(project, opts); // a re-run over an existing ios/
    const objects = project.hash.project.objects;
    const targets = Object.values(objects.PBXNativeTarget).filter(
      (t) => typeof t === 'object' && String((t as { name: string }).name).replace(/"/g, '') === share.TARGET_NAME,
    );
    expect(targets).toHaveLength(1);
    const target = targets[0] as unknown as { buildPhases: { value: string; comment: string }[]; productType: string };
    expect(target.productType).toContain('app-extension');
    const resources = target.buildPhases.find((p) => p.comment === 'Resources')!;
    const phase = objects.PBXResourcesBuildPhase[resources.value] as { files: { comment: string }[] };
    expect(phase.files.map((f) => f.comment.replace(/"/g, ''))).toEqual(['PrivacyInfo.xcprivacy in Resources']);
    // Embedded in the app: a copy phase into PlugIns (dstSubfolderSpec 13) holds the .appex.
    const copies = Object.values(objects.PBXCopyFilesBuildPhase).filter((p) => typeof p === 'object') as {
      dstSubfolderSpec: number; files: { comment: string }[];
    }[];
    expect(copies.some((c) => c.dstSubfolderSpec === 13 && c.files.some((f) => f.comment.includes(`${share.TARGET_NAME}.appex`)))).toBe(true);
  });

  it('is signed by EAS with the App Group', () => {
    const out = share.withShareExtensionEas(config);
    expect(out.extra.eas.build.experimental.ios.appExtensions).toEqual([
      {
        targetName: share.TARGET_NAME,
        bundleIdentifier: 'com.projectnyx.app.CulpritShare',
        entitlements: { 'com.apple.security.application-groups': [GROUP] },
      },
    ]);
    // Once, however often the plugin runs.
    expect(share.withShareExtensionEas(out as unknown as Record<string, unknown>).extra.eas.build.experimental.ios.appExtensions).toHaveLength(1);
  });
});
