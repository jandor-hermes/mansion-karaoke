import { describe, expect, it, vi } from 'vitest';

import { PlayerTab, createControllerClient, createInitialPlayerState, type BrowserTabs, type PlayerState } from '../src';
import { desired } from './desired';

const videoA = 'M7lc1UVf-VE';
const videoB = 'dQw4w9WgXcQ';
const bootstrap = (url: string) => JSON.parse(decodeURIComponent(new URL(url).hash.slice('#karaoke='.length)));

describe('player tab', () => {
    it('switches a subsequent song in the existing document after verified content load', async () => {
        const state = createInitialPlayerState();
        const sendMessage = vi.fn(async (_tabId: number, message: { type: string; videoId?: string }) => {
            expect(state.itemId).toBe('i2');
            expect(state.videoId).toBe(videoB);
            return { ok: true, mode: 'yt-navigate', videoId: message.videoId, fullscreenRetained: true };
        });
        const tabs: BrowserTabs = { get: vi.fn().mockResolvedValue({ id: 41 }), create: vi.fn().mockResolvedValue({ id: 41 }), update: vi.fn().mockResolvedValue({ id: 41 }) };
        const player = new PlayerTab(state, tabs, sendMessage);
        const play = { commandId: 'c1', roomId: 'r1', itemId: 'i1', videoId: videoA, position: 4, pitchSemitones: 0 };

        await player.play(play);
        await player.play({ ...play, commandId: 'c2', itemId: 'i2', videoId: videoB, position: 7, pitchSemitones: 0 });

        expect(tabs.create).toHaveBeenCalledTimes(1);
        expect(sendMessage).toHaveBeenCalledWith(41, {
            type: 'loadVideo', commandId: 'c2', roomId: 'r1', itemId: 'i2', videoId: videoB, position: 7,
            presentation: true, volume: .75, paused: false, pitchSemitones: 0,
        });
        expect(tabs.update).not.toHaveBeenCalled();
        expect(state.tabId).toBe(41);
    });

    it('falls back to a full navigation with immutable karaoke bootstrap when same-document loading rejects', async () => {
        const tabs: BrowserTabs = { get: vi.fn().mockResolvedValue({ id: 41 }), create: vi.fn().mockResolvedValue({ id: 41 }), update: vi.fn().mockResolvedValue({ id: 41 }) };
        const state: PlayerState = { ...createInitialPlayerState(), tabId: 41, itemId: 'i1', videoId: videoA };
        const player = new PlayerTab(state, tabs, vi.fn().mockRejectedValue(new Error('content script unavailable')));

        await player.play({ commandId: 'c2', roomId: 'r1', itemId: 'i2', videoId: videoB, position: 7, pitchSemitones: 0 });

        const url = (tabs.update as ReturnType<typeof vi.fn>).mock.calls[0][1].url;
        expect(new URL(url).searchParams.get('v')).toBe(videoB);
        expect(bootstrap(url)).toMatchObject({ commandId: 'c2', roomId: 'r1', itemId: 'i2', videoId: videoB, position: 7, presentation: true, volume: .75, paused: false });
        expect(tabs.create).not.toHaveBeenCalled();
    });

    it('falls back to full navigation when same-document loading times out', async () => {
        vi.useFakeTimers();
        try {
            const tabs: BrowserTabs = { get: vi.fn().mockResolvedValue({ id: 41 }), create: vi.fn(), update: vi.fn().mockResolvedValue({ id: 41 }) };
            const state: PlayerState = { ...createInitialPlayerState(), tabId: 41 };
            const player = new PlayerTab(state, tabs, vi.fn(() => new Promise<never>(() => undefined)), undefined, 25);

            const routed = player.play({ commandId: 'c2', roomId: 'r1', itemId: 'i2', videoId: videoB, position: 7, pitchSemitones: 0 });
            await vi.advanceTimersByTimeAsync(25);
            await routed;

            const url = (tabs.update as ReturnType<typeof vi.fn>).mock.calls[0][1].url;
            expect(new URL(url).searchParams.get('v')).toBe(videoB);
            expect(bootstrap(url)).toMatchObject({ commandId: 'c2', itemId: 'i2', videoId: videoB });
        } finally { vi.useRealTimers(); }
    });

    it('tracks the dedicated window id for later fullscreen use', async () => {
        const tabs: BrowserTabs = { get: vi.fn().mockResolvedValue({ id: 9, windowId: 77 }), create: vi.fn().mockResolvedValue({ id: 9, windowId: 77 }), update: vi.fn().mockResolvedValue({ id: 9, windowId: 77 }) };
        const windows = { update: vi.fn().mockResolvedValue({ id: 77, state: 'fullscreen' }) };
        const state = createInitialPlayerState();
        const player = new PlayerTab(state, tabs, vi.fn());
        await player.play({ commandId: 'c1', roomId: 'r1', itemId: 'i1', videoId: videoB, position: 0, pitchSemitones: 0 });
        await player.fullscreen();
        expect(state.windowId).toBe(77);
        expect(windows.update).not.toHaveBeenCalled();
    });

    it('fullscreens the Firefox window and sends presentation mode to the content tab', async () => {
        const tabs: BrowserTabs = { get: vi.fn().mockResolvedValue({ id: 9, windowId: 77 }), create: vi.fn(), update: vi.fn(), sendMessage: vi.fn() };
        const windows = { update: vi.fn().mockResolvedValue({ id: 77, state: 'fullscreen' }) };
        const sendMessage = vi.fn().mockResolvedValue(undefined);
        const player = new PlayerTab({ ...createInitialPlayerState(), tabId: 9, windowId: 77 }, tabs, sendMessage, windows);
        await player.fullscreen();
        expect(sendMessage).toHaveBeenCalledWith(9, { type: 'fullscreen' });
        expect(windows.update).toHaveBeenCalledWith(77, { state: 'fullscreen' });
    });

    it('automatically fullscreens the Firefox window for every song', async () => {
        const tabs: BrowserTabs = { get: vi.fn(), create: vi.fn().mockResolvedValue({ id: 9, windowId: 77 }), update: vi.fn() };
        const windows = { update: vi.fn().mockResolvedValue({ id: 77, state: 'fullscreen' }) };
        const state = createInitialPlayerState();
        const player = new PlayerTab(state, tabs, vi.fn(), windows);

        await player.play({ commandId: 'c1', roomId: 'r1', itemId: 'i1', videoId: videoB, position: 0, pitchSemitones: 0 });

        expect(state.presentation).toBe(true);
        expect(bootstrap((tabs.create as ReturnType<typeof vi.fn>).mock.calls[0][0].url)).toMatchObject({ presentation: true });
        expect(windows.update).toHaveBeenCalledWith(77, { state: 'fullscreen' });
    });

    it('reports fullscreen failure when the player tab is unavailable', async () => {
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        const player = new PlayerTab(createInitialPlayerState(), { get: vi.fn(), create: vi.fn(), update: vi.fn() }, vi.fn());
        await player.fullscreen();
        expect(errorSpy).toHaveBeenCalledWith('[karaoke-player] fullscreen failed: player tab unavailable');
        errorSpy.mockRestore();
    });

    it('sends controls, then stopping clears the active identity and reports idle', async () => {
        const sendMessage = vi.fn().mockResolvedValue(undefined);
        const state: PlayerState = { ...createInitialPlayerState(), tabId: 9, commandId: 'active-command', roomId: 'r1', itemId: 'i1', videoId: videoB };
        const player = new PlayerTab(state, { get: vi.fn(), create: vi.fn(), update: vi.fn() }, sendMessage);

        await player.setPaused(true);
        await player.setPaused(false);
        await player.setVolume(.5);
        await player.stop();

        expect(sendMessage.mock.calls.map(([tab, message]) => [tab, message.type])).toEqual([[9, 'pause'], [9, 'resume'], [9, 'setVolume'], [9, 'skip']]);
        expect(state.status).toBe('idle');
        expect(state.commandId).toBeUndefined();
    });

    it('forgets the song even when the tab cannot be told to stop', async () => {
        const state: PlayerState = { ...createInitialPlayerState(), tabId: 9, commandId: 'active-command', roomId: 'r1', itemId: 'i1', videoId: videoB };
        const player = new PlayerTab(state, { get: vi.fn(), create: vi.fn(), update: vi.fn() }, vi.fn().mockRejectedValue(new Error('no tab')));
        await expect(player.stop()).rejects.toThrow('no tab');
        expect(state.commandId).toBeUndefined();
    });

    it('carries the song key into the same-document load', async () => {
        const sendMessage = vi.fn().mockResolvedValue({});
        const player = new PlayerTab({ ...createInitialPlayerState(), tabId: 9 }, { get: vi.fn().mockResolvedValue({ id: 9 }), create: vi.fn(), update: vi.fn() }, sendMessage);
        await player.play({ commandId: 'c1', roomId: 'r1', itemId: 'i1', videoId: videoB, position: 0, pitchSemitones: 2 });
        expect(sendMessage).toHaveBeenCalledWith(9, expect.objectContaining({ type: 'loadVideo', commandId: 'c1', pitchSemitones: 2 }));
    });
});

describe('loopback controller client', () => {
    const client = (body: unknown, status = 200) => {
        const fetcher = vi.fn<(url: string, init: { headers: Record<string, string> }) => Promise<Response>>(async () => new Response(status === 204 ? null : JSON.stringify(body), { status }));
        return { fetcher, ...createControllerClient({ baseUrl: 'http://127.0.0.1:3010/', token: 'session-token', fetcher: fetcher as never }) };
    };

    it('rejects a malformed or failed controller answer', async () => {
        await expect(client({ ...desired(), play: { commandId: 'c' } }).desiredState()).rejects.toThrow();
        await expect(client({ ...desired(), instanceId: undefined }).desiredState()).rejects.toThrow();
        await expect(client({}, 500).desiredState()).rejects.toThrow('500');
    });

    it('uses the configured loopback URL and session token for polling and events', async () => {
        const polling = client(desired());
        await expect(polling.desiredState()).resolves.toEqual(desired());
        expect(polling.fetcher.mock.calls[0][0]).toBe('http://127.0.0.1:3010/player');
        expect(polling.fetcher.mock.calls[0][1].headers.Authorization).toBe('Bearer session-token');
        const publishing = client(null, 204);
        await publishing.publish({ type: 'ready', commandId: 'command-1', roomId: 'r1', sequence: 1, timestamp: 2, itemId: 'i1', videoId: videoB });
        expect(publishing.fetcher.mock.calls[0][0]).toBe('http://127.0.0.1:3010/events');
    });
});
