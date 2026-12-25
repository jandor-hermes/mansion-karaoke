import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { bumpVersion, nextVersion, versionFiles } from './bump-version.mjs';

const root = resolve(import.meta.dirname, '../..');
// Windows checkouts may use CRLF.
const read = (file) => readFileSync(join(root, file), 'utf8').replaceAll('\r\n', '\n');
const workflow = read('.github/workflows/host-app.yml');
const [build, release] = workflow.split('\n  release:\n');

test('the build installs exactly the locked dependencies with the pinned Bun', () => {
  assert.match(build, /run: \|\n\s+bun install --frozen-lockfile\n\s+bun install --cwd players\/firefox-extension --frozen-lockfile/);
  assert.doesNotMatch(build, /--no-save/);
  assert.equal(`bun@${/bun-version: (\S+)/.exec(build)[1]}`, JSON.parse(read('package.json')).packageManager);
});

test('workflows run only actions pinned to a commit', () => {
  for (const file of ['ci', 'host-app', 'release']) {
    const actions = [...read(`.github/workflows/${file}.yml`).matchAll(/uses: (.+)/g)];
    assert.notEqual(actions.length, 0);
    for (const [, action] of actions) assert.match(action, /^[\w-]+\/[\w-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/);
  }
});

test('each Mac build must have the exact architecture', () => {
  assert.match(build, /macos-arm64, runner: \S+, macho: arm64 /);
  assert.match(build, /macos-x64, runner: \S+, macho: x86_64 /);
  assert.match(build, /\[\[ "\$\(lipo -archs "[^"]+"\)" == "\$\{\{ matrix\.macho \}\}" \]\]/);
});

test('only version tags release, with write access only there, and are never cancelled', () => {
  assert.match(workflow, /tags:\n\s+- 'v\*'/);
  assert.match(workflow, /cancel-in-progress: \$\{\{ !startsWith\(github\.ref, 'refs\/tags\/'\) \}\}/);
  assert.match(release, /if: startsWith\(github\.ref, 'refs\/tags\/v'\)\n\s+needs: build\n/);
  assert.doesNotMatch(build, /contents: write/);
  assert.match(release, /contents: write/);
});

test('release checks the tag version and can safely rerun', () => {
  assert.match(release, /EXPECTED="\$\{GITHUB_REF_NAME#v\}"/);
  assert.match(release, /gh release view "\$GITHUB_REF_NAME"/);
  assert.match(release, /gh release upload "\$GITHUB_REF_NAME"[\s\S]*--clobber/);
});

test('README accurately describes the Mac signature', () => {
  assert.match(read('README.md'), /ad-hoc signed, not Developer ID signed, and not notarized/);
});

test('the app and the Firefox extension have the same version', () => {
  const [app, extension] = versionFiles.map((file) => JSON.parse(read(file)).version);
  assert.equal(extension, app);
});

test('the next version resets the lower parts', () => {
  assert.equal(nextVersion('0.1.9', 'patch'), '0.1.10');
  assert.equal(nextVersion('0.1.9', 'minor'), '0.2.0');
  assert.equal(nextVersion('0.1.9', 'major'), '1.0.0');
  assert.throws(() => nextVersion('0.1.9', 'other'));
  assert.throws(() => nextVersion('0.1.9-beta.1', 'patch'));
});

test('a bump changes only the version, and refuses files that disagree', (t) => {
  const scratch = mkdtempSync(join(tmpdir(), 'karaoke-bump-'));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  for (const file of versionFiles) {
    mkdirSync(dirname(join(scratch, file)), { recursive: true });
    writeFileSync(join(scratch, file), read(file));
  }
  const { version } = JSON.parse(read('package.json'));

  const next = bumpVersion(scratch, 'patch');
  assert.equal(next, nextVersion(version, 'patch'));
  for (const file of versionFiles) {
    const expected = read(file).replace(`"${version}"`, `"${next}"`);
    assert.equal(readFileSync(join(scratch, file), 'utf8'), expected);
  }

  writeFileSync(join(scratch, versionFiles[1]), '{ "version": "9.9.9" }');
  assert.throws(() => bumpVersion(scratch, 'patch'), /has version 9\.9\.9/);
});

test('the release workflow starts the build itself, on the new tag', () => {
  const bump = read('.github/workflows/release.yml');
  assert.match(bump, /actions: write/);
  assert.match(bump, /gh workflow run host-app\.yml --ref "v\$VERSION"/);
  assert.match(build, /^ {2}workflow_dispatch:/m);
});
