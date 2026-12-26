import { createHash } from 'node:crypto';
import { access, mkdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const ID = 'uBlock0@raymondhill.net';
const DETAILS = 'https://addons.mozilla.org/api/v5/addons/addon/ublock-origin/';

/** Put Mozilla's signed uBlock Origin into the private profile, once. Firefox then
 * keeps it updated, and a host who removes it does not get it back.
 * Returns false when it is already done. Call before Firefox starts. */
export async function installAdBlocker(profileDir: string, fetcher: typeof fetch = fetch): Promise<boolean> {
    const marker = join(profileDir, 'ublock-origin-installed');
    if (await access(marker).then(() => true, () => false)) return false;
    const signal = AbortSignal.timeout(20_000);

    const details = await fetcher(DETAILS, { signal });
    if (!details.ok) throw new Error(`Mozilla's add-on site answered ${details.status}`);
    const addon = await details.json() as { guid?: string; current_version?: { file?: { url?: string; hash?: string } } };
    const { url, hash } = addon.current_version?.file ?? {};
    if (addon.guid !== ID || !url?.startsWith('https://addons.mozilla.org/') || !hash?.startsWith('sha256:')) throw new Error('Unexpected add-on details from Mozilla');

    const download = await fetcher(url, { signal });
    if (!download.ok) throw new Error(`uBlock Origin download failed (${download.status})`);
    const contents = Buffer.from(await download.arrayBuffer());
    if (`sha256:${createHash('sha256').update(contents).digest('hex')}` !== hash) throw new Error('The uBlock Origin download was damaged');

    const file = join(profileDir, 'extensions', `${ID}.xpi`);
    await mkdir(join(profileDir, 'extensions'), { recursive: true });
    await writeFile(`${file}.partial`, contents);
    await rename(`${file}.partial`, file);
    await writeFile(marker, '');
    return true;
}
