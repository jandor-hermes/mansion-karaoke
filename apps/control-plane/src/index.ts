import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { readAutoKjSetting } from './auto-kj-setting.js';
import { guestPage, guestWorker } from './guest-ui.js';
import { isAllowedOrigin, lanIPv4Addresses, resolveBindAddress } from './network.js';
import { Party, PartyError } from './party.js';
import { createRoutes, HttpError } from './routes.js';
import { createUnavailableSearchAdapter, type SearchAdapter } from './search.js';
import type { SuggestionAdapter } from './suggest.js';

export { autoKjStartupDefault, defaultAutoKjStateFile } from './auto-kj-setting.js';
export { isAllowedOrigin, lanIPv4Addresses, resolveBindAddress } from './network.js';
export type { QueueItem } from './party.js';
export type { SuggestionAdapter } from './suggest.js';

export type ControlPlane = {
    url: string;
    bind: string;
    listen(port: number): Promise<void>;
    close(): Promise<void>;
};

type Options = {
    token: string;
    roomId: string;
    search?: SearchAdapter;
    suggest?: SuggestionAdapter;
    bind?: string;
    now?: () => number;
    /** Startup default for Auto-KJ (KARAOKE_AUTO_KJ=off passes false). */
    autoKjEnabled?: boolean;
    /** Persisted host-setting file for the Auto-KJ runtime toggle; omit to disable persistence. */
    autoKjStateFile?: string;
    /** LAN address for the join QR; defaults to the first private one found. */
    lanAddress?: string;
    /** Called whenever the player polls for commands. */
    onProviderPoll?: () => void;
    /** Tells an internet outage from a broken song; without it the connection is assumed to work. */
    checkOnline?: () => Promise<boolean>;
};

function setCorsHeaders(request: IncomingMessage, response: ServerResponse): void {
    const origin = request.headers.origin;
    if (origin && isAllowedOrigin(origin)) {
        response.setHeader('Access-Control-Allow-Origin', origin);
        response.setHeader('Vary', 'Origin');
    }
    response.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    response.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
}

function send(response: ServerResponse, status: number, value?: unknown): void {
    response.statusCode = status;
    if (value === undefined) {
        response.end();
        return;
    }
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify(value));
}

function statusOf(error: unknown): number {
    if (error instanceof HttpError) return error.status;
    if (error instanceof PartyError) return error.reason === 'not-found' ? 404 : 409;
    return 400;
}

export function createControlPlane(options: Options): ControlPlane {
    const { token, roomId, autoKjStateFile } = options;
    const bind = options.bind ?? resolveBindAddress(process.env);
    let server: Server | undefined;
    let url = '';

    const joinUrl = () => {
        const value = new URL(url);
        value.hostname = options.lanAddress ?? lanIPv4Addresses()[0] ?? '127.0.0.1';
        value.hash = new URLSearchParams({ token }).toString();
        return value.toString();
    };

    const party = new Party(options);
    const routes = createRoutes({
        party,
        joinUrl,
        search: options.search ?? createUnavailableSearchAdapter(),
        suggest: options.suggest,
        autoKjStateFile,
        onProviderPoll: options.onProviderPoll,
    });

    const handle = async (request: IncomingMessage, response: ServerResponse) => {
        const { method, headers } = request;
        const target = request.url ?? '/';
        const auth = headers.authorization ? 'auth' : 'no-auth';
        console.log('[control-plane]', method, target, headers.origin ?? '-', auth);

        setCorsHeaders(request, response);
        if (method === 'OPTIONS') return send(response, 204);
        if (method === 'GET' && target.split('?')[0] === '/') {
            response.setHeader('Content-Type', 'text/html; charset=utf-8');
            return response.end(guestPage(roomId));
        }
        const address = URL.parse(target, url);
        if (!address) return send(response, 400, { error: 'bad request' });
        const { pathname, searchParams } = address;
        if (method === 'GET' && pathname === '/guest-worker.js') {
            response.setHeader('Content-Type', 'application/javascript; charset=utf-8');
            response.setHeader('Cache-Control', 'no-cache');
            return response.end(guestWorker());
        }

        if (headers.authorization !== `Bearer ${token}`) {
            return send(response, 401, { error: 'unauthorized' });
        }
        party.tick();
        try {
            const route = routes[`${method} ${pathname}`];
            if (!route) throw new HttpError(404, 'not found');
            const [status, body] = await route(request, searchParams);
            send(response, status, body);
        } catch (error) {
            const message = error instanceof Error ? error.message : 'bad request';
            send(response, statusOf(error), { error: message });
        }
    };

    return {
        get url() {
            return url;
        },
        get bind() {
            return bind;
        },
        async listen(port) {
            const savedAutoKj = autoKjStateFile && (await readAutoKjSetting(autoKjStateFile));
            if (typeof savedAutoKj === 'boolean') party.autoKjEnabled = savedAutoKj;
            await new Promise<void>((resolve, reject) => {
                const listening = createServer((request, response) => {
                    void handle(request, response);
                });
                server = listening;
                listening.once('error', (error) => {
                    server = undefined;
                    reject(error);
                });
                listening.listen(port, bind, () => {
                    const address = listening.address();
                    const actual = typeof address === 'object' && address ? address.port : port;
                    url = `http://127.0.0.1:${actual}`;
                    resolve();
                });
            });
        },
        close() {
            return new Promise((resolve, reject) => {
                if (!server) return resolve();
                server.close((error) => (error ? reject(error) : resolve()));
            });
        },
    };
}
