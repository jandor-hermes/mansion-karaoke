import { mkdtemp, realpath, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { posix as path } from 'node:path';
import type { HostPlatform, RunCommand } from './types.js';

const APP = 'Firefox.app';
const HDIUTIL = '/usr/bin/hdiutil';
/** Signed by Mozilla's Apple developer team, not merely signed by someone. */
const MOZILLA_SIGNATURE = '=anchor apple generic and certificate leaf[subject.OU] = "43AQ936H96"';

async function detach(mount: string, run: RunCommand): Promise<void> {
    try {
        await run(HDIUTIL, ['detach', mount]);
    } catch {
        // Spotlight or antivirus may still be reading the volume.
        await run(HDIUTIL, ['detach', mount, '-force']);
    }
}

export const macos: HostPlatform = {
    // Not "Mansion Karaoke": the retired Swift app left its files there.
    stateDir: (_env, home) => path.join(home, 'Library/Application Support/Mansion Karaoke Host'),

    // One universal build covers both CPUs.
    firefoxDownloadOs: (arch) => arch === 'arm64' || arch === 'x64' ? 'osx' : null,

    archiveName: 'firefox.dmg',

    async unpackFirefox(archive, destination, run) {
        const app = path.join(destination, APP);
        // hdiutil lists mounts by real path, and the macOS temp folder is behind a symlink.
        const mount = await mkdtemp(path.join(await realpath(tmpdir()), 'mansion-karaoke-'));
        try {
            await run(HDIUTIL, ['attach', '-nobrowse', '-readonly', '-noautoopen', '-mountpoint', mount, archive]);
            try {
                await run('/usr/bin/ditto', [path.join(mount, APP), app]);
            } finally {
                // A leftover read-only mount is harmless: it must not stop the party or hide a copy error.
                await detach(mount, run).catch(() => {});
            }
        } finally {
            // Not recursive: the image may still be mounted here.
            await rmdir(mount).catch(() => {});
        }
        // Never add files (such as distribution/policies.json) inside Firefox.app: that breaks this signature.
        await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', '-R', MOZILLA_SIGNATURE, app]);
    },

    firefoxExecutable: (destination) => path.join(destination, APP, 'Contents/MacOS/firefox'),

    openUrlCommand: (url) => ({ command: '/usr/bin/open', args: [url] }),

    // <app>/Contents/MacOS/<executable> -> <app>/Contents/Resources
    resourcesDir: (executablePath) => path.join(path.dirname(path.dirname(executablePath)), 'Resources'),
};
