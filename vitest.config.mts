import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const repoRoot = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
    test: {
        projects: [
            'players/firefox-extension/vitest.config.mts',
            'apps/control-plane/vitest.config.ts',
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
