import { answerBridge, askBridge, type BridgeNode } from './bridge';
import { YOUTUBE_VIDEO_ID } from './load-video';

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
    answerBridge(node, channel, 'Playability', videoId => {
        const player = getPlayer();
        return unplayableReason(player.response, player.videoId, videoId);
    });
}

/** Content side. */
export function requestUnplayableReason(node: BridgeNode, channel: string, videoId: string): string | null {
    if (!YOUTUBE_VIDEO_ID.test(videoId)) return null;
    const reason = askBridge(node, channel, 'Playability', videoId);
    return typeof reason === 'string' && reason ? reason : null;
}
