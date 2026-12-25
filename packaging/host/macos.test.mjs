import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { after, before, test } from 'node:test';
import { assemble, infoPlist } from './macos.mjs';

const root = resolve(import.meta.dirname, '../..');
const onMac = process.platform === 'darwin';
const calls = [];
let scratch;
let app;
let archive;

const context = (extra = {}) => ({
  root, outputDir: join(scratch, 'output dir'), version: '9.8.7', arch: 'arm64',
  run: (command, args) => {
    calls.push([command, ...args]);
    if (onMac) execFileSync(command, args, { stdio: 'pipe' });
    else if (command === 'ditto') writeFileSync(args.at(-1), 'fake zip');
  },
  // On a Mac, a real Mach-O file makes the signature checks meaningful. It is built here because
  // Apple Silicon may refuse to run a re-signed copy of a system program.
  compile: (outfile) => onMac
    ? execFileSync('cc', ['-x', 'c', '-o', outfile, '-'], { input: 'int main(void) { return 0; }\n' })
    : writeFileSync(outfile, 'stub'),
  copyExtension: (resources) => {
    mkdirSync(join(resources, 'firefox-extension'));
    writeFileSync(join(resources, 'firefox-extension/manifest.json'), '{}');
  },
  ...extra,
});

before(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'karaoke-macos-'));
  mkdirSync(join(scratch, 'output dir'));
  app = join(scratch, 'output dir', 'Mansion Karaoke.app');
  archive = await assemble(context({ hostPlatform: 'darwin' }));
});
after(() => rmSync(scratch, { recursive: true, force: true }));

test('bundle layout matches what the host looks for', () => {
  assert.equal(basename(archive), 'Mansion-Karaoke-9.8.7-macOS-arm64.zip');
  assert.ok(existsSync(archive));
  const contents = join(app, 'Contents');
  assert.deepEqual(readdirSync(contents).filter((name) => name !== '_CodeSignature').sort(), ['Info.plist', 'MacOS', 'Resources']);
  assert.deepEqual(readdirSync(join(contents, 'MacOS')), ['Mansion Karaoke']);
  // Windows has no executable permission to check.
  if (process.platform !== 'win32') assert.equal(statSync(join(contents, 'MacOS/Mansion Karaoke')).mode & 0o777, 0o755);
  assert.deepEqual(readdirSync(join(contents, 'Resources')).sort(), ['AppIcon.icns', 'LICENSE', 'NOTICE.md', 'firefox-extension']);
  assert.ok(existsSync(join(contents, 'Resources/firefox-extension/manifest.json')));
});

test('Info.plist describes a separate app without a Dock icon', () => {
  const plist = readFileSync(join(app, 'Contents/Info.plist'), 'utf8');
  const value = (key) => new RegExp(`<key>${key}</key>\\s*<(?:string>([^<]*)</string|(true)/)>`).exec(plist)?.slice(1).find(Boolean);
  assert.equal(value('CFBundleIdentifier'), 'com.mansionkaraoke.host.app');
  assert.equal(value('CFBundleExecutable'), 'Mansion Karaoke');
  assert.equal(value('CFBundleShortVersionString'), '9.8.7');
  assert.equal(value('CFBundleVersion'), '9.8.7');
  assert.equal(value('LSMinimumSystemVersion'), '13.0');
  assert.equal(value('LSUIElement'), 'true');
  assert.match(value('NSLocalNetworkUsageDescription'), /Wi-Fi/);
  if (onMac) execFileSync('plutil', ['-lint', join(app, 'Contents/Info.plist')], { stdio: 'pipe' });
});

test('bundle versions are numeric', () => {
  assert.match(infoPlist('1.2.3-beta.1'), /<key>CFBundleVersion<\/key>\s*<string>1\.2\.3<\/string>/);
  assert.throws(() => infoPlist('next'), /bundle version/);
});

test('the finished bundle is signed, checked, then zipped', () => {
  assert.deepEqual(calls.map(([command, option]) => [command, option]), [['codesign', '--force'], ['codesign', '--verify'], ['ditto', '-c']]);
  assert.ok(calls.every((call) => call.includes(app)));
});

test('other systems get a clear error before any work', { skip: onMac }, async () => {
  const compile = () => assert.fail('must not compile');
  await assert.rejects(assemble(context({ compile })), /must be built on a Mac/);
});

test('the signature survives the zip', { skip: !onMac }, () => {
  const unzipped = join(scratch, 'unzipped');
  execFileSync('ditto', ['-x', '-k', archive, unzipped]);
  const copy = join(unzipped, 'Mansion Karaoke.app');
  execFileSync('codesign', ['--verify', '--deep', '--strict', copy], { stdio: 'pipe' });
  execFileSync(join(copy, 'Contents/MacOS/Mansion Karaoke'));
});
