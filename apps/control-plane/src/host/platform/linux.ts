import { posix as path } from 'node:path';
import type { HostPlatform } from './types.js';

const DOWNLOAD_OS: Record<string, string> = { x64: 'linux64', arm64: 'linux64-aarch64' };

export const linux: HostPlatform = {
    stateDir(env, home) {
        // The XDG spec says relative values must be ignored.
        const dataHome = env.XDG_DATA_HOME;
        const base = dataHome && path.isAbsolute(dataHome) ? dataHome : path.join(home, '.local', 'share');
        return path.join(base, 'mansion-karaoke');
    },
    firefoxDownloadOs(arch) {
        return DOWNLOAD_OS[arch] ?? null;
    },
    archiveName: 'firefox.tar.xz',
    async unpackFirefox(archive, destination, run) {
        try {
            await run('tar', ['-xJf', archive, '-C', destination]);
        } catch (error) {
            // tar needs a separate xz program and reports its absence obscurely.
            try {
                await run('xz', ['--version']);
            } catch {
                throw new Error(
                    'Unpacking Firefox needs the "xz" tool, which is missing. Install the xz-utils package (called xz on Fedora, Arch and openSUSE), then open Mansion Karaoke again.',
                    { cause: error },
                );
            }
            throw error;
        }
    },
    firefoxExecutable(destination) {
        return path.join(destination, 'firefox', 'firefox');
    },
    openUrlCommand(url) {
        return { command: 'xdg-open', args: [url] };
    },
    resourcesDir(executablePath) {
        return path.dirname(executablePath);
    },
};
