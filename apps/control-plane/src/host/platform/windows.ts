import { win32 } from 'node:path';
import type { HostPlatform } from './types.js';

const DOWNLOAD_OS: Record<string, string> = { x64: 'win64', arm64: 'win64-aarch64' };

/** Arguments that make Mozilla's installer only unpack itself into `destination`.
 *
 * Its self-extractor takes everything after `/ExtractDir=` as the folder, without removing quotes,
 * and runs the real installer if the command line starts with anything else. Node would quote one
 * argument containing spaces, so pass the pieces separately: Node joins them with single spaces. */
export function extractArguments(destination: string): string[] {
    const folder = win32.normalize(destination);
    if (!win32.isAbsolute(folder) || /["\t\r\n]|^ | {2}| $/.test(folder)) {
        throw new Error(`Firefox cannot be unpacked into this folder: ${folder}. Folder names must not contain two spaces in a row.`);
    }
    return `/ExtractDir=${folder}`.split(' ');
}

export const windows: HostPlatform = {
    stateDir(env, home) {
        const localAppData = env.LOCALAPPDATA;
        const base = localAppData && win32.isAbsolute(localAppData) ? localAppData : win32.join(home, 'AppData', 'Local');
        return win32.join(base, 'Mansion Karaoke');
    },
    firefoxDownloadOs(arch) {
        return DOWNLOAD_OS[arch] ?? null;
    },
    archiveName: 'firefox-setup.exe',
    async unpackFirefox(archive, destination, run) {
        await run(archive, extractArguments(destination));
    },
    firefoxExecutable(destination) {
        return win32.join(destination, 'core', 'firefox.exe');
    },
    openUrlCommand(url) {
        // A full path, because Windows would otherwise look in the current folder first.
        const system = win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32');
        return { command: win32.join(system, 'rundll32.exe'), args: ['url.dll,FileProtocolHandler', url] };
    },
    resourcesDir(executablePath) {
        return win32.dirname(executablePath);
    },
};
