import { playbackEventSchema, type PlaybackEvent } from '../../../packages/playback-protocol/src/index';

export type ContentEvent = {
    type: string;
    commandId?: string; roomId?: string; itemId?: string; videoId?: string;
    position?: number;
    code?: string;
    message?: string;
};

type MappedContentEvent = {
    type: PlaybackEvent['type'];
    position?: number;
    code?: string;
    message?: string;
};

const DOM_EVENT_TYPES: Record<string, MappedContentEvent['type']> = {
    loadedmetadata: 'ready',
    ready: 'ready',
    loading: 'loading',
    playing: 'playing',
    pause: 'paused',
    paused: 'paused',
    ended: 'ended',
    error: 'error',
};

export function mapDomEvent(event: ContentEvent): MappedContentEvent | null {
    const type = DOM_EVENT_TYPES[event.type];
    if (!type) return null;
    if (type === 'error') {
        if (!event.code || !event.message) return null;
        return { type, position: event.position, code: event.code, message: event.message };
    }
    return { type, position: event.position };
}

export function enrichContentEvent(
    input: ContentEvent,
    active: { commandId?: string; roomId?: string; itemId?: string; videoId?: string },
    previousSequence: number,
    timestamp: number,
): PlaybackEvent | null {
    const mapped = mapDomEvent(input);
    if (!mapped || !active.commandId || !active.roomId || !active.itemId || !active.videoId) return null;
    if (input.commandId !== active.commandId || input.roomId !== active.roomId || input.itemId !== active.itemId || input.videoId !== active.videoId) return null;
    const event = {
        ...mapped,
        commandId: active.commandId,
        roomId: active.roomId,
        itemId: active.itemId,
        videoId: active.videoId,
        sequence: Math.max(1, previousSequence + 1),
        timestamp,
    };
    const parsed = playbackEventSchema.safeParse(event);
    return parsed.success ? parsed.data : null;
}
