import { afterEach, describe, expect, it } from 'vitest';
import { createControlPlane, type ControlPlane } from '../src/index.js';

const videoIds: Record<string, string> = {
    first: 'dQw4w9WgXcQ', second: 'M7lc1UVf-VE',
};
const canonicalVideoId = (value: string) => videoIds[value] ?? value;
const item = (videoId: string, itemId = `item-${videoId}`) => ({ videoId: canonicalVideoId(videoId), itemId });
const planes: ControlPlane[] = [];
afterEach(async () => { await Promise.all(planes.splice(0).map((plane) => plane.close())); });

async function start() {
    const plane = createControlPlane({ token: 'test-token', roomId: 'room-1' });
    await plane.listen(0);
    planes.push(plane);
    return plane;
}

async function request(plane: ControlPlane, path: string, init: RequestInit = {}) {
    return fetch(`${plane.url}${path}`, {
        ...init,
        headers: { Authorization: 'Bearer test-token', 'Content-Type': 'application/json', ...(init.headers ?? {}) },
    });
}

async function json(response: Response) { return response.json() as Promise<any>; }
const player = async (plane: ControlPlane) => json(await request(plane, '/player'));

describe('per-entry pitch state', () => {
    it('defaults queue item pitchSemitones to zero and exposes it in status', async () => {
        const plane = await start();
        await request(plane, '/queue', { method: 'POST', body: JSON.stringify(item('first')) });
        await request(plane, '/queue', { method: 'POST', body: JSON.stringify(item('second')) });
        const status = await json(await request(plane, '/status'));
        expect(status.current.pitchSemitones).toBe(0);
        expect(status.queue.map((entry: any) => entry.pitchSemitones)).toEqual([0]);
    });

    it('tells the player the pitch of each song', async () => {
        const plane = await start();
        await request(plane, '/queue', { method: 'POST', body: JSON.stringify({ ...item('first'), pitchSemitones: 2 }) });
        await request(plane, '/queue', { method: 'POST', body: JSON.stringify({ ...item('second'), pitchSemitones: -1 }) });
        const first = await player(plane);
        expect(first.play.pitchSemitones).toBe(2);
        const ended = await request(plane, '/events', { method: 'POST', body: JSON.stringify({ type: 'ended', commandId: first.play.commandId, roomId: 'room-1', sequence: 1, timestamp: 2, itemId: 'item-first', videoId: videoIds.first }) });
        expect(ended.status).toBe(204);
        expect((await player(plane)).play).toMatchObject({ itemId: 'item-second', pitchSemitones: -1 });
    });

    it('rejects out-of-range, fractional, null, and nonnumeric pitchSemitones instead of clamping', async () => {
        const plane = await start();
        for (const pitchSemitones of [7, -7, 0.5, null, '2', Number.NaN]) {
            const response = await request(plane, '/queue', { method: 'POST', body: JSON.stringify({ ...item('first'), pitchSemitones }) });
            expect(response.status, String(pitchSemitones)).toBe(400);
        }
        expect((await json(await request(plane, '/status'))).current).toBeNull();
    });
});

describe('pitch control endpoint', () => {
    it('requires authentication', async () => {
        const plane = await start();
        expect((await fetch(`${plane.url}/control/pitch`, { method: 'POST' })).status).toBe(401);
    });

    it('rejects unknown items and invalid payloads', async () => {
        const plane = await start();
        await request(plane, '/queue', { method: 'POST', body: JSON.stringify(item('first')) });
        expect((await request(plane, '/control/pitch', { method: 'POST', body: JSON.stringify({ itemId: 'missing', pitchSemitones: 1 }) })).status).toBe(404);
        for (const pitchSemitones of [7, -7, 0.5, null, '2']) {
            const response = await request(plane, '/control/pitch', { method: 'POST', body: JSON.stringify({ itemId: 'item-first', pitchSemitones }) });
            expect(response.status, String(pitchSemitones)).toBe(400);
        }
        expect((await request(plane, '/control/pitch', { method: 'POST', body: JSON.stringify({ pitchSemitones: 1 }) })).status).toBe(400);
    });

    it('updates a waiting song without touching the player', async () => {
        const plane = await start();
        await request(plane, '/queue', { method: 'POST', body: JSON.stringify(item('first')) });
        await request(plane, '/queue', { method: 'POST', body: JSON.stringify(item('second')) });
        const before = await player(plane);

        const response = await request(plane, '/control/pitch', { method: 'POST', body: JSON.stringify({ itemId: 'item-second', pitchSemitones: 3 }) });
        expect(response.status).toBe(200);
        const status = await json(await request(plane, '/status'));
        expect(status.queue[0].pitchSemitones).toBe(3);
        expect(await player(plane)).toEqual(before);
    });

    it('retunes the current song without restarting it', async () => {
        const plane = await start();
        await request(plane, '/queue', { method: 'POST', body: JSON.stringify(item('first')) });
        const before = await player(plane);

        const response = await request(plane, '/control/pitch', { method: 'POST', body: JSON.stringify({ itemId: 'item-first', pitchSemitones: -2 }) });
        expect(response.status).toBe(200);
        const status = await json(await request(plane, '/status'));
        expect(status.current.pitchSemitones).toBe(-2);
        expect(await player(plane)).toEqual({ ...before, play: { ...before.play, pitchSemitones: -2 } });
    });
});
