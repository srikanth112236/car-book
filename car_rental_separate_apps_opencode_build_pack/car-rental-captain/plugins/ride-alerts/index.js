const { withAndroidManifest, withDangerousMod } = require('expo/config-plugins');
const fs = require('fs');
const path = require('path');

/**
 * Expo Config Plugin: Kwiqdo Captain Ride/Offer Alerts (Phase 3)
 */
const REQUIRED_PERMISSIONS = [
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.USE_FULL_SCREEN_INTENT',
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.WAKE_LOCK',
  'android.permission.VIBRATE',
];

function withSoundFiles(config) {
  return withDangerousMod(config, [
    'android',
    (cfg) => {
      const srcDir = path.join(cfg.modRequest.projectRoot, 'assets', 'sounds');
      const dstDir = path.join(
        cfg.modRequest.platformProjectRoot,
        'app',
        'src',
        'main',
        'res',
        'raw',
      );
      if (fs.existsSync(srcDir)) {
        fs.mkdirSync(dstDir, { recursive: true });
        for (const file of fs.readdirSync(srcDir)) {
          if (file.endsWith('.wav') || file.endsWith('.mp3') || file.endsWith('.ogg')) {
            fs.copyFileSync(path.join(srcDir, file), path.join(dstDir, file));
          }
        }
      }
      return cfg;
    },
  ]);
}

function withCaptainRideAlerts(config) {
  config = withSoundFiles(config);
  return withAndroidManifest(config, (cfg) => {
    const manifest = cfg.modResults.manifest;
    manifest['uses-permission'] = manifest['uses-permission'] || [];
    for (const name of REQUIRED_PERMISSIONS) {
      const exists = manifest['uses-permission'].some(
        (entry) => entry.$ && entry.$['android:name'] === name,
      );
      if (!exists) {
        manifest['uses-permission'].push({ $: { 'android:name': name } });
      }
    }
    return cfg;
  });
}

module.exports = withCaptainRideAlerts;
