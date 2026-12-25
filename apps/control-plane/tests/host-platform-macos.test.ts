import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { macos } from '../src/host/platform/macos.js';

type Call = [string, string[]];

/** Records commands; `fail` names the steps (tool, or `hdiutil <verb>`) that reject. */
function fakeRun(fail: (step: string, args: string[]) => boolean = () => false) {
    const calls: Call[] = [];
    const run = async (command: string, args: string[]) => {
        calls.push([command, args]);
        const tool = command.split('/').pop()!;
        const step = tool === 'hdiutil' ? `hdiutil ${args[0]}` : tool;
        if (step === 'hdiutil attach') expect(existsSync(mountOf(calls))).toBe(true);
        if (fail(step, args)) throw new Error(`${step} failed`);
    };
    return { calls, run };
}

function mountOf(calls: Call[]): string {
    const args = calls[0][1];
    return args[args.indexOf('-mountpoint') + 1];
}

const unpack = (run: Parameters<typeof macos.unpackFirefox>[2]) =>
    macos.unpackFirefox('/state/firefox.partial/firefox.dmg', '/state/firefox.partial/unpacked', run);

describe('macOS host platform', () => {
    it('keeps its state away from the older app', () => {
        expect(macos.stateDir({}, '/Users/sam')).toBe('/Users/sam/Library/Application Support/Mansion Karaoke Host');
    });

    it('uses the universal Firefox on both CPUs', () => {
        expect(macos.firefoxDownloadOs('arm64')).toBe('osx');
        expect(macos.firefoxDownloadOs('x64')).toBe('osx');
        expect(macos.firefoxDownloadOs('ia32')).toBeNull();
        expect(macos.archiveName).toMatch(/\.dmg$/);
    });

    it('finds Firefox, the resources and the browser command', () => {
        expect(macos.firefoxExecutable('/state/firefox')).toBe('/state/firefox/Firefox.app/Contents/MacOS/firefox');
        expect(macos.resourcesDir('/Applications/Mansion Karaoke.app/Contents/MacOS/Mansion Karaoke'))
            .toBe('/Applications/Mansion Karaoke.app/Contents/Resources');
        expect(macos.openUrlCommand('http://127.0.0.1:5/a?b=1&c')).toEqual({ command: '/usr/bin/open', args: ['http://127.0.0.1:5/a?b=1&c'] });
    });

    it('mounts privately, copies, unmounts, then checks the signature', async () => {
        const { calls, run } = fakeRun();
        await unpack(run);
        const mount = mountOf(calls);
        const app = '/state/firefox.partial/unpacked/Firefox.app';
        expect(calls).toEqual([
            ['/usr/bin/hdiutil', ['attach', '-nobrowse', '-readonly', '-noautoopen', '-mountpoint', mount, '/state/firefox.partial/firefox.dmg']],
            ['/usr/bin/ditto', [`${mount}/Firefox.app`, app]],
            ['/usr/bin/hdiutil', ['detach', mount]],
            ['/usr/bin/codesign', ['--verify', '--deep', '--strict', '-R', expect.stringContaining('43AQ936H96'), app]],
        ]);
        expect(mount).not.toMatch(/^\/(Volumes|Applications)\//);
        expect(existsSync(mount)).toBe(false);
    });

    it('unmounts and cleans up when the copy fails', async () => {
        const { calls, run } = fakeRun((step) => step === 'ditto');
        await expect(unpack(run)).rejects.toThrow('ditto failed');
        expect(calls.at(-1)).toEqual(['/usr/bin/hdiutil', ['detach', mountOf(calls)]]);
        expect(existsSync(mountOf(calls))).toBe(false);
    });

    it('forces the unmount when the volume is busy', async () => {
        const { calls, run } = fakeRun((step, args) => step === 'hdiutil detach' && !args.includes('-force'));
        await unpack(run);
        expect(calls[3]).toEqual(['/usr/bin/hdiutil', ['detach', mountOf(calls), '-force']]);
    });

    it('reports the copy error even if unmounting fails too', async () => {
        const { calls, run } = fakeRun((step) => step === 'ditto' || step === 'hdiutil detach');
        await expect(unpack(run)).rejects.toThrow('ditto failed');
        expect(calls.filter(([, args]) => args[0] === 'detach')).toHaveLength(2);
    });

    it('does not unmount an image that never mounted', async () => {
        const { calls, run } = fakeRun((step) => step === 'hdiutil attach');
        await expect(unpack(run)).rejects.toThrow('hdiutil attach failed');
        expect(calls).toHaveLength(1);
        expect(existsSync(mountOf(calls))).toBe(false);
    });

    it('rejects a copy without a valid Mozilla signature', async () => {
        const { run } = fakeRun((step) => step === 'codesign');
        await expect(unpack(run)).rejects.toThrow('codesign failed');
    });
});
