import { afterEach, describe, expect, it, vi } from 'vitest';
import { startBackground } from '../src/background';

const stored = {
    baseUrl: 'http://127.0.0.1:3010', token: 'token',
    overlay: { nowSinging: false, upNextSeconds: 45, upNextAlways: true },
    experiments: { hostControlsFullscreen: true },
};
/** Like Firefox, returns only the requested keys. */
const get = async (keys: string[]) => Object.fromEntries(Object.entries(stored).filter(([key]) => keys.includes(key)));

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

describe('saved settings', () => {
    it('apply to the background from startup', async () => {
        const browser = {
            tabs: { query: vi.fn(async () => []), get: vi.fn(async () => ({ id: 55, windowId: 9 })), create: vi.fn(async () => ({ id: 55, windowId: 9 })), update: vi.fn(), sendMessage: vi.fn(), onRemoved: { addListener: vi.fn() } },
            runtime: { getURL: (path: string) => `moz-extension://test/${path}`, onMessage: { addListener: vi.fn() } },
            storage: { local: { get, set: vi.fn() }, onChanged: { addListener: vi.fn() } },
            windows: { update: vi.fn() },
        };
        const play = { type: 'play', commandId: 'c', roomId: 'r', issuedAt: 1, itemId: 'i', videoId: 'dQw4w9WgXcQ' };
        vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(url.endsWith('/status')
            ? { instanceId: 'a', sequence: 1, activeCommand: play, playback: { volume: .75 } }
            : { instanceId: 'a', sequence: 1, command: null }))));
        const background = await startBackground(browser as never);
        await background.poll();
        background.stop();
        expect(browser.tabs.sendMessage).toHaveBeenCalledWith(55, expect.objectContaining({ type: 'updateSingerOverlay', settings: stored.overlay }));
        expect(browser.windows.update).not.toHaveBeenCalledWith(9, { state: 'fullscreen' });
    });

    it.each(['popup', 'options'])('are shown on the %s page', async page => {
        const inputs = new Map<string, { value: string; checked: boolean; addEventListener(): void }>();
        const input = (selector: string) => {
            if (!inputs.has(selector)) inputs.set(selector, { value: '', checked: false, addEventListener: () => {} });
            return inputs.get(selector)!;
        };
        vi.stubGlobal('document', { querySelector: input });
        vi.stubGlobal('browser', { storage: { local: { get } } });
        await import(`../src/${page}.ts`);
        await vi.waitFor(() => expect(input('#token').value).toBe('token'));
        expect(input('#overlay-up-next-seconds').value).toBe('45');
        expect(input('#exp-host-fullscreen').checked).toBe(true);
    });
});
