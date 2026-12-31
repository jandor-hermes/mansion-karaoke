import type { HostPlatform } from './types.js';
import { linux } from './linux.js';
import { macos } from './macos.js';
import { windows } from './windows.js';

export type { HostPlatform, RunCommand } from './types.js';

export function platformFor(name: string): HostPlatform {
    if (name === 'linux') return linux;
    if (name === 'darwin') return macos;
    if (name === 'win32') return windows;
    throw new Error(`Mansion Karaoke does not support this operating system (${name}).`);
}
