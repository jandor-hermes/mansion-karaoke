import { describe, expect, it } from 'vitest';
import { extractArguments, windows } from '../src/host/platform/windows.js';

const HOME = 'C:\\Users\\Mary Ann';

/** How libuv (Node and Bun) builds a command line from arguments without quotes or backslash-quote pairs. */
const commandLine = (args: string[]) => args.map((arg) => (arg === '' || /[ \t]/.test(arg) ? `"${arg}"` : arg)).join(' ');

/** What Mozilla's self-extractor (SfxSetup.cpp) does with it: null means it would run the installer. */
function extractedTo(switches: string): string | null {
    const text = switches.trim();
    return /^\/extractdir=/i.test(text) ? text.slice(12) : null;
}

describe('windows host platform', () => {
    it('keeps its state in the local app data folder', () => {
        expect(windows.stateDir({ LOCALAPPDATA: 'D:\\Local Data' }, HOME)).toBe('D:\\Local Data\\Mansion Karaoke');
        for (const LOCALAPPDATA of [undefined, '', 'relative']) {
            expect(windows.stateDir({ LOCALAPPDATA }, HOME)).toBe('C:\\Users\\Mary Ann\\AppData\\Local\\Mansion Karaoke');
        }
    });

    it('maps CPUs to Mozilla builds', () => {
        expect(windows.firefoxDownloadOs('x64')).toBe('win64');
        expect(windows.firefoxDownloadOs('arm64')).toBe('win64-aarch64');
        expect(windows.firefoxDownloadOs('ia32')).toBeNull();
    });

    it('only extracts the installer, even into folders with spaces', async () => {
        const destination = `${windows.stateDir({}, HOME)}\\firefox.partial\\unpacked`;
        const archive = `${HOME}\\${windows.archiveName}`;
        const calls: [string, string[]][] = [];
        await windows.unpackFirefox(archive, destination, async (command, args) => { calls.push([command, args]); });
        expect(calls).toHaveLength(1);
        expect(calls[0][0]).toBe(archive);
        expect(extractedTo(commandLine(calls[0][1]))).toBe(destination);
    });

    it('shows why a single argument would run the installer instead', () => {
        expect(extractedTo(commandLine(['/ExtractDir=C:\\Mansion Karaoke']))).toBeNull();
    });

    it('refuses folders it cannot pass on, without running anything', async () => {
        for (const folder of ['C:\\Mary  Ann\\x', 'C:\\x ', 'relative\\x', 'C:\\a"b']) {
            expect(() => extractArguments(folder)).toThrow(/cannot be unpacked/);
            let ran = false;
            await expect(windows.unpackFirefox('C:\\setup.exe', folder, async () => { ran = true; })).rejects.toThrow();
            expect(ran).toBe(false);
        }
    });

    it('passes extraction failures on', async () => {
        await expect(windows.unpackFirefox('C:\\setup.exe', 'C:\\x', async () => { throw new Error('exit 1'); })).rejects.toThrow('exit 1');
    });

    it('finds Firefox and the packaged extension', () => {
        expect(windows.firefoxExecutable('C:\\state\\firefox')).toBe('C:\\state\\firefox\\core\\firefox.exe');
        expect(windows.resourcesDir('C:\\Apps\\Mansion Karaoke\\Mansion Karaoke.exe')).toBe('C:\\Apps\\Mansion Karaoke');
    });

    it('opens addresses without a command shell', () => {
        const url = 'http://127.0.0.1:5000/a?b=1&c=%20d';
        const { command, args } = windows.openUrlCommand(url);
        expect(command).toMatch(/^[A-Z]:\\.*\\System32\\rundll32\.exe$/i);
        expect(args).toEqual(['url.dll,FileProtocolHandler', url]);
    });
});
