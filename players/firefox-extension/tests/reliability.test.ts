import { afterEach, expect, it, vi } from 'vitest';
import { startBackground } from '../src/background';
import { createControllerClient } from '../src';
import { enrichContentEvent } from '../src/events';
import { desired } from './desired';
const play = { commandId: 'generation', roomId: 'r', itemId: 'one', videoId: 'dQw4w9WgXcQ', position: 0, pitchSemitones: 0 };
const stops: Array<() => void> = [];
afterEach(() => { stops.splice(0).forEach(fn => fn()); vi.unstubAllGlobals(); });
function api() {
 return { tabs: { query: vi.fn().mockResolvedValue([]), get: vi.fn().mockResolvedValue({ id: 7 }), create: vi.fn().mockResolvedValue({ id: 7 }), update: vi.fn(), sendMessage: vi.fn().mockResolvedValue(undefined), onRemoved: { addListener: vi.fn() } }, runtime: { getURL: (p: string) => 'moz-extension://test/' + p, onMessage: { addListener: vi.fn() } }, storage: { local: { get: vi.fn().mockResolvedValue({ baseUrl: 'http://localhost:3010', token: 't' }), set: vi.fn() }, onChanged: { addListener: vi.fn() } } } as any;
}
const response = (value: unknown) => new Response(JSON.stringify(value));
it('rejects other tabs, subframes, wrong video and old generation before publishing', async () => {
 const browser = api(); const fetcher = vi.fn(async (url: any) => String(url).endsWith('/events') ? new Response(null, { status: 204 }) : response(desired({ play })));
 vi.stubGlobal('fetch', fetcher); const bg = await startBackground(browser); stops.push(bg.stop); await bg.poll();
 const listener = browser.runtime.onMessage.addListener.mock.calls[0][0];
 const event = { ...play, type: 'ended', position: 1 };
 for (const [data, sender] of [[event, { tab: { id: 88 }, frameId: 0 }], [event, { tab: { id: 7 }, frameId: 1 }], [{ ...event, commandId: 'old' }, { tab: { id: 7 }, frameId: 0 }], [{ ...event, videoId: 'M7lc1UVf-VE' }, { tab: { id: 7 }, frameId: 0 }]]) await listener(data, sender);
 expect(fetcher.mock.calls.some(([url]) => String(url).endsWith('/events'))).toBe(false);
 await listener(event, { tab: { id: 7 }, frameId: 0 });
 expect(fetcher.mock.calls.some(([url]) => String(url).endsWith('/events'))).toBe(true);
});
it('never assigns current identity to an uncorrelated content event', () => {
 expect(enrichContentEvent({ type: 'ended' }, play, 0, 1)).toBeNull();
});
it('retries terminal HTTP failures using an identical event and rejects exhausted delivery', async () => {
 const event = { ...play, type: 'ended' as const, sequence: 1, timestamp: 1 };
 const fetcher = vi.fn().mockResolvedValueOnce(new Response(null, { status: 500 })).mockResolvedValue(new Response(null, { status: 204 }));
 const client = createControllerClient({ baseUrl: 'http://localhost', token: 't', fetcher });
 await client.publish(event); expect(fetcher).toHaveBeenCalledTimes(2);
 expect(fetcher.mock.calls[0][1].body).toBe(fetcher.mock.calls[1][1].body);
 const fail = vi.fn(async () => new Response(null, { status: 500 }));
 await expect(createControllerClient({ baseUrl: 'http://localhost', token: 't', fetcher: fail }).publish(event)).rejects.toThrow();
 expect(fail).toHaveBeenCalledTimes(3);
});
