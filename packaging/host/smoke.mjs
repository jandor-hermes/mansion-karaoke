// Unpacks a built archive and starts it for real, headless: node packaging/host/smoke.mjs --target <name>
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const root = resolve(import.meta.dirname, '../..');
const { values } = parseArgs({ options: { target: { type: 'string' }, output: { type: 'string', default: 'dist/host' }, firefox: { type: 'string' } } });
const built = join(resolve(root, values.output), values.target);
const archive = readdirSync(built).find((name) => /^Mansion-Karaoke-.*\.(zip|tar\.gz)$/.test(name));
if (!archive) throw new Error(`No archive in ${built}`);

const work = mkdtempSync(join(tmpdir(), 'mansion smoke '));
const state = join(work, 'state');
try {
  if (process.platform === 'darwin') execFileSync('ditto', ['-x', '-k', join(built, archive), work]);
  // The Windows path keeps Git Bash's GNU tar, which cannot read ZIP files, out of the way.
  else execFileSync(process.platform === 'win32' ? join(process.env.SystemRoot, 'System32/tar.exe') : 'tar', ['-xf', join(built, archive), '-C', work]);

  const names = process.platform === 'win32' ? ['Mansion Karaoke.exe'] : ['mansion-karaoke', 'Mansion Karaoke'];
  const executable = readdirSync(work, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && names.includes(entry.name))
    .map((entry) => join(entry.parentPath, entry.name))[0];
  if (!executable) throw new Error('The archive contains no host executable');

  const started = Date.now();
  const child = spawn(executable, [], {
    stdio: 'inherit',
    env: { ...process.env, MANSION_SMOKE: '1', MANSION_HEADLESS: '1', MANSION_STATE_DIR: state, ...(values.firefox ? { MANSION_FIREFOX: values.firefox } : {}) },
  });
  const timer = setTimeout(() => child.kill(), 5 * 60_000);
  const code = await new Promise((done, fail) => { child.once('exit', done); child.once('error', fail); });
  clearTimeout(timer);
  const log = join(state, 'host.log');
  if (code !== 0) throw new Error(`Host app exited with ${code}\n${existsSync(log) ? readFileSync(log, 'utf8') : 'no log'}`);
  if (!readFileSync(log, 'utf8').includes('party running at')) throw new Error('Host app exited before the player connected');
  console.log(`Player connected after ${((Date.now() - started) / 1000).toFixed(1)}s`);
} finally {
  // Windows locks Firefox's folder until all its processes are gone, and rmSync's own retries
  // skip a locked folder. Still locked after 10 seconds means the app left Firefox running.
  for (let attempt = 1; ; attempt += 1) {
    try { rmSync(work, { recursive: true, force: true }); break; }
    catch (error) {
      if (attempt === 20) throw error;
      await new Promise((done) => setTimeout(done, 500));
    }
  }
}
