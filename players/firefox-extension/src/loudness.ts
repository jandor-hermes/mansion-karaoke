import { answerBridge, askBridge, type BridgeNode } from './bridge';
import { YOUTUBE_VIDEO_ID } from './load-video';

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
    answerBridge(node, channel, 'Loudness', videoId => trackLoudness(getPlayerResponse(), videoId));
}

/** Content side. */
export function requestTrackLoudness(node: BridgeNode, channel: string, videoId: string): number | null {
    if (!YOUTUBE_VIDEO_ID.test(videoId)) return null;
    const lufs = askBridge(node, channel, 'Loudness', videoId);
    return typeof lufs === 'number' && Number.isFinite(lufs) ? lufs : null;
}
