import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { after, before, test } from 'node:test';
import { assemble, hideConsole, windowsFlags } from './windows.mjs';

const root = resolve(import.meta.dirname, '../..');
const SUBSYSTEM = 0x80 + 24 + 68;
let scratch;
let archive;
let unpacked;
let compileArgs;

function fakeProgram(subsystem) {
  const program = Buffer.alloc(1024);
  program.write('MZ');
  program.writeUInt32LE(0x80, 0x3c);
  program.write('PE\0\0', 0x80, 'latin1');
  program.writeUInt16LE(subsystem, SUBSYSTEM);
  return program;
}

before(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'karaoke-windows-'));
  const outputDir = join(scratch, 'output dir');
  mkdirSync(outputDir);
  archive = await assemble({
    root, outputDir, version: '9.8.7', arch: 'x64',
    compile: (outfile, args) => { compileArgs = args; writeFileSync(outfile, fakeProgram(3)); },
    copyExtension: (resources) => {
      mkdirSync(join(resources, 'firefox-extension/icons'), { recursive: true });
      writeFileSync(join(resources, 'firefox-extension/manifest.json'), '{}');
      writeFileSync(join(resources, 'firefox-extension/icons/é.txt'), 'icon');
    },
  });
  // Read the zip with an independent tool: Windows' tar.exe understands zips, GNU tar does not.
  if (process.platform === 'win32') {
    execFileSync(join(process.env.SystemRoot, 'System32/tar.exe'), ['-xf', archive, '-C', scratch]);
  } else {
    execFileSync('unzip', ['-q', archive, '-d', scratch]);
  }
  unpacked = join(scratch, 'Mansion Karaoke');
});
after(() => rmSync(scratch, { recursive: true, force: true }));

test('archive holds one folder with everything the app needs', () => {
  assert.equal(basename(archive), 'Mansion-Karaoke-9.8.7-Windows-x64.zip');
  assert.deepEqual(readdirSync(join(scratch, 'output dir')), [basename(archive)]);
  assert.deepEqual(readdirSync(scratch).sort(), ['Mansion Karaoke', 'output dir']);
  assert.deepEqual(readdirSync(unpacked).sort(), [
    'FRIEND_SETUP_WINDOWS.md', 'LICENSE', 'Mansion Karaoke.exe', 'NOTICE.md', 'firefox-extension',
  ]);
  assert.equal(readFileSync(join(unpacked, 'firefox-extension/manifest.json'), 'utf8'), '{}');
  assert.equal(readFileSync(join(unpacked, 'firefox-extension/icons/é.txt'), 'utf8'), 'icon');
  assert.deepEqual(readFileSync(join(unpacked, 'LICENSE')), readFileSync(join(root, 'LICENSE')));
});

test('the program opens no console window', () => {
  assert.deepEqual(readFileSync(join(unpacked, 'Mansion Karaoke.exe')), fakeProgram(2));
  const file = join(scratch, 'output dir', 'other.bin');
  writeFileSync(file, 'not a program');
  assert.throws(() => hideConsole(file), /not a Windows program/);
  rmSync(file);
});

test('Windows-only compiler flags are used only on Windows', () => {
  const context = { root, version: '1.2.3-beta.1' };
  assert.deepEqual(windowsFlags(context, 'linux'), []);
  const flags = windowsFlags(context, 'win32');
  assert.ok(flags.includes('--windows-hide-console'));
  assert.ok(flags.includes('--windows-version=1.2.3.0'));
  assert.equal(compileArgs.length > 0, process.platform === 'win32');
});

test('the icon file holds PNG images of the sizes it lists', () => {
  const icon = readFileSync(join(root, 'packaging/host/AppIcon.ico'));
  assert.deepEqual([icon.readUInt16LE(0), icon.readUInt16LE(2), icon.readUInt16LE(4)], [0, 1, 5]);
  const sizes = [];
  for (let index = 0; index < 5; index += 1) {
    const entry = 6 + 16 * index;
    const image = icon.subarray(icon.readUInt32LE(entry + 12)).subarray(0, icon.readUInt32LE(entry + 8));
    assert.equal(image.toString('latin1', 1, 4), 'PNG');
    assert.equal(image.readUInt32BE(16), icon[entry] || 256);
    sizes.push(image.readUInt32BE(16));
  }
  assert.deepEqual(sizes, [16, 32, 64, 128, 256]);
});
