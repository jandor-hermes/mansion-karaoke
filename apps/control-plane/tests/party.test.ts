import { describe, expect, it } from 'vitest';
import { Party, PartyError, type PartyOptions } from '../src/party.js';

const song = (itemId: string, requestedBy = itemId) => ({
    itemId,
    videoId: 'dQw4w9WgXcQ',
    requestedBy,
    pitchSemitones: 0,
});

function setup(options: Partial<PartyOptions> = {}) {
    const clock = { value: 1000 };
    const party = new Party({ roomId: 'r', now: () => clock.value, ...options });
    let sequence = 0;
    const report = (type: 'playing' | 'ended' | 'error', details = {}) => {
        const { commandId, itemId, videoId } = party.desiredPlayerState().play!;
        const event = {
            commandId,
            itemId,
            videoId,
            roomId: 'r',
            sequence: ++sequence,
            timestamp: 7,
        };
        party.handleEvent({ ...event, type, code: 'UNPLAYABLE', message: 'Broken', ...details });
    };
    return { party, clock, report };
}

describe('Party', () => {
    it('records what was cut short by every kind of replacement', () => {
        const { party } = setup();
        party.add(song('a'));
        party.add(song('b'));
        party.add(song('c'));
        party.playQueued('c');
        party.playNow(song('d'));
        party.skip('d');
        expect(party.desiredPlayerState().play).toMatchObject({ itemId: 'b' });
        expect(party.songs()).toMatchObject({
            current: { itemId: 'b' },
            history: [
                { itemId: 'd', reason: 'skipped' },
                { itemId: 'c', reason: 'replaced' },
                { itemId: 'a', reason: 'replaced' },
            ],
        });
    });

    it('counts a turn for the singer however the song was started', () => {
        const start: Record<string, (party: Party) => void> = {
            playNow: (party) => party.playNow(song('ann-1', 'Ann')),
            playQueued: (party) => {
                party.add(song('ann-1', 'Ann'));
                party.playQueued('ann-1');
            },
            skip: (party) => {
                party.add(song('ann-1', 'Ann'));
                party.skip();
            },
        };
        for (const [name, startAnn] of Object.entries(start)) {
            const { party } = setup();
            party.add(song('host'));
            startAnn(party);
            party.playNow(song('host-2', 'host'));
            party.add(song('up-next', 'Eve'));
            party.add(song('ann-2', 'Ann'));
            party.add(song('bob', 'Bob'));
            const queue = party.songs().queue.map((item) => item.itemId);
            expect(queue, name).toEqual(['up-next', 'bob', 'ann-2']);
        }
    });

    it('forgets the placement of a removed song', () => {
        const { party } = setup();
        for (const id of ['a', 'b', 'c']) party.add(song(id));
        party.move('c', 0);
        party.remove('c');
        expect(party.add(song('c'))).toMatchObject({ placement: 'auto' });
    });

    it('returns songs without scheduling details, and history without placement', () => {
        const { party, report } = setup();
        party.add(song('a'));
        expect(party.songs().current).toEqual({ ...song('a'), placement: 'auto' });
        report('ended');
        expect(party.songs().history).toEqual([{ ...song('a'), completedAt: 7, reason: 'ended' }]);
    });

    it('gives a restarted player the latest pitch', () => {
        const { party } = setup();
        party.add(song('a'));
        party.setPitch('a', 3);
        expect(party.desiredPlayerState().play).toMatchObject({ pitchSemitones: 3 });
    });

    it('tells missing songs from actions that do not fit the current song', () => {
        const { party } = setup();
        party.add(song('a'));
        const reasonFor = (action: () => void) => {
            try {
                action();
            } catch (error) {
                return error instanceof PartyError && error.reason;
            }
        };
        for (const action of [
            (id: string) => party.playQueued(id),
            (id: string) => party.remove(id),
            (id: string) => party.move(id, 0),
        ]) {
            expect(reasonFor(() => action('missing'))).toBe('not-found');
            expect(reasonFor(() => action('a'))).toBe('conflict');
        }
        expect(reasonFor(() => party.skip('missing'))).toBe('conflict');
    });

    it('waits for a connection check after the failure before it skips a song', async () => {
        const { party, clock, report } = setup({ checkOnline: async () => true });
        party.add(song('a'));
        party.add(song('b'));
        report('error');
        clock.value += 5_000;
        party.tick();
        expect(party.songs().current?.itemId).toBe('a');
        await new Promise((resolve) => setImmediate(resolve));
        party.tick();
        expect(party.songs().current?.itemId).toBe('b');
    });

    it('tells the player who sings now and who really sings next', () => {
        const { party, report } = setup();
        expect(party.desiredPlayerState().overlay).toEqual({ current: null, next: null, playing: false });
        party.add({ ...song('a1', 'Ann'), title: 'A1' });
        party.add({ ...song('a2', 'Ann'), title: 'A2' });
        party.add({ ...song('b1', 'Bob'), title: 'B1' });
        party.move('a2', 0);
        const next = party.snapshot().upcoming[0].itemId;
        const { overlay } = party.desiredPlayerState();
        expect(overlay).toMatchObject({ current: { title: 'A1', requestedBy: 'Ann' }, playing: true });
        report('ended');
        expect(party.songs().current).toMatchObject({ itemId: next, title: overlay.next?.title });
    });
});
