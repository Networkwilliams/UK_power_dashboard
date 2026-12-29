import js from '@eslint/js';
import globals from 'globals';
import security from 'eslint-plugin-security';

export default [
  { ignores: ['node_modules/', 'cache/', 'coverage/', 'data/'] },
  { linterOptions: { reportUnusedDisableDirectives: 'error' } },
  js.configs.recommended,
  security.configs.recommended,
  {
    rules: {
      // Flags every obj[key], which is most of this code and never a real finding here.
      'security/detect-object-injection': 'off',
      // File paths come from this app's own settings. server.mjs, where they come from visitors, is checked below.
      'security/detect-non-literal-fs-filename': 'off',
      eqeqeq: ['error', 'always', { null: 'ignore' }],
      'no-eval': 'error', 'no-implied-eval': 'error', 'no-new-func': 'error', 'no-script-url': 'error',
      'no-var': 'error', 'prefer-const': ['error', { destructuring: 'all' }],
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrors: 'none', ignoreRestSiblings: true }],
    },
  },
  { files: ['public/**/*.js'], languageOptions: { globals: globals.browser } },
  { files: ['src/**/*.mjs', 'scripts/**/*.mjs', 'test/**/*.mjs', '*.mjs'], languageOptions: { globals: globals.node } },
  { files: ['src/server.mjs'], rules: { 'security/detect-non-literal-fs-filename': 'error' } },
];
