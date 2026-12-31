import { connect, type Socket } from 'node:net';

type Packet = { from?: string; type?: string; error?: string; message?: string; [key: string]: unknown };

/** Minimal client for Firefox's remote debugging protocol (`length:json` packets),
 * used to load our unsigned extension as a temporary add-on. */
export class DebuggerClient {
    private buffer = Buffer.alloc(0);
    private readonly waiting: Array<{ actor: string; settle: (packet: Packet | Error) => void }> = [];

    private constructor(private readonly socket: Socket) {
        socket.on('data', (chunk: Buffer) => this.receive(chunk));
        socket.on('error', (error) => this.fail(error));
        socket.on('close', () => this.fail(new Error('Firefox closed the debugging connection')));
    }

    static open(port: number): Promise<DebuggerClient> {
        return new Promise((resolve, reject) => {
            const socket = connect(port, '127.0.0.1');
            socket.once('error', reject);
            socket.once('connect', () => {
                socket.off('error', reject);
                const client = new DebuggerClient(socket);
                // Firefox greets first; without waiting, the greeting looks like the first reply.
                client.expect('root', 'its greeting').then(() => resolve(client), reject);
            });
        });
    }

    async installExtension(path: string): Promise<void> {
        const root = await this.request('root', 'getRoot');
        if (typeof root.addonsActor !== 'string') throw new Error('This Firefox cannot load temporary add-ons');
        await this.request(root.addonsActor, 'installTemporaryAddon', { addonPath: path, openDevTools: false });
    }

    /** Zero once every window is closed, even where the process stays alive (macOS). */
    async tabCount(): Promise<number> {
        const { tabs } = await this.request('root', 'listTabs');
        return Array.isArray(tabs) ? tabs.length : 0;
    }

    close(): void { this.socket.destroy(); }

    private request(actor: string, type: string, extra: Record<string, unknown> = {}): Promise<Packet> {
        const reply = this.expect(actor, type);
        const body = JSON.stringify({ to: actor, type, ...extra });
        this.socket.write(`${Buffer.byteLength(body)}:${body}`);
        return reply;
    }

    private expect(actor: string, what: string): Promise<Packet> {
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => settle(new Error(`Firefox did not send ${what}`)), 15_000);
            const settle = (packet: Packet | Error) => {
                clearTimeout(timer);
                const index = this.waiting.indexOf(entry);
                if (index >= 0) this.waiting.splice(index, 1);
                if (packet instanceof Error) reject(packet);
                else if (packet.error) reject(new Error(`${packet.error}: ${packet.message ?? what}`));
                else resolve(packet);
            };
            const entry = { actor, settle };
            this.waiting.push(entry);
        });
    }

    private receive(chunk: Buffer): void {
        this.buffer = Buffer.concat([this.buffer, chunk]);
        for (;;) {
            const colon = this.buffer.indexOf(58);
            if (colon < 0) return;
            const end = colon + 1 + Number(this.buffer.subarray(0, colon).toString());
            if (Number.isNaN(end)) { this.socket.destroy(new Error('Unexpected debugging data')); return; }
            if (this.buffer.length < end) return;
            const packet = JSON.parse(this.buffer.subarray(colon + 1, end).toString()) as Packet;
            this.buffer = this.buffer.subarray(end);
            // Packets with a `type` are unsolicited events, not replies.
            if (!packet.type) this.waiting.find((entry) => entry.actor === packet.from)?.settle(packet);
        }
    }

    private fail(error: Error): void {
        for (const entry of [...this.waiting]) entry.settle(error);
    }
}
