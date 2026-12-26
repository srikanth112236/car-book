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
          selector: "Literal[value=/\\/portal\\/rides/]",
          message:
            'Pilot app must NEVER call /portal/rides/* (customer-only namespace). Use /rider/rides/* instead.',
        },
        {
          selector: "TemplateElement[value.raw=/\\/portal\\/rides/]",
          message:
            'Pilot app must NEVER call /portal/rides/* (customer-only namespace). Use /rider/rides/* instead.',
        },
      ],
    },
  },
]);
