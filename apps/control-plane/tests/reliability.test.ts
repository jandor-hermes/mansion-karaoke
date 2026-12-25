import { afterEach, expect, it } from 'vitest';
import { createServer } from 'node:net';
import { createControlPlane, type ControlPlane } from '../src/index.js';
let plane: ControlPlane;
afterEach(async () => { await plane?.close(); });
async function setup(options: { now?: () => number; checkOnline?: () => Promise<boolean> } = {}) {
 plane = createControlPlane({ token: 't', roomId: 'r', ...options }); await plane.listen(0);
 return async (path: string, body?: unknown) => fetch(plane.url + path, { method: body === undefined ? 'GET' : 'POST', headers: { Authorization: 'Bearer t', 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
}
it('rejects listen when the requested port is occupied', async () => {
 const blocker = createServer().listen(0, '127.0.0.1');
 await new Promise<void>((resolve) => blocker.once('listening', resolve));
 const address = blocker.address();
 const port = typeof address === 'object' && address ? address.port : 0;
 plane = createControlPlane({ token: 't', roomId: 'r', bind: '127.0.0.1' });
 await expect(plane.listen(port)).rejects.toMatchObject({ code: 'EADDRINUSE' });
 await new Promise<void>((resolve, reject) => blocker.close((error) => error ? reject(error) : resolve()));
});
it('rejects noncanonical IDs atomically on every insertion route', async () => {
 const req = await setup();
 for (const path of ['/queue', '/queue/next', '/queue/play-now']) for (const item of [{ itemId: ' x', videoId: 'dQw4w9WgXcQ' }, { itemId: 'x', videoId: 'invalid' }, { itemId: ' ', videoId: 'dQw4w9WgXcQ' }]) expect((await req(path, item)).status).toBe(400);
 expect(await (await req('/status')).json()).toMatchObject({ current: null, queue: [], sequence: 0 });
});
it('exposes authoritative generation, observed state and conditional skip', async () => {
 const req = await setup();
 const initial = await (await req('/status')).json();
 expect(initial.instanceId).toEqual(expect.any(String));
 expect(initial.playback).toEqual({ state: 'idle', error: null, lastSeen: null, volume: .75, connected: false, skipping: false, offline: false });
 await req('/queue', { itemId: 'one', videoId: 'dQw4w9WgXcQ' });
 await req('/queue', { itemId: 'two', videoId: 'M7lc1UVf-VE' });
 const poll = await (await req('/command?after=0')).json();
 expect(poll.instanceId).toBe(initial.instanceId);
 const event = { type: 'playing', roomId: 'r', itemId: 'one', videoId: 'dQw4w9WgXcQ', commandId: poll.command.commandId, sequence: 1, timestamp: 1 };
 for (const wrong of [{ roomId: 'wrong' }, { videoId: 'M7lc1UVf-VE' }, { commandId: 'old' }, { itemId: 'two' }]) expect((await req('/events', { ...event, ...wrong, type: 'ended' })).status).toBe(409);
 expect((await req('/events', event)).status).toBe(204);
 expect((await (await req('/status')).json()).playback).toMatchObject({ state: 'playing', lastSeen: expect.any(Number) });
 await req('/events', { ...event, sequence: 2, type: 'error', code: 'AUTOPLAY', message: 'Blocked' });
 expect((await (await req('/status')).json()).playback).toMatchObject({ state: 'error', error: 'Blocked' });
 expect((await req('/control/skip', { expectedItemId: 'stale' })).status).toBe(409);
 expect((await req('/control/skip', { expectedItemId: 'one' })).status).toBe(204);
 expect((await req('/control/skip', { expectedItemId: 'one' })).status).toBe(409);
 expect((await (await req('/status')).json()).current.itemId).toBe('two');
});
it('marks a stalled loading generation as actionable after 30 seconds without advancing the queue', async () => {
 const now = { value: 1000 };
 const req = await setup({ now: () => now.value });
 await req('/queue', { itemId: 'one', videoId: 'dQw4w9WgXcQ' });
 now.value += 30_001;
 const status = await (await req('/status')).json();
 expect(status.playback).toMatchObject({ state: 'error', error: expect.stringContaining('30 seconds') });
 expect(status.current.itemId).toBe('one');
 expect((await req('/command?after=0')).status).toBe(200);
});
it('allows a late healthy event from the same generation to recover from loading timeout', async () => {
 const now = { value: 1000 };
 const req = await setup({ now: () => now.value });
 await req('/queue', { itemId: 'one', videoId: 'dQw4w9WgXcQ' });
 const { command } = await (await req('/command?after=0')).json();
 now.value += 30_001;
 await req('/status');
 expect((await req('/events', { ...command, type: 'playing', sequence: 1, timestamp: now.value })).status).toBe(204);
 expect((await (await req('/status')).json()).playback).toMatchObject({ state: 'playing', error: null });
});
it('keeps manual skip advancing normally after a loading timeout', async () => {
 const now = { value: 1000 };
 const req = await setup({ now: () => now.value });
 await req('/queue', { itemId: 'one', videoId: 'dQw4w9WgXcQ' });
 await req('/queue', { itemId: 'two', videoId: 'M7lc1UVf-VE' });
 now.value += 30_001;
 expect((await req('/control/skip', { expectedItemId: 'one' })).status).toBe(204);
 expect((await (await req('/status')).json()).current.itemId).toBe('two');
});
it('does not extend loading deadline for polls or ready events', async () => {
 const now = { value: 1000 };
 const req = await setup({ now: () => now.value });
 await req('/queue', { itemId: 'one', videoId: 'dQw4w9WgXcQ' });
 const { command } = await (await req('/command?after=0')).json();
 now.value += 20_000;
 await req('/command?after=0');
 await req('/events', { ...command, type: 'ready', sequence: 1, timestamp: now.value });
 now.value += 10_001;
 expect((await (await req('/status')).json()).playback.state).toBe('error');
});
it('does not let delayed lifecycle events overwrite newer playback and clears recovered errors', async () => {
 const req = await setup();
 await req('/queue', { itemId: 'one', videoId: 'dQw4w9WgXcQ' });
 const { command } = await (await req('/command?after=0')).json();
 const event = { ...command, sequence: 10, timestamp: 1, type: 'error', code: 'AUTOPLAY', message: 'Blocked' };
 await req('/events', event);
 await req('/events', { ...event, sequence: 12, type: 'playing' });
 expect((await req('/events', { ...event, sequence: 11, type: 'paused' })).status).toBe(409);
 expect((await (await req('/status')).json()).playback).toMatchObject({ state: 'playing', error: null });
});
it('ignores volume envelope overrides and applies terminal events idempotently', async () => {
 const req = await setup();
 await req('/queue', { itemId: 'one', videoId: 'dQw4w9WgXcQ' });
 const { command } = await (await req('/command?after=0')).json();
 await req('/control/volume', { volume: .4, type: 'skip', roomId: 'bad', commandId: 'evil' });
 expect((await (await req('/command?after=1')).json()).command).toMatchObject({ type: 'setVolume', roomId: 'r', volume: .4 });
 const event = { type: 'ended', roomId: 'r', itemId: 'one', videoId: command.videoId, commandId: command.commandId, sequence: 1, timestamp: 1 };
 expect((await req('/events', event)).status).toBe(204);
 expect((await req('/events', event)).status).toBe(204);
 const status = await (await req('/status')).json();
 expect(status.history).toHaveLength(1);
 expect(status.playback).toMatchObject({ state: 'ended', volume: .4 });
});

const failingSong = async (req: Awaited<ReturnType<typeof setup>>, code: string) => {
 const { activeCommand } = await (await req('/status')).json();
 expect((await req('/events', { ...activeCommand, type: 'error', code, message: 'This video is unavailable', sequence: 1, timestamp: 1 })).status).toBe(204);
};
it('skips a song that cannot play after a short delay', async () => {
 const now = { value: 1000 };
 const req = await setup({ now: () => now.value });
 await req('/queue', { itemId: 'one', videoId: 'dQw4w9WgXcQ' });
 await req('/queue', { itemId: 'two', videoId: 'M7lc1UVf-VE' });
 await failingSong(req, 'UNPLAYABLE');
 now.value += 4_999;
 expect(await (await req('/status')).json()).toMatchObject({ current: { itemId: 'one' }, playback: { state: 'error', error: 'This video is unavailable', skipping: true } });
 now.value += 1;
 expect(await (await req('/status')).json()).toMatchObject({ current: { itemId: 'two' }, playback: { state: 'loading', skipping: false }, history: [{ itemId: 'one', reason: 'failed' }] });
});
it('keeps a song that recovers before the skip', async () => {
 const now = { value: 1000 };
 const req = await setup({ now: () => now.value });
 await req('/queue', { itemId: 'one', videoId: 'dQw4w9WgXcQ' });
 await failingSong(req, 'MEDIA_ERROR_2');
 const { activeCommand } = await (await req('/status')).json();
 await req('/events', { ...activeCommand, type: 'playing', sequence: 2, timestamp: 2 });
 now.value += 60_000;
 expect(await (await req('/status')).json()).toMatchObject({ current: { itemId: 'one' }, playback: { state: 'playing' } });
});
it('leaves the queue alone when the player itself is the problem', async () => {
 const now = { value: 1000 };
 const req = await setup({ now: () => now.value });
 await req('/queue', { itemId: 'one', videoId: 'dQw4w9WgXcQ' });
 await failingSong(req, 'AUTOPLAY');
 now.value += 60_000;
 expect(await (await req('/status')).json()).toMatchObject({ current: { itemId: 'one' }, playback: { state: 'error', skipping: false } });
});
it('still skips an unavailable song when an autoplay error follows', async () => {
 const now = { value: 1000 };
 const req = await setup({ now: () => now.value });
 await req('/queue', { itemId: 'one', videoId: 'dQw4w9WgXcQ' });
 await failingSong(req, 'UNPLAYABLE');
 const { activeCommand } = await (await req('/status')).json();
 await req('/events', { ...activeCommand, type: 'error', code: 'AUTOPLAY', message: 'Blocked', sequence: 2, timestamp: 2 });
 now.value += 5_000;
 expect((await (await req('/status')).json()).current).toBeNull();
});
it('stops skipping after three failures in a row and resumes once a song plays', async () => {
 const now = { value: 1000 };
 const req = await setup({ now: () => now.value });
 for (const itemId of ['a', 'b', 'c', 'd', 'e', 'f']) await req('/queue', { itemId, videoId: 'dQw4w9WgXcQ' });
 for (const next of ['b', 'c', 'd']) {
  await failingSong(req, 'UNPLAYABLE'); now.value += 5_000;
  expect((await (await req('/status')).json()).current.itemId).toBe(next);
 }
 await failingSong(req, 'UNPLAYABLE'); now.value += 60_000;
 expect(await (await req('/status')).json()).toMatchObject({ current: { itemId: 'd' }, playback: { skipping: false } });
 await req('/control/skip', { expectedItemId: 'd' });
 const { activeCommand } = await (await req('/status')).json();
 await req('/events', { ...activeCommand, type: 'playing', sequence: 1, timestamp: 1 });
 await req('/control/skip', { expectedItemId: 'e' });
 await failingSong(req, 'UNPLAYABLE');
 expect((await (await req('/status')).json()).playback.skipping).toBe(true);
});
it('reports the player as connected until it has been silent for ten seconds', async () => {
 const now = { value: 1000 };
 const req = await setup({ now: () => now.value });
 const connected = async () => (await (await req('/status')).json()).playback.connected;
 expect(await connected()).toBe(false);
 await req('/command?after=0');
 now.value += 10_000;
 expect(await connected()).toBe(true);
 now.value += 1;
 expect(await connected()).toBe(false);
});
it('waits out an internet outage and then plays the same song again', async () => {
 const now = { value: 1000 }; let online = false;
 const req = await setup({ now: () => now.value, checkOnline: async () => online });
 await req('/queue', { itemId: 'one', videoId: 'dQw4w9WgXcQ' });
 await req('/queue', { itemId: 'two', videoId: 'M7lc1UVf-VE' });
 const before = (await (await req('/status')).json()).activeCommand.commandId;
 await failingSong(req, 'MEDIA_ERROR_2');
 for (let i = 0; i < 20; i++) { await req('/status'); now.value += 3_000; }
 expect(await (await req('/status')).json()).toMatchObject({ current: { itemId: 'one' }, history: [], playback: { state: 'error', offline: true, skipping: false } });
 online = true;
 now.value += 3_000; await req('/status');
 const status = await (await req('/status')).json();
 expect(status).toMatchObject({ current: { itemId: 'one' }, history: [], playback: { state: 'loading', offline: false } });
 expect(status.activeCommand).toMatchObject({ itemId: 'one' });
 expect(status.activeCommand.commandId).not.toBe(before);
});
it('still skips a broken song when the internet works', async () => {
 const now = { value: 1000 };
 const req = await setup({ now: () => now.value, checkOnline: async () => true });
 await req('/queue', { itemId: 'one', videoId: 'dQw4w9WgXcQ' });
 await req('/queue', { itemId: 'two', videoId: 'M7lc1UVf-VE' });
 await failingSong(req, 'UNPLAYABLE');
 await req('/status'); now.value += 5_000; await req('/status');
 expect(await (await req('/status')).json()).toMatchObject({ current: { itemId: 'two' }, history: [{ itemId: 'one', reason: 'failed' }] });
});
it('reports an outage while a song is stuck loading', async () => {
 const now = { value: 1000 };
 const req = await setup({ now: () => now.value, checkOnline: async () => false });
 await req('/queue', { itemId: 'one', videoId: 'dQw4w9WgXcQ' });
 now.value += 30_001; await req('/status');
 expect(await (await req('/status')).json()).toMatchObject({ current: { itemId: 'one' }, playback: { state: 'error', offline: true } });
});
