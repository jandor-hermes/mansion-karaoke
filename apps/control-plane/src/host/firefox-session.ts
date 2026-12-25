import { spawn, type ChildProcess } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { DebuggerClient } from './debugger-client.js';

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Mozilla's terms screen is deliberately left on: accepting it is the host's decision. */
const PREFERENCES: Record<string, boolean | number | string> = {
    'media.autoplay.default': 0,
    // Firefox ignores --start-debugger-server unless both of these are on.
    'devtools.chrome.enabled': true,
    'devtools.debugger.remote-enabled': true,
    'devtools.debugger.prompt-connection': false,
    // Enable add-ons placed in this profile (uBlock Origin) without asking.
    'extensions.autoDisableScopes': 14,
    'browser.shell.checkDefaultBrowser': false,
    'browser.aboutwelcome.enabled': false,
    'browser.startup.page': 0,
    'browser.startup.homepage_override.mstone': 'ignore',
    'browser.sessionstore.resume_from_crash': false,
};

export async function writeProfile(profileDir: string): Promise<void> {
    await mkdir(profileDir, { recursive: true });
    const lines = Object.entries(PREFERENCES).map(([name, value]) => `user_pref(${JSON.stringify(name)}, ${JSON.stringify(value)});`);
    await writeFile(join(profileDir, 'user.js'), `${lines.join('\n')}\n`);
}

function freePort(): Promise<number> {
    return new Promise((resolve, reject) => {
        const server = createServer();
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => {
            const address = server.address();
            server.close(() => typeof address === 'object' && address ? resolve(address.port) : reject(new Error('No free port')));
        });
    });
}

export type SessionOptions = { executable: string; profileDir: string; extensionDir: string; headless?: boolean; log?: (message: string) => void };

/** One run of the private Firefox. Liveness follows the debugging port, not the
 * process we spawned, because Firefox replaces its own process after updating. */
export class FirefoxSession {
    private child: ChildProcess | null = null;
    private client: DebuggerClient | null = null;
    private port = 0;
    private stopping = false;

    constructor(private readonly options: SessionOptions) {}

    async start(): Promise<void> {
        await writeProfile(this.options.profileDir);
        this.port = await freePort();
        const child = this.child = spawn(this.options.executable, [
            ...(this.options.headless ? ['--headless'] : []),
            '--no-remote', '--new-instance', '--wait-for-browser',
            '--profile', this.options.profileDir,
            '--start-debugger-server', String(this.port),
            'about:blank',
        ], { stdio: 'ignore' });
        const failed = new Promise<never>((_, reject) => child.once('error', reject));
        failed.catch(() => { /* also reported through the race below */ });
        if (!await Promise.race([this.attach(60_000), failed])) throw new Error('Firefox did not start. Open Mansion Karaoke again to retry.');
    }

    /** Resolves when the host closes Firefox (or its last window). */
    async closed(): Promise<void> {
        let empty = 0;
        while (!this.stopping) {
            await delay(2000);
            try {
                empty = await this.client!.tabCount() === 0 ? empty + 1 : 0;
                if (empty >= 2) return;
            } catch {
                this.client?.close();
                if (this.stopping || !await this.attach(8000)) return;
                this.options.log?.('Firefox restarted; extension loaded again');
            }
        }
    }

    async stop(): Promise<void> {
        this.stopping = true;
        this.client?.close();
        const child = this.child;
        if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return;
        const exited = new Promise((resolve) => child.once('exit', resolve));
        child.kill();
        await Promise.race([exited, delay(5000)]);
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    }

    private async attach(timeoutMs: number): Promise<boolean> {
        const deadline = Date.now() + timeoutMs;
        let lastProblem = '';
        while (!this.stopping && Date.now() < deadline) {
            let client: DebuggerClient | null = null;
            try {
                client = await DebuggerClient.open(this.port);
                await client.installExtension(this.options.extensionDir);
                this.client = client;
                return true;
            } catch (error) {
                client?.close();
                const problem = error instanceof Error ? error.message : String(error);
                if (problem !== lastProblem) this.options.log?.(`waiting for Firefox: ${lastProblem = problem}`);
                await delay(300);
            }
        }
        return false;
    }
}
