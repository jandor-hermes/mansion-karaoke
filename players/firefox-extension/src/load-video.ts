import { bridgeRequest, type BridgeNode } from './bridge';

export const YOUTUBE_VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

export type LoadVideoCommand = { type: 'loadVideo'; videoId: string; position: number };
export type LoadVideoResult = {
    ok: boolean;
    mode?: 'yt-navigate' | 'player-api';
    videoId: string;
    fullscreenRetained: boolean;
    error?: string;
};

export function parseLoadVideoCommand(value: unknown): LoadVideoCommand | null {
    if (!value || typeof value !== 'object') return null;
    const candidate = value as Partial<LoadVideoCommand>;
    if (candidate.type !== 'loadVideo' || typeof candidate.videoId !== 'string' || !YOUTUBE_VIDEO_ID.test(candidate.videoId)) return null;
    if (typeof candidate.position !== 'number' || !Number.isFinite(candidate.position) || candidate.position < 0) return null;
    return { type: 'loadVideo', videoId: candidate.videoId, position: candidate.position };
}

export function requestPageLoad(
    node: BridgeNode,
    channel: string,
    value: unknown,
    timeoutMs = 7000,
): Promise<LoadVideoResult> {
    const command = parseLoadVideoCommand(value);
    if (!command) return Promise.reject(new Error('invalid loadVideo command'));
    if (!/^[A-Za-z0-9_-]+$/.test(channel)) return Promise.reject(new Error('invalid bridge channel'));
    return bridgeRequest(node, channel, 'Load', { videoId: command.videoId, position: command.position }, timeoutMs, 'page-bridge response timed out').then(answer => {
        const result = parseLoadVideoResult(answer);
        if (!result || result.videoId !== command.videoId) throw new Error('invalid page-bridge response');
        return result;
    });
}

export function parseLoadVideoResult(value: unknown): LoadVideoResult | null {
    if (!value || typeof value !== 'object') return null;
    const candidate = value as Partial<LoadVideoResult>;
    if (typeof candidate.ok !== 'boolean' || typeof candidate.videoId !== 'string' || !YOUTUBE_VIDEO_ID.test(candidate.videoId)) return null;
    if (typeof candidate.fullscreenRetained !== 'boolean') return null;
    if (candidate.ok && candidate.mode !== 'yt-navigate' && candidate.mode !== 'player-api') return null;
    if (candidate.mode !== undefined && candidate.mode !== 'yt-navigate' && candidate.mode !== 'player-api') return null;
    if (candidate.error !== undefined && typeof candidate.error !== 'string') return null;
    return {
        ok: candidate.ok,
        ...(candidate.mode ? { mode: candidate.mode } : {}),
        videoId: candidate.videoId,
        fullscreenRetained: candidate.fullscreenRetained,
        ...(candidate.error ? { error: candidate.error } : {}),
    };
}
