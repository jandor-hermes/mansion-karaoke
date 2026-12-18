import { describe, expect, it, vi } from 'vitest';
import { enrichContentEvent } from '../src/events';

const active = { commandId: 'play-1', roomId: 'room-1', itemId: 'item-1', videoId: 'dQw4w9WgXcQ' };

describe('pitchStatus piggybacking on existing item events', () => {
    it('passes a pitchStatus through onto a playing event', () => {
        const event = enrichContentEvent({
            type: 'playing', ...active, position: 3,
            pitchStatus: { status: 'applied', semitones: 2, requestedSemitones: 2 },
        }, active, 7, 1700000000000);
        expect(event).toMatchObject({ type: 'playing', pitchStatus: { status: 'applied', semitones: 2 } });
    });

    it('events without pitch state stay free of the field', () => {
        const event = enrichContentEvent({ type: 'playing', ...active, position: 3 }, active, 7, 1);
        expect(event && 'pitchStatus' in event).toBe(false);
    });

    it('drops an invalid pitchStatus payload rather than publishing garbage', () => {
        expect(enrichContentEvent({
            type: 'playing', ...active, position: 3,
            pitchStatus: { status: 'garbage' } as never,
        }, active, 7, 1)).toBeNull();
    });
});
