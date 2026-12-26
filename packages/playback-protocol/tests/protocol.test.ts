import { describe, expect, it } from 'vitest';

import {
    desiredPlayerStateSchema,
    playbackEventSchema,
    playSchema,
    type DesiredPlayerState,
    type PlaybackEvent,
} from '../src';

const videoId = 'dQw4w9WgXcQ';
const play = { commandId: 'cmd-1', roomId: 'room-1', itemId: 'item-1', videoId };

describe('desired player state', () => {
    const state: DesiredPlayerState = {
        instanceId: 'instance-1',
        play: { ...play, position: 12.5, pitchSemitones: 0 },
        paused: false,
        pauseRequests: 0,
        fullscreenRequests: 2,
        volume: .75,
        overlay: { current: { title: 'Song', requestedBy: 'Ann' }, next: null, playing: true },
    };

    it('accepts a playing and an idle player', () => {
        expect(desiredPlayerStateSchema.parse(state)).toEqual(state);
        expect(desiredPlayerStateSchema.safeParse({ ...state, play: null }).success).toBe(true);
    });

    it('rejects malformed states', () => {
        for (const bad of [{ volume: 1.1 }, { volume: -.1 }, { instanceId: '' }, { play: undefined }, { play: { ...state.play, commandId: '' } }, { paused: 'no' }, { fullscreenRequests: -1 }, { overlay: null }]) {
            expect(desiredPlayerStateSchema.safeParse({ ...state, ...bad }).success, JSON.stringify(bad)).toBe(false);
        }
    });

    it('rejects a negative position', () => {
        expect(playSchema.safeParse({ ...play, position: -1 }).success).toBe(false);
    });
});

describe('pitch protocol', () => {
    it('defaults play pitchSemitones to zero and accepts every integer in range', () => {
        expect(playSchema.parse({ ...play, position: 0 }).pitchSemitones).toBe(0);
        for (let pitchSemitones = -6; pitchSemitones <= 6; pitchSemitones += 1) {
            expect(playSchema.safeParse({ ...play, position: 0, pitchSemitones }).success).toBe(true);
        }
    });

    it('rejects out-of-range, fractional, and nonnumeric play pitchSemitones', () => {
        for (const pitchSemitones of [-7, 7, 0.5, '2', null, Number.NaN]) {
            expect(playSchema.safeParse({ ...play, position: 0, pitchSemitones }).success, String(pitchSemitones)).toBe(false);
        }
    });

    it('drops the pitch status an older extension attaches to events', () => {
        const event = { type: 'playing', commandId: 'cmd-1', roomId: 'room-1', sequence: 1, timestamp: 1, itemId: 'item-1', videoId };
        expect(playbackEventSchema.parse({ ...event, pitchStatus: { status: 'applied', semitones: -2 } })).toEqual(event);
    });
});

describe('playback event protocol', () => {
    it('accepts sequenced lifecycle events with matching command generation', () => {
        const event: PlaybackEvent = {
            type: 'playing',
            commandId: 'cmd-1',
            roomId: 'room-1',
            sequence: 4,
            timestamp: 1710000001000,
            itemId: 'item-1',
            videoId,
            position: 3,
        };

        expect(playbackEventSchema.parse(event)).toEqual(event);
    });

    it('requires positive monotonic sequence values and validates errors', () => {
        expect(playbackEventSchema.safeParse({ type: 'ready', commandId: 'cmd-1', roomId: 'room-1', sequence: 0, timestamp: 1710000000000, itemId: 'item-1', videoId }).success).toBe(false);
        expect(playbackEventSchema.safeParse({ type: 'error', commandId: 'cmd-1', roomId: 'room-1', sequence: 5, timestamp: 1710000000000, code: 'VIDEO_UNAVAILABLE', message: 'Video is unavailable', itemId: 'item-1', videoId }).success).toBe(true);
    });

    it('rejects missing command generations and noncanonical playback IDs', () => {
        const event = { type: 'playing', commandId: 'cmd-1', roomId: 'room-1', sequence: 1, timestamp: 1, itemId: 'item-1', videoId };
        expect(playbackEventSchema.safeParse({ ...event, commandId: undefined }).success).toBe(false);
        expect(playbackEventSchema.safeParse({ ...event, itemId: ' item-1' }).success).toBe(false);
        expect(playbackEventSchema.safeParse({ ...event, videoId: 'short' }).success).toBe(false);
    });
});
