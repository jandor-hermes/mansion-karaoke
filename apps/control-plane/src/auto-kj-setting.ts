import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

type Env = Record<string, string | undefined>;

/** Default persisted-state path for the Auto-KJ host toggle (owner-owned home directory). */
export function defaultAutoKjStateFile(env: Env): string | undefined {
    if (env.KARAOKE_AUTO_KJ_STATE_FILE === '') return undefined;
    return env.KARAOKE_AUTO_KJ_STATE_FILE ?? join(homedir(), '.karaoke', 'auto-kj.json');
}

export function autoKjStartupDefault(env: Env): boolean {
    return (env.KARAOKE_AUTO_KJ ?? '').trim().toLowerCase() !== 'off';
}

/** The host's saved choice, or undefined to use the startup default. */
export async function readAutoKjSetting(file: string): Promise<boolean | undefined> {
    try {
        const { enabled } = JSON.parse(await readFile(file, 'utf8')) as { enabled?: unknown };
        return typeof enabled === 'boolean' ? enabled : undefined;
    } catch {
        return undefined; // missing or unreadable
    }
}

/** Takes a getter so that two quick toggles both write the latest choice. */
export async function saveAutoKjSetting(file: string, isEnabled: () => boolean): Promise<void> {
    try {
        await mkdir(dirname(file), { recursive: true });
        await writeFile(file, JSON.stringify({ enabled: isEnabled() }), { mode: 0o600 });
    } catch {
        /* non-fatal: the runtime toggle stays effective for this session */
    }
}
