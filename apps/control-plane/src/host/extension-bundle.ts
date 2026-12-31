import { cp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/** Copy the packaged extension and give the copy its controller address and token,
 * so nobody has to type them. */
export async function prepareExtension(source: string, destination: string, controller: { port: number; token: string }): Promise<void> {
    await rm(destination, { recursive: true, force: true });
    await cp(source, destination, { recursive: true });
    const baseUrl = `http://127.0.0.1:${controller.port}`;
    const manifestPath = join(destination, 'manifest.json');
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as { permissions: string[]; background: { scripts: string[] } };
    manifest.permissions = manifest.permissions.map((permission) => permission.startsWith('http://127.0.0.1:') ? `${baseUrl}/*` : permission);
    manifest.background.scripts = ['host-config.js', ...manifest.background.scripts];
    await writeFile(manifestPath, JSON.stringify(manifest, null, 2));
    await writeFile(join(destination, 'host-config.js'), `globalThis.mansionHostConfig = ${JSON.stringify({ baseUrl, token: controller.token })};\n`, { mode: 0o600 });
}
