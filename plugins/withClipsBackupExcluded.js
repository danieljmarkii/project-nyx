// Keep the phone clips folder out of Android Auto Backup (CUL-3231 instance 6, ruled (A)
// 2026-12-18; spec docs/nyx-links-requirements.md D-V1, C3).
//
// A phone clip is copied into the app's files directory, `files/clips/`, and is never uploaded
// (D-V1): "only on this phone" must stay true, so Google's backup must not take a copy either.
// C3 covers the iPhone backup (modules/clip-backup); this is Android's half.
//
// WHAT IT CHANGES, AND WHAT IT KEEPS. expo-secure-store already points the manifest at its own
// two rules files (include the shared preferences, exclude its SecureStore file). With an
// <include> present Android backs up ONLY what is included, so today `clips/` is already out.
// This plugin pins that: it points the manifest at Culprit's own copies of those rules, the
// same rules UNCHANGED (the rest of the app's backup stays exactly as it is) plus an explicit
// exclusion of `clips/` in every section, so a later include of the files domain cannot bring
// the folder back. `guards/clipsBackup.test.ts` pins both halves against secure-store's files.
//
// ORDERING (the rule withoutPushEntitlement.js documents): mods run in REVERSE registration
// order, so this sits BEFORE "expo-secure-store" in app.json's plugins and runs after its
// manifest mod, replacing its two paths rather than meeting them (secure-store warns and backs
// off when it finds other rules already set).

const fs = require('fs');
const path = require('path');
const { AndroidConfig, withAndroidManifest, withDangerousMod } = require('expo/config-plugins');

const BACKUP_RULES = 'culprit_backup_rules';
const EXTRACTION_RULES = 'culprit_data_extraction_rules';
const CLIPS_EXCLUDE = '<exclude domain="file" path="clips/"/>';

// expo-secure-store's rules, unchanged, with the clips exclusion beside them.
const SECURE_STORE_RULES = [
  '<include domain="sharedpref" path="."/>',
  '<exclude domain="sharedpref" path="SecureStore"/>',
];

function section(indent) {
  return [...SECURE_STORE_RULES, CLIPS_EXCLUDE].map((r) => `${indent}${r}`).join('\n');
}

const BACKUP_RULES_XML = `<?xml version="1.0" encoding="utf-8"?>
<!-- Auto Backup for Android 11 and lower: expo-secure-store's rules, plus no phone clips (CUL-3231). -->
<full-backup-content>
${section('  ')}
</full-backup-content>
`;

const EXTRACTION_RULES_XML = `<?xml version="1.0" encoding="utf-8"?>
<!-- Auto Backup for Android 12 and higher: expo-secure-store's rules, plus no phone clips (CUL-3231). -->
<data-extraction-rules>
  <cloud-backup>
${section('    ')}
  </cloud-backup>
  <device-transfer>
${section('    ')}
  </device-transfer>
</data-extraction-rules>
`;

function withClipsBackupExcluded(config) {
  config = withAndroidManifest(config, (mod) => {
    const app = AndroidConfig.Manifest.getMainApplicationOrThrow(mod.modResults);
    app.$['android:fullBackupContent'] = `@xml/${BACKUP_RULES}`;
    app.$['android:dataExtractionRules'] = `@xml/${EXTRACTION_RULES}`;
    return mod;
  });
  return withDangerousMod(config, [
    'android',
    async (mod) => {
      const dir = path.join(mod.modRequest.platformProjectRoot, 'app', 'src', 'main', 'res', 'xml');
      await fs.promises.mkdir(dir, { recursive: true });
      await fs.promises.writeFile(path.join(dir, `${BACKUP_RULES}.xml`), BACKUP_RULES_XML);
      await fs.promises.writeFile(path.join(dir, `${EXTRACTION_RULES}.xml`), EXTRACTION_RULES_XML);
      return mod;
    },
  ]);
}

module.exports = withClipsBackupExcluded;
module.exports.BACKUP_RULES = BACKUP_RULES;
module.exports.EXTRACTION_RULES = EXTRACTION_RULES;
module.exports.BACKUP_RULES_XML = BACKUP_RULES_XML;
module.exports.EXTRACTION_RULES_XML = EXTRACTION_RULES_XML;
