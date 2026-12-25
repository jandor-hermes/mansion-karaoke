import { createHash } from 'node:crypto';
import { access, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installAdBlocker } from '../src/host/ad-blocker.js';
import { DebuggerClient } from '../src/host/debugger-client.js';
import { prepareExtension } from '../src/host/extension-bundle.js';
import { findChecksum, firefoxDir, installFirefox, installedFirefox, parseReleaseUrl } from '../src/host/firefox-install.js';
import type { HostPlatform } from '../src/host/platform/types.js';
import { StatusPage } from '../src/host/status-page.js';
import { loadOrCreateToken } from '../src/host/token.js';
import { createControlPlane } from '../src/index.js';

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'mansion-host-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

describe('party token', () => {
    it('is kept between launches and replaced when malformed', async () => {
        const token = await loadOrCreateToken(dir);
        expect(token).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
        expect(await loadOrCreateToken(dir)).toBe(token);
        await writeFile(join(dir, 'party-token'), 'nope');
        expect(await loadOrCreateToken(dir)).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    });
});

describe('extension copy', () => {
    it('gets the controller address and token without changing the original', async () => {
        const source = join(dir, 'source');
        await mkdir(source);
        await copyFile(join(import.meta.dirname, '../../../players/firefox-extension/manifest.json'), join(source, 'manifest.json'));
        const before = await readFile(join(source, 'manifest.json'), 'utf8');
        await prepareExtension(source, join(dir, 'ext'), { port: 4321, token: 'TESTTEST' });
        const manifest = JSON.parse(await readFile(join(dir, 'ext/manifest.json'), 'utf8'));
        expect(manifest.permissions).toContain('http://127.0.0.1:4321/*');
        expect(manifest.permissions).not.toContain('http://127.0.0.1:3010/*');
        expect(manifest.background.scripts).toEqual(['host-config.js', 'background.js']);
        expect(await readFile(join(dir, 'ext/host-config.js'), 'utf8')).toContain('"token":"TESTTEST"');
        expect(await readFile(join(source, 'manifest.json'), 'utf8')).toBe(before);
    });
});

describe('Firefox install', () => {
    const archive = Buffer.from('pretend archive');
    const digest = createHash('sha256').update(archive).digest('hex');
    const file = 'linux-x86_64/en-US/firefox-160.0.tar.xz';
    const platform: HostPlatform = {
        stateDir: () => dir, firefoxDownloadOs: (arch) => arch === 'x64' ? 'linux64' : null, archiveName: 'firefox.tar.xz',
        unpackFirefox: async (_archive, destination) => { await writeFile(join(destination, 'firefox-bin'), ''); },
        firefoxExecutable: (destination) => join(destination, 'firefox-bin'), openUrlCommand: (url) => ({ command: 'true', args: [url] }), resourcesDir: () => dir,
    };
    const fetcher = (sums: string) => vi.fn(async (url: string) => {
        const checksums = String(url).includes('SHA256SUMS');
        const response = new Response(checksums ? sums : new Uint8Array(archive), { headers: { 'content-length': String(archive.length) } });
        Object.defineProperty(response, 'url', { value: checksums ? url : `https://download-installer.cdn.mozilla.net/pub/firefox/releases/160.0/${file}` });
        return response;
    }) as unknown as typeof fetch;
    const install = (sums: string, arch = 'x64') => installFirefox({ platform, arch, stateDir: dir, run: async () => {}, fetcher: fetcher(sums) });

    it('installs a download that matches the published checksum', async () => {
        expect(await installedFirefox(platform, dir)).toBeNull();
        const executable = await install(`${digest}  ${file}\n`);
        expect(await installedFirefox(platform, dir)).toBe(executable);
        await expect(access(join(dir, 'firefox.partial'))).rejects.toThrow();
    });
    it('rejects a damaged download and leaves the working copy alone', async () => {
        await mkdir(firefoxDir(dir));
        await writeFile(join(firefoxDir(dir), 'firefox-bin'), 'old');
        await expect(install(`${'0'.repeat(64)}  ${file}\n`)).rejects.toThrow(/damaged/);
        expect(await readFile(join(firefoxDir(dir), 'firefox-bin'), 'utf8')).toBe('old');
        await expect(access(join(dir, 'firefox.partial'))).rejects.toThrow();
    });
    it('refuses unsupported computers, foreign hosts and missing checksums', async () => {
        await expect(install('', 'riscv64')).rejects.toThrow(/riscv64/);
        expect(() => parseReleaseUrl('https://evilmozilla.org/pub/firefox/releases/160.0/x')).toThrow();
        expect(() => parseReleaseUrl('http://cdn.mozilla.net/pub/firefox/releases/160.0/x')).toThrow();
        expect(parseReleaseUrl('https://cdn.mozilla.net/pub/firefox/releases/160.0/win64/en-US/Firefox%20Setup%20160.0.exe').file).toBe('win64/en-US/Firefox Setup 160.0.exe');
        expect(() => findChecksum(`${digest}  other`, file)).toThrow(/checksum/);
    });
});

describe('ad blocker', () => {
    const contents = Buffer.from('pretend add-on');
    const hash = `sha256:${createHash('sha256').update(contents).digest('hex')}`;
    const url = 'https://addons.mozilla.org/firefox/downloads/file/1/ublock.xpi';
    const fetcher = (file: object) => vi.fn(async (address: string) => address === url
        ? new Response(new Uint8Array(contents))
        : Response.json({ guid: 'uBlock0@raymondhill.net', current_version: { file } })) as unknown as typeof fetch;
    const installed = () => join(dir, 'extensions/uBlock0@raymondhill.net.xpi');

    it('is installed once, so removing it in Firefox sticks', async () => {
        expect(await installAdBlocker(dir, fetcher({ url, hash }))).toBe(true);
        expect(await readFile(installed())).toEqual(contents);
        await rm(installed());
        expect(await installAdBlocker(dir, fetcher({ url, hash }))).toBe(false);
        await expect(access(installed())).rejects.toThrow();
    });
    it('rejects damaged or foreign downloads and tries again next time', async () => {
        await expect(installAdBlocker(dir, fetcher({ url, hash: `sha256:${'0'.repeat(64)}` }))).rejects.toThrow(/damaged/);
        await expect(installAdBlocker(dir, fetcher({ url: 'https://example.com/x.xpi', hash }))).rejects.toThrow(/Unexpected/);
        await expect(access(installed())).rejects.toThrow();
        expect(await installAdBlocker(dir, fetcher({ url, hash }))).toBe(true);
    });
});

describe('debugger client', () => {
    let server: Server;
    afterEach(() => { server.close(); });
    it('reassembles split packets, skips events and reports Firefox errors', async () => {
        const frame = (value: unknown) => { const body = JSON.stringify(value); return `${Buffer.byteLength(body)}:${body}`; };
        server = createServer((socket) => {
            socket.write(frame({ from: 'root', applicationType: 'browser', traits: {} }));
            socket.on('data', (data) => {
                const text = data.toString();
                if (text.includes('getRoot')) { const reply = frame({ from: 'root', addonsActor: 'addons' }); socket.write(reply.slice(0, 7)); setTimeout(() => socket.write(reply.slice(7)), 10); }
                else if (text.includes('listTabs')) socket.write(frame({ from: 'root', type: 'tabListChanged' }) + frame({ from: 'root', tabs: [{}, {}] }));
                else socket.write(frame({ from: 'addons', error: 'badManifest', message: 'é broken' }));
            });
        });
        await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
        const client = await DebuggerClient.open((server.address() as { port: number }).port);
        await expect(client.installExtension('/x')).rejects.toThrow('é broken');
        expect(await client.tabCount()).toBe(2);
        client.close();
    });
});

describe('status page', () => {
    it('answers only on its secret path and can quit the app', async () => {
        const quit = vi.fn();
        const page = new StatusPage(quit);
        await page.listen();
        page.status = { state: 'working', message: 'Downloading', percent: 40 };
        expect(await (await fetch(`${page.url}status`)).json()).toEqual(page.status);
        expect((await fetch(new URL('/', page.url))).status).toBe(404);
        await fetch(`${page.url}quit`, { method: 'POST' });
        expect(quit).toHaveBeenCalledOnce();
        page.close();
    });
});

describe('controller host options', () => {
    it('uses the chosen LAN address and reports player polls', async () => {
        const onProviderPoll = vi.fn();
        const plane = createControlPlane({ token: 't', roomId: 'r', bind: '127.0.0.1', lanAddress: '192.168.9.9', onProviderPoll });
        await plane.listen(0);
        const headers = { Authorization: 'Bearer t' };
        expect(new URL((await (await fetch(`${plane.url}/join-info`, { headers })).json()).joinUrl).hostname).toBe('192.168.9.9');
        expect(onProviderPoll).not.toHaveBeenCalled();
        await fetch(`${plane.url}/command?after=0`, { headers });
        expect(onProviderPoll).toHaveBeenCalledOnce();
        await plane.close();
    });
});
