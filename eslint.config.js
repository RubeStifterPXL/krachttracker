import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';

export default tseslint.config(
  { ignores: ['**/dist/**', '**/.wrangler/**', '**/node_modules/**', '**/*.d.ts'] },
  js.configs.recommended,
  ...tseslint.configs.strict,
  {
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      // Geen gevoelige data in logs: console alleen bewust via warn/error.
      'no-console': ['error', { allow: ['warn', 'error'] }],
    },
  },
  {
    files: ['core/**/*.ts'],
    // /core is puur: geen I/O, geen globale tijd, geen randomness.
    rules: {
      'no-restricted-globals': ['error', 'fetch', 'localStorage', 'indexedDB', 'crypto'],
      'no-restricted-properties': [
        'error',
        { object: 'Date', property: 'now', message: 'Geef tijd mee als parameter in /core.' },
        { object: 'Math', property: 'random', message: '/core moet deterministisch zijn.' },
      ],
    },
  },
  {
    // Tests mogen losse JSON-antwoorden als any behandelen.
    files: ['**/test/**/*.ts'],
    rules: { '@typescript-eslint/no-explicit-any': 'off' },
  },
  {
    // Plain JS die in de service worker geplakt wordt (zie web/sw-plugin.ts).
    files: ['web/src/sw/**/*.js'],
    languageOptions: { globals: { ...globals.browser, ...globals.serviceworker } },
  },
  {
    files: ['web/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    plugins: { 'react-hooks': reactHooks },
    rules: reactHooks.configs.recommended.rules,
  },
  {
    files: ['*.config.{js,ts}', '**/scripts/**/*.{js,ts,mjs}', 'postman/**/*.mjs'],
    languageOptions: { globals: globals.node },
  },
);
