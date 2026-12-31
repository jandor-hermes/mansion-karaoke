/* global browser */
import { PlayerTab, createControllerClient, createInitialPlayerState, type BrowserWindows, type PlayerState } from './index';
import { enrichContentEvent, type ContentEvent } from './events';
import { CONFIG_KEYS, parseStoredConfig, type ExtensionConfig, type OverlaySettings } from './config';
import type { OverlayInfo } from './singer-overlay';
import type { DesiredPlayerState, Play, PlaybackEvent } from '../../../packages/playback-protocol/src';

export async function startBackground(browserApi: typeof browser, options?: ExtensionConfig) {
    const state: PlayerState = createInitialPlayerState();
    const windows = (browserApi as unknown as { windows?: BrowserWindows & { update(id: number, options: { state: 'fullscreen' } | { focused: boolean }): Promise<unknown> } }).windows;
    const stored = await browserApi.storage.local.get([...CONFIG_KEYS, 'playerTabId']) as Record<string, unknown>;
    const log = (...args: unknown[]) => console.info('[karaoke-player]', ...args);
    let activeConfig = options ?? parseStoredConfig(stored);
    const createPlayer = () => new PlayerTab(state, browserApi.tabs, (id, message) => browserApi.tabs.sendMessage(id, message), windows,
        8000, activeConfig.experiments.hostControlsFullscreen);
    let player = createPlayer();
    let overlaySettings: OverlaySettings = activeConfig.overlay;
    let client = activeConfig.token ? createControllerClient(activeConfig) : null;
    let eventSequence = Date.now();
    /** Last state handed to the player tab; null when the tab's own state is unknown. */
    let applied: DesiredPlayerState | null = null;
    let tabLost = false;
    /** The tab has not confirmed the last stop, so a song may still be playing there. */
    let stopPending = false;
    let timer: ReturnType<typeof setInterval> | null = null;
    let pollInFlight: Promise<void> | null = null;
    let surfaceReady: Promise<void> = Promise.resolve();
    const pending = new Map<string, PlaybackEvent>();

    const ensurePlayerSurface = async (activate = false) => {
        if (!client) return;
        if (state.tabId !== null) {
            try {
                const tab = await browserApi.tabs.get(state.tabId);
                if (tab.windowId !== undefined) state.windowId = tab.windowId;
                if (activate) {
                    await browserApi.tabs.update(state.tabId, { active: true });
                    if (state.windowId != null && windows) await windows.update(state.windowId, { focused: true });
                    log('focus', { tabId: state.tabId, windowId: state.windowId });
                }
                return;
            }
            catch { state.tabId = null; }
        }
        if (typeof browserApi.tabs.query !== 'function' || typeof browserApi.runtime.getURL !== 'function') return;
        const displayUrl = browserApi.runtime.getURL('display.html');
        const tabs = await browserApi.tabs.query({});
        const existing = tabs.find(tab => tab.id === stored.playerTabId && (tab.url === displayUrl || tab.url?.startsWith('https://www.youtube.com/watch')))
            ?? tabs.find(tab => tab.url === displayUrl || (tab.url?.startsWith('https://www.youtube.com/watch') && tab.url.includes('#karaoke=')));
        const tab = existing ?? await browserApi.tabs.create({ url: displayUrl, active: true });
        state.tabId = tab.id ?? null; state.windowId = tab.windowId ?? null;
        await browserApi.storage.local.set({ playerTabId: state.tabId });
        if (activate && existing && state.tabId !== null) {
            await browserApi.tabs.update(state.tabId, { active: true });
            if (state.windowId != null && windows) await windows.update(state.windowId, { focused: true });
            log('focus', { tabId: state.tabId, windowId: state.windowId });
        }
    };
    /** Last overlay info sent to the player tab, to avoid redundant messages. */
    let lastOverlayKey = '';
    const pushOverlay = async (overlay: DesiredPlayerState['overlay']) => {
        const info: OverlayInfo = { ...overlay, remainingSeconds: null };
        const key = JSON.stringify([info, overlaySettings]);
        if (key === lastOverlayKey || state.tabId === null) return;
        lastOverlayKey = key;
        try { await browserApi.tabs.sendMessage(state.tabId, { type: 'updateSingerOverlay', info, settings: overlaySettings }); }
        catch { lastOverlayKey = ''; /* tab reloading; retry on next poll */ }
    };
    const publish = async (event: PlaybackEvent) => {
        const target = client;
        if (!target) return;
        const key = `${event.commandId}:${event.sequence}`;
        if (event.type === 'ended' || event.type === 'error') {
            pending.set(key, event);
            if (pending.size > 32) pending.delete(pending.keys().next().value!);
        }
        try { await target.publish(event); pending.delete(key); }
        catch (error) { console.error('[karaoke-player] event delivery pending', error); }
    };
    /** Tried once; a failure is reported and later changes still go through. */
    const attempt = async (action: Promise<void>) => {
        try { await action; }
        catch (error) {
            console.error('[karaoke-player] command failed; later controls remain available', error);
            const event = enrichContentEvent({ ...state, type: 'error', code: 'COMMAND_FAILED', message: 'Playback command failed. Check Firefox autoplay, then Resume or Skip.' }, state, eventSequence, Date.now());
            if (event) { eventSequence = event.sequence; await publish(event); }
        }
    };
    const undelivered = new Set<string>();
    /** For commands that are safe to repeat. They fail while the page is still loading, so the next poll tries again. */
    const delivered = async (command: string, action: Promise<void>): Promise<boolean> => {
        try { await action; undelivered.delete(command); return true; }
        catch (error) {
            if (!undelivered.has(command)) log(`${command} not applied yet; trying again`, error);
            undelivered.add(command);
            return false;
        }
    };
    /** After an extension reload the tab may already be playing the right song: take it over without a reload. */
    const takeOver = async (play: Play, desired: DesiredPlayerState): Promise<boolean> => {
        if (state.tabId === null) return false;
        let observed: ContentEvent | null = null;
        try { observed = await browserApi.tabs.sendMessage(state.tabId, { type: 'inspectPlayback' }) as ContentEvent | null; } catch { /* extension reload needs a fresh document */ }
        if (observed?.commandId !== play.commandId || observed.videoId !== play.videoId || observed.roomId !== play.roomId || observed.itemId !== play.itemId) return false;
        player.adopt(play);
        await player.setVolume(desired.volume);
        await player.setPaused(desired.paused);
        await player.setPitch(play);
        const event = enrichContentEvent(observed, state, eventSequence, Date.now());
        if (event) { eventSequence = event.sequence; await publish(event); }
        return true;
    };
    const converge = async (desired: DesiredPlayerState) => {
        tabLost = false;
        const previous = applied?.instanceId === desired.instanceId ? applied : null;
        const { play } = desired;
        const settled = { ...desired };
        if (applied && !previous) pending.clear();
        if (!play) {
            Object.assign(state, { volume: desired.volume, desiredPaused: desired.paused });
            if (!previous || state.commandId || stopPending) stopPending = !await delivered('stop', player.stop());
        } else if (!previous || play.commandId !== state.commandId) {
            stopPending = false;
            log('load', { commandId: play.commandId, takeOver: !previous });
            Object.assign(state, { volume: desired.volume, desiredPaused: desired.paused });
            if (previous || !await takeOver(play, desired)) await attempt(player.play(play));
        } else {
            if (desired.pauseRequests !== previous.pauseRequests) {
                // Resume can be refused for good (autoplay), so only that is reported instead of repeated.
                if (!desired.paused) await attempt(player.setPaused(false));
                else if (!await delivered('pause', player.setPaused(true))) settled.pauseRequests = previous.pauseRequests;
            }
            if (desired.volume !== previous.volume && !await delivered('volume', player.setVolume(desired.volume))) settled.volume = previous.volume;
            if (play.pitchSemitones !== previous.play?.pitchSemitones && !await delivered('key', player.setPitch(play))) settled.play = previous.play;
        }
        if (previous && desired.fullscreenRequests !== previous.fullscreenRequests) await attempt(player.fullscreen());
        applied = tabLost ? null : settled;
    };
    const runPoll = async () => {
        if (!client) return;
        try {
            await surfaceReady;
            for (const event of [...pending.values()]) await publish(event);
            const desired = await client.desiredState();
            await converge(desired);
            await pushOverlay(desired.overlay);
        } catch (error) { console.error('[karaoke-player] controller poll failed', error); }
    };
    const poll = () => {
        if (pollInFlight) return pollInFlight;
        pollInFlight = runPoll().finally(() => { pollInFlight = null; });
        return pollInFlight;
    };
    const stop = () => { if (timer !== null) clearInterval(timer); timer = null; };
    const configure = (config: ExtensionConfig) => {
        const changed = config.baseUrl !== activeConfig.baseUrl || config.token !== activeConfig.token;
        if (!changed) return surfaceReady;
        stop();
        activeConfig = config;
        client = config.token ? createControllerClient(config) : null;
        player = createPlayer();
        applied = null; pending.clear(); lastOverlayKey = '';
        overlaySettings = config.overlay;
        surfaceReady = (pollInFlight ?? Promise.resolve()).then(() => ensurePlayerSurface());
        if (client) { timer = setInterval(() => void poll(), 750); void poll(); }
        return surfaceReady;
    };
    browserApi.runtime.onMessage.addListener(async (raw: unknown, sender?: { tab?: { id?: number }; frameId?: number }) => {
        if (!raw || typeof raw !== 'object') return;
        const message = raw as ContentEvent & { config?: unknown };
        if (message.type === 'startSession') {
            log('start-session received');
            // Configuration messages originate in extension pages, never a YouTube frame.
            if (sender?.tab && message.config === undefined) return;
            const config = parseStoredConfig(message.config);
            if (!config.token) return { ok: false, error: 'Enter an authorization token first.' };
            await configure(config); await ensurePlayerSurface(true);
            await browserApi.storage.local.set(config);
            const result = { ok: true, tabId: state.tabId };
            log('start-session result', result);
            return result;
        }
        if (!client) return;
        if (message.type === 'getJoinInfo') return client.joinInfo();
        if (sender?.tab?.id !== state.tabId || sender?.frameId !== 0) return;
        const event = enrichContentEvent(message, state, eventSequence, Date.now());
        if (event) { eventSequence = event.sequence; state.status = event.type === 'ready' ? 'loading' : event.type; await publish(event); }
        if (message.type === 'updateOverlayNow') {
            // Content script asks for an immediate overlay refresh (e.g. near-end visibility).
            lastOverlayKey = '';
            if (applied) await pushOverlay(applied.overlay);
        }
    });
    browserApi.storage.onChanged?.addListener((changes: Record<string, { newValue?: unknown }>) => {
        if (CONFIG_KEYS.some(key => key in changes)) void browserApi.storage.local.get(CONFIG_KEYS).then(value => {
            const config = parseStoredConfig(value);
            if (config.baseUrl !== activeConfig.baseUrl || config.token !== activeConfig.token) configure(config);
            else {
                if (JSON.stringify(config.experiments) !== JSON.stringify(activeConfig.experiments)) {
                    // Re-create the player so the presentation behavior follows the toggle live.
                    activeConfig = config;
                    player = createPlayer();
                    log('experiment toggled', { hostControlsFullscreen: config.experiments.hostControlsFullscreen });
                }
                if (JSON.stringify(config.overlay) !== JSON.stringify(overlaySettings)) {
                    overlaySettings = config.overlay; lastOverlayKey = '';
                    void poll();
                }
            }
        });
    });
    browserApi.tabs.onRemoved.addListener(id => { if (id === state.tabId) { state.tabId = null; applied = null; tabLost = true; surfaceReady = ensurePlayerSurface(); } });
    if (client) { surfaceReady = ensurePlayerSurface(); timer = setInterval(() => void poll(), 750); void poll(); }
    return { state, poll, stop, configure };
}

/** Bring the player tab to the front once. Firefox's first-launch terms screen
 * blocks tab switching, and media in a never-shown tab does not play. */
export async function showPlayerTab(browserApi: typeof browser, tabId: () => number | null, retryMs = 1000): Promise<void> {
    for (;;) {
        const id = tabId();
        if (id !== null) {
            try {
                if ((await browserApi.tabs.get(id)).active) break;
                await browserApi.tabs.update(id, { active: true });
            } catch { /* the background replaces a closed player tab */ }
        }
        await new Promise(resolve => setTimeout(resolve, retryMs));
    }
    const blank = (await browserApi.tabs.query({})).filter(tab => tab.url === 'about:blank' && tab.id !== tabId());
    for (const tab of blank) if (tab.id !== undefined) await browserApi.tabs.remove(tab.id);
}

/** The host app writes this into its copy of the extension (host-config.js), so nobody types it. */
export async function startFromHost(browserApi: typeof browser, hostConfig: { baseUrl: string; token: string } | undefined) {
    if (hostConfig) await browserApi.storage.local.set(hostConfig);
    const background = await startBackground(browserApi);
    if (hostConfig) void showPlayerTab(browserApi, () => background.state.tabId);
    return background;
}
if (typeof browser !== 'undefined') void startFromHost(browser, (globalThis as { mansionHostConfig?: { baseUrl: string; token: string } }).mansionHostConfig);
