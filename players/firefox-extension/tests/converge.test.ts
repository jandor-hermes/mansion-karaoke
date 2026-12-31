import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { DesiredPlayerState } from '../../../packages/playback-protocol/src';
import { startBackground } from '../src/background';
import { desired } from './desired';

const TAB = 7;
const first = { commandId: 'play-1', roomId: 'r', itemId: 'one', videoId: 'dQw4w9WgXcQ', position: 0, pitchSemitones: 0 };
const second = { ...first, commandId: 'play-2', itemId: 'two', videoId: 'M7lc1UVf-VE' };

let state: DesiredPlayerState;
let events: Array<{ type: string; code?: string; commandId: string }>;
let sendMessage: ReturnType<typeof vi.fn>;
let onRemoved: (id: number) => void;
let background: Awaited<ReturnType<typeof startBackground>>;

/** Messages to the player tab since the last call, without the overlay ones. */
const sent = () => {
    const messages = sendMessage.mock.calls.map(([, message]) => message).filter(({ type }) => type !== 'updateSingerOverlay');
    sendMessage.mockClear();
    return messages;
};
const poll = async (changes: Partial<DesiredPlayerState> = {}) => {
    state = { ...state, ...changes };
    await background.poll();
    return sent();
};

beforeEach(async () => {
    vi.useFakeTimers();
    state = desired();
    events = [];
    sendMessage = vi.fn(async (_tab: number, message: { type: string; videoId?: string }) =>
        message.type === 'loadVideo' ? { ok: true, mode: 'yt-navigate', videoId: message.videoId, fullscreenRetained: true } : undefined);
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: { body: string }) => {
        if (!url.endsWith('/events')) return new Response(JSON.stringify(state));
        events.push(JSON.parse(init.body));
        return new Response(null, { status: 204 });
    }));
    background = await startBackground({
        tabs: { query: async () => [], get: async () => ({ id: TAB, windowId: 1 }), create: async () => ({ id: TAB, windowId: 1 }), update: vi.fn(), sendMessage, onRemoved: { addListener: (listener: typeof onRemoved) => { onRemoved = listener; } } },
        runtime: { getURL: (path: string) => `moz-extension://test/${path}`, onMessage: { addListener() {} } },
        storage: { local: { get: async () => ({ baseUrl: 'http://127.0.0.1:3010', token: 't' }), set: async () => {} }, onChanged: { addListener() {} } },
        windows: { update: vi.fn() },
    } as never);
    background.stop();
    await background.poll();
    sent();
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it('sends nothing while nothing changes', async () => {
    await poll({ play: first });
    expect(await poll()).toEqual([]);
});

it('goes straight to the latest song, however many were missed', async () => {
    await poll({ play: first });
    expect(await poll({ play: second, volume: .4 })).toEqual([expect.objectContaining({ type: 'loadVideo', commandId: 'play-2', volume: .4 })]);
});

it('stops once when the queue runs out', async () => {
    await poll({ play: first });
    expect(await poll({ play: null })).toEqual([{ type: 'skip' }]);
    expect(await poll()).toEqual([]);
});

it('applies only what changed', async () => {
    await poll({ play: first });
    expect(await poll({ paused: true, pauseRequests: 1 })).toEqual([{ type: 'pause' }]);
    expect(await poll({ volume: .3 })).toEqual([{ type: 'setVolume', volume: .3 }]);
    expect(await poll({ play: { ...first, pitchSemitones: -2 } })).toEqual([{ type: 'pitchSet', itemId: 'one', playCommandId: 'play-1', pitchSemitones: -2 }]);
    expect(await poll({ fullscreenRequests: 1 })).toEqual([{ type: 'fullscreen' }]);
});

it('retries playback when Resume is pressed while already meant to be playing', async () => {
    await poll({ play: first });
    expect(await poll({ pauseRequests: 1 })).toEqual([{ type: 'resume' }]);
});

it('reports a failed control once and still applies later ones', async () => {
    await poll({ play: first });
    sendMessage.mockRejectedValueOnce(new Error('autoplay denied'));
    await poll({ pauseRequests: 1 });
    expect(events).toEqual([expect.objectContaining({ type: 'error', code: 'COMMAND_FAILED', commandId: 'play-1' })]);
    expect(await poll()).toEqual([]);
    expect(await poll({ play: null })).toEqual([{ type: 'skip' }]);
});

it.each([
    ['nothing answers', () => Promise.reject(new Error('Receiving end does not exist'))],
    ['the page being left answers', (message: { type: string }) => message.type === 'pitchSet' ? Promise.resolve({ ok: false, error: 'stale' }) : Promise.reject(new Error('No song is loaded'))],
])('keeps trying a new key and volume while the page loads and %s', async (_case, answer) => {
    await poll({ play: first });
    const ready = sendMessage.getMockImplementation()!;
    sendMessage.mockImplementation((_tab: number, message: { type: string }) => answer(message));
    await poll({ volume: .3, play: { ...first, pitchSemitones: 2 } });
    await poll();
    sendMessage.mockImplementation(ready);
    expect(await poll()).toEqual([{ type: 'setVolume', volume: .3 }, { type: 'pitchSet', itemId: 'one', playCommandId: 'play-1', pitchSemitones: 2 }]);
    expect(await poll()).toEqual([]);
    expect(events).toEqual([]);
});

const unreachable = () => sendMessage.mockRejectedValueOnce(new Error('Receiving end does not exist'));

it('retries pause after navigation', async () => {
    await poll({ play: first });
    unreachable();
    await poll({ paused: true, pauseRequests: 1 });
    expect(await poll()).toEqual([{ type: 'pause' }]);
    expect(await poll()).toEqual([]);
    expect(events).toEqual([]);
});

it('drops an undelivered pause when Resume or another song replaces it', async () => {
    await poll({ play: first });
    unreachable();
    await poll({ paused: true, pauseRequests: 1 });
    expect(await poll({ paused: false, pauseRequests: 2 })).toEqual([{ type: 'resume' }]);
    unreachable();
    await poll({ paused: true, pauseRequests: 3 });
    expect(await poll({ play: second, paused: false })).toEqual([expect.objectContaining({ type: 'loadVideo', commandId: 'play-2', paused: false })]);
    expect(await poll()).toEqual([]);
});

it('retries stop after skipping the last song', async () => {
    await poll({ play: first });
    unreachable();
    await poll({ play: null });
    expect(await poll()).toEqual([{ type: 'skip' }]);
    expect(await poll()).toEqual([]);
});

it('drops an undelivered stop when another song starts', async () => {
    await poll({ play: first });
    unreachable();
    await poll({ play: null });
    expect(await poll({ play: second })).toEqual([expect.objectContaining({ type: 'loadVideo', commandId: 'play-2' })]);
    expect(await poll()).toEqual([]);
});

it('takes over a tab that already plays the right song after the controller restarts', async () => {
    await poll({ play: first });
    sendMessage.mockResolvedValueOnce({ ...first, type: 'playing', position: 20 });
    const messages = await poll({ instanceId: 'instance-2', volume: .2, paused: true, play: { ...first, pitchSemitones: 3 } });
    expect(messages.map(({ type }) => type)).toEqual(['inspectPlayback', 'setVolume', 'pause', 'pitchSet']);
    expect(events).toEqual([expect.objectContaining({ type: 'playing', commandId: 'play-1' })]);
});

it('does not replay an old fullscreen request on first contact', async () => {
    expect((await poll({ instanceId: 'instance-2', fullscreenRequests: 4 })).map(({ type }) => type)).toEqual(['skip']);
});

it('reloads the song when the player tab was closed, even during a load', async () => {
    await poll({ play: first });
    onRemoved(TAB);
    expect(await poll()).toContainEqual(expect.objectContaining({ type: 'loadVideo', commandId: 'play-1' }));
    sendMessage.mockImplementationOnce(async () => { onRemoved(TAB); throw new Error('tab closed'); });
    await poll({ play: second });
    expect(await poll()).toContainEqual(expect.objectContaining({ type: 'loadVideo', commandId: 'play-2' }));
});
