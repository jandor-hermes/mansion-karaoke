// Windows package: one folder in a .zip, runnable in place once extracted.
import { copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib';

const FOLDER = 'Mansion Karaoke';
const EXECUTABLE = 'Mansion Karaoke.exe';
const SUBSYSTEM_GUI = 2;
const SUBSYSTEM_CONSOLE = 3;

/** Bun 1.3 rejects every --windows-* flag unless it is itself running on Windows. */
export function windowsFlags(context, platform = process.platform) {
  if (platform !== 'win32') return [];
  const numbers = context.version.split(/[-+]/)[0].split('.');
  return [
    '--windows-hide-console',
    `--windows-icon=${join(context.root, 'packaging/host/AppIcon.ico')}`,
    '--windows-title=Mansion Karaoke',
    '--windows-publisher=Mansion Karaoke',
    '--windows-description=Mansion Karaoke',
    `--windows-version=${[...numbers, '0', '0', '0'].slice(0, 4).join('.')}`,
  ];
}

/** Mark the program as a windowed app so no console opens; this is what --windows-hide-console does. */
export function hideConsole(file) {
  const program = readFileSync(file);
  const header = program.length > 0x40 ? program.readUInt32LE(0x3c) : 0;
  if (program.toString('latin1', 0, 2) !== 'MZ' || program.toString('latin1', header, header + 4) !== 'PE\0\0') {
    throw new Error(`${file} is not a Windows program`);
  }
  const offset = header + 24 + 68; // Subsystem, in the optional header
  const subsystem = program.readUInt16LE(offset);
  if (subsystem === SUBSYSTEM_GUI) return;
  if (subsystem !== SUBSYSTEM_CONSOLE) throw new Error(`${file} has unexpected subsystem ${subsystem}`);
  program.writeUInt16LE(SUBSYSTEM_GUI, offset);
  writeFileSync(file, program);
}

/** Zip `folder` (kept as the single top-level name) with Node alone, so every build machine gives the same result. */
export function zipFolder(parent, folder, archive) {
  const files = readdirSync(join(parent, folder), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .sort();
  const body = [];
  const directory = [];
  let offset = 0;
  for (const file of files) {
    const name = Buffer.from(file.slice(parent.length + 1).replaceAll('\\', '/'));
    const data = readFileSync(file);
    const packed = deflateRawSync(data);
    const common = Buffer.alloc(26);
    common.writeUInt16LE(20, 0); // version needed
    common.writeUInt16LE(0x0800, 2); // UTF-8 names
    common.writeUInt16LE(8, 4); // deflate
    common.writeUInt16LE(0x21, 8); // fixed date: 1980-01-01
    common.writeUInt32LE(crc32(data), 10);
    common.writeUInt32LE(packed.length, 14);
    common.writeUInt32LE(data.length, 18);
    common.writeUInt16LE(name.length, 22);
    body.push(Buffer.from('PK\x03\x04', 'latin1'), common, name, packed);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE((0o100644 << 16) >>> 0, 6); // ordinary file
    tail.writeUInt32LE(offset, 10);
    directory.push(Buffer.from('PK\x01\x02\x14\x03', 'latin1'), common, tail, name);
    offset += 30 + name.length + packed.length;
  }
  const size = directory.reduce((sum, part) => sum + part.length, 0);
  const end = Buffer.alloc(22);
  end.write('PK\x05\x06', 'latin1');
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(size, 12);
  end.writeUInt32LE(offset, 16);
  writeFileSync(archive, Buffer.concat([...body, ...directory, end]));
}

export async function assemble(context) {
  const folder = join(context.outputDir, FOLDER);
  const archive = join(context.outputDir, `Mansion-Karaoke-${context.version}-Windows-${context.arch}.zip`);
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });

  await context.compile(join(folder, EXECUTABLE), windowsFlags(context));
  hideConsole(join(folder, EXECUTABLE));
  await context.copyExtension(folder);
  for (const file of ['LICENSE', 'NOTICE.md', 'FRIEND_SETUP_WINDOWS.md']) {
    copyFileSync(join(context.root, file), join(folder, file));
  }

  zipFolder(context.outputDir, FOLDER, archive);
  rmSync(folder, { recursive: true, force: true });
  return archive;
}
