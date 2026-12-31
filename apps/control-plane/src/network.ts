import { networkInterfaces } from 'node:os';

/** True for private IPv4 hostnames like 192.168.4.31 or 10.0.0.5 (no port validation). */
function isPrivateIpv4Hostname(hostname: string): boolean {
    const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(hostname);
    if (!match) return false;
    const octets = match.slice(1).map(Number);
    if (octets.some((octet) => octet > 255)) return false;
    const [first, second] = octets;
    return (
        (first === 192 && second === 168) ||
        first === 10 ||
        (first === 172 && second >= 16 && second <= 31) ||
        first === 127
    );
}

/** CORS policy: the Firefox extension origin plus same-LAN http origins.
 * The guest page is served by this server itself, so phone browsers on the
 * Wi-Fi get an allowed Origin while arbitrary https/public sites stay out. */
export function isAllowedOrigin(origin: string | undefined): boolean {
    if (!origin) return false;
    if (origin.startsWith('moz-extension://')) return true;
    try {
        const parsed = new URL(origin);
        if (parsed.protocol !== 'http:') return false;
        return parsed.hostname === 'localhost' || isPrivateIpv4Hostname(parsed.hostname);
    } catch {
        return false;
    }
}

/** Bind host: defaults to all interfaces so phones on the LAN can load the
 * guest page; set KARAOKE_BIND=127.0.0.1 to go back to loopback-only. */
export function resolveBindAddress(env: Record<string, string | undefined>): string {
    return env.KARAOKE_BIND ?? '0.0.0.0';
}

/** LAN IPv4 addresses of this host, for printing at startup. */
export function lanIPv4Addresses(): string[] {
    const addresses = Object.values(networkInterfaces())
        .flatMap((entries) => entries ?? [])
        .filter((entry) => entry.family === 'IPv4' && !entry.address.startsWith('127.'))
        .map((entry) => entry.address)
        .filter(isPrivateIpv4Hostname);
    return [...new Set(addresses)];
}
