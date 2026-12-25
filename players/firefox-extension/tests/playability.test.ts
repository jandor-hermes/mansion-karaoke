import { describe, expect, it } from 'vitest';
import { requestUnplayableReason, serveUnplayableReason, unplayableReason } from '../src/playability';

const VIDEO = 'InWdz6jxvos';
const OTHER = '7aNW9hRKYA8';
const unavailable = { playabilityStatus: { status: 'ERROR', reason: 'This video is unavailable' } };
const bridgeNode = () => Object.assign(new EventTarget(), { dataset: {} as Record<string, string | undefined> });

describe('unplayableReason', () => {
    it('reads the reason, with or without a loaded video ID', () => {
        expect(unplayableReason(unavailable, VIDEO, VIDEO)).toBe('This video is unavailable');
        expect(unplayableReason(unavailable, undefined, VIDEO)).toBe('This video is unavailable');
    });
    it('has a fallback when YouTube gives no reason', () => {
        expect(unplayableReason({ playabilityStatus: { status: 'UNPLAYABLE' } }, VIDEO, VIDEO)).toBe('This video cannot be played');
    });
    it('ignores playable videos and data about another video', () => {
        expect(unplayableReason({ playabilityStatus: { status: 'OK' } }, VIDEO, VIDEO)).toBeNull();
        expect(unplayableReason(unavailable, OTHER, VIDEO)).toBeNull();
        expect(unplayableReason({ ...unavailable, videoDetails: { videoId: OTHER } }, VIDEO, VIDEO)).toBeNull();
        expect(unplayableReason(undefined, VIDEO, VIDEO)).toBeNull();
    });
});

it('answers over the bridge, and is unknown before it loads or when the player throws', () => {
    const node = bridgeNode();
    expect(requestUnplayableReason(node, 'c', VIDEO)).toBeNull();
    serveUnplayableReason(node, 'c', () => ({ response: unavailable, videoId: VIDEO }));
    expect(requestUnplayableReason(node, 'c', VIDEO)).toBe('This video is unavailable');
    expect(requestUnplayableReason(node, 'c', OTHER)).toBeNull();
    const broken = bridgeNode();
    serveUnplayableReason(broken, 'c', () => { throw new Error('not ready'); });
    expect(requestUnplayableReason(broken, 'c', VIDEO)).toBeNull();
});
