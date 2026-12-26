const { withAndroidManifest } = require('expo/config-plugins');

/**
 * Expo Config Plugin: Kwiqdo Ride Alerts (Phase 3)
 *
 * Declares required Android permissions for Rapido-style locked-screen alerts:
 * - POST_NOTIFICATIONS (Android 13+)
 * - USE_FULL_SCREEN_INTENT (Android 14+ best-effort, falls back to heads-up)
 * - FOREGROUND_SERVICE & WAKE_LOCK & VIBRATE
 *
 * Single push router rule:
 * Data-only FCM v1 ride alerts are intended to be rendered by the native
 * WheelHouseMessagingService; expo-notifications handles permission checks,
 * channel metadata, badges, and local helpers only.
 */
const REQUIRED_PERMISSIONS = [
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.USE_FULL_SCREEN_INTENT',
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.WAKE_LOCK',
  'android.permission.VIBRATE',
];

function withRideAlerts(config) {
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

module.exports = withRideAlerts;
