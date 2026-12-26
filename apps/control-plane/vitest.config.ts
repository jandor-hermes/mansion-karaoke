import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vitest/config';

const PREFIX = '\0text:';

/** Bun's text imports for the files in src/guest/, which Vite does not have. */
const bunTextImports: Plugin = {
    name: 'bun-text-imports',
    enforce: 'pre',
    resolveId(source, importer) {
        // The suffix keeps Vite from treating the module as CSS or HTML.
        if (importer && source.startsWith('./guest/'))
            return `${PREFIX}${resolve(dirname(importer), source)}.txt`;
    },
    load(id) {
        if (!id.startsWith(PREFIX)) return;
        const file = id.slice(PREFIX.length, -'.txt'.length);
        this.addWatchFile(file);
        return `export default ${JSON.stringify(readFileSync(file, 'utf8'))};`;
    },
};

export default defineConfig({
    plugins: [bunTextImports],
    test: { name: '@karaoke/control-plane', include: ['tests/**/*.test.ts'], environment: 'node' },
});
