import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CommandRouter, createInitialPlayerState } from '../src/index';

const tabs = { get: vi.fn(async () => ({ id: 5, windowId: 1 })), create: vi.fn(), update: vi.fn() };
const state = () => {
    const value = createInitialPlayerState();
    Object.assign(value, { tabId: 5, commandId: 'play-1', roomId: 'r', itemId: 'item-1', videoId: 'dQw4w9WgXcQ', status: 'playing' });
    return value;
};
const sendMessage = vi.fn(async (_id: number, _msg: unknown) => ({}));
beforeEach(() => sendMessage.mockClear());
const setPitch = (playCommandId: string, itemId = 'item-1', semitones = -3) => ({
    type: 'setPitch' as const, commandId: 'control-1', roomId: 'r', issuedAt: 1,
    pitchSemitones: semitones, playCommandId, itemId,
});

describe('setPitch command routing', () => {
    it('routes an authorized setPitch to the player tab without starting a new playback generation', async () => {
        const router = new CommandRouter(tabs as never, sendMessage);
        const playerState = state();
        await router.route(setPitch('play-1'), playerState);
        expect(sendMessage).toHaveBeenCalledWith(5, { type: 'pitchSet', itemId: 'item-1', playCommandId: 'play-1', pitchSemitones: -3 });
        expect(playerState.commandId).toBe('play-1');
        expect(playerState.status).toBe('playing');
        expect(playerState.pitchSemitones).toBe(-3);
    });

    it('ignores a setPitch for an old play generation without touching the tab', async () => {
        const router = new CommandRouter(tabs as never, sendMessage);
        const playerState = state();
        await router.route(setPitch('play-0'), playerState);
        expect(sendMessage).not.toHaveBeenCalled();
        expect(playerState.pitchSemitones).toBeUndefined();
    });

    it('ignores a setPitch targeting a different item', async () => {
        const router = new CommandRouter(tabs as never, sendMessage);
        await router.route(setPitch('play-1', 'item-2'), state());
        expect(sendMessage).not.toHaveBeenCalled();
    });
});

describe('play-carried pitch', () => {
    it('forwards the play command pitchSemitones to the same-document load path', async () => {
        const router = new CommandRouter(tabs as never, sendMessage);
        await router.route({ type: 'play', commandId: 'play-2', roomId: 'r', issuedAt: 2, itemId: 'item-2', videoId: 'aqz-KE-bpKQ', position: 0, pitchSemitones: 2 }, state());
        const load = sendMessage.mock.calls.at(-1)?.[1] as Record<string, unknown>;
        expect(load).toMatchObject({ type: 'loadVideo', commandId: 'play-2', pitchSemitones: 2 });
    });

    it('a play command without pitchSemitones loads with the default zero', async () => {
        const router = new CommandRouter(tabs as never, sendMessage);
        await router.route({ type: 'play', commandId: 'play-3', roomId: 'r', issuedAt: 3, itemId: 'item-3', videoId: 'aqz-KE-bpKQ', position: 0 }, state());
        const load = sendMessage.mock.calls.at(-1)?.[1] as Record<string, unknown>;
        expect(load.pitchSemitones).toBe(0);
    });
});
