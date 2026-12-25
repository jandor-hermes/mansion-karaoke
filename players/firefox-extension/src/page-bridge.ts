import { parseLoadVideoCommand, type LoadVideoCommand, type LoadVideoResult, YOUTUBE_VIDEO_ID } from './load-video';
import { serveTrackLoudness } from './loudness';
import { serveUnplayableReason } from './playability';
import { PitchEngine } from './pitch/pitch-engine';
import { clampSemitones, type PitchEngineStatus } from './pitch/pitch-messages';

export type YouTubePageAdapter = {
    dispatchNavigate(videoId: string, position: number): boolean;
    getVideoId(): string | undefined;
    getHref(): string;
    loadVideoById(videoId: string, position: number): boolean;
    replaceWatchUrl(videoId: string): void;
    syncMetadata(videoId: string): void | Promise<void>;
    getFullscreenElement(): unknown;
    wait(ms: number): Promise<void>;
};

const retained = (before: unknown, adapter: YouTubePageAdapter) => before != null && adapter.getFullscreenElement() === before;

type MetadataDocument = {
    title: string;
    querySelector(selector: string): { textContent?: string | null; setAttribute?: (name: string, value: string) => void } | null;
};

export function syncYouTubeMetadata(documentLike: MetadataDocument, title: string): void {
    documentLike.title = `${title} - YouTube`;
    for (const selector of [
        'h1.ytd-watch-metadata yt-formatted-string',
        'h1.title yt-formatted-string',
        '.ytp-fullscreen-metadata .ytPlayerOverlayVideoDetailsRendererTitle .ytAttributedStringHost',
    ]) {
        const node = documentLike.querySelector(selector);
        if (node) node.textContent = title;
    }
    documentLike.querySelector('meta[property="og:title"]')?.setAttribute?.('content', title);
}

async function waitFor(adapter: YouTubePageAdapter, predicate: () => boolean, attempts: number): Promise<boolean> {
    for (let attempt = 0; attempt < attempts; attempt += 1) {
        if (predicate()) return true;
        await adapter.wait(100);
    }
    return predicate();
}

export async function loadVideoInPage(raw: unknown, adapter: YouTubePageAdapter, attempts = 20): Promise<LoadVideoResult> {
    const command = parseLoadVideoCommand(raw);
    if (!command) return { ok: false, videoId: '', fullscreenRetained: false, error: 'invalid command' };
    const fullscreen = adapter.getFullscreenElement();
    const routeDispatched = adapter.getVideoId() !== command.videoId && adapter.dispatchNavigate(command.videoId, command.position);
    if (routeDispatched && await waitFor(adapter, () => {
        try { return new URL(adapter.getHref()).searchParams.get('v') === command.videoId && adapter.getVideoId() === command.videoId; }
        catch { return false; }
    }, attempts)) {
        await adapter.syncMetadata(command.videoId);
        return { ok: true, mode: 'yt-navigate', videoId: command.videoId, fullscreenRetained: retained(fullscreen, adapter) };
    }
    if (adapter.loadVideoById(command.videoId, command.position)
        && await waitFor(adapter, () => adapter.getVideoId() === command.videoId, attempts)) {
        adapter.replaceWatchUrl(command.videoId);
        await adapter.syncMetadata(command.videoId);
        return { ok: true, mode: 'player-api', videoId: command.videoId, fullscreenRetained: retained(fullscreen, adapter) };
    }
    return { ok: false, videoId: command.videoId, fullscreenRetained: retained(fullscreen, adapter), error: 'same-document load was not verified' };
}

function installPageBridge(): void {
    const script = document.currentScript as HTMLScriptElement | null;
    const channel = script?.dataset.karaokeChannel;
    const nodeId = script?.dataset.karaokeNode;
    if (!channel || !/^[A-Za-z0-9_-]+$/.test(channel) || !nodeId) return;
    const node = document.getElementById(nodeId);
    if (!node) return;
    const player = () => document.getElementById('movie_player') as (HTMLElement & {
        getVideoData?: () => { video_id?: string; title?: string; author?: string };
        loadVideoById?: (options: { videoId: string; startSeconds: number }) => void;
        getPlayerResponse?: () => unknown;
    }) | null;
    const adapter: YouTubePageAdapter = {
        dispatchNavigate(videoId) {
            const manager = document.querySelector('ytd-navigation-manager');
            if (!manager) return false;
            manager.dispatchEvent(new CustomEvent('yt-navigate', { bubbles: true, composed: true, detail: {
                endpoint: { commandMetadata: { webCommandMetadata: { pageType: 'WEB_PAGE_TYPE_WATCH', url: `/watch?v=${videoId}` } }, watchEndpoint: { videoId } },
            } }));
            return true;
        },
        getVideoId: () => player()?.getVideoData?.().video_id,
        getHref: () => location.href,
        loadVideoById(videoId, position) {
            const method = player()?.loadVideoById;
            if (typeof method !== 'function') return false;
            method.call(player(), { videoId, startSeconds: position });
            return true;
        },
        replaceWatchUrl(videoId) { history.replaceState(history.state, '', `/watch?v=${videoId}`); },
        async syncMetadata(videoId) {
            // YouTube updates the player before its SPA metadata. Wait briefly,
            // then repair stale watch-page/title metadata without reloading.
            let data = player()?.getVideoData?.();
            for (let attempt = 0; attempt < 20 && (data?.video_id !== videoId || !data?.title); attempt += 1) {
                await new Promise((resolve) => setTimeout(resolve, 100));
                data = player()?.getVideoData?.();
            }
            if (data?.video_id !== videoId || !data.title) return;
            syncYouTubeMetadata(document, data.title);
        },
        getFullscreenElement: () => document.fullscreenElement,
        wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    };
    serveTrackLoudness(node, channel, () => player()?.getPlayerResponse?.());
    serveUnplayableReason(node, channel, () => ({ response: player()?.getPlayerResponse?.(), videoId: adapter.getVideoId() }));
    node.addEventListener(`karaoke-load-request-${channel}`, () => {
        void (async () => {
            try {
                const envelope = JSON.parse(node.dataset.karaokeRequest ?? 'null') as { requestId?: unknown; videoId?: unknown; position?: unknown } | null;
                if (!envelope || typeof envelope.requestId !== 'string' || typeof envelope.videoId !== 'string' || !YOUTUBE_VIDEO_ID.test(envelope.videoId)) return;
                const command: LoadVideoCommand = { type: 'loadVideo', videoId: envelope.videoId, position: Number(envelope.position) };
                const result = await loadVideoInPage(command, adapter);
                node.dataset.karaokeResponse = JSON.stringify({ requestId: envelope.requestId, result });
                node.dispatchEvent(new Event(`karaoke-load-response-${channel}`));
            } catch { /* malformed page request has no authority */ }
        })();
    });
}

// --- Pitch POC: MAIN-world singleton engine ---
const _pitchScript = typeof document !== 'undefined' ? (document.currentScript as HTMLScriptElement | null) : null;
const _pitchBaseUrl = _pitchScript?.src ? _pitchScript.src.substring(0, _pitchScript.src.lastIndexOf('/') + 1) : '';
const _pitchChannel = _pitchScript?.dataset.karaokeChannel ?? '';
const _pitchNodeId = _pitchScript?.dataset.karaokeNode ?? '';

function serializeEngineStatus(s: PitchEngineStatus, requestId?: string): Record<string, unknown> {
    return {
        requestId: requestId ?? null,
        contextState: s.contextState,
        sampleRate: s.sampleRate,
        status: s.status,
        semitones: s.semitones,
        requestedSemitones: s.requestedSemitones,
        processorLatencyMs: s.processorLatencyMs,
    };
}

function installPitchEngine(): void {
    if (!_pitchBaseUrl || !_pitchChannel || !_pitchNodeId) return;
    const processorUrl = `${_pitchBaseUrl}signalsmith-processor.js`;
    const node = document.getElementById(_pitchNodeId);
    if (!node) return;

    // Verify extension-origin URL
    if (!/^(moz-extension|chrome-extension|safari-web-extension):\/\//i.test(processorUrl)) {
        return;
    }

    const engine = PitchEngine.getOrCreate({ processorUrl, debug: false });

    // Watch for ad class changes
    const playerEl = () => document.getElementById('movie_player');
    const checkAd = () => {
        const el = playerEl();
        const showing = el?.classList.contains('ad-showing') || el?.classList.contains('ad-interrupting') || false;
        engine.setAdShowing(showing);
    };
    const adObserver = new MutationObserver(checkAd);
    const startAdWatch = () => {
        const el = playerEl();
        if (el) adObserver.observe(el, { attributes: true, attributeFilter: ['class'] });
    };
    startAdWatch();
    const domObserver = new MutationObserver(() => { startAdWatch(); checkAd(); });
    domObserver.observe(document.documentElement, { childList: true, subtree: true });

    // Capture video element when it appears
    const videoEl = () => document.querySelector('video') as HTMLVideoElement | null;
    const captureCurrentVideo = () => {
        const el = videoEl();
        if (el && el !== engine.capturedElement) {
            engine.captureElement(el);
        }
    };
    captureCurrentVideo();
    const videoObserver = new MutationObserver(() => captureCurrentVideo());
    videoObserver.observe(document.documentElement, { childList: true, subtree: true });

    // Media discontinuities are observed in the page realm too. Merely toggling
    // active:false/true does not clear Signalsmith's buffered audio. Hold bypass
    // until playing/seeked, then reset DSP state before reconnecting the wet path.
    const mediaLifecycle = (event: Event) => {
        const element = videoEl();
        if (!element || event.target !== element || !engine.getStatus().requestedSemitones) return;
        if (event.type === 'ended') { engine.releaseElement(); return; }
        const reapply = (event.type === 'playing' || event.type === 'seeked') && !element.paused && !element.seeking;
        void engine.discontinuity(reapply);
    };
    const mediaEvents = ['pause', 'playing', 'seeking', 'seeked', 'emptied', 'loadstart', 'ended'];
    for (const type of mediaEvents) document.addEventListener(type, mediaLifecycle, true);

    const cleanupKey = Symbol.for('@vkara/pitch-bridge-cleanup');
    const registry = globalThis as unknown as Record<symbol, (() => void) | undefined>;
    registry[cleanupKey]?.();
    registry[cleanupKey] = () => {
        adObserver.disconnect(); domObserver.disconnect(); videoObserver.disconnect();
        for (const type of mediaEvents) document.removeEventListener(type, mediaLifecycle, true);
        engine.releaseElement();
    };

    // Listen for pitch requests from content script — echo requestId in response
    node.addEventListener(`karaoke-pitch-request-${_pitchChannel}`, () => {
        void (async () => {
            try {
                const envelope = JSON.parse(node.dataset.karaokePitchRequest ?? 'null') as { requestId?: unknown; semitones?: unknown } | null;
                if (!envelope || typeof envelope.semitones !== 'number') return;
                // Capture if not yet captured
                captureCurrentVideo();
                await engine.setPitch(clampSemitones(envelope.semitones));
                node.dataset.karaokePitchResponse = JSON.stringify(
                    serializeEngineStatus(engine.getStatus(), envelope.requestId as string | undefined)
                );
                node.dispatchEvent(new Event(`karaoke-pitch-response-${_pitchChannel}`));
            } catch { /* malformed */ }
        })();
    });

    // Read-only status query with requestId echo
    node.addEventListener(`karaoke-pitch-inspect-${_pitchChannel}`, () => {
        const envelope = JSON.parse(node.dataset.karaokePitchRequest ?? 'null') as { requestId?: unknown } | null;
        node.dataset.karaokePitchResponse = JSON.stringify(
            serializeEngineStatus(engine.getStatus(), (envelope?.requestId as string) ?? undefined)
        );
        node.dispatchEvent(new Event(`karaoke-pitch-response-${_pitchChannel}`));
    });
}

if (typeof document !== 'undefined') {
    installPageBridge();
    installPitchEngine();
}