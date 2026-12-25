import { YOUTUBE_VIDEO_ID, type BridgeNode } from './load-video';

/** Every song is scaled to this level. YouTube aims for -14 but only turns loud
 * videos down; aiming lower lets most quiet ones match without a boost. */
export const TARGET_LUFS = -16;
/** Keeps a nearly silent video from jumping to full volume. */
export const MAX_BOOST_DB = 6;

/** YouTube's own measurement for this video, or null when it is absent or still describes another video. */
export function trackLoudness(playerResponse: unknown, videoId: string): number | null {
    const response = playerResponse as {
        videoDetails?: { videoId?: unknown };
        playerConfig?: { audioConfig?: { trackAbsoluteLoudnessLkfs?: unknown; perceptualLoudnessDb?: unknown } };
    } | null | undefined;
    if (response?.videoDetails?.videoId !== videoId) return null;
    const audio = response.playerConfig?.audioConfig;
    for (const value of [audio?.trackAbsoluteLoudnessLkfs, audio?.perceptualLoudnessDb]) {
        if (typeof value === 'number' && Number.isFinite(value)) return value;
    }
    return null;
}

/** Volume for the video element. Unknown loudness leaves the requested volume as it is. */
export function normalizedVolume(volume: number, lufs: number | null): number {
    if (lufs === null) return volume;
    const gainDb = Math.min(MAX_BOOST_DB, TARGET_LUFS - lufs);
    return Math.min(1, volume * 10 ** (gainDb / 20));
}

/** Page side: answers from the player, which content scripts cannot call. */
export function serveTrackLoudness(node: BridgeNode, channel: string, getPlayerResponse: () => unknown): void {
    node.addEventListener(`karaoke-loudness-request-${channel}`, () => {
        const videoId = node.dataset.karaokeLoudnessRequest ?? '';
        let lufs: number | null = null;
        try { lufs = trackLoudness(getPlayerResponse(), videoId); } catch { /* the player is not ready */ }
        node.dataset.karaokeLoudnessResponse = JSON.stringify({ videoId, lufs });
    });
}

/** Content side. DOM events dispatch synchronously, so the answer is there on
 * return; it is null until the page bridge has loaded. */
export function requestTrackLoudness(node: BridgeNode, channel: string, videoId: string): number | null {
    if (!YOUTUBE_VIDEO_ID.test(videoId)) return null;
    delete node.dataset.karaokeLoudnessResponse;
    node.dataset.karaokeLoudnessRequest = videoId;
    node.dispatchEvent(new Event(`karaoke-loudness-request-${channel}`));
    try {
        const response = JSON.parse(node.dataset.karaokeLoudnessResponse ?? 'null') as { videoId?: unknown; lufs?: unknown } | null;
        return response?.videoId === videoId && typeof response.lufs === 'number' && Number.isFinite(response.lufs) ? response.lufs : null;
    } catch { return null; }
}
