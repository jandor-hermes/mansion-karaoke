import type { DesiredPlayerState } from '../../../packages/playback-protocol/src';

/** What GET /player answers, with defaults for an idle controller. */
export const desired = (overrides: Partial<DesiredPlayerState> = {}): DesiredPlayerState => ({
    instanceId: 'instance-1', play: null, paused: false, pauseRequests: 0, fullscreenRequests: 0, volume: .75,
    overlay: { current: null, next: null, playing: false }, ...overrides,
});
