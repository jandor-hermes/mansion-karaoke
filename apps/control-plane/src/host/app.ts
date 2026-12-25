import { execFile } from 'node:child_process';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createBootstrappedControlPlane, type BootstrapOptions } from '../bootstrap.js';
import { autoKjStartupDefault, lanIPv4Addresses } from '../index.js';
import { installAdBlocker } from './ad-blocker.js';
import { prepareExtension } from './extension-bundle.js';
import { installedFirefox, installFirefox } from './firefox-install.js';
import { FirefoxSession } from './firefox-session.js';
import { defaultRouteAddress } from './lan.js';
import { platformFor, type RunCommand } from './platform/index.js';
import { StatusPage } from './status-page.js';
import { loadOrCreateToken } from './token.js';

type Env = Record<string, string | undefined>;
const DEFAULT_PORT = 3010;

const run: RunCommand = (command, args) => new Promise((resolve, reject) => {
    execFile(command, args, { windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (error, _stdout, stderr) => {
        if (error) reject(new Error(`${command} failed: ${stderr.trim() || error.message}`));
        else resolve();
    });
});

/** Status page of a copy that is already running, if there is one. */
async function runningInstance(file: string): Promise<string | null> {
    try {
        const { url } = JSON.parse(await readFile(file, 'utf8')) as { url: string };
        const response = await fetch(`${url}status`, { signal: AbortSignal.timeout(1500) });
        return response.ok ? url : null;
    } catch { return null; }
}

/** Runs one party: controller, private Firefox and extension. Resolves with the exit code.
 *
 * Development overrides: MANSION_STATE_DIR, MANSION_EXTENSION_DIR, MANSION_FIREFOX (executable),
 * MANSION_HEADLESS=1, and MANSION_SMOKE=1 (exit 0 once the player connects). */
export async function runHost(env: Env, youtubeiClient: BootstrapOptions['youtubeiClient']): Promise<number> {
    const platform = platformFor(process.platform);
    const smoke = env.MANSION_SMOKE === '1';
    const stateDir = env.MANSION_STATE_DIR ?? platform.stateDir(env, homedir());
    await mkdir(stateDir, { recursive: true, mode: 0o700 });

    let quit!: () => void;
    const quitRequested = new Promise<void>((resolve) => { quit = resolve; });
    process.once('SIGINT', quit);
    process.once('SIGTERM', quit);

    const openPage = async (url: string) => {
        if (smoke) return;
        const { command, args } = platform.openUrlCommand(url);
        await run(command, args).catch((error) => console.error('could not open the status page', error));
    };
    const instanceFile = join(stateDir, 'running.json');
    const existing = await runningInstance(instanceFile);
    if (existing) { await openPage(existing); return 0; }

    const page = new StatusPage(quit);
    await page.listen();
    await writeFile(instanceFile, JSON.stringify({ url: page.url }), { mode: 0o600 });

    let firefox: FirefoxSession | null = null;
    let plane: ReturnType<typeof createBootstrappedControlPlane> | null = null;
    let pageOpened = false;
    try {
        const token = await loadOrCreateToken(stateDir);
        let executable = env.MANSION_FIREFOX ?? await installedFirefox(platform, stateDir);
        if (!executable) {
            page.status = { state: 'working', message: 'First launch: getting the karaoke player from Mozilla…' };
            pageOpened = true;
            await openPage(page.url);
            const install = installFirefox({
                platform, arch: process.arch, stateDir, run,
                onProgress: ({ phase, received, total }) => {
                    page.status = phase === 'unpacking'
                        ? { state: 'working', message: 'Almost ready…' }
                        : { state: 'working', message: 'First launch: downloading the karaoke player (Firefox) from Mozilla…', ...(total ? { percent: Math.round(received / total * 100) } : {}) };
                },
            });
            install.catch(() => { /* handled by the race unless the host quit first */ });
            const result = await Promise.race([install, quitRequested]);
            if (!result) return 0;
            executable = result;
        }

        const profileDir = join(stateDir, 'profile');
        // Nice to have: the party goes ahead without it, and the next launch tries again.
        const adBlocker = installAdBlocker(profileDir).then(
            (installed) => { if (installed) console.log('uBlock Origin installed'); },
            (error) => console.error('continuing without uBlock Origin', error),
        );
        if (await Promise.race([adBlocker.then(() => 'ready'), quitRequested]) !== 'ready') return 0;

        const lanAddress = env.KARAOKE_LAN_ADDRESS ?? await defaultRouteAddress();
        let connected!: () => void;
        const playerConnected = new Promise<void>((resolve) => { connected = resolve; });
        plane = createBootstrappedControlPlane({
            token, roomId: 'local', youtubeiClient,
            autoKjEnabled: autoKjStartupDefault(env),
            autoKjStateFile: join(stateDir, 'auto-kj.json'),
            lanAddress: lanAddress && lanIPv4Addresses().includes(lanAddress) ? lanAddress : undefined,
            onProviderPoll: connected,
        });
        await plane.listen(Number(env.PORT ?? DEFAULT_PORT)).catch((error: NodeJS.ErrnoException) => {
            if (error.code !== 'EADDRINUSE') throw error;
            console.log(`port ${env.PORT ?? DEFAULT_PORT} is taken; choosing another`);
            return plane!.listen(0);
        });
        const extensionDir = join(stateDir, 'firefox-extension');
        const source = env.MANSION_EXTENSION_DIR ?? join(platform.resourcesDir(process.execPath), 'firefox-extension');
        await prepareExtension(source, extensionDir, { port: Number(new URL(plane.url).port), token });

        page.status = { state: 'working', message: 'Opening the karaoke screen…' };
        firefox = new FirefoxSession({ executable, profileDir, extensionDir, headless: env.MANSION_HEADLESS === '1', log: (message) => console.log(message) });
        const started = firefox.start().then(() => Promise.race([
            playerConnected.then(() => true),
            new Promise<never>((_, reject) => setTimeout(() => reject(new Error('The karaoke player did not connect. Open Mansion Karaoke again to retry.')), 45_000).unref()),
        ]));
        started.catch(() => { /* handled by the race unless the host quit first */ });
        if (!await Promise.race([started, quitRequested])) return 0;
        page.status = { state: 'running', message: 'The party is running in the karaoke window. Close that window to end it.' };
        console.log(`party running at ${plane.url} (phones use ${lanAddress ?? 'the first LAN address'})`);
        if (smoke) return 0;
        await Promise.race([firefox.closed(), quitRequested]);
        return 0;
    } catch (error) {
        console.error('startup failed', error);
        page.status = { state: 'error', message: error instanceof Error ? error.message : 'Mansion Karaoke could not start.' };
        if (smoke) return 1;
        if (!pageOpened) await openPage(page.url);
        await firefox?.stop();
        // There is no other window to show the problem in, so wait for Quit, but not forever.
        await Promise.race([quitRequested, new Promise((resolve) => setTimeout(resolve, 10 * 60_000).unref())]);
        return 1;
    } finally {
        await firefox?.stop();
        await Promise.race([plane?.close(), new Promise((resolve) => setTimeout(resolve, 1000).unref())]);
        page.close();
        await rm(instanceFile, { force: true });
    }
}
