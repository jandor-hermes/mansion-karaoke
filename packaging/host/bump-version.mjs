// Raises the version in every file that carries it, and prints the new version.
// Usage: node packaging/host/bump-version.mjs patch|minor|major
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const versionFiles = ['package.json', 'players/firefox-extension/manifest.json'];

export function nextVersion(version, part) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (!match) throw new Error(`Cannot bump version: ${version}`);
  const [major, minor, patch] = match.slice(1).map(Number);
  if (part === 'major') return `${major + 1}.0.0`;
  if (part === 'minor') return `${major}.${minor + 1}.0`;
  if (part === 'patch') return `${major}.${minor}.${patch + 1}`;
  throw new Error(`Expected patch, minor or major, not: ${part}`);
}

export function bumpVersion(root, part) {
  const files = versionFiles.map((file) => {
    const path = join(root, file);
    const text = readFileSync(path, 'utf8');
    return { file, path, text, version: JSON.parse(text).version };
  });
  const [{ version }] = files;
  const mismatch = files.find((entry) => entry.version !== version);
  if (mismatch) throw new Error(`${mismatch.file} has version ${mismatch.version}, expected ${version}`);

  const next = nextVersion(version, part);
  // Replace only the version, so the rest of each file keeps its formatting.
  for (const { path, text } of files) {
    writeFileSync(path, text.replace(/("version"\s*:\s*)"[^"]+"/, (_, key) => `${key}"${next}"`));
  }
  return next;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(bumpVersion(resolve(import.meta.dirname, '../..'), process.argv[2]));
}
