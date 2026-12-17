// Share to Culprit: the iOS share extension (Links PR-11, CUL-3195; spec
// docs/nyx-links-requirements.md §3.3, criterion 16).
//
// MANAGED WORKFLOW, NO EJECTION. Nothing under ios/ is committed: this plugin writes the
// extension's files and its Xcode target at prebuild, the way expo-widgets builds the widget.
// The native dependency call is on CUL-3195 (Team call, Dir. of Engineering): our own plugin
// and ~150 lines of Swift, not expo-share-intent, because the address must be bound to the
// sharing account and wiped at sign-out (lib/sharedLink.ts), and v1 takes one web address,
// never a file.
//
// WHAT IT BUILDS
//   1. A dangerous mod writes ios/CulpritShare/: ShareViewController.swift (from
//      plugins/shareExtension/, with the App Group and the open URL filled in), Info.plist,
//      CulpritShare.entitlements (the App Group, nothing else) and its OWN
//      PrivacyInfo.xcprivacy. Apple reads each bundle's manifest on its own; the extension
//      calls no required-reason API (it writes one file and reads one, by path, no
//      timestamps, no UserDefaults), so its manifest declares none.
//   2. An xcodeproj mod adds the `CulpritShare` app-extension target (Sources, Resources with
//      the manifest, Frameworks), embeds its .appex in the app, and gives it the app's version.
//   3. `extra.eas.build.experimental.ios.appExtensions` gets the target, so EAS signs it with
//      the App Group (the same shape expo-widgets registers for its target).
//
// ACTIVATION. One web URL, and nothing else: a video or photo from Photos never shows Culprit
// in the share sheet (v1, the extension's memory limit), a page of text never does.
//
// The target name and bundle id are fixed here. A re-run over an existing ios/ adds nothing
// twice (every step checks before it adds).

const fs = require('fs');
const path = require('path');
const { withDangerousMod, withXcodeProject } = require('expo/config-plugins');

const TARGET_NAME = 'CulpritShare';
const SWIFT_FILE = 'ShareViewController.swift';
const PLIST_FILE = 'Info.plist';
const ENTITLEMENTS_FILE = `${TARGET_NAME}.entitlements`;
const MANIFEST_FILE = 'PrivacyInfo.xcprivacy';
// The route the extension opens. No address in it, ever (lib/sharedLink.ts).
const OPEN_PATH = 'add-link?src=share';
const DEFAULT_DEPLOYMENT_TARGET = '16.4';

// The extension's privacy manifest: nothing tracked, nothing collected, no required-reason API.
// Written as fixed XML so the plugin needs no plist package (as withWidgetPrivacyManifest).
const SHARE_PRIVACY_MANIFEST = {
  NSPrivacyTracking: false,
  NSPrivacyTrackingDomains: [],
  NSPrivacyCollectedDataTypes: [],
  NSPrivacyAccessedAPITypes: [],
};

const SHARE_PRIVACY_MANIFEST_XML = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>NSPrivacyTracking</key>
	<false/>
	<key>NSPrivacyTrackingDomains</key>
	<array/>
	<key>NSPrivacyCollectedDataTypes</key>
	<array/>
	<key>NSPrivacyAccessedAPITypes</key>
	<array/>
</dict>
</plist>
`;

// One web URL, nothing else (the activation rule Apple documents as a dictionary).
const ACTIVATION_RULE = { NSExtensionActivationSupportsWebURLWithMaxCount: 1 };

function xmlEscape(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function infoPlistXml(displayName) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>CFBundleDevelopmentRegion</key>
	<string>$(DEVELOPMENT_LANGUAGE)</string>
	<key>CFBundleDisplayName</key>
	<string>${xmlEscape(displayName)}</string>
	<key>CFBundleExecutable</key>
	<string>$(EXECUTABLE_NAME)</string>
	<key>CFBundleIdentifier</key>
	<string>$(PRODUCT_BUNDLE_IDENTIFIER)</string>
	<key>CFBundleInfoDictionaryVersion</key>
	<string>6.0</string>
	<key>CFBundleName</key>
	<string>$(PRODUCT_NAME)</string>
	<key>CFBundlePackageType</key>
	<string>$(PRODUCT_BUNDLE_PACKAGE_TYPE)</string>
	<key>CFBundleShortVersionString</key>
	<string>$(MARKETING_VERSION)</string>
	<key>CFBundleVersion</key>
	<string>$(CURRENT_PROJECT_VERSION)</string>
	<key>NSExtension</key>
	<dict>
		<key>NSExtensionAttributes</key>
		<dict>
			<key>NSExtensionActivationRule</key>
			<dict>
				<key>NSExtensionActivationSupportsWebURLWithMaxCount</key>
				<integer>${ACTIVATION_RULE.NSExtensionActivationSupportsWebURLWithMaxCount}</integer>
			</dict>
		</dict>
		<key>NSExtensionPointIdentifier</key>
		<string>com.apple.share-services</string>
		<key>NSExtensionPrincipalClass</key>
		<string>ShareViewController</string>
	</dict>
</dict>
</plist>
`;
}

function entitlementsXml(groupId) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>com.apple.security.application-groups</key>
	<array>
		<string>${xmlEscape(groupId)}</string>
	</array>
</dict>
</plist>
`;
}

/** The app's App Group: the one app.json grants the app (lib/appGroup.ts mirrors it). */
function appGroupOf(config) {
  const groups = config.ios?.entitlements?.['com.apple.security.application-groups'];
  const group = Array.isArray(groups) ? groups[0] : null;
  if (!group) {
    throw new Error('withShareExtension: the app has no App Group in ios.entitlements; the share hand-off needs one.');
  }
  return group;
}

function schemeOf(config) {
  const scheme = Array.isArray(config.scheme) ? config.scheme[0] : config.scheme;
  if (!scheme) throw new Error('withShareExtension: app.json has no `scheme` to open Culprit by.');
  return scheme;
}

function swiftSource(config) {
  const template = fs.readFileSync(path.join(__dirname, 'shareExtension', SWIFT_FILE), 'utf8');
  return template
    .split('<APP_GROUP_ID>').join(appGroupOf(config))
    .split('<OPEN_URL>').join(`${schemeOf(config)}:///${OPEN_PATH}`);
}

function withShareExtensionFiles(config) {
  return withDangerousMod(config, [
    'ios',
    async (cfg) => {
      const dir = path.join(cfg.modRequest.platformProjectRoot, TARGET_NAME);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, SWIFT_FILE), swiftSource(cfg));
      fs.writeFileSync(path.join(dir, PLIST_FILE), infoPlistXml(cfg.name || 'Culprit'));
      fs.writeFileSync(path.join(dir, ENTITLEMENTS_FILE), entitlementsXml(appGroupOf(cfg)));
      fs.writeFileSync(path.join(dir, MANIFEST_FILE), SHARE_PRIVACY_MANIFEST_XML);
      return cfg;
    },
  ]);
}

function shareBundleId(config) {
  if (!config.ios?.bundleIdentifier) throw new Error('withShareExtension: ios.bundleIdentifier is required.');
  return `${config.ios.bundleIdentifier}.${TARGET_NAME}`;
}

/** Adds the target to an `xcode` project. Exported for the test; idempotent. */
function hasShareTarget(project) {
  // node-xcode's addTarget stores the name quoted (`"CulpritShare"`), and pbxTargetByName
  // compares it as written, so a re-run over an existing ios/ must look for both spellings or
  // it adds a second target.
  return Boolean(project.pbxTargetByName(TARGET_NAME) || project.pbxTargetByName(`"${TARGET_NAME}"`));
}

function addShareTarget(project, opts) {
  if (hasShareTarget(project)) return project;

  const objects = project.hash.project.objects;
  // node-xcode's addTarget assumes these sections exist; a one-target project has neither.
  objects.PBXTargetDependency = objects.PBXTargetDependency || {};
  objects.PBXContainerItemProxy = objects.PBXContainerItemProxy || {};

  // The group holding the extension's files, under the project's main group.
  const group = project.addPbxGroup(
    [SWIFT_FILE, PLIST_FILE, ENTITLEMENTS_FILE, MANIFEST_FILE],
    TARGET_NAME,
    TARGET_NAME,
  );
  const mainGroupKey = project.getFirstProject().firstProject.mainGroup;
  project.addToPbxGroup(group.uuid, mainGroupKey);

  // addTarget('app_extension') also embeds the .appex in the first (app) target: it adds a
  // "Copy Files" phase into PlugIns and the dependency. The scratch prebuild reads both back.
  const target = project.addTarget(TARGET_NAME, 'app_extension', TARGET_NAME, opts.bundleId);
  project.addBuildPhase([SWIFT_FILE], 'PBXSourcesBuildPhase', 'Sources', target.uuid);
  project.addBuildPhase([MANIFEST_FILE], 'PBXResourcesBuildPhase', 'Resources', target.uuid);
  project.addBuildPhase([], 'PBXFrameworksBuildPhase', 'Frameworks', target.uuid);

  const configs = project.pbxXCBuildConfigurationSection();
  const listKey = target.pbxNativeTarget.buildConfigurationList;
  const list = project.pbxXCConfigurationList()[listKey];
  for (const ref of list.buildConfigurations) {
    const settings = configs[ref.value].buildSettings;
    Object.assign(settings, {
      PRODUCT_NAME: `"${TARGET_NAME}"`,
      PRODUCT_BUNDLE_IDENTIFIER: `"${opts.bundleId}"`,
      INFOPLIST_FILE: `"${TARGET_NAME}/${PLIST_FILE}"`,
      CODE_SIGN_ENTITLEMENTS: `"${TARGET_NAME}/${ENTITLEMENTS_FILE}"`,
      CODE_SIGN_STYLE: 'Automatic',
      SWIFT_VERSION: '5.0',
      TARGETED_DEVICE_FAMILY: '"1"',
      IPHONEOS_DEPLOYMENT_TARGET: opts.deploymentTarget,
      MARKETING_VERSION: `"${opts.marketingVersion}"`,
      CURRENT_PROJECT_VERSION: `"${opts.buildNumber}"`,
      CLANG_ENABLE_MODULES: 'YES',
      ...(opts.appleTeamId ? { DEVELOPMENT_TEAM: opts.appleTeamId } : {}),
    });
  }
  return project;
}

/**
 * The app target's own deployment target, so the extension installs wherever the app does.
 * The app target is the project's first; a project without the setting falls back to the
 * floor the rest of the native code uses (ClipBackup.podspec, expo-widgets).
 */
function appDeploymentTarget(project) {
  try {
    const first = project.getFirstTarget().firstTarget;
    const list = project.pbxXCConfigurationList()[first.buildConfigurationList];
    const configs = project.pbxXCBuildConfigurationSection();
    for (const ref of list.buildConfigurations) {
      const value = configs[ref.value]?.buildSettings?.IPHONEOS_DEPLOYMENT_TARGET;
      if (value) return String(value).replace(/"/g, '');
    }
  } catch {
    // fall through to the floor
  }
  return null;
}

function withShareExtensionTarget(config) {
  return withXcodeProject(config, (cfg) => {
    cfg.modResults = addShareTarget(cfg.modResults, {
      bundleId: shareBundleId(cfg),
      deploymentTarget: cfg.ios?.deploymentTarget ?? appDeploymentTarget(cfg.modResults) ?? DEFAULT_DEPLOYMENT_TARGET,
      marketingVersion: cfg.ios?.version ?? cfg.version ?? '1.0',
      buildNumber: cfg.ios?.buildNumber ?? '1',
      appleTeamId: cfg.ios?.appleTeamId,
    });
    return cfg;
  });
}

/** EAS signs app extensions it is told about (the shape expo-widgets uses). */
function withShareExtensionEas(config) {
  const extensions = config.extra?.eas?.build?.experimental?.ios?.appExtensions ?? [];
  if (extensions.some((e) => e.targetName === TARGET_NAME)) return config;
  const entry = {
    targetName: TARGET_NAME,
    bundleIdentifier: shareBundleId(config),
    entitlements: { 'com.apple.security.application-groups': [appGroupOf(config)] },
  };
  return {
    ...config,
    extra: {
      ...config.extra,
      eas: {
        ...config.extra?.eas,
        build: {
          ...config.extra?.eas?.build,
          experimental: {
            ...config.extra?.eas?.build?.experimental,
            ios: {
              ...config.extra?.eas?.build?.experimental?.ios,
              appExtensions: [...extensions, entry],
            },
          },
        },
      },
    },
  };
}

module.exports = function withShareExtension(config) {
  return withShareExtensionTarget(withShareExtensionFiles(withShareExtensionEas(config)));
};

module.exports.TARGET_NAME = TARGET_NAME;
module.exports.OPEN_PATH = OPEN_PATH;
module.exports.ACTIVATION_RULE = ACTIVATION_RULE;
module.exports.SHARE_PRIVACY_MANIFEST = SHARE_PRIVACY_MANIFEST;
module.exports.SHARE_PRIVACY_MANIFEST_XML = SHARE_PRIVACY_MANIFEST_XML;
module.exports.infoPlistXml = infoPlistXml;
module.exports.entitlementsXml = entitlementsXml;
module.exports.swiftSource = swiftSource;
module.exports.addShareTarget = addShareTarget;
module.exports.appDeploymentTarget = appDeploymentTarget;
module.exports.withShareExtensionEas = withShareExtensionEas;
