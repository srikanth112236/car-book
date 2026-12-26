const { withProjectBuildGradle } = require('expo/config-plugins');

const NOTIFEE_MAVEN = `maven { url "$rootDir/../node_modules/@notifee/react-native/android/libs" }`;

function withNotifeeMaven(config) {
  return withProjectBuildGradle(config, (cfg) => {
    if (cfg.modResults.language !== 'groovy') return cfg;
    const src = cfg.modResults.contents;
    if (src.includes('@notifee/react-native/android/libs')) return cfg;
    cfg.modResults.contents = src.replace(
      /allprojects\s*\{\s*repositories\s*\{/,
      `allprojects {\n  repositories {\n    ${NOTIFEE_MAVEN}`,
    );
    return cfg;
  });
}

module.exports = withNotifeeMaven;
