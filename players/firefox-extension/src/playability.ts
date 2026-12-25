import { YOUTUBE_VIDEO_ID, type BridgeNode } from './load-video';

/** YouTube's reason for refusing to play this video, or null while it is playable or not yet known.
 * Unavailable videos never raise a media error, so this is the only signal. */
export function unplayableReason(playerResponse: unknown, loadedVideoId: string | undefined, videoId: string): string | null {
    // The player drops the previous response as soon as it switches videos. On a
    // fresh page an unavailable video has a response but no ID anywhere.
    if (loadedVideoId && loadedVideoId !== videoId) return null;
    const response = playerResponse as {
        videoDetails?: { videoId?: unknown };
        playabilityStatus?: { status?: unknown; reason?: unknown };
    } | null | undefined;
    if (response?.videoDetails?.videoId !== undefined && response.videoDetails.videoId !== videoId) return null;
    const status = response?.playabilityStatus?.status;
    if (typeof status !== 'string' || status === 'OK') return null;
    const reason = response?.playabilityStatus?.reason;
    return typeof reason === 'string' && reason.trim() ? reason.trim() : 'This video cannot be played';
}

/** Page side: answers from the player, which content scripts cannot call. */
export function serveUnplayableReason(node: BridgeNode, channel: string, getPlayer: () => { response: unknown; videoId: string | undefined }): void {
    node.addEventListener(`karaoke-playability-request-${channel}`, () => {
        const videoId = node.dataset.karaokePlayabilityRequest ?? '';
        let reason: string | null = null;
        try {
            const player = getPlayer();
            reason = unplayableReason(player.response, player.videoId, videoId);
        } catch { /* the player is not ready */ }
        node.dataset.karaokePlayabilityResponse = JSON.stringify({ videoId, reason });
    });
}

/** Content side. Synchronous, like requestTrackLoudness. */
export function requestUnplayableReason(node: BridgeNode, channel: string, videoId: string): string | null {
    if (!YOUTUBE_VIDEO_ID.test(videoId)) return null;
    delete node.dataset.karaokePlayabilityResponse;
    node.dataset.karaokePlayabilityRequest = videoId;
    node.dispatchEvent(new Event(`karaoke-playability-request-${channel}`));
    try {
        const response = JSON.parse(node.dataset.karaokePlayabilityResponse ?? 'null') as { videoId?: unknown; reason?: unknown } | null;
        return response?.videoId === videoId && typeof response.reason === 'string' && response.reason ? response.reason : null;
    } catch { return null; }
}
