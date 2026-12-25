import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

const root = resolve(import.meta.dirname, '../..');
// Windows checkouts may use CRLF.
const read = (file) => readFileSync(join(root, file), 'utf8').replaceAll('\r\n', '\n');
const workflow = read('.github/workflows/host-app.yml');
const [build, release] = workflow.split('\n  release:\n');

test('the build installs both dependency graphs with the pinned Bun', () => {
  assert.match(build, /run: \|\n\s+bun install --no-save\n\s+bun install --cwd players\/firefox-extension --no-save/);
  assert.doesNotMatch(build, /--frozen-lockfile/);
  assert.equal(`bun@${/bun-version: (\S+)/.exec(build)[1]}`, JSON.parse(read('package.json')).packageManager);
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
