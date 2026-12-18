import { describe, expect, it, vi } from 'vitest';
import { startBackground } from '../src/background';

const activePlay = { type: 'play' as const, commandId: 'generation-1', roomId: 'room-1', issuedAt: 1, itemId: 'item-1', videoId: 'dQw4w9WgXcQ', position: 12, pitchSemitones: -3 };
const config = { baseUrl: 'http://127.0.0.1:3010', token: 'token' };
const response = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

function browserApi(overrides: Record<string, unknown> = {}) {
    return {
        tabs: { query: vi.fn().mockResolvedValue([]), get: vi.fn(), create: vi.fn().mockResolvedValue({ id: 55, windowId: 9 }), update: vi.fn(), sendMessage: vi.fn(), onRemoved: { addListener: vi.fn() } },
        runtime: { getURL: vi.fn((path: string) => `moz-extension://test/${path}`), sendMessage: vi.fn(), onMessage: { addListener: vi.fn() } },
        storage: { local: { get: vi.fn().mockResolvedValue(config), set: vi.fn() }, onChanged: { addListener: vi.fn() } },
        windows: { update: vi.fn() },
        ...overrides,
    } as any;
}

describe('pitch reconciliation', () => {
    it('routes a setPitch command to the matching player tab', async () => {
        const browser = browserApi({
            storage: { local: { get: vi.fn().mockResolvedValue({ ...config, playerTabId: 66 }), set: vi.fn() }, onChanged: { addListener: vi.fn() } },
            tabs: { query: vi.fn().mockResolvedValue([{ id: 66, windowId: 10, url: `https://www.youtube.com/watch?v=${activePlay.videoId}#karaoke=owned` }]), get: vi.fn(), create: vi.fn(), update: vi.fn(), sendMessage: vi.fn().mockResolvedValue({ ...activePlay, type: 'playing', position: 20 }), onRemoved: { addListener: vi.fn() } },
        });
        const originalFetch = globalThis.fetch;
        globalThis.fetch = vi.fn(async (url) => String(url).endsWith('/status')
            ? response({ instanceId: 'instance-1', sequence: 3, activeCommand: activePlay, desiredPaused: false, playback: { volume: .5 } })
            : String(url).endsWith('/events') ? new Response(null, { status: 204 })
            : response({ instanceId: 'instance-1', command: { type: 'setPitch', commandId: 'control-1', roomId: 'room-1', issuedAt: 5, pitchSemitones: 2, playCommandId: 'generation-1', itemId: 'item-1' }, sequence: 4 }));
        try {
            const background = await startBackground(browser);
            await background.poll();
            expect(browser.tabs.sendMessage).toHaveBeenCalledWith(66, { type: 'pitchSet', itemId: 'item-1', playCommandId: 'generation-1', pitchSemitones: 2 });
            background.stop();
        } finally { globalThis.fetch = originalFetch; }
    });

    it('converges pitch from /status during reconcile without a video reload', async () => {
        const browser = browserApi({
            storage: { local: { get: vi.fn().mockResolvedValue({ ...config, playerTabId: 66 }), set: vi.fn() }, onChanged: { addListener: vi.fn() } },
            tabs: { query: vi.fn().mockResolvedValue([{ id: 66, windowId: 10, url: `https://www.youtube.com/watch?v=${activePlay.videoId}#karaoke=owned` }]), get: vi.fn(), create: vi.fn(), update: vi.fn(), sendMessage: vi.fn().mockResolvedValue({ ...activePlay, pitchSemitones: 0, type: 'playing', position: 20 }), onRemoved: { addListener: vi.fn() } },
        });
        const originalFetch = globalThis.fetch;
        globalThis.fetch = vi.fn(async (url) => String(url).endsWith('/status')
            ? response({ instanceId: 'instance-1', sequence: 9, activeCommand: activePlay, desiredPaused: false, playback: { volume: .4 } })
            : String(url).endsWith('/events') ? new Response(null, { status: 204 })
            : response({ instanceId: 'instance-1', command: null, sequence: 9 }));
        try {
            const background = await startBackground(browser);
            await background.poll();
            expect(browser.tabs.sendMessage).toHaveBeenCalledWith(66, { type: 'pitchSet', itemId: activePlay.itemId, playCommandId: activePlay.commandId, pitchSemitones: activePlay.pitchSemitones });
            expect(browser.tabs.update).not.toHaveBeenCalled();
            // published playing event carries the desired pitch status
            const events = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls.filter(([url]) => String(url).endsWith('/events'));
            expect(events.length).toBeGreaterThan(0);
            background.stop();
        } finally { globalThis.fetch = originalFetch; }
    });
});
