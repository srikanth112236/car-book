const { withAndroidManifest } = require('expo/config-plugins');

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

function withCaptainRideAlerts(config) {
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
