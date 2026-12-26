/** Requests from the content script to the page script, carried by a DOM node
 * both can see: JSON in its dataset, signalled by events. */
export type BridgeNode = EventTarget & { dataset: Record<string, string | undefined> };
export type BridgeName = 'Load' | 'Pitch' | 'PitchInspect' | 'Loudness' | 'Playability';

function wire(name: BridgeName, channel: string) {
    const event = `karaoke-${name.toLowerCase()}`;
    return {
        requestEvent: `${event}-request-${channel}`, requestKey: `karaoke${name}Request`,
        responseEvent: `${event}-response-${channel}`, responseKey: `karaoke${name}Response`,
    };
}

/** Content side. Resolves with the answer to this request; others are ignored. */
export function bridgeRequest(node: BridgeNode, channel: string, name: BridgeName, payload: object, timeoutMs: number, timeoutMessage: string): Promise<Record<string, unknown>> {
    const { requestEvent, requestKey, responseEvent, responseKey } = wire(name, channel);
    const requestId = globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    return new Promise((resolve, reject) => {
        const onResponse = () => {
            try {
                const response = JSON.parse(node.dataset[responseKey] ?? 'null') as { requestId?: unknown; result?: Record<string, unknown> } | null;
                if (response?.requestId !== requestId) return;
                clearTimeout(timeout);
                node.removeEventListener(responseEvent, onResponse);
                resolve(response.result ?? {});
            } catch { /* not an answer */ }
        };
        const timeout = setTimeout(() => {
            node.removeEventListener(responseEvent, onResponse);
            reject(new Error(timeoutMessage));
        }, timeoutMs);
        node.addEventListener(responseEvent, onResponse);
        node.dataset[requestKey] = JSON.stringify({ ...payload, requestId });
        node.dispatchEvent(new Event(requestEvent));
    });
}

/** Page side of bridgeRequest. A handler returning undefined sends no answer. */
export function serveBridge(node: BridgeNode, channel: string, name: BridgeName, handle: (request: Record<string, unknown>) => unknown): void {
    const { requestEvent, requestKey, responseEvent, responseKey } = wire(name, channel);
    node.addEventListener(requestEvent, () => {
        void (async () => {
            try {
                const request = JSON.parse(node.dataset[requestKey] ?? 'null') as Record<string, unknown> | null;
                if (!request || typeof request.requestId !== 'string') return;
                const result = await handle(request);
                if (result === undefined) return;
                node.dataset[responseKey] = JSON.stringify({ requestId: request.requestId, result });
                node.dispatchEvent(new Event(responseEvent));
            } catch { /* malformed page request has no authority */ }
        })();
    });
}

/** Content side, synchronous: DOM events dispatch immediately, so the answer is
 * there on return. Null until the page script has loaded. */
export function askBridge(node: BridgeNode, channel: string, name: BridgeName, videoId: string): unknown {
    const { requestEvent, requestKey, responseKey } = wire(name, channel);
    delete node.dataset[responseKey];
    node.dataset[requestKey] = videoId;
    node.dispatchEvent(new Event(requestEvent));
    try {
        const response = JSON.parse(node.dataset[responseKey] ?? 'null') as { videoId?: unknown; value?: unknown } | null;
        return response?.videoId === videoId ? response.value : null;
    } catch { return null; }
}

/** Page side of askBridge. */
export function answerBridge(node: BridgeNode, channel: string, name: BridgeName, answer: (videoId: string) => unknown): void {
    const { requestEvent, requestKey, responseKey } = wire(name, channel);
    node.addEventListener(requestEvent, () => {
        const videoId = node.dataset[requestKey] ?? '';
        let value: unknown = null;
        try { value = answer(videoId); } catch { /* the player is not ready */ }
        node.dataset[responseKey] = JSON.stringify({ videoId, value });
    });
}
