// Builds the self-contained host app: node packaging/host/build.mjs --target <name> [--output dir]
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

// Baseline builds also run on older PCs without AVX2.
const TARGETS = {
  'linux-x64': { bun: 'bun-linux-x64-baseline', os: 'linux', arch: 'x64' },
  'linux-arm64': { bun: 'bun-linux-arm64', os: 'linux', arch: 'arm64' },
  'windows-x64': { bun: 'bun-windows-x64-baseline', os: 'windows', arch: 'x64' },
  'macos-arm64': { bun: 'bun-darwin-arm64', os: 'macos', arch: 'arm64' },
  'macos-x64': { bun: 'bun-darwin-x64', os: 'macos', arch: 'x64' },
};
const root = resolve(import.meta.dirname, '../..');
const { values } = parseArgs({ options: { target: { type: 'string' }, output: { type: 'string', default: 'dist/host' } } });
const target = TARGETS[values.target];
if (!target) throw new Error(`--target must be one of: ${Object.keys(TARGETS).join(', ')}`);

const run = (command, args, cwd = root) => execFileSync(command, args, { cwd, stdio: 'inherit' });
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
const outputDir = join(resolve(root, values.output), values.target);
rmSync(outputDir, { recursive: true, force: true });
mkdirSync(outputDir, { recursive: true });

run('node', ['players/firefox-extension/scripts/build.mjs']);
run('node', ['players/firefox-extension/scripts/verify-build.mjs']);

const context = {
  root, version, outputDir, arch: target.arch, run,
  /** Compile the host executable to `outfile`; `extraArgs` go to `bun build`. */
  compile: (outfile, extraArgs = []) => run('bun', ['build', '--compile', `--target=${target.bun}`, 'apps/control-plane/src/host/main.ts', '--outfile', outfile, ...extraArgs]),
  /** Copy the built extension to `<resources>/firefox-extension`. */
  copyExtension: (resources) => cpSync(join(root, 'players/firefox-extension/dist'), join(resources, 'firefox-extension'), { recursive: true }),
};
// Each platform module exports `assemble(context)` and returns the finished archive's absolute path.
const { assemble } = await import(`./${target.os}.mjs`);
const archive = await assemble(context);
const digest = createHash('sha256').update(readFileSync(archive)).digest('hex');
writeFileSync(`${archive}.sha256`, `${digest}  ${basename(archive)}\n`);
console.log(`Created ${archive}\nSHA-256 ${digest}`);
