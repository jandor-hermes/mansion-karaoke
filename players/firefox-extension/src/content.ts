/* global browser */
import { applyPresentation, clickYouTubeFullscreenButton, logPresentationDiagnostics, presentationMessage, activateTheaterMode } from './presentation';
import { bridgeRequest } from './bridge';
import { parseLoadVideoCommand, requestPageLoad } from './load-video';
import { installJoinQr } from './join-qr';
import { keepAwake } from './keep-awake';
import { hideSingerOverlay, installSingerOverlay, showSingerOverlay, updateSingerOverlay, type OverlayInfo } from './singer-overlay';
import type { OverlaySettings } from './config';
import { playSchema } from '../../../packages/playback-protocol/src';
import type { PlaybackIdentity } from './index';
import { clampSemitones } from './pitch/pitch-messages';
import { normalizedVolume, requestTrackLoudness } from './loudness';
import { requestUnplayableReason } from './playability';

type Session = PlaybackIdentity & { position: number; presentation?: boolean; volume?: number; paused?: boolean; pitchSemitones?: number };
const video = () => document.querySelector('video') as HTMLVideoElement | null;
export function classifyYouTubeError(documentLike: { body?: { innerText?: string } | null }, element: HTMLVideoElement): { code: string; message: string } {
    const mediaCode = element.error?.code;
    if (mediaCode) return { code: `MEDIA_ERROR_${mediaCode}`, message: element.error?.message || 'Video playback error' };
    if (/video unavailable/i.test(documentLike.body?.innerText ?? '')) return { code: 'PAGE_UNAVAILABLE_TEXT', message: 'YouTube page reports video unavailable. Choose another video or Skip.' };
    return { code: 'MEDIA_ERROR', message: 'Video playback error. Check Firefox or Skip.' };
}
function sessionFrom(raw: unknown): Session | null {
    if (!raw || typeof raw !== 'object') return null;
    const value = raw as Record<string, unknown>;
    const parsed = playSchema.safeParse(value);
    if (!parsed.success) return null;
    const { commandId, roomId, itemId, videoId, position } = parsed.data;
    return { commandId, roomId, itemId, videoId, position, pitchSemitones: typeof value.pitchSemitones === 'number' && Number.isInteger(value.pitchSemitones) ? value.pitchSemitones : 0, presentation: value.presentation === true, paused: value.paused === true,
        volume: typeof value.volume === 'number' && value.volume >= 0 && value.volume <= 1 ? value.volume : .75 };
}
export function installYouTubeContentScript(send: (event: unknown) => void = event => { void browser.runtime.sendMessage(event).catch(console.error); }) {
    let session: Session | null = null;
    try { session = sessionFrom(JSON.parse(decodeURIComponent(location.hash.replace(/^#karaoke=/, '')))); } catch { /* an ordinary YouTube tab has no authority */ }
    const persistSession = () => {
        if (!session) return;
        history.replaceState(history.state, '', `/watch?v=${session.videoId}#karaoke=${encodeURIComponent(JSON.stringify(session))}`);
    };
    let armed = false, retired = false, joinUrl = '', loading = false;
    /** A load failed here, so the background is opening the song in a new document. */
    let leaving = false;
    let playAttempts = 0, playInFlight = false;
    let loadGeneration = 0;
    let playRetry: ReturnType<typeof setTimeout> | undefined;
    const MAX_PLAY_ATTEMPTS = 4;
    const adShowing = () => !!document.querySelector('.ad-showing, .ad-interrupting');
    // Pitch opt-in identity: only respond to pitchDebug when explicitly enabled for this tab
    let pitchEnabled = false;
    let pitchVideoId: string | null = null;
    // Server-authorized pitch (pitchSet / play-carried). Independent of the debug
    // opt-in; carries the same retirement/reset lifecycle.
    let serverPitch = false;
    const requestPitchChange = (semitones: number) => bridgeRequest(bridgeNode, channel, 'Pitch', { semitones },
        semitones === 0 ? 3000 : 30000, 'pitch bridge response timed out');
    /** False until the page script can take requests. */
    let bridgeReady = false;
    /** Pitch is nonterminal: a failure plays the song in its original key, never as an item error. */
    const applyServerPitch = async (semitones: number): Promise<boolean> => {
        serverPitch = true;
        try { await requestPitchChange(semitones); return true; }
        catch (error) { console.warn('[karaoke-player] server pitch apply failed (bypassed)', error); return false; }
    };
    const inspectPitchStatus = async () => {
        // Identity as of the request, not the response.
        const identity = { loadGeneration, videoId: session?.videoId ?? '', itemId: session?.itemId ?? '', commandId: session?.commandId ?? '' };
        return { ...await bridgeRequest(bridgeNode, channel, 'PitchInspect', {}, 3000, 'pitch inspect timed out'), ...identity };
    };
    async function retirePitchExperiment(): Promise<Record<string, unknown> | null> {
        const active = pitchEnabled || serverPitch;
        pitchEnabled = false;
        pitchVideoId = null;
        serverPitch = false;
        return active ? requestPitchChange(0) : null;
    }
    // Singer overlay state: labels arrive from the background poll; the
    // remaining-time visibility for the timed "Up next" card is computed
    // locally on every timeupdate so it appears exactly when configured.
    let overlaySettings: OverlaySettings | null = null;
    let overlayInfo: OverlayInfo = { current: null, next: null, playing: false, remainingSeconds: null };
    const renderOverlay = () => {
        const element = video();
        if (!element) return;
        if (adShowing()) { hideSingerOverlay(document); return; }
        showSingerOverlay(document);
        if (overlaySettings) {
            const remaining = Number.isFinite(element.duration) && element.duration > 0 && !element.paused
                ? Math.max(0, element.duration - element.currentTime) : null;
            updateSingerOverlay(document, { ...overlayInfo, remainingSeconds: remaining }, overlaySettings);
        }
    };
    const requestOverlayRefresh = () => {
        void browser.runtime.sendMessage({ type: 'updateOverlayNow' }).catch(() => { /* background unavailable */ });
    };
    const debug = (message: string, details: Record<string, unknown>) => console.debug(`[karaoke-player] ${message}`, details);
    const matching = () => session !== null && new URL(location.href).searchParams.get('v') === session.videoId;
    // YouTube measures each video's loudness. It is briefly unavailable while a
    // video loads, so keep asking until it is known.
    let loudness: { videoId: string; lufs: number } | null = null;
    const applyVolume = (element: HTMLVideoElement) => {
        if (!session || element !== video() || !matching()) return;
        const volume = session.volume ?? .75;
        let target: number;
        if (adShowing()) {
            // The measurement describes the song. YouTube levels the ad itself.
            target = Math.min(element.volume, volume);
        } else {
            if (loudness?.videoId !== session.videoId) {
                const lufs = requestTrackLoudness(bridgeNode, channel, session.videoId);
                loudness = lufs === null ? null : { videoId: session.videoId, lufs };
                if (loudness) debug('content loudness', loudness);
            }
            target = normalizedVolume(volume, loudness?.lufs ?? null);
        }
        if (Math.abs(element.volume - target) > .001) element.volume = target;
    };
    /** `element` is null for an unavailable video, whose page may have no player at all. */
    const report = (type: string, element: HTMLVideoElement | null, extra: { nearEnd?: boolean; code?: string; message?: string } = {}) => {
        if (!session || loading || element !== video() || !matching() || adShowing()) return;
        if (type === 'playing') armed = true;
        if (type === 'ended' && (!armed || (!element?.ended && !extra.nearEnd))) return;
        send({ ...session, type, position: element?.currentTime, ...(type === 'error' && element ? classifyYouTubeError(document, element) : {}), ...extra });
        if (type === 'ended') {
            armed = false; retired = true;
            void retirePitchExperiment().catch(error => console.warn('[karaoke-player] pitch bypass on end failed', error));
        }
    };
    const present = () => {
        activateTheaterMode(document);
        applyPresentation(document);
        queueMicrotask(() => logPresentationDiagnostics(document));
    };
    const schedulePlay = (element: HTMLVideoElement, reason: string, delay = 0) => {
        if (!session || session.paused || retired || loading || playInFlight || playAttempts >= MAX_PLAY_ATTEMPTS) return;
        if (playRetry !== undefined) clearTimeout(playRetry);
        if (delay === 0) { void play(element, reason); return; }
        playRetry = setTimeout(() => { playRetry = undefined; void play(element, reason); }, delay);
    };
    const play = async (element: HTMLVideoElement, reason = 'prepare') => {
        if (!session || session.paused || retired || loading || element !== video() || playInFlight || playAttempts >= MAX_PLAY_ATTEMPTS) return;
        playInFlight = true;
        const active = session;
        const attempt = ++playAttempts;
        debug('content play attempt', { commandId: active.commandId, videoId: active.videoId, attempt, reason, readyState: element.readyState });
        let retry: { reason: string; delay: number } | null = null;
        try {
            await element.play();
            if (session !== active || element !== video()) return;
            debug('content play resolved', { commandId: active.commandId, videoId: active.videoId, attempt, paused: element.paused });
        } catch (error) {
            const name = (error as Error)?.name ?? 'Error';
            debug('content play rejected', { commandId: active.commandId, videoId: active.videoId, attempt, reason, name, message: (error as Error)?.message });
            if (session === active && attempt < MAX_PLAY_ATTEMPTS) retry = { reason: `retry-after-${name}`, delay: 150 * attempt };
            else if (session === active) report('error', element, { code: 'AUTOPLAY', message: 'Playback did not start after 4 attempts. Allow autoplay with sound for YouTube in Firefox, then Resume or Skip.' });
        } finally { playInFlight = false; }
        if (retry) schedulePlay(element, retry.reason, retry.delay);
    };
    // Checked once a second until the song plays. Two matching answers in a row
    // rule out a passing state while YouTube is still loading.
    let playabilityTimer: ReturnType<typeof setTimeout> | undefined;
    const watchPlayability = (active: Session, checksLeft = 25, previous: string | null = null) => {
        clearTimeout(playabilityTimer);
        if (checksLeft === 0) return;
        playabilityTimer = setTimeout(() => {
            if (session !== active || armed || retired) return;
            const reason = matching() && !adShowing() ? requestUnplayableReason(bridgeNode, channel, active.videoId) : null;
            if (reason && reason === previous) {
                debug('content unplayable', { commandId: active.commandId, videoId: active.videoId, reason });
                report('error', video(), { code: 'UNPLAYABLE', message: reason });
                return;
            }
            watchPlayability(active, checksLeft - 1, reason);
        }, 1000);
    };
    const installTvJoinQr = () => {
        if (!joinUrl) return;
        const host = installJoinQr(document, joinUrl);
        if (!host || host.dataset.karaokeRelabeled === 'true') return;
        const labels = Array.from(host.children).filter(child => child.tagName === 'DIV');
        const label = labels.at(-1);
        if (label) { label.textContent = 'Mansion Karaoke'; host.dataset.karaokeRelabeled = 'true'; }
    };
    const attach = () => {
        installTvJoinQr();
        installSingerOverlay(document);
        const element = video();
        if (!element || element.dataset.karaokeBound) return;
        element.dataset.karaokeBound = 'true';
        for (const event of ['loadedmetadata', 'canplay', 'playing', 'pause', 'ended', 'error']) {
            element.addEventListener(event, () => {
                if (retired && event === 'playing') { element.pause(); return; }
                if (event === 'playing' && session?.paused) { element.pause(); return; }
                if (event === 'playing') playAttempts = 0;
                if ((event === 'loadedmetadata' || event === 'canplay') && session && !session.paused) schedulePlay(element, event);
                if (event !== 'canplay') report(event === 'loadedmetadata' ? 'ready' : event, element);
            });
        }
        // YouTube can route to a recommendation before the native ended handler
        // observes the original watch URL. Advance just before the media boundary,
        // while the expected video and generation are still verifiable.
        element.addEventListener('timeupdate', () => {
            renderOverlay();
            // Covers late loudness data and the change from an ad to the song.
            applyVolume(element);
            // With autoplay allowed, YouTube can start before this script binds,
            // so the one-shot `playing` event is missed. Progress proves playback.
            if (!retired && !armed && !session?.paused && !element.paused && element.currentTime > 0) report('playing', element);
            if (!retired && armed && Number.isFinite(element.duration) && element.duration > 0
                && element.duration - element.currentTime <= .75 && !element.paused) {
                report('ended', element, { nearEnd: true });
                if (retired) element.pause();
            }
        });
        // YouTube writes its own volume on load and again during playback.
        element.addEventListener('volumechange', () => applyVolume(element));
        const prepare = () => {
            if (!session || loading || retired) return;
            debug('content load ready', { commandId: session.commandId, videoId: session.videoId, readyState: element.readyState });
            applyVolume(element);
            if (session.presentation) present();
            if (session.position > 0 && !adShowing()) element.currentTime = session.position;
            if (session.paused) element.pause(); else schedulePlay(element, 'prepare');
        };
        element.addEventListener('loadedmetadata', prepare);
        if (element.readyState >= 1) prepare();
    };
    // attach() can already need the bridge, so create it first.
    const channel = Math.random().toString(36).slice(2);
    const bridgeNode = document.createElement('span'); bridgeNode.hidden = true; bridgeNode.id = `karaoke-bridge-${channel}`;
    document.documentElement.appendChild(bridgeNode);
    const bridgeScript = document.createElement('script'); bridgeScript.src = browser.runtime.getURL('page-bridge.js');
    bridgeScript.dataset.karaokeChannel = channel; bridgeScript.dataset.karaokeNode = bridgeNode.id;
    bridgeScript.addEventListener('load', () => {
        bridgeScript.remove();
        bridgeReady = true;
        // The key this page was opened with, or a change that came in since.
        if (session?.pitchSemitones && !retired) void applyServerPitch(session.pitchSemitones);
    }, { once: true });
    document.documentElement.appendChild(bridgeScript);
    const observer = new MutationObserver(() => {
        if (pitchEnabled && new URL(location.href).searchParams.get('v') !== pitchVideoId) {
            void retirePitchExperiment().catch(error => console.warn('[karaoke-player] pitch bypass on navigation failed', error));
        }
        attach();
        // Presentation CSS is rooted on <html>; repeatedly clicking YouTube's
        // theater button here creates a mutation/presentation feedback loop.
        // Reapply only if YouTube removed our durable root/style markers.
        if (session?.presentation) {
            const root = document.documentElement as typeof document.documentElement & { classList: { contains?: (value: string) => boolean } };
            const hasClass = root.classList.contains?.('karaoke-video-presentation') ?? false;
            const hasStyle = Boolean(document.getElementById('karaoke-video-presentation-style'));
            if (!hasClass || !hasStyle) present();
        }
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
    attach();
    // Only the player tab has a session; ordinary YouTube tabs may let the computer sleep.
    if (session) { keepAwake(); watchPlayability(session); }
    void browser.runtime.sendMessage({ type: 'getJoinInfo' }).then((value: unknown) => {
        if (value && typeof value === 'object' && typeof (value as { joinUrl?: unknown }).joinUrl === 'string') {
            joinUrl = (value as { joinUrl: string }).joinUrl; installTvJoinQr();
        }
    }).catch(error => console.error('[karaoke-player] join QR unavailable', error));
    // Ask the background for an immediate first overlay push (labels come from
    // controller status, so the content script never needs the token itself).
    requestOverlayRefresh();
    browser.runtime.onMessage.addListener(async raw => {
        const message = raw as Record<string, unknown>;
        if (!message || typeof message !== 'object') return;
        debug('content command received', { type: message.type, commandId: message.commandId, videoId: message.videoId });

        // Pitch opt-in: enable/disable for a specific tab
        if (message.type === 'pitchEnable' && typeof message.tabId === 'number') {
            pitchEnabled = true;
            pitchVideoId = new URL(location.href).searchParams.get('v');
            return { ok: true };
        }
        if (message.type === 'pitchDisable') {
            return { ok: true, ...await retirePitchExperiment() };
        }

        if ((message.type === 'pitchDebug' || message.type === 'inspectPitch') && pitchEnabled
            && new URL(location.href).searchParams.get('v') !== pitchVideoId) {
            await retirePitchExperiment();
        }
        // Pitch debug commands — only respond if explicitly enabled
        if (message.type === 'pitchDebug' && typeof message.semitones === 'number') {
            if (!pitchEnabled) return { ok: false, error: 'pitch not enabled for this tab' };
            return requestPitchChange(clampSemitones(message.semitones));
        }
        if (message.type === 'inspectPitch') {
            if (!pitchEnabled) return { ok: false, error: 'pitch not enabled for this tab' };
            return inspectPitchStatus();
        }
        // Server-authorized pitch: applies without the debug opt-in, but only
        // for the currently loaded playback generation and item identity.
        if (message.type === 'pitchSet') {
            const semitones = typeof message.pitchSemitones === 'number' ? clampSemitones(message.pitchSemitones) : null;
            if (semitones === null || !session || message.itemId !== session.itemId || message.playCommandId !== session.commandId) {
                debug('pitchSet ignored', { itemId: message.itemId, playCommandId: message.playCommandId });
                return { ok: false, error: 'stale or mismatched pitch identity' };
            }
            session.pitchSemitones = semitones;
            persistSession();
            // Before that, the bridge's load handler applies it.
            return { ok: !bridgeReady || await applyServerPitch(semitones) };
        }

        const element = video();
        if (message.type === 'inspectPlayback') return session && element && !adShowing() ? { ...session, type: element.ended ? 'ended' : element.paused ? 'paused' : 'playing', position: element.currentTime } : null;
        if (message.type === 'updateSingerOverlay') {
            if (!message.info || typeof message.info !== 'object' || !message.settings || typeof message.settings !== 'object') return;
            overlayInfo = message.info as OverlayInfo;
            overlaySettings = message.settings as OverlaySettings;
            renderOverlay();
            return;
        }
        if (message.type === 'skip') {
            session = null; armed = false; retired = true; element?.pause();
            await retirePitchExperiment().catch(error => console.warn('[karaoke-player] pitch bypass on skip failed', error));
            // The next document would still play the song, so it has to get this too.
            if (leaving) throw new Error('This page is being replaced');
            return;
        }
        const load = parseLoadVideoCommand(message);
        if (load) {
            const next = sessionFrom(message);
            if (!next) throw new Error('Missing playback identity');
            const generation = ++loadGeneration;
            session = null; armed = false; loading = true; leaving = true; retired = false; playAttempts = 0;
            if (playRetry !== undefined) { clearTimeout(playRetry); playRetry = undefined; }
            try {
                await retirePitchExperiment().catch(error => console.warn('[karaoke-player] pitch bypass before load failed', error));
                if (generation !== loadGeneration) return;
                const result = await requestPageLoad(bridgeNode, channel, load);
                debug('content load resolved', { commandId: next.commandId, videoId: next.videoId, ok: result.ok, mode: result.mode, error: result.error });
                if (generation !== loadGeneration) return result;
                if (result.ok) {
                    session = next; loading = false; leaving = false;
                    // Preserve a document bootstrap for extension reload, without any bearer token.
                    persistSession();
                    keepAwake();
                    if (next.presentation) present();
                    watchPlayability(next);
                    const current = video();
                    if (current) { applyVolume(current); if (next.paused) current.pause(); else { await play(current, 'same-document-load'); if (!current.paused) report('playing', current); } }
                    // Play-carried pitch: apply only for this command's generation,
                    // after the video is confirmed loaded. Failures bypass silently.
                    if (next.pitchSemitones && generation === loadGeneration && session === next) await applyServerPitch(next.pitchSemitones);
                }
                return result;
            } catch (error) {
                debug('content load rejected', { commandId: next.commandId, videoId: next.videoId, error });
                throw error;
            } finally { loading = false; }
        }
        if (presentationMessage(message)) {
            if (session) { session.presentation = true; persistSession(); }
            clickYouTubeFullscreenButton(document); present(); logPresentationDiagnostics(document); return;
        }
        if (!element) throw new Error('YouTube player is not ready');
        if (message.type === 'pause') {
            element.pause();
            // As for the volume below.
            if (!session) throw new Error('No song is loaded');
            session.paused = true; persistSession();
        }
        if (message.type === 'resume') { if (session) { session.paused = false; persistSession(); } return element.play(); }
        if (message.type === 'setVolume' && typeof message.volume === 'number' && message.volume >= 0 && message.volume <= 1) {
            // The page being left has no song; the next one has to get this instead.
            if (!session) throw new Error('No song is loaded');
            session.volume = message.volume; persistSession(); applyVolume(element);
        }
    });
    return observer;
}

if (typeof browser !== 'undefined') installYouTubeContentScript();
