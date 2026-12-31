import { describe, expect, it } from 'vitest';
import { normalizedVolume, requestTrackLoudness, serveTrackLoudness, trackLoudness } from '../src/loudness';

const VIDEO = 'InWdz6jxvos';
const response = (audioConfig: unknown, videoId = VIDEO) => ({ videoDetails: { videoId }, playerConfig: { audioConfig } });
const bridgeNode = () => Object.assign(new EventTarget(), { dataset: {} as Record<string, string | undefined> });

describe('trackLoudness', () => {
    it('reads the absolute loudness of the requested video', () => {
        expect(trackLoudness(response({ trackAbsoluteLoudnessLkfs: -6.21, perceptualLoudnessDb: -7 }), VIDEO)).toBe(-6.21);
    });
    it('falls back to the older perceptual field', () => {
        expect(trackLoudness(response({ perceptualLoudnessDb: -13.4 }), VIDEO)).toBe(-13.4);
    });
    it('ignores data that still describes the previous video', () => {
        expect(trackLoudness(response({ trackAbsoluteLoudnessLkfs: -6 }, '7aNW9hRKYA8'), VIDEO)).toBeNull();
    });
    it.each([undefined, null, {}, response(undefined), response({}), response({ trackAbsoluteLoudnessLkfs: '-6' }), response({ trackAbsoluteLoudnessLkfs: -Infinity })])(
        'returns null for unusable data %#', value => { expect(trackLoudness(value, VIDEO)).toBeNull(); });
});

describe('normalizedVolume', () => {
    // Loudness in LUFS of the element's output, given what the video measures.
    const heard = (volume: number, lufs: number) => lufs + 20 * Math.log10(normalizedVolume(volume, lufs));

    it('brings loud and quiet songs to the same level', () => {
        const levels = [-6.21, -9.36, -14, -15.95, -18].map(lufs => heard(.75, lufs));
        for (const level of levels) expect(level).toBeCloseTo(levels[0], 5);
    });
    it('still follows the requested volume', () => {
        expect(normalizedVolume(.5, -10)).toBeCloseTo(normalizedVolume(1, -10) / 2, 10);
        expect(normalizedVolume(0, -30)).toBe(0);
    });
    it('leaves the volume alone when the loudness is unknown', () => {
        expect(normalizedVolume(.75, null)).toBe(.75);
    });
    it('never exceeds the range the element accepts', () => {
        expect(normalizedVolume(1, -30)).toBe(1);
    });
    it('limits how far a nearly silent video is raised', () => {
        expect(normalizedVolume(.1, -60)).toBeCloseTo(.1995, 3);
    });
});

describe('loudness bridge', () => {
    it('answers synchronously for the requested video', () => {
        const node = bridgeNode();
        serveTrackLoudness(node, 'c', () => response({ trackAbsoluteLoudnessLkfs: -9.5 }));
        expect(requestTrackLoudness(node, 'c', VIDEO)).toBe(-9.5);
        expect(requestTrackLoudness(node, 'c', '7aNW9hRKYA8')).toBeNull();
    });
    it('is unknown before the bridge loads and when the player throws', () => {
        const node = bridgeNode();
        expect(requestTrackLoudness(node, 'c', VIDEO)).toBeNull();
        serveTrackLoudness(node, 'c', () => { throw new Error('not ready'); });
        expect(requestTrackLoudness(node, 'c', VIDEO)).toBeNull();
    });
    it('does not reuse an earlier answer', () => {
        const node = bridgeNode();
        node.dataset.karaokeLoudnessResponse = JSON.stringify({ videoId: VIDEO, value: -6 });
        expect(requestTrackLoudness(node, 'c', VIDEO)).toBeNull();
    });
});
