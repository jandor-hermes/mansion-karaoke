import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const repoRoot = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
    test: {
        projects: [
            'players/firefox-extension/vitest.config.mts',
            {
                test: {
                    name: '@karaoke/control-plane',
                    root: path.join(repoRoot, 'apps/control-plane'),
                    include: ['tests/**/*.test.ts'],
                    environment: 'node',
                },
            },
            {
                test: {
                    name: '@karaoke/playback-protocol',
                    root: path.join(repoRoot, 'packages/playback-protocol'),
                    include: ['tests/**/*.test.ts'],
                    environment: 'node',
                },
            },
        ],
    },
});
