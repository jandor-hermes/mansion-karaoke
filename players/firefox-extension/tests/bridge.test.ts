import { describe, expect, it } from 'vitest';
import { bridgeRequest, serveBridge, type BridgeNode } from '../src/bridge';

const bridgeNode = (): BridgeNode => Object.assign(new EventTarget(), { dataset: {} as Record<string, string | undefined> });
const request = (node: BridgeNode) => bridgeRequest(node, 'c', 'Pitch', { semitones: 2 }, 20, 'timed out');

describe('page bridge requests', () => {
    it('resolves with the served answer', async () => {
        const node = bridgeNode();
        serveBridge(node, 'c', 'Pitch', ({ semitones }) => ({ semitones }));
        await expect(request(node)).resolves.toEqual({ semitones: 2 });
    });
    it('times out without an answer to its own request', async () => {
        const node = bridgeNode();
        node.addEventListener('karaoke-pitch-request-c', () => {
            node.dataset.karaokePitchResponse = JSON.stringify({ requestId: 'another', result: {} });
            node.dispatchEvent(new Event('karaoke-pitch-response-c'));
        });
        await expect(request(node)).rejects.toThrow('timed out');
    });
});
