// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ['dist/*'],
  },
  {
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "Literal[value=/\\/rider\\/rides/]",
          message:
            'Customer app must NEVER call /rider/rides/* (driver-only namespace). Use /portal/rides/* instead.',
        },
        {
          selector: "TemplateElement[value.raw=/\\/rider\\/rides/]",
          message:
            'Customer app must NEVER call /rider/rides/* (driver-only namespace). Use /portal/rides/* instead.',
        },
      ],
    },
  },
]);
