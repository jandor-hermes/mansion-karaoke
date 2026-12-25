import { desiredPlayerStateSchema, playbackEventSchema, type DesiredPlayerState, type Play, type PlaybackEvent } from '../../../packages/playback-protocol/src';
import { parseLoadVideoResult, type LoadVideoCommand } from './load-video';

export type PlayerStatus = 'idle' | 'loading' | 'playing' | 'paused' | 'ended' | 'error';
export type PlaybackIdentity = { commandId: string; roomId: string; itemId: string; videoId: string };
export type PlayerState = Partial<PlaybackIdentity> & { tabId: number | null; windowId?: number | null; status: PlayerStatus; presentation?: boolean; volume?: number; desiredPaused?: boolean; pitchSemitones?: number };
export type BrowserTabs = { get(id: number): Promise<{ id?: number; windowId?: number }>; create(options: { url: string; active: boolean }): Promise<{ id?: number; windowId?: number }>; update(id: number, options: { url?: string; active?: boolean }): Promise<unknown>; sendMessage?: (tabId: number, message: unknown) => Promise<unknown> };
export type BrowserWindows = { update(id: number, options: { state: 'fullscreen' }): Promise<unknown> };
export type ContentCommand =
    | { type: 'pause' | 'resume' | 'fullscreen' | 'skip' }
    | { type: 'setVolume'; volume: number }
    | { type: 'pitchSet'; itemId: string; playCommandId: string; pitchSemitones: number }
    | (LoadVideoCommand & PlaybackIdentity & { presentation?: boolean; volume?: number; paused?: boolean; pitchSemitones?: number });
export type SendMessage = (tabId: number, message: ContentCommand) => Promise<unknown>;
export const createInitialPlayerState = (): PlayerState => ({ tabId: null, windowId: null, status: 'idle', volume: .75 });
const debug = (...args: unknown[]) => console.debug('[karaoke-player]', ...args);

/** Drives the player tab. Each method updates `state` first, so events from a
 * replaced song are recognised as stale even when messaging the tab fails. */
export class PlayerTab {
    constructor(private readonly state: PlayerState, private readonly tabs: BrowserTabs, private readonly sendMessage: SendMessage = async () => undefined,
        private readonly windows?: BrowserWindows, private readonly loadTimeoutMs = 8000,
        /** Experimental: when true, playing a song leaves presentation alone; the host requests fullscreen instead. */
        private readonly hostControlsPresentation = false) {}

    private async sendLoadVideo(tabId: number, message: ContentCommand): Promise<unknown> {
        let timeout: ReturnType<typeof setTimeout> | undefined;
        try {
            return await Promise.race([this.sendMessage(tabId, message), new Promise<never>((_, reject) => {
                timeout = setTimeout(() => reject(new Error('same-document load timed out')), this.loadTimeoutMs);
            })]);
        } finally { if (timeout !== undefined) clearTimeout(timeout); }
    }

    private async send(message: ContentCommand): Promise<unknown> {
        return this.state.tabId === null ? undefined : this.sendMessage(this.state.tabId, message);
    }

    private async fullscreenWindow(): Promise<void> {
        if (this.state.windowId != null && this.windows) await this.windows.update(this.state.windowId, { state: 'fullscreen' });
    }

    /** Take on a song without loading it. */
    adopt({ commandId, roomId, itemId, videoId, pitchSemitones }: Play): void {
        Object.assign(this.state, { commandId, roomId, itemId, videoId, pitchSemitones });
    }

    async play(play: Play): Promise<void> {
        const { state } = this;
        const presentation = !this.hostControlsPresentation;
        this.adopt(play);
        state.status = 'loading';
        state.presentation ||= presentation;
        // Immutable document bootstrap: old documents cannot ask for a new identity.
        const bootstrap = { ...play, presentation, volume: state.volume ?? .75, paused: state.desiredPaused ?? false };
        const url = `https://www.youtube.com/watch?v=${play.videoId}#karaoke=${encodeURIComponent(JSON.stringify(bootstrap))}`;
        if (state.tabId !== null) {
            try {
                const existing = await this.tabs.get(state.tabId);
                state.windowId = existing.windowId ?? state.windowId ?? null;
            } catch { state.tabId = null; }
        }
        if (state.tabId === null) {
            const tab = await this.tabs.create({ url, active: true });
            state.tabId = tab.id ?? null; state.windowId = tab.windowId ?? null;
            debug('play navigation created', { commandId: play.commandId, tabId: state.tabId, windowId: state.windowId });
            if (presentation) await this.fullscreenWindow().catch(error => console.error('[karaoke-player] Firefox window fullscreen failed', error));
            return;
        }
        let loaded = false;
        try {
            const result = parseLoadVideoResult(await this.sendLoadVideo(state.tabId, { type: 'loadVideo', ...bootstrap }));
            loaded = result?.ok === true && result.videoId === play.videoId;
            if (loaded) debug('play applied in existing document', { commandId: play.commandId, videoId: play.videoId, mode: result?.mode });
        } catch (error) { debug('same-document load failed; using full navigation', { error }); }
        if (!loaded) {
            await this.tabs.update(state.tabId, { url, active: true });
            debug('play full navigation applied', { commandId: play.commandId, tabId: state.tabId });
        }
        if (presentation) await this.fullscreenWindow();
    }

    async stop(): Promise<void> {
        const { state } = this;
        delete state.commandId; delete state.itemId; delete state.videoId; delete state.roomId; delete state.pitchSemitones;
        state.status = 'idle';
        await this.send({ type: 'skip' });
    }

    async setPaused(paused: boolean): Promise<void> {
        this.state.desiredPaused = paused;
        await this.send({ type: paused ? 'pause' : 'resume' });
    }

    async setVolume(volume: number): Promise<void> {
        this.state.volume = volume;
        await this.send({ type: 'setVolume', volume });
    }

    async setPitch({ itemId, commandId, pitchSemitones }: Play): Promise<void> {
        this.state.pitchSemitones = pitchSemitones;
        const answer = await this.send({ type: 'pitchSet', itemId, playCommandId: commandId, pitchSemitones }) as { error?: string } | undefined;
        // The page being left still answers while the next one loads.
        if (answer?.error) throw new Error(answer.error);
    }

    async fullscreen(): Promise<void> {
        this.state.presentation = true;
        if (this.state.tabId === null) { console.error('[karaoke-player] fullscreen failed: player tab unavailable'); return; }
        try { await this.send({ type: 'fullscreen' }); }
        catch (error) { console.error('[karaoke-player] video presentation failed', error); }
        await this.fullscreenWindow();
    }
}

export function createControllerClient(options: { baseUrl: string; token: string; fetcher?: typeof fetch }) {
    const baseUrl = options.baseUrl.replace(/\/$/, '');
    const fetcher = options.fetcher ?? fetch;
    const headers = { Authorization: `Bearer ${options.token}`, 'Content-Type': 'application/json' };
    const request = (path: string, init: RequestInit = {}) => fetcher(`${baseUrl}${path}`, { headers, cache: 'no-store', signal: AbortSignal.timeout(5000), ...init });
    return {
        async joinInfo() {
            const response = await request('/join-info');
            if (!response.ok) throw new Error(`Join info failed: ${response.status}`);
            const payload = await response.json();
            if (typeof payload?.joinUrl !== 'string') throw new Error('Malformed join info response');
            return payload as { joinUrl: string };
        },
        async desiredState(): Promise<DesiredPlayerState> {
            const response = await request('/player');
            if (!response.ok) throw new Error(`Controller poll failed: ${response.status}`);
            return desiredPlayerStateSchema.parse(await response.json());
        },
        async publish(event: PlaybackEvent) {
            const body = JSON.stringify(playbackEventSchema.parse(event));
            const attempts = event.type === 'ended' || event.type === 'error' ? 3 : 1;
            for (let attempt = 0; attempt < attempts; attempt++) {
                let retryable = true;
                try {
                    const response = await request('/events', { method: 'POST', body });
                    if (response.ok || response.status === 409) return;
                    retryable = response.status >= 500 || response.status === 429;
                    throw new Error(`Event publish failed: ${response.status}`);
                } catch (error) {
                    if (!retryable || attempt === attempts - 1) throw error;
                    await new Promise(resolve => setTimeout(resolve, 100 * 2 ** attempt));
                }
            }
        },
    };
}
