import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const extensionDir = fileURLToPath(new URL('..', import.meta.url));
const rootDir = path.resolve(extensionDir, '..', '..');
const require = createRequire(import.meta.url);
let build;
try {
  ({ build } = require('esbuild'));
} catch {
  ({ build } = require(path.join(rootDir, 'node_modules/.bun/esbuild@0.28.1/node_modules/esbuild')));
}
const distDir = path.join(extensionDir, 'dist');

await fs.rm(distDir, { recursive: true, force: true });
await fs.mkdir(distDir, { recursive: true });

const entries = ['background', 'content', 'options', 'page-bridge', 'display', 'popup', 'pitch/pitch-debug'];
for (const entry of entries) {
  await build({
    absWorkingDir: extensionDir,
    entryPoints: [path.join(extensionDir, 'src', `${entry}.ts`)],
    outfile: path.join(distDir, `${entry.replace('pitch/', '')}.js`),
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'firefox109',
    sourcemap: false,
    minify: false,
    logLevel: 'warning',
  });
}

await fs.copyFile(path.join(extensionDir, 'manifest.json'), path.join(distDir, 'manifest.json'));
await fs.copyFile(path.join(extensionDir, 'options.html'), path.join(distDir, 'options.html'));
await fs.copyFile(path.join(extensionDir, 'display.html'), path.join(distDir, 'display.html'));
await fs.copyFile(path.join(extensionDir, 'popup.html'), path.join(distDir, 'popup.html'));
await fs.copyFile(path.join(extensionDir, 'debug.html'), path.join(distDir, 'debug.html'));

// Copy vendored Signalsmith processor (MIT 1.3.2) — repo bytes only
const vendorDir = path.join(extensionDir, 'vendor');
const processorSrc = path.join(vendorDir, 'signalsmith-stretch-1.3.2.mjs');
const processorDest = path.join(distDir, 'signalsmith-processor.js');
await fs.copyFile(processorSrc, processorDest);

// Verify expected SHA256 hash
const processorBytes = await fs.readFile(processorDest);
const { createHash } = await import('node:crypto');
const hash = createHash('sha256').update(processorBytes).digest('hex');
const EXPECTED_HASH = '97530b11d5bc01015af4cde40d6aa55ff10c40aa1294ca4c8c5762027d517a46';
if (hash !== EXPECTED_HASH) {
  throw new Error(`signalsmith-processor hash mismatch: got ${hash}, expected ${EXPECTED_HASH}`);
}

// Write MIT license alongside
const licenseText = [
  'MIT License',
  '',
  'Copyright (c) 2022 Geraint Luff / Signalsmith Audio Ltd.',
  '',
  'Permission is hereby granted, free of charge, to any person obtaining a copy',
  'of this software and associated documentation files (the "Software"), to deal',
  'in the Software without restriction, including without limitation the rights',
  'to use, copy, modify, merge, publish, distribute, sublicense, and/or sell',
  'copies of the Software, and to permit persons to whom the Software is',
  'furnished to do so, subject to the following conditions:',
  '',
  'The above copyright notice and this permission notice shall be included in all',
  'copies or substantial portions of the Software.',
  '',
  'THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR',
  'IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,',
  'FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE',
  'AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER',
  'LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,',
  'OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE',
  'SOFTWARE.',
].join('\n');
await fs.writeFile(path.join(distDir, 'signalsmith-processor.LICENSE.txt'), licenseText, 'utf8');

const notice = [
  '=== signalsmith-processor.js ===',
  'Package: signalsmith-stretch 1.3.2 (npm)',
  'License: MIT',
  `SHA256: ${hash}`,
  'Copyright (c) 2022 Geraint Luff / Signalsmith Audio Ltd.',
  '',
  'This file is a verbatim copy of the upstream npm release artifact (package/SignalsmithStretch.mjs).',
  'No modifications have been made.',
].join('\n');
await fs.writeFile(path.join(distDir, 'signalsmith-processor.NOTICE.txt'), notice, 'utf8');
console.log(`built Firefox extension into ${path.relative(process.cwd(), distDir)}`);
console.log(`signalsmith-processor SHA256 ${hash} (expected ${EXPECTED_HASH})`);