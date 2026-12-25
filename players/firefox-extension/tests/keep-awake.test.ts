import { afterEach, beforeEach, expect, it, vi } from 'vitest';

let page: EventTarget & { visibilityState: string };
let locks: Array<{ released: boolean }>;
let request: ReturnType<typeof vi.fn>;
const settle = () => new Promise(resolve => setTimeout(resolve, 0));
const show = (visibilityState: string) => {
    page.visibilityState = visibilityState;
    // Firefox releases the lock of a hidden page.
    if (visibilityState === 'hidden') for (const lock of locks) lock.released = true;
    page.dispatchEvent(new Event('visibilitychange'));
};
/** The module remembers its lock, like the page it runs in. */
const load = async () => (await import('../src/keep-awake')).keepAwake;

beforeEach(() => {
    vi.resetModules();
    page = Object.assign(new EventTarget(), { visibilityState: 'visible' });
    locks = [];
    request = vi.fn(async () => { const lock = { released: false }; locks.push(lock); return lock; });
    vi.stubGlobal('document', page);
    vi.stubGlobal('navigator', { wakeLock: { request } });
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('holds one screen lock however often it is asked', async () => {
    const keepAwake = await load();
    keepAwake(); keepAwake();
    await settle();
    keepAwake();
    await settle();
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith('screen');
});

it('asks again when the page comes back', async () => {
    (await load())();
    await settle();
    show('hidden');
    await settle();
    expect(request).toHaveBeenCalledTimes(1);
    show('visible');
    await settle();
    expect(request).toHaveBeenCalledTimes(2);
});

it('waits for a page that starts hidden, as behind the first-launch terms', async () => {
    page.visibilityState = 'hidden';
    (await load())();
    await settle();
    expect(request).not.toHaveBeenCalled();
    show('visible');
    await settle();
    expect(request).toHaveBeenCalledTimes(1);
});

it('tries again after a refusal', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    request.mockRejectedValueOnce(new Error('refused'));
    const keepAwake = await load();
    keepAwake();
    await settle();
    keepAwake();
    await settle();
    expect(locks).toHaveLength(1);
});

it('does nothing in a Firefox without wake locks', async () => {
    vi.stubGlobal('navigator', {});
    const keepAwake = await load();
    expect(keepAwake).not.toThrow();
});
