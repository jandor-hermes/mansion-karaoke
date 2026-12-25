import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { access, mkdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { HostPlatform, RunCommand } from './platform/types.js';

export type InstallOptions = {
    platform: HostPlatform; arch: string; stateDir: string; run: RunCommand;
    fetcher?: typeof fetch;
    onProgress?: (progress: { phase: 'downloading' | 'unpacking'; received: number; total: number }) => void;
};

export const firefoxDir = (stateDir: string) => join(stateDir, 'firefox');

export async function installedFirefox(platform: HostPlatform, stateDir: string): Promise<string | null> {
    const executable = platform.firefoxExecutable(firefoxDir(stateDir));
    return access(executable).then(() => executable, () => null);
}

/** `/pub/firefox/releases/<version>/<path>` from the URL Mozilla redirected us to. */
export function parseReleaseUrl(value: string): { version: string; file: string } {
    const url = new URL(value);
    const match = decodeURIComponent(url.pathname).match(/^\/pub\/firefox\/releases\/([0-9.]+)\/(.+)$/);
    const trusted = url.protocol === 'https:' && /(^|\.)mozilla\.(net|org)$/.test(url.hostname);
    if (!match || !trusted) throw new Error('Mozilla returned an unexpected download address');
    return { version: match[1], file: match[2] };
}

export function findChecksum(sums: string, file: string): string {
    for (const line of sums.split('\n')) {
        const match = line.match(/^([0-9a-f]{64}) [ *](.+)$/);
        if (match?.[2].trim() === file) return match[1];
    }
    throw new Error('Mozilla published no checksum for this Firefox download');
}

/** Windows antivirus can briefly hold freshly written files. */
async function renameWithRetry(from: string, to: string): Promise<void> {
    for (let attempt = 1; ; attempt += 1) {
        try { return await rename(from, to); }
        catch (error) {
            if (attempt === 10 || !['EPERM', 'EBUSY', 'EACCES'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
            await new Promise((resolve) => setTimeout(resolve, 500));
        }
    }
}

/** Download Mozilla's current Firefox, check it against Mozilla's checksums, and
 * unpack it into the state folder. The final rename means a half-finished install is never used. */
export async function installFirefox(options: InstallOptions): Promise<string> {
    const { platform, stateDir, run } = options;
    const fetcher = options.fetcher ?? fetch;
    const os = platform.firefoxDownloadOs(options.arch);
    if (!os) throw new Error(`Mozilla does not provide Firefox for this computer (${options.arch}).`);

    const staging = join(stateDir, 'firefox.partial');
    await rm(staging, { recursive: true, force: true });
    const unpacked = join(staging, 'unpacked');
    await mkdir(unpacked, { recursive: true });
    try {
        const response = await fetcher(`https://download.mozilla.org/?product=firefox-latest-ssl&os=${os}&lang=en-US`);
        if (!response.ok || !response.body) throw new Error(`Firefox download failed (${response.status})`);
        const { version, file } = parseReleaseUrl(response.url);
        const sumsResponse = await fetcher(`https://archive.mozilla.org/pub/firefox/releases/${version}/SHA256SUMS`);
        if (!sumsResponse.ok) throw new Error(`Could not fetch Mozilla's checksums (${sumsResponse.status})`);
        const expected = findChecksum(await sumsResponse.text(), file);

        const total = Number(response.headers.get('content-length') ?? 0);
        let received = 0;
        const hash = createHash('sha256');
        const archive = join(staging, platform.archiveName);
        const meter = new Transform({
            transform(chunk: Buffer, _encoding, done) {
                received += chunk.length;
                hash.update(chunk);
                options.onProgress?.({ phase: 'downloading', received, total });
                done(null, chunk);
            },
        });
        await pipeline(Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]), meter, createWriteStream(archive));
        if (hash.digest('hex') !== expected) throw new Error('The Firefox download was damaged. Open Mansion Karaoke again to retry.');

        options.onProgress?.({ phase: 'unpacking', received, total });
        await platform.unpackFirefox(archive, unpacked, run);
        await access(platform.firefoxExecutable(unpacked));
        await rm(firefoxDir(stateDir), { recursive: true, force: true });
        await renameWithRetry(unpacked, firefoxDir(stateDir));
        return platform.firefoxExecutable(firefoxDir(stateDir));
    } finally {
        await rm(staging, { recursive: true, force: true });
    }
}
