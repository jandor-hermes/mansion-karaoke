import { createSocket } from 'node:dgram';

/** Address of the interface that reaches the internet, which is the Wi-Fi or
 * Ethernet one rather than a Docker, WSL or VM adapter. Connecting a UDP socket
 * only picks a route; nothing is sent. */
export function defaultRouteAddress(): Promise<string | undefined> {
    return new Promise((resolve) => {
        const socket = createSocket('udp4');
        const finish = (address?: string) => { try { socket.close(); } catch { /* already closed */ } resolve(address); };
        socket.once('error', () => finish());
        socket.connect(53, '1.1.1.1', () => {
            try { finish(socket.address().address); } catch { finish(); }
        });
    });
}
