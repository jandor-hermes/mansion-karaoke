import { appendFileSync, mkdirSync, statSync, truncateSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { format } from 'node:util';
import { Client } from 'youtubei';
import { runHost } from './app.js';
import { platformFor } from './platform/index.js';

// A double-clicked app has no terminal, so its log goes to a file. Routine
// request lines are dropped: the player polls several times a second.
const stateDir = process.env.MANSION_STATE_DIR ?? platformFor(process.platform).stateDir(process.env, homedir());
mkdirSync(stateDir, { recursive: true, mode: 0o700 });
const logFile = join(stateDir, 'host.log');
appendFileSync(logFile, '', { mode: 0o600 });
if (statSync(logFile).size > 1_000_000) truncateSync(logFile);
const write = (original: (...args: unknown[]) => void) => (...args: unknown[]) => {
    if (args[0] === '[control-plane]') return;
    appendFileSync(logFile, `${new Date().toISOString()} ${format(...args)}\n`);
    original(...args);
};
console.log = write(console.log.bind(console));
console.error = write(console.error.bind(console));

process.exit(await runHost(process.env, new Client({ oauth: { enabled: false } })));
