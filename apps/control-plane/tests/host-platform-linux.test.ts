import { describe, expect, it } from 'vitest';
import { linux } from '../src/host/platform/linux.js';

type Call = [string, string[]];

function fakeRun(failing: Record<string, Error> = {}) {
    const calls: Call[] = [];
    const run = async (command: string, args: string[]) => {
        calls.push([command, args]);
        if (failing[command]) throw failing[command];
    };
    return { calls, run };
}

describe('linux host platform', () => {
    it('keeps state in the XDG data folder', () => {
        expect(linux.stateDir({}, '/home/sam')).toBe('/home/sam/.local/share/mansion-karaoke');
        expect(linux.stateDir({ XDG_DATA_HOME: '/data' }, '/home/sam')).toBe('/data/mansion-karaoke');
    });

    it.each(['', 'relative/data'])('ignores the invalid XDG_DATA_HOME %j', (value) => {
        expect(linux.stateDir({ XDG_DATA_HOME: value }, '/home/sam')).toBe(
            '/home/sam/.local/share/mansion-karaoke',
        );
    });

    it('maps CPUs to Mozilla builds', () => {
        expect(linux.firefoxDownloadOs('x64')).toBe('linux64');
        expect(linux.firefoxDownloadOs('arm64')).toBe('linux64-aarch64');
        expect(linux.firefoxDownloadOs('ia32')).toBeNull();
    });

    it('unpacks with tar, passing awkward paths as single arguments', async () => {
        const { calls, run } = fakeRun();
        await linux.unpackFirefox('/a b/firefox.tar.xz', '/a b/$new', run);
        expect(calls).toEqual([['tar', ['-xJf', '/a b/firefox.tar.xz', '-C', '/a b/$new']]]);
    });

    it('explains a missing xz', async () => {
        const tarError = new Error('tar exited with 2');
        const { run } = fakeRun({ tar: tarError, xz: new Error('ENOENT') });
        const failure = linux.unpackFirefox('/a.tar.xz', '/out', run);
        await expect(failure).rejects.toThrow(/xz-utils/);
        await expect(failure).rejects.toMatchObject({ cause: tarError });
    });

    it('keeps the original error when xz is present', async () => {
        const tarError = new Error('No space left on device');
        const { run } = fakeRun({ tar: tarError });
        await expect(linux.unpackFirefox('/a.tar.xz', '/out', run)).rejects.toBe(tarError);
    });

    it('locates Firefox, the packaged resources and the URL opener', () => {
        expect(linux.firefoxExecutable('/state/firefox-1')).toBe('/state/firefox-1/firefox/firefox');
        expect(linux.resourcesDir('/opt/My Karaoke/mansion-karaoke')).toBe('/opt/My Karaoke');
        expect(linux.openUrlCommand('http://127.0.0.1:1/?a=1&b=2')).toEqual({
            command: 'xdg-open',
            args: ['http://127.0.0.1:1/?a=1&b=2'],
        });
    });
});
