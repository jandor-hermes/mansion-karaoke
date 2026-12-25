import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
    {
        ignores: ['**/node_modules/**', '**/dist/**', '**/coverage/**'],
    },
    {
        files: ['packages/**/*.ts'],
        extends: [js.configs.recommended, ...tseslint.configs.recommended],
        languageOptions: {
            ecmaVersion: 'latest',
            sourceType: 'module',
        },
        rules: {
            'no-restricted-imports': [
                'error',
                {
                    patterns: [
                        {
                            group: ['../../apps/**', '../../../apps/**'],
                            message:
                                'Packages must not import from apps/. Move shared code to packages/*.',
                        },
                    ],
                },
            ],
        },
    },
    {
        // The phone page: classic browser scripts, inlined into the served HTML.
        files: ['apps/control-plane/src/guest/*.js'],
        extends: [js.configs.recommended],
        languageOptions: {
            ecmaVersion: 'latest',
            sourceType: 'script',
            globals: Object.fromEntries(
                [
                    'AbortController',
                    'Worker',
                    'URLSearchParams',
                    'clearTimeout',
                    'document',
                    'fetch',
                    'history',
                    'localStorage',
                    'location',
                    'navigator',
                    'self',
                    'setInterval',
                    'setTimeout',
                    'window',
                    // Prepended by guest-ui.ts.
                    'isSameSong',
                ].map((name) => [name, 'readonly']),
            ),
        },
        rules: {
            // Storage can throw in private browsing, and ignoring that is intentional.
            'no-empty': ['error', { allowEmptyCatch: true }],
        },
    },
);
