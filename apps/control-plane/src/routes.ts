import type { IncomingMessage } from 'node:http';
import { z } from 'zod';
import {
    itemIdSchema,
    pitchSemitonesSchema,
    pitchSemitonesValueSchema,
    playbackEventSchema,
    videoIdSchema,
    volumeSchema,
} from '../../../packages/playback-protocol/src/index.js';
import { saveAutoKjSetting } from './auto-kj-setting.js';
import { PartyError, type Party, type QueueItem } from './party.js';
import type { SearchAdapter } from './search.js';
import type { SuggestionAdapter } from './suggest.js';

const MAX_SUGGESTIONS = 8;
/** Every song a guest adds is sent to every phone on each poll, so keep requests small. */
const MAX_BODY_BYTES = 64 * 1024;
const INVALID_ITEM = 'valid itemId, videoId, and string metadata required';

type Reply = [status: number, body?: unknown];
type Route = (request: IncomingMessage, query: URLSearchParams) => Reply | Promise<Reply>;
type RouteContext = {
    party: Party;
    joinUrl: () => string;
    search: SearchAdapter;
    suggest?: SuggestionAdapter;
    autoKjStateFile?: string;
    onProviderPoll?: () => void;
};

export class HttpError extends Error {
    constructor(
        readonly status: number,
        message: string,
    ) {
        super(message);
    }
}

const queueItemSchema = z.object({
    itemId: itemIdSchema,
    videoId: videoIdSchema,
    pitchSemitones: pitchSemitonesSchema,
    title: z.string().max(500).optional(),
    channel: z.string().max(500).optional(),
    duration: z.string().max(50).optional(),
    thumbnail: z.string().max(1000).optional(),
    requestedBy: z.string().max(100).optional(),
});

const bodyTooLarge = () => new HttpError(413, 'request too large');

/** The parsed JSON body, which may be anything: check each field before use.
 * For a null body, reading a field throws, which the client sees as a 400. */
async function readBody(request: IncomingMessage): Promise<Record<string, unknown>> {
    if (Number(request.headers['content-length']) > MAX_BODY_BYTES) throw bodyTooLarge();
    const chunks: Buffer[] = [];
    let size = 0;
    // Destroying the request on an early exit would also lose the 413 answer.
    const body: AsyncIterable<Buffer> = request.iterator({ destroyOnReturn: false });
    for await (const chunk of body) {
        size += chunk.length;
        if (size > MAX_BODY_BYTES) throw bodyTooLarge();
        chunks.push(chunk);
    }
    return size ? JSON.parse(Buffer.concat(chunks).toString()) : {};
}

async function readQueueItem(request: IncomingMessage, error: string): Promise<QueueItem> {
    const parsed = queueItemSchema.safeParse(await readBody(request));
    if (!parsed.success) throw new HttpError(400, error);
    return parsed.data;
}

function requireItemId(itemId: unknown): string {
    if (typeof itemId !== 'string' || !itemId) throw new HttpError(400, 'itemId required');
    return itemId;
}

/** Party-friction item 1: append "karaoke" server-side on submit so every
 * client gets karaoke-ranked results; skip when the user's trimmed query
 * already contains the token (case-insensitive). */
function withKaraoke(query: string): string {
    return query.toLowerCase().includes('karaoke') ? query : `${query.trim()} karaoke`;
}

/** The authenticated API, keyed by method and path. */
export function createRoutes(context: RouteContext): Partial<Record<string, Route>> {
    const { party } = context;

    return {
        'GET /join-info': () => [200, { joinUrl: context.joinUrl() }],

        'GET /status': () => [200, party.snapshot()],

        'POST /search': async (request) => {
            const body = await readBody(request);
            const query = body.query;
            if (typeof query !== 'string' || !query.trim()) {
                throw new HttpError(400, 'query required');
            }
            const continuation = body.continuation;
            if (continuation !== undefined && typeof continuation !== 'string') {
                throw new HttpError(400, 'continuation must be a string');
            }
            try {
                return [200, await context.search.search(withKaraoke(query), continuation)];
            } catch (error) {
                if (error instanceof Error && error.message === 'search_not_configured') {
                    throw new HttpError(503, 'search_not_configured');
                }
                throw new HttpError(502, 'search_upstream_failed');
            }
        },

        'GET /suggest': async (_request, params) => {
            const query = (params.get('q') ?? '').trim();
            if (!query) return [200, { suggestions: [] }];
            if (!context.suggest) throw new HttpError(503, 'suggest_not_configured');
            try {
                const suggestions = await context.suggest.suggest(query);
                return [200, { suggestions: suggestions.slice(0, MAX_SUGGESTIONS) }];
            } catch {
                throw new HttpError(502, 'suggest_upstream_failed');
            }
        },

        'GET /player': () => {
            context.onProviderPoll?.();
            return [200, party.desiredPlayerState()];
        },

        'POST /events': async (request) => {
            party.handleEvent(playbackEventSchema.parse(await readBody(request)));
            return [204];
        },

        'POST /queue': async (request) => {
            const item = await readQueueItem(request, 'itemId and videoId required');
            const added = party.add(item);
            return added ? [201, added] : [200, item];
        },

        'POST /queue/next': async (request) => {
            const item = await readQueueItem(request, INVALID_ITEM);
            const added = party.playNext(item);
            const { current, queue } = party.songs();
            return [added ? 201 : 200, { current, queue }];
        },

        'POST /queue/play-now': async (request) => {
            const item = await readQueueItem(request, INVALID_ITEM);
            const added = party.playNow(item);
            return [added ? 201 : 200, party.songs()];
        },

        'POST /queue/play': async (request) => {
            party.playQueued(requireItemId((await readBody(request)).itemId));
            return [200, party.songs()];
        },

        'POST /queue/clear': () => {
            party.clear();
            return [200, { queue: party.songs().queue }];
        },

        'POST /queue/remove': async (request) => {
            party.remove(requireItemId((await readBody(request)).itemId));
            return [200, { queue: party.songs().queue }];
        },

        'POST /queue/move': async (request) => {
            const body = await readBody(request);
            const itemId = requireItemId(body.itemId);
            if (typeof body.position !== 'number' || !Number.isFinite(body.position)) {
                throw new HttpError(400, 'position must be a number');
            }
            try {
                party.move(itemId, body.position);
            } catch (error) {
                // Unlike the other actions, this one answers 400 whatever the reason.
                if (error instanceof PartyError) throw new HttpError(400, error.message);
                throw error;
            }
            return [200, { queue: party.songs().queue }];
        },

        'POST /control/pitch': async (request) => {
            const body = await readBody(request);
            const itemId = itemIdSchema.safeParse(body.itemId);
            if (!itemId.success) throw new HttpError(400, 'valid itemId required');
            const pitch = pitchSemitonesValueSchema.safeParse(body.pitchSemitones);
            if (!pitch.success) {
                throw new HttpError(400, 'pitchSemitones must be an integer between -6 and 6');
            }
            party.setPitch(itemId.data, pitch.data);
            const { current, queue } = party.songs();
            return [200, { current, queue }];
        },

        'POST /control/auto-kj': async (request) => {
            const body = await readBody(request);
            const enabled = body.enabled;
            if (typeof enabled !== 'boolean') {
                throw new HttpError(400, 'enabled must be a boolean');
            }
            if (enabled !== party.autoKjEnabled) {
                party.autoKjEnabled = enabled;
                if (context.autoKjStateFile) {
                    await saveAutoKjSetting(context.autoKjStateFile, () => party.autoKjEnabled);
                }
                const state = party.autoKjEnabled ? 'enabled' : 'disabled';
                console.log('[control-plane]', 'auto-kj', state, '(host toggle)');
            }
            return [200, { autoKj: { enabled: party.autoKjEnabled } }];
        },

        'POST /control/skip': async (request) => {
            const body = await readBody(request);
            const expected = itemIdSchema.optional().safeParse(body.expectedItemId);
            if (!expected.success) throw new HttpError(400, 'invalid expectedItemId');
            party.skip(expected.data);
            return [204];
        },

        'POST /control/fullscreen': () => {
            party.fullscreen();
            return [204];
        },

        'POST /control/pause': () => {
            party.setPaused(true);
            return [204];
        },

        'POST /control/resume': () => {
            party.setPaused(false);
            return [204];
        },

        'POST /control/volume': async (request) => {
            const volume = volumeSchema.safeParse((await readBody(request)).volume);
            if (!volume.success) throw new HttpError(400, 'volume must be between 0 and 1');
            party.setVolume(volume.data);
            return [204];
        },
    };
}
