import { afterEach, describe, expect, it } from 'vitest';
import { createControlPlane, type ControlPlane } from '../src/index.js';

const videoIds: Record<string, string> = {
    first: 'dQw4w9WgXcQ', second: 'M7lc1UVf-VE',
};
const canonicalVideoId = (value: string) => videoIds[value] ?? value;
const item = (videoId: string, itemId = `item-${videoId}`) => ({ videoId: canonicalVideoId(videoId), itemId });
let planes: ControlPlane[] = [];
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

describe('per-entry pitch state', () => {
    it('defaults queue item pitchSemitones to zero and exposes it in status', async () => {
        const plane = await start();
        await request(plane, '/queue', { method: 'POST', body: JSON.stringify(item('first')) });
        await request(plane, '/queue', { method: 'POST', body: JSON.stringify(item('second')) });
        const status = await json(await request(plane, '/status'));
        expect(status.current.pitchSemitones).toBe(0);
        expect(status.queue.map((entry: any) => entry.pitchSemitones)).toEqual([0]);
    });

    it('carries each entry pitch onto its play command', async () => {
        const plane = await start();
        await request(plane, '/queue', { method: 'POST', body: JSON.stringify({ ...item('first'), pitchSemitones: 2 }) });
        await request(plane, '/queue', { method: 'POST', body: JSON.stringify({ ...item('second'), pitchSemitones: -1 }) });
        const first = await json(await request(plane, '/command?after=0'));
        expect(first.command.type).toBe('play');
        expect(first.command.pitchSemitones).toBe(2);
        const ended = await request(plane, '/events', { method: 'POST', body: JSON.stringify({ type: 'ended', commandId: first.command.commandId, roomId: 'room-1', sequence: 1, timestamp: 2, itemId: 'item-first', videoId: videoIds.first }) });
        expect(ended.status).toBe(204);
        const second = await json(await request(plane, `/command?after=${first.sequence}`));
        expect(second.command).toMatchObject({ type: 'play', itemId: 'item-second', pitchSemitones: -1 });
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

    it('updates a pending entry without issuing any command', async () => {
        const plane = await start();
        await request(plane, '/queue', { method: 'POST', body: JSON.stringify(item('first')) });
        await request(plane, '/queue', { method: 'POST', body: JSON.stringify(item('second')) });
        const before = await json(await request(plane, '/command?after=0'));

        const response = await request(plane, '/control/pitch', { method: 'POST', body: JSON.stringify({ itemId: 'item-second', pitchSemitones: 3 }) });
        expect(response.status).toBe(200);
        const status = await json(await request(plane, '/status'));
        expect(status.queue[0].pitchSemitones).toBe(3);
        expect(status.activeCommand.pitchSemitones).toBe(0);
        const after = await json(await request(plane, `/command?after=${before.sequence}`));
        expect(after.command).toBeNull();
    });

    it('retunes the current song by updating the active command and issuing setPitch', async () => {
        const plane = await start();
        await request(plane, '/queue', { method: 'POST', body: JSON.stringify(item('first')) });
        const before = await json(await request(plane, '/command?after=0'));
        const playCommandId = before.command.commandId;

        const response = await request(plane, '/control/pitch', { method: 'POST', body: JSON.stringify({ itemId: 'item-first', pitchSemitones: -2 }) });
        expect(response.status).toBe(200);
        const status = await json(await request(plane, '/status'));
        expect(status.current.pitchSemitones).toBe(-2);
        expect(status.activeCommand.commandId).toBe(playCommandId);
        expect(status.activeCommand.pitchSemitones).toBe(-2);
        const next = await json(await request(plane, `/command?after=${before.sequence}`));
        expect(next.command).toMatchObject({ type: 'setPitch', itemId: 'item-first', pitchSemitones: -2, playCommandId });
        expect(next.command.commandId).not.toBe(playCommandId);
    });
});
