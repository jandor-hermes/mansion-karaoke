import { randomBytes } from 'node:crypto';
import { chmod, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function createToken(): string {
    return Array.from(randomBytes(8), (byte) => ALPHABET[byte & 31]).join('');
}

/** Kept between launches so phones that already joined stay joined. */
export async function loadOrCreateToken(stateDir: string): Promise<string> {
    const file = join(stateDir, 'party-token');
    const existing = (await readFile(file, 'utf8').catch(() => '')).trim();
    if (/^[A-HJ-NP-Z2-9]{8}$/.test(existing)) return existing;
    const token = createToken();
    await writeFile(file, token, { mode: 0o600 });
    await chmod(file, 0o600);
    return token;
}
