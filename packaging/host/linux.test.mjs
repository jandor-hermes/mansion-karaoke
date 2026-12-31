import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { after, before, test } from 'node:test';
import { assemble } from './linux.mjs';

const root = resolve(import.meta.dirname, '../..');
const name = 'Mansion-Karaoke-9.8.7-Linux-x64';
// The package is built and installed with Unix tools and file permissions, which Windows lacks.
const unixOnly = { skip: process.platform === 'win32' };
let scratch;
let archive;
let unpacked;

before(async () => {
  if (unixOnly.skip) return;
  // A Mac's temp folder is behind a symlink, which install.sh resolves.
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'karaoke-linux-')));
  const outputDir = join(scratch, 'output dir');
  mkdirSync(outputDir);
  archive = await assemble({
    root, outputDir, version: '9.8.7', arch: 'x64',
    run: (command, args) => execFileSync(command, args),
    compile: (outfile) => writeFileSync(outfile, '#!/bin/sh\necho started\n'),
    copyExtension: (resources) => {
      mkdirSync(join(resources, 'firefox-extension'));
      writeFileSync(join(resources, 'firefox-extension/manifest.json'), '{}');
    },
  });
  execFileSync('tar', ['-xzf', archive, '-C', scratch]);
  unpacked = join(scratch, name);
});
after(() => {
  if (scratch) rmSync(scratch, { recursive: true, force: true });
});

function script(folder, file, extraEnv = {}) {
  const env = { PATH: process.env.PATH, HOME: join(scratch, 'home'), ...extraEnv };
  return spawnSync('sh', [join(folder, file)], { env, encoding: 'utf8' });
}

/** Undo desktop-entry escaping the way a launcher does: string escapes, then quoting. */
function program(entry) {
  const value = /^Exec=(.*)$/m.exec(entry)[1].replaceAll('\\\\', '\\');
  assert.match(value, /^".*"$/);
  return value.slice(1, -1).replace(/\\(["`$\\])/g, '$1');
}

test('archive holds one folder with everything the app needs', unixOnly, () => {
  assert.equal(basename(archive), `${name}.tar.gz`);
  const listing = execFileSync('tar', ['-tzf', archive], { encoding: 'utf8' }).trim().split('\n');
  assert.ok(listing.every((path) => path.startsWith(`${name}/`)));
  assert.deepEqual(readdirSync(unpacked).sort(), [
    'FRIEND_SETUP_LINUX.md', 'LICENSE', 'NOTICE.md', 'firefox-extension', 'install.sh',
    'mansion-karaoke', 'mansion-karaoke.png', 'uninstall.sh',
  ]);
  assert.ok(existsSync(join(unpacked, 'firefox-extension/manifest.json')));
  for (const file of ['mansion-karaoke', 'install.sh', 'uninstall.sh']) {
    assert.equal(statSync(join(unpacked, file)).mode & 0o111, 0o111, `${file} is executable`);
  }
});

test('install.sh writes a launchable entry from an awkward folder', unixOnly, () => {
  const folder = join(scratch, 'My "Party" $HOME `x` back\\slash');
  cpSync(unpacked, folder, { recursive: true });
  const result = script(folder, 'install.sh');
  assert.equal(result.status, 0, result.stderr);

  const file = join(scratch, 'home/.local/share/applications/mansion-karaoke.desktop');
  const entry = readFileSync(file, 'utf8');
  assert.equal(program(entry), join(folder, 'mansion-karaoke'));
  assert.equal(execFileSync(program(entry), { encoding: 'utf8' }), 'started\n');
  const icon = /^Icon=(.*)$/m.exec(entry)[1].replaceAll('\\\\', '\\');
  assert.ok(existsSync(icon));

  const validator = spawnSync('desktop-file-validate', [file], { encoding: 'utf8' });
  if (!validator.error) assert.equal(validator.status, 0, validator.stdout + validator.stderr);
});

test('uninstall.sh removes the entry but keeps and names the state folder', unixOnly, () => {
  const data = join(scratch, 'xdg data');
  const state = join(data, 'mansion-karaoke');
  mkdirSync(state, { recursive: true });
  const env = { XDG_DATA_HOME: data };
  assert.equal(script(unpacked, 'install.sh', env).status, 0);
  const entry = join(data, 'applications/mansion-karaoke.desktop');
  assert.ok(existsSync(entry));

  const result = script(unpacked, 'uninstall.sh', env);
  assert.equal(result.status, 0, result.stderr);
  assert.ok(!existsSync(entry));
  assert.ok(existsSync(state));
  assert.ok(result.stdout.includes(state));
  assert.match(script(unpacked, 'uninstall.sh', env).stdout, /was not in your app menu/);
});

test('install.sh refuses sudo and paths launchers cannot handle', unixOnly, () => {
  assert.equal(script(unpacked, 'install.sh', { SUDO_USER: 'sam' }).status, 1);
  for (const name of ['a=b', '100%']) {
    const folder = join(scratch, name);
    cpSync(unpacked, folder, { recursive: true });
    const result = script(folder, 'install.sh');
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Rename it/);
  }
});
