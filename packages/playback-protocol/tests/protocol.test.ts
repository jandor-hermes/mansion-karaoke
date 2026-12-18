import { describe, expect, it } from 'vitest';

import {
    playbackCommandSchema,
    playbackEventSchema,
    type PlaybackCommand,
    type PlaybackEvent,
} from '../src';

const videoId = 'dQw4w9WgXcQ';

describe('playback command protocol', () => {
    it('accepts a play command with its playback identity and timing', () => {
        const command: PlaybackCommand = {
            type: 'play',
            commandId: 'cmd-1',
            roomId: 'room-1',
            itemId: 'item-1',
            videoId,
            position: 12.5,
            issuedAt: 1710000000000,
            pitchSemitones: 0,
        };

        expect(playbackCommandSchema.parse(command)).toEqual(command);
    });

    it('accepts control commands and rejects malformed command identity', () => {
        expect(playbackCommandSchema.safeParse({ type: 'pause', commandId: 'cmd-2', roomId: 'room-1', issuedAt: 1710000000000 }).success).toBe(true);
        expect(playbackCommandSchema.safeParse({ type: 'setVolume', commandId: 'cmd-3', roomId: 'room-1', volume: 0.75, issuedAt: 1710000000000 }).success).toBe(true);
        expect(playbackCommandSchema.safeParse({ type: 'skip', commandId: '', roomId: 'room-1', issuedAt: 1710000000000 }).success).toBe(false);
    });

    it('rejects invalid volume and negative position', () => {
        const base = { commandId: 'cmd-1', roomId: 'room-1', issuedAt: 1710000000000 };
        expect(playbackCommandSchema.safeParse({ ...base, type: 'setVolume', volume: 1.1 }).success).toBe(false);
        expect(playbackCommandSchema.safeParse({ ...base, type: 'play', itemId: 'item-1', videoId, position: -1 }).success).toBe(false);
    });
});

describe('pitch protocol', () => {
    const base = { commandId: 'cmd-1', roomId: 'room-1', issuedAt: 1710000000000 };

    it('defaults play pitchSemitones to zero and accepts every integer in range', () => {
        const play = { ...base, type: 'play', itemId: 'item-1', videoId };
        expect(playbackCommandSchema.parse(play).pitchSemitones).toBe(0);
        for (let semitones = -6; semitones <= 6; semitones += 1) {
            expect(playbackCommandSchema.safeParse({ ...play, pitchSemitones: semitones }).success).toBe(true);
        }
    });

    it('rejects out-of-range, fractional, and nonnumeric play pitchSemitones', () => {
        const play = { ...base, type: 'play', itemId: 'item-1', videoId };
        expect(playbackCommandSchema.safeParse({ ...play, pitchSemitones: -7 }).success).toBe(false);
        expect(playbackCommandSchema.safeParse({ ...play, pitchSemitones: 7 }).success).toBe(false);
        expect(playbackCommandSchema.safeParse({ ...play, pitchSemitones: 0.5 }).success).toBe(false);
        expect(playbackCommandSchema.safeParse({ ...play, pitchSemitones: '2' }).success).toBe(false);
        expect(playbackCommandSchema.safeParse({ ...play, pitchSemitones: null }).success).toBe(false);
        expect(playbackCommandSchema.safeParse({ ...play, pitchSemitones: Number.NaN }).success).toBe(false);
    });

    it('accepts a setPitch command tied to the active play command identity', () => {
        const command = { ...base, type: 'setPitch', pitchSemitones: -2, playCommandId: 'play-cmd-1', itemId: 'item-1' };
        expect(playbackCommandSchema.parse(command)).toEqual(command);
    });

    it('rejects malformed setPitch commands', () => {
        expect(playbackCommandSchema.safeParse({ ...base, type: 'setPitch', pitchSemitones: 3, playCommandId: '', itemId: 'item-1' }).success).toBe(false);
        expect(playbackCommandSchema.safeParse({ ...base, type: 'setPitch', pitchSemitones: 3, playCommandId: 'play-cmd-1' }).success).toBe(false);
        expect(playbackCommandSchema.safeParse({ ...base, type: 'setPitch', playCommandId: 'play-cmd-1', itemId: 'item-1' }).success).toBe(false);
        expect(playbackCommandSchema.safeParse({ ...base, type: 'setPitch', pitchSemitones: 8, playCommandId: 'play-cmd-1', itemId: 'item-1' }).success).toBe(false);
    });

    it('keeps legacy events valid and accepts optional pitch status', () => {
        const event = { type: 'playing', commandId: 'cmd-1', roomId: 'room-1', sequence: 1, timestamp: 1, itemId: 'item-1', videoId };
        expect(playbackEventSchema.safeParse(event).success).toBe(true);
        expect(playbackEventSchema.parse(event)).not.toHaveProperty('pitchStatus');
        const withPitch = { ...event, pitchStatus: { status: 'applied', semitones: -2, requestedSemitones: -2, processorLatencyMs: 145 } };
        expect(playbackEventSchema.parse(withPitch)).toEqual(withPitch);
        expect(playbackEventSchema.safeParse({ ...event, pitchStatus: { status: 'waiting-for-gesture' } }).success).toBe(true);
        expect(playbackEventSchema.safeParse({ ...event, pitchStatus: { status: 'ad' } }).success).toBe(true);
        expect(playbackEventSchema.safeParse({ ...event, pitchStatus: { status: 'bypassed' } }).success).toBe(true);
        expect(playbackEventSchema.safeParse({ ...event, pitchStatus: { status: 'error' } }).success).toBe(true);
        expect(playbackEventSchema.safeParse({ ...event, pitchStatus: { status: 'applied', processorLatencyMs: null } }).success).toBe(true);
        expect(playbackEventSchema.safeParse({ ...event, pitchStatus: { status: 'applied' } }).success).toBe(true);
    });

    it('rejects malformed pitch status payloads', () => {
        const event = { type: 'playing', commandId: 'cmd-1', roomId: 'room-1', sequence: 1, timestamp: 1, itemId: 'item-1', videoId };
        expect(playbackEventSchema.safeParse({ ...event, pitchStatus: { status: 'pending' } }).success).toBe(false);
        expect(playbackEventSchema.safeParse({ ...event, pitchStatus: { status: 'applied', semitones: 0.5 } }).success).toBe(false);
        expect(playbackEventSchema.safeParse({ ...event, pitchStatus: { status: 'applied', semitones: -9 } }).success).toBe(false);
        expect(playbackEventSchema.safeParse({ ...event, pitchStatus: { status: 'applied', processorLatencyMs: '145' } }).success).toBe(false);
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
