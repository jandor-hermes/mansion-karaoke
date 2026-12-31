import { afterEach, describe, expect, it, vi } from 'vitest';
import { guestPage, guestWorker } from '../src/guest-ui.js';

type Listener = (event: any) => any;

class FakeNode {
    id = '';
    value = '';
    private _textContent = '';
    private _innerHTML = '';
    get textContent() { return this._textContent; }
    set textContent(value: string) { this._textContent = String(value); this.children = []; }
    get innerHTML() { return this._innerHTML; }
    set innerHTML(value: string) { this._innerHTML = String(value); this.children = []; }
    hidden = false;
    disabled = false;
    className = '';
    tagName = '';
    checked = false;
    dataset: Record<string, string> = {};
    children: FakeNode[] = [];
    parent: FakeNode | null = null;
    attributes = new Map<string, string>();
    listeners = new Map<string, Listener[]>();
    classList = {
        values: new Set<string>(),
        toggle: (name: string, force?: boolean) => {
            const enabled = force === undefined ? !this.classList.values.has(name) : force;
            if (enabled) this.classList.values.add(name); else this.classList.values.delete(name);
            return enabled;
        },
        add: (...names: string[]) => names.forEach((name) => this.classList.values.add(name)),
        remove: (...names: string[]) => names.forEach((name) => this.classList.values.delete(name)),
        contains: (name: string) => this.classList.values.has(name),
    };

    addEventListener(type: string, listener: Listener) {
        const listeners = this.listeners.get(type) || [];
        listeners.push(listener);
        this.listeners.set(type, listeners);
    }

    dispatch(type: string, extra: Record<string, unknown> = {}) {
        for (const listener of this.listeners.get(type) || []) listener({
            preventDefault() {}, target: this, currentTarget: this, ...extra,
        });
    }

    append(...nodes: FakeNode[]) { nodes.forEach((node) => this.appendChild(node)); }
    appendChild(node: FakeNode) { node.parent = this; this.children.push(node); return node; }
    setAttribute(name: string, value: string) { this.attributes.set(name, value); }
    getAttribute(name: string) { return this.attributes.get(name) || null; }
    showModal() { this.hidden = false; }
    close() { this.hidden = true; }
    focus() {}
    requestSubmit() { this.dispatch('submit'); }
    closest(selector: string): FakeNode | null {
        if (selector === 'button' && this.tagName === 'button') return this;
        if (selector.startsWith('.') && this.className.split(/\s+/).includes(selector.slice(1))) return this;
        return this.parent?.closest(selector) || null;
    }
    querySelectorAll(selector: string): FakeNode[] {
        const wantedClass = selector.startsWith('.') ? selector.slice(1) : null;
        const wantedTag = selector === 'button' ? 'button' : null;
        return this.children.flatMap((child) => [
            ...((wantedClass && child.className.split(/\s+/).includes(wantedClass)) || (wantedTag && child.tagName === wantedTag) ? [child] : []),
            ...child.querySelectorAll(selector),
        ]);
    }
    querySelector(selector: string): FakeNode | null { return this.querySelectorAll(selector)[0] || null; }
}

function response(status: number, body: unknown = {}) {
    return { status, ok: status >= 200 && status < 300, json: async () => body };
}

function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((ok, fail) => { resolve = ok; reject = fail; });
    return { promise, resolve, reject };
}

async function settle() { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); }

function boot(options: { stored?: Record<string, string>, fetch: (path: string, init?: RequestInit) => Promise<any>, worker?: any }) {
    const nodes = new Map<string, FakeNode>();
    const ids = [...guestPage('party-room').matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]);
    for (const id of ids) {
        const node = new FakeNode();
        node.id = id;
        if (id.includes('button') || id.startsWith('action-') || id.startsWith('control-') || id.startsWith('volume-') || id.startsWith('nav-') || id === 'token-save' || id === 'change-token' || id === 'load-more' || id === 'clear-queue') node.className = 'button';
        nodes.set(id, node);
    }
    const storage = new Map(Object.entries(options.stored || {}));
    const timers: Array<() => void> = [];
    const documentListeners = new Map<string, Listener[]>();
    const document = {
        getElementById: (id: string) => nodes.get(id) || null,
        querySelectorAll: () => [],
        visibilityState: 'visible',
        addEventListener: (type: string, listener: Listener) => {
            const listeners = documentListeners.get(type) || [];
            listeners.push(listener);
            documentListeners.set(type, listeners);
        },
        createElement: (tag: string) => { const node = new FakeNode(); node.tagName = tag; node.className = tag === 'button' ? 'button' : ''; return node; },
    };
    const html = guestPage('party-room');
    const script = html.match(/<script>\n([\s\S]*?)\n<\/script>/)?.[1];
    if (!script) throw new Error('guest page has no script');
    const run = new Function('document', 'localStorage', 'location', 'history', 'fetch', 'setTimeout', 'clearTimeout', 'setInterval', 'URLSearchParams', 'globalThis', 'Worker', script);
    run(document, {
        getItem: (key: string) => storage.get(key) || null,
        setItem: (key: string, value: string) => storage.set(key, String(value)),
        removeItem: (key: string) => storage.delete(key),
    }, { hash: '', pathname: '/', search: '' }, { replaceState() {} }, options.fetch, (callback: () => void) => { timers.push(callback); return timers.length; }, () => {}, (callback: () => void) => { timers.push(callback); return timers.length; }, URLSearchParams, { crypto: undefined }, options.worker);
    return { nodes, storage, timers, documentListeners };
}

class FakeWorker {
    url: string;
    onmessage: Listener | null = null;
    messages: any[] = [];
    terminated = false;
    constructor(url: string) { this.url = url; }
    postMessage(data: any) { this.messages.push(data); }
    terminate() { this.terminated = true; }
    receive(data: any) { if (this.onmessage) this.onmessage({ data }); }
}

describe('guest UI resilience', () => {
    it('escapes names exactly once', async () => {
        const song = { videoId: 'song', title: "Don't Stop", channel: 'Rock & Roll', requestedBy: "D'Arcy <b>" };
        const page = boot({
            stored: { 'karaoke-token-party-room': 'saved-token', 'karaoke-name-party-room': 'Ada' },
            fetch: async () => response(200, {
                current: { ...song, itemId: 'now' },
                queue: [{ ...song, itemId: 'q1' }, { ...song, itemId: 'q2' }, { ...song, itemId: 'q3' }],
                history: [{ ...song, itemId: 'old', reason: 'ended' }],
                playback: { state: 'playing', error: null, connected: true, volume: .75 },
            }),
        });
        await settle();
        const details = 'Rock &amp; Roll · Requested by D&#39;Arcy &lt;b&gt;</span>';
        expect(page.nodes.get('now-playing')!.innerHTML).toContain('Now playing · ' + details);
        expect(page.nodes.get('history-list')!.innerHTML).toContain(details);

        const button = new FakeNode();
        button.tagName = 'button';
        button.dataset.itemId = 'q2';
        page.nodes.get('queue-list')!.dispatch('click', { target: button });
        expect(page.nodes.get('queue-item-up')!.getAttribute('aria-label')).toBe("Move Don't Stop up");
        expect(page.nodes.get('queue-item-down')!.getAttribute('aria-label')).toBe("Move Don't Stop down");
    });

    it('keeps a saved token through a startup network outage and recovers on its retry timer', async () => {
        let attempts = 0;
        const page = boot({
            stored: { 'karaoke-token-party-room': 'saved-token', 'karaoke-name-party-room': 'Ada' },
            fetch: async () => {
                attempts++;
                if (attempts === 1) throw new TypeError('network down');
                return response(200, { current: { itemId: 'now', videoId: 'song', title: 'Song' }, queue: [], history: [], playback: { state: 'playing', error: null, connected: true, volume: .75 } });
            },
        });

        await settle();

        expect(page.storage.get('karaoke-token-party-room')).toBe('saved-token');
        expect(page.nodes.get('controller-shell')?.hidden).toBe(false);
        expect(page.nodes.get('control-status')?.textContent).toMatch(/disconnected|retrying/i);
        page.timers[0]!();
        await settle();
        expect(page.nodes.get('control-toggle')!.getAttribute('aria-label')).toBe('Pause playback');
        expect(page.nodes.get('control-status')!.textContent).toBe('');
        // The periodic retry remains active after recovery; a subsequent successful
        // refresh keeps the authoritative connected state.
        page.timers[0]!();
        await settle();
        expect(page.nodes.get('control-status')!.textContent).toBe('');
    });

    it('takes the player connection from the controller, whatever the phone clock says', async () => {
        const realNow = Date.now;
        Date.now = () => realNow() + 3_600_000;
        try {
            const status = { current: { itemId: 'now', videoId: 'song', title: 'Song' }, queue: [], history: [], playback: { state: 'playing', error: null, lastSeen: realNow(), connected: true, volume: .75 } };
            const page = boot({
                stored: { 'karaoke-token-party-room': 'saved-token', 'karaoke-name-party-room': 'Ada' },
                fetch: async () => response(200, status),
            });
            await settle();
            expect(page.nodes.get('control-toggle')!.getAttribute('aria-label')).toBe('Pause playback');

            status.playback.connected = false;
            page.timers[0]!();
            await settle();
            expect(page.nodes.get('control-toggle')!.getAttribute('aria-label')).toBe('Playback state unavailable');
            expect(page.nodes.get('control-status')!.textContent).toMatch(/disconnected/i);

            status.playback.connected = true;
            page.timers[0]!();
            await settle();
            expect(page.nodes.get('control-toggle')!.getAttribute('aria-label')).toBe('Pause playback');
        } finally {
            Date.now = realNow;
        }
    });

    it('tells guests a song is loading without player jargon, and suggests Skip for errors', async () => {
        const status = { current: { itemId: 'now', videoId: 'song', title: 'Song' }, queue: [], history: [], playback: { state: 'loading', error: null as string | null, connected: true, volume: .75 } };
        const page = boot({
            stored: { 'karaoke-token-party-room': 'saved-token', 'karaoke-name-party-room': 'Ada' },
            fetch: async () => response(200, status),
        });
        await settle();
        expect(page.nodes.get('now-playing')!.innerHTML).toContain('<span>Loading…</span>');
        expect(page.nodes.get('hero-state')!.textContent).toBe('Loading…');
        expect(page.nodes.get('control-status')!.textContent).toBe('');

        status.playback.state = 'error';
        status.playback.error = 'Video unavailable';
        page.timers[0]!();
        await settle();
        expect(page.nodes.get('control-status')!.textContent).toMatch(/Video unavailable/);
        expect(page.nodes.get('control-status')!.textContent).toMatch(/Skip/i);
    });

    it('blames the internet connection, not the song, during an outage', async () => {
        const page = boot({
            stored: { 'karaoke-token-party-room': 'saved-token', 'karaoke-name-party-room': 'Ada' },
            fetch: async () => response(200, { current: { itemId: 'now', videoId: 'song', title: 'Song' }, queue: [], history: [], playback: { state: 'error', error: 'Still loading', connected: true, offline: true, volume: .75 } }),
        });
        await settle();
        expect(page.nodes.get('now-playing')!.innerHTML).toContain('No internet');
        expect(page.nodes.get('control-status')!.textContent).not.toMatch(/Skip|Still loading/);
    });

    it('ignores an older full-search response after a newer search completes', async () => {
        const firstSearch = deferred<any>();
        const page = boot({
            stored: { 'karaoke-token-party-room': 'saved-token', 'karaoke-name-party-room': 'Ada' },
            fetch: async (path, init) => {
                if (path === '/status') return response(200, { current: null, queue: [], history: [], playback: {} });
                const query = JSON.parse(String(init?.body)).query;
                if (query === 'first') return firstSearch.promise;
                return response(200, { items: [{ id: 'new-song', title: 'New song' }] });
            },
        });
        await settle();

        page.nodes.get('karaoke-search')!.value = 'first';
        page.nodes.get('search-form')!.dispatch('submit');
        await settle();
        page.nodes.get('karaoke-search')!.value = 'second';
        page.nodes.get('search-form')!.dispatch('submit');
        await settle();
        firstSearch.resolve(response(200, { items: [{ id: 'old-song', title: 'Old song' }] }));
        await settle();

        expect(page.nodes.get('results')!.children[0]?.dataset.videoId).toBe('new-song');
        expect(page.nodes.get('search-status')!.textContent).toBe('1 results — ordered by YouTube relevance');
    });

    it('preserves prior useful results when a later search errors', async () => {
        const page = boot({
            stored: { 'karaoke-token-party-room': 'saved-token', 'karaoke-name-party-room': 'Ada' },
            fetch: async (path, init) => {
                if (path === '/status') return response(200, { current: null, queue: [], history: [], playback: {} });
                return JSON.parse(String(init?.body)).query === 'good'
                    ? response(200, { items: [{ id: 'kept-song', title: 'Keep this' }] })
                    : response(503);
            },
        });
        await settle();
        page.nodes.get('karaoke-search')!.value = 'good';
        page.nodes.get('search-form')!.dispatch('submit');
        await settle();
        page.nodes.get('karaoke-search')!.value = 'offline';
        page.nodes.get('search-form')!.dispatch('submit');
        await settle();

        expect(page.nodes.get('results')!.children[0]?.dataset.videoId).toBe('kept-song');
        expect(page.nodes.get('search-status')!.textContent).toMatch(/search failed/i);
    });

    it('escapes the video id in the action-sheet preview link', async () => {
        const page = boot({
            stored: { 'karaoke-token-party-room': 'saved-token', 'karaoke-name-party-room': 'Ada' },
            fetch: async (path) => {
                if (path === '/status') return response(200, { current: null, queue: [], history: [], playback: {} });
                if (path === '/search') return response(200, { items: [{ id: 'abc"<script>', title: 'Evil' }] });
                throw new Error(`unexpected ${path}`);
            },
        });
        await settle();
        page.nodes.get('karaoke-search')!.value = 'evil';
        page.nodes.get('search-form')!.dispatch('submit');
        await settle();

        page.nodes.get('results')!.children[0]!.querySelector('.result-main')!.dispatch('click');
        const preview = page.nodes.get('action-preview')!;
        expect(preview.getAttribute('href')).toBe('https://youtu.be/abc&quot;&lt;script&gt;');
        expect(page.nodes.get('song-actions')!.hidden).toBe(false);
        expect(page.nodes.get('song-actions-title')!.textContent).toBe('Evil');
    });

    it('opens the action sheet with the preview link from a queue card', async () => {
        const page = boot({
            stored: { 'karaoke-token-party-room': 'saved-token', 'karaoke-name-party-room': 'Ada' },
            fetch: async (path) => {
                if (path === '/status') return response(200, { current: null, queue: [{ itemId: 'q1', videoId: 'queue-vid', title: 'Queued Song', channel: 'Ch', duration: '3:00' }], history: [], playback: {} });
                throw new Error(`unexpected ${path}`);
            },
        });
        await settle();

        const more = new FakeNode();
        more.tagName = 'button';
        more.classList.add('secondary', 'queue-more');
        more.dataset.itemId = 'q1';
        page.nodes.get('queue-list')!.dispatch('click', { target: more });

        expect(page.nodes.get('action-preview')!.getAttribute('href')).toBe('https://youtu.be/queue-vid');
        expect(page.nodes.get('song-actions-title')!.textContent).toBe('Queued Song');
        expect(page.nodes.get('action-add')!.hidden).toBe(true);
        expect(page.nodes.get('action-next')!.hidden).toBe(true);
        expect(page.nodes.get('action-now')!.hidden).toBe(true);
        expect(page.nodes.get('action-cancel')!.hidden).toBe(false);
    });

    it('shows the search spinner and marks the results container while a search is in flight', async () => {
        const search = deferred<any>();
        const page = boot({
            stored: { 'karaoke-token-party-room': 'saved-token', 'karaoke-name-party-room': 'Ada' },
            fetch: async (path) => {
                if (path === '/status') return response(200, { current: null, queue: [], history: [], playback: {} });
                return search.promise;
            },
        });
        await settle();
        page.nodes.get('karaoke-search')!.value = 'song';
        page.nodes.get('search-form')!.dispatch('submit');
        await settle();

        expect(page.nodes.get('search-spinner')!.hidden).toBe(false);
        expect(page.nodes.get('results')!.classList.contains('searching')).toBe(true);

        search.resolve(response(200, { items: [{ id: 'song-id', title: 'Song' }] }));
        await settle();
        expect(page.nodes.get('search-spinner')!.hidden).toBe(true);
        expect(page.nodes.get('results')!.classList.contains('searching')).toBe(false);
    });

    it('clears the search text with the X button and brings back recent searches', async () => {
        const page = boot({
            stored: { 'karaoke-recent-searches': JSON.stringify(['sweet caroline']) },
            fetch: async () => response(200, {}),
        });
        await settle();
        const input = page.nodes.get('karaoke-search')!;
        const clear = page.nodes.get('search-clear')!;
        expect(clear.hidden).toBe(true);

        input.value = 'abba';
        input.dispatch('input');
        expect(clear.hidden).toBe(false);

        clear.dispatch('click');
        expect(input.value).toBe('');
        expect(clear.hidden).toBe(true);
        expect(page.nodes.get('search-suggestions')!.innerHTML).toContain('sweet caroline');
    });

    it('shows labeled recent-search suggestions when the empty search input is focused', async () => {
        const page = boot({
            stored: {
                'karaoke-token-party-room': 'saved-token',
                'karaoke-name-party-room': 'Ada',
                'karaoke-recent-searches': JSON.stringify(['sweet caroline', 'bohemian rhapsody']),
            },
            fetch: async () => response(200, { current: null, queue: [], history: [], playback: {} }),
        });
        await settle();

        page.nodes.get('karaoke-search')!.dispatch('focus');
        const html = page.nodes.get('search-suggestions')!.innerHTML;
        expect(html).toContain('Suggestions');
        expect(html).toContain('sweet caroline');
        expect(html).toContain('bohemian rhapsody');
    });

    it('keeps tokens for server errors but clears them for an explicit 401', async () => {
        const unavailable = boot({
            stored: { 'karaoke-token-party-room': 'saved-token', 'karaoke-name-party-room': 'Ada' },
            fetch: async () => response(503),
        });
        const rejected = boot({
            stored: { 'karaoke-token-party-room': 'bad-token', 'karaoke-name-party-room': 'Ada' },
            fetch: async () => response(401),
        });
        await settle();

        expect(unavailable.storage.get('karaoke-token-party-room')).toBe('saved-token');
        expect(rejected.storage.get('karaoke-token-party-room')).toBeUndefined();
        expect(rejected.nodes.get('auth-gate')!.hidden).toBe(false);
    });

    it('disables an add mutation only while it is pending and restores it after failure', async () => {
        const queueRequest = deferred<any>();
        const page = boot({
            stored: { 'karaoke-token-party-room': 'saved-token', 'karaoke-name-party-room': 'Ada' },
            fetch: async (path, init) => {
                if (path === '/status') return response(200, { current: null, queue: [], history: [], playback: {} });
                if (path === '/search') return response(200, { items: [{ id: 'song-id', title: 'Song' }] });
                if (path === '/queue') return queueRequest.promise;
                throw new Error(`unexpected ${path} ${String(init?.body)}`);
            },
        });
        await settle();
        page.nodes.get('karaoke-search')!.value = 'song';
        page.nodes.get('search-form')!.dispatch('submit');
        await settle();

        const add = page.nodes.get('results')!.children[0]!.querySelector('.quick-add')!;
        add.dispatch('click');
        await settle();
        expect(add.disabled).toBe(true);
        queueRequest.resolve(response(500));
        await settle();

        expect(add.disabled).toBe(false);
        expect(page.nodes.get('queue-status')!.textContent).toBe('');
    });

    it('says when the queue is full and lets the guest try again', async () => {
        const page = boot({
            stored: { 'karaoke-token-party-room': 'saved-token', 'karaoke-name-party-room': 'Ada' },
            fetch: async (path) => {
                if (path === '/status') return response(200, { current: null, queue: [], history: [], playback: {} });
                if (path === '/search') return response(200, { items: [{ id: 'song-id', title: 'Song' }] });
                return response(409);
            },
        });
        await settle();
        page.nodes.get('karaoke-search')!.value = 'song';
        page.nodes.get('search-form')!.dispatch('submit');
        await settle();

        const add = page.nodes.get('results')!.children[0]!.querySelector('.quick-add')!;
        add.dispatch('click');
        await settle();
        expect(page.nodes.get('toast-text')!.textContent).toContain('The queue is full');
        expect(add.disabled).toBe(false);
    });

    it('uses the shared observed playback state for every phone and restores controls after a failed command', async () => {
        const status = { current: { itemId: 'now', videoId: 'song', title: 'Song' }, queue: [], history: [], playback: { state: 'paused', error: null, connected: true, volume: .5 } };
        const resumeRequest = deferred<any>();
        const requests: string[] = [];
        const makePhone = () => boot({
            stored: { 'karaoke-token-party-room': 'saved-token', 'karaoke-name-party-room': 'Ada' },
            fetch: async (path) => {
                requests.push(path);
                if (path === '/status') return response(200, status);
                return resumeRequest.promise;
            },
        });
        const phoneA = makePhone();
        const phoneB = makePhone();
        await settle();

        for (const phone of [phoneA, phoneB]) {
            expect(phone.nodes.get('control-toggle')!.getAttribute('aria-label')).toBe('Resume playback');
            expect(phone.nodes.get('control-toggle')!.textContent).toBe('▶');
        }
        const toggle = phoneA.nodes.get('control-toggle')!;
        toggle.dispatch('click');
        await settle();
        expect(toggle.disabled).toBe(true);
        resumeRequest.reject(new TypeError('controller lost'));
        await settle();

        expect(requests).toContain('/control/resume');
        expect(toggle.disabled).toBe(false);
        expect(toggle.getAttribute('aria-label')).toBe('Resume playback');
        expect(toggle.textContent).toBe('▶');
    });

    it('sends skip with the displayed current item and refreshes stale-song feedback', async () => {
        let skipBody: unknown;
        const page = boot({
            stored: { 'karaoke-token-party-room': 'saved-token', 'karaoke-name-party-room': 'Ada' },
            fetch: async (path, init) => {
                if (path === '/status') return response(200, { current: { itemId: 'displayed-item', videoId: 'song', title: 'Song' }, queue: [], history: [], playback: { state: 'playing', error: null, connected: true, volume: .75 } });
                if (path === '/control/skip') { skipBody = JSON.parse(String(init?.body)); return response(409); }
                throw new Error(`unexpected ${path}`);
            },
        });
        await settle();

        const skip = page.nodes.get('control-skip')!;
        skip.dispatch('click');
        await settle();

        expect(skipBody).toEqual({ expectedItemId: 'displayed-item' });
        expect(skip.disabled).toBe(false);
        expect(page.nodes.get('control-status')!.textContent).toMatch(/song changed|stale/i);
    });
});

describe('guest pitch controls', () => {
    const liveStatus = (overrides: Record<string, unknown> = {}) => ({
        current: { itemId: 'now', videoId: 'song', title: 'Current Song', pitchSemitones: 0 },
        queue: [{ itemId: 'q1', videoId: 'queued', title: 'Queued Song', pitchSemitones: 0 }],
        history: [],
        playback: { state: 'playing', error: null, connected: true, volume: .75 },
        ...overrides,
    });

    function bootPitch(fetch: (path: string, init?: any) => Promise<any>) {
        return boot({
            stored: { 'karaoke-token-party-room': 'saved-token', 'karaoke-name-party-room': 'Ada' },
            fetch,
            worker: FakeWorker,
        });
    }

    it('renders Key controls with signed labels for the current song', async () => {
        const page = bootPitch(async () => response(200, liveStatus()));
        await settle();

        expect(page.nodes.get('pitch-down')!.disabled).toBe(false);
        expect(page.nodes.get('pitch-up')!.disabled).toBe(false);
        expect(page.nodes.get('pitch-value')!.textContent).toBe('Key: 0');
        expect(page.nodes.get('pitch-value')!.disabled).toBe(true);
        expect(page.nodes.get('pitch-value')!.getAttribute('aria-label')).toMatch(/original pitch/);
    });

    it('disables boundary buttons with a visible reason and updates the signed label', async () => {
        const page = bootPitch(async () => response(200, liveStatus({ current: { itemId: 'now', videoId: 'song', title: 'Current Song', pitchSemitones: -6 } })));
        await settle();

        expect(page.nodes.get('pitch-down')!.disabled).toBe(true);
        expect(page.nodes.get('pitch-value')!.textContent).toBe('Key: −6');
        expect(page.nodes.get('pitch-down')!.getAttribute('aria-label')).toMatch(/lowest key/i);

        page.nodes.get('pitch-up')!.dispatch('click');
        await settle();
        // Optimistic display reflects the newest write; canonical status converges.
        expect(page.nodes.get('pitch-value')!.textContent).toBe('Key: −5');
    });

    it('sends absolute pitch writes to /control/pitch with the item id', async () => {
        const bodies: Array<{ path: string, body: unknown }> = [];
        let acceptedPitch = 0;
        const page = bootPitch(async (path, init) => {
            if (path === '/control/pitch') { bodies.push({ path, body: JSON.parse(String(init?.body)) }); acceptedPitch = JSON.parse(String(init?.body)).pitchSemitones; }
            return response(200, liveStatus({ current: { itemId: 'now', videoId: 'song', title: 'Current Song', pitchSemitones: acceptedPitch } }));
        });
        await settle();

        page.nodes.get('pitch-up')!.dispatch('click');
        await settle();

        expect(bodies).toContainEqual({ path: '/control/pitch', body: { itemId: 'now', pitchSemitones: 1 } });
    });

    it('sends zero on reset as a normal state write', async () => {
        const bodies: Array<unknown> = [];
        let acceptedPitch = 2;
        const page = bootPitch(async (path, init) => {
            if (path === '/control/pitch') { bodies.push(JSON.parse(String(init?.body))); acceptedPitch = JSON.parse(String(init?.body)).pitchSemitones; }
            return response(200, liveStatus({ current: { itemId: 'now', videoId: 'song', title: 'Current Song', pitchSemitones: acceptedPitch } }));
        });
        await settle();
        expect(page.nodes.get('pitch-value')!.textContent).toBe('Key: 2');

        page.nodes.get('pitch-value')!.dispatch('click');
        await settle();

        expect(bodies).toContainEqual({ itemId: 'now', pitchSemitones: 0 });
        expect(page.nodes.get('pitch-value')!.textContent).toBe('Key: 0');
    });

    it('disables the whole Key group when no song is playing', async () => {
        const page = bootPitch(async () => response(200, liveStatus({ current: null })));
        await settle();

        for (const id of ['pitch-down', 'pitch-up', 'pitch-value']) expect(page.nodes.get(id)!.disabled).toBe(true);
        expect(page.nodes.get('pitch-value')!.textContent).toMatch(/no song/i);
    });

    it('shows why the Key group is unavailable while the player is disconnected', async () => {
        const page = bootPitch(async () => response(200, liveStatus({ playback: { state: 'playing', error: null, connected: false, volume: .75 } })));
        await settle();

        expect(page.nodes.get('pitch-up')!.disabled).toBe(true);
        expect(page.nodes.get('pitch-value')!.textContent).toMatch(/unavailable/i);
        expect(page.nodes.get('pitch-value')!.getAttribute('aria-label')).toMatch(/unavailable/i);
    });

    it('hides the key chip at zero pitch and shows it when nonzero', async () => {
        const page = bootPitch(async () => response(200, liveStatus({ queue: [
            { itemId: 'q1', videoId: 'queued', title: 'Zero Song', pitchSemitones: 0 },
            { itemId: 'q2', videoId: 'queued2', title: 'Tuned Song', pitchSemitones: -2 },
        ] })));
        await settle();

        const html = page.nodes.get('queue-list')!.innerHTML;
        const zeroCard = html.split('</div>').find((card) => card.includes('data-item-id="q1"')) || '';
        expect(zeroCard).not.toContain('queue-key'); // zero-state shows nothing
        expect(html).toContain('queue-key'); // the tuned card gets a chip
        expect(html).toContain('Key −2');
    });

    it('opens the song-actions sheet when the card body is tapped', async () => {
        const page = bootPitch(async () => response(200, liveStatus()));
        await settle();

        const main = new FakeNode();
        main.tagName = 'button';
        main.classList.add('queue-main');
        main.dataset.itemId = 'q1';
        page.nodes.get('queue-list')!.dispatch('click', { target: main });

        expect(page.nodes.get('song-actions-title')!.textContent).toBe('Queued Song');
        expect(page.nodes.get('queue-item-remove')!.hidden).toBe(false);
    });

    function openQueueSheet(page: ReturnType<typeof boot>, itemId = 'q1') {
        const more = new FakeNode();
        more.tagName = 'button';
        more.classList.add('secondary', 'queue-more');
        more.dataset.itemId = itemId;
        page.nodes.get('queue-list')!.dispatch('click', { target: more });
    }

    it('opens the sheet with queue actions and keeps Move up disabled at the top', async () => {
        const page = bootPitch(async () => response(200, liveStatus({ queue: [
            { itemId: 'q1', videoId: 'queued', title: 'First Song', pitchSemitones: 0 },
            { itemId: 'q2', videoId: 'queued2', title: 'Second Song', pitchSemitones: 0 },
        ] })));
        await settle();

        openQueueSheet(page, 'q1');
        expect(page.nodes.get('song-actions-title')!.textContent).toBe('First Song');
        expect(page.nodes.get('queue-item-play')!.hidden).toBe(false);
        expect(page.nodes.get('queue-item-up')!.hidden).toBe(false);
        expect(page.nodes.get('queue-item-up')!.disabled).toBe(true);
        expect(page.nodes.get('queue-item-up')!.getAttribute('aria-label')).toMatch(/top of the queue/i);
        expect(page.nodes.get('queue-item-down')!.disabled).toBe(false);
        expect(page.nodes.get('queue-item-remove')!.hidden).toBe(false);
        expect(page.nodes.get('queue-item-pitch')!.hidden).toBe(false);

        page.nodes.get('queue-item-up')!.dispatch('click');
        await settle();
        // Disabled at the top: the sheet stays open and the inline reason explains why.
        expect(page.nodes.get('song-actions')!.hidden).toBe(false);
        expect(page.nodes.get('queue-item-status')!.hidden).toBe(false);
        expect(page.nodes.get('queue-item-status')!.textContent).toMatch(/top of the queue/i);
    });

    it('sends /queue/move and /queue/remove from the sheet for a mid-queue item', async () => {
        const bodies: Array<{ path: string, body: unknown }> = [];
        const page = bootPitch(async (path, init) => {
            if (path !== '/status') bodies.push({ path, body: JSON.parse(String(init?.body)) });
            return response(200, liveStatus({ queue: [
                { itemId: 'q1', videoId: 'queued', title: 'First Song', pitchSemitones: 0 },
                { itemId: 'q2', videoId: 'queued2', title: 'Second Song', pitchSemitones: 0 },
            ] }));
        });
        await settle();

        openQueueSheet(page, 'q2');
        page.nodes.get('queue-item-up')!.dispatch('click');
        await settle();
        expect(bodies).toContainEqual({ path: '/queue/move', body: { itemId: 'q2', position: 0 } });

        openQueueSheet(page, 'q2');
        page.nodes.get('queue-item-remove')!.dispatch('click');
        await settle();
        expect(bodies).toContainEqual({ path: '/queue/remove', body: { itemId: 'q2' } });
    });

    it('renders the key stepper in the sheet with clamped bounds and reasons', async () => {
        const page = bootPitch(async () => response(200, liveStatus({ queue: [{ itemId: 'q1', videoId: 'queued', title: 'Queued Song', pitchSemitones: 6 }] })));
        await settle();

        openQueueSheet(page);
        expect(page.nodes.get('queue-item-pitch-value')!.textContent).toBe('Key: 6');
        expect(page.nodes.get('queue-item-pitch-up')!.disabled).toBe(true);
        expect(page.nodes.get('queue-item-pitch-up')!.getAttribute('aria-label')).toMatch(/highest key/i);
        expect(page.nodes.get('queue-item-status')!.textContent).toMatch(/highest key/i);
    });

    it('sends pending-entry pitch writes from the sheet key stepper', async () => {
        const bodies: Array<unknown> = [];
        let acceptedQueuePitch = 0;
        const page = bootPitch(async (path, init) => {
            if (path === '/control/pitch') { bodies.push(JSON.parse(String(init?.body))); acceptedQueuePitch = JSON.parse(String(init?.body)).pitchSemitones; }
            return response(200, liveStatus({ queue: [{ itemId: 'q1', videoId: 'queued', title: 'Queued Song', pitchSemitones: acceptedQueuePitch }] }));
        });
        await settle();

        openQueueSheet(page);
        expect(page.nodes.get('queue-item-pitch-value')!.textContent).toBe('Key: 0');
        page.nodes.get('queue-item-pitch-up')!.dispatch('click');
        await settle();

        expect(bodies).toContainEqual({ itemId: 'q1', pitchSemitones: 1 });
    });

    it('never rolls the display back when an older pitch response lands after a newer write', async () => {
        const firstPitch = deferred<any>();
        let responses = 0;
        let canonicalPitch = 0;
        const page = bootPitch(async (path, init) => {
            if (path === '/control/pitch') {
                responses += 1;
                const requested = JSON.parse(String(init?.body)).pitchSemitones;
                if (requested === 1) return firstPitch.promise;
                canonicalPitch = 2;
                return response(200, liveStatus({ current: { itemId: 'now', videoId: 'song', title: 'Current Song', pitchSemitones: canonicalPitch } }));
            }
            return response(200, liveStatus({ current: { itemId: 'now', videoId: 'song', title: 'Current Song', pitchSemitones: canonicalPitch } }));
        });
        await settle();

        // First write (+1) hangs; second write (+2) completes first.
        page.nodes.get('pitch-up')!.dispatch('click');
        await settle();
        page.nodes.get('pitch-up')!.dispatch('click');
        await settle();
        expect(page.nodes.get('pitch-value')!.textContent).toBe('Key: 2');

        firstPitch.resolve(response(200, liveStatus({ current: { itemId: 'now', videoId: 'song', title: 'Current Song', pitchSemitones: 1 } })));
        await settle();
        // The stale response must NOT roll the displayed value back to 1.
        expect(page.nodes.get('pitch-value')!.textContent).toBe('Key: 2');
        expect(responses).toBeGreaterThanOrEqual(2);
    });

    it('converges on canonical status state from a later poll', async () => {
        const page = bootPitch(async () => response(200, liveStatus({ current: { itemId: 'now', videoId: 'song', title: 'Current Song', pitchSemitones: -3 } })));
        await settle();

        expect(page.nodes.get('pitch-value')!.textContent).toBe('Key: −3');
    });
});

describe('guest direct-apply interrupt with undo', () => {
    const playingStatus = (overrides: Record<string, unknown> = {}) => ({
        current: { itemId: 'now', videoId: 'current-vid', title: 'Current Song', channel: 'Now Ch', duration: '2:00', thumbnail: 'http://img/now', requestedBy: 'Kim', pitchSemitones: -3 },
        queue: [{ itemId: 'q1', videoId: 'queued', title: 'Queued Song', pitchSemitones: 0 }],
        history: [],
        playback: { state: 'playing', error: null, connected: true, volume: .75 },
        ...overrides,
    });

    function bootPlay(fetch: (path: string, init?: any) => Promise<any>) {
        return boot({
            stored: { 'karaoke-token-party-room': 'saved-token', 'karaoke-name-party-room': 'Ada' },
            fetch,
            worker: FakeWorker,
        });
    }

    // Search, open the result's action sheet, and leave it ready for Play now.
    async function openResultSheet(page: ReturnType<typeof boot>) {
        page.nodes.get('karaoke-search')!.value = 'pick';
        page.nodes.get('search-form')!.dispatch('submit');
        await settle();
        page.nodes.get('results')!.children[0]!.querySelector('.result-main')!.dispatch('click');
        return page.nodes.get('song-actions')!;
    }

    it('plays a search result immediately with an undo toast — no confirm dialog', async () => {
        const bodies: Array<{ path: string, body: unknown }> = [];
        // Boot with a search result present: open its sheet, then Play now.
        const status = playingStatus();
        const page = bootPlay(async (path, init) => {
            if (path !== '/status') bodies.push({ path, body: JSON.parse(String(init?.body)) });
            if (path === '/search') return response(200, { items: [{ id: 'result-vid', title: 'New Pick' }] });
            return response(200, status);
        });
        await settle();
        const sheet = await openResultSheet(page);
        expect(sheet.hidden).toBe(false);
        page.nodes.get('action-now')!.dispatch('click');
        await settle();

        expect(sheet.hidden).toBe(true);
        expect(bodies).toContainEqual({ path: '/queue/play-now', body: expect.objectContaining({ videoId: 'result-vid', title: 'New Pick', requestedBy: 'Ada' }) });
        expect(page.nodes.get('toast-text')!.textContent).toContain('Now playing');
        expect(page.nodes.get('toast-undo')!.hidden).toBe(false);
    });

    it('plays a queued item immediately with the same {itemId} body and shows undo', async () => {
        const bodies: Array<{ path: string, body: unknown }> = [];
        const page = bootPlay(async (path, init) => {
            if (path !== '/status') bodies.push({ path, body: JSON.parse(String(init?.body)) });
            return response(200, playingStatus());
        });
        await settle();

        const more = new FakeNode();
        more.tagName = 'button';
        more.classList.add('secondary', 'queue-more');
        more.dataset.itemId = 'q1';
        page.nodes.get('queue-list')!.dispatch('click', { target: more });
        page.nodes.get('queue-item-play')!.dispatch('click');
        await settle();

        expect(bodies).toContainEqual({ path: '/queue/play', body: { itemId: 'q1' } });
        expect(page.nodes.get('toast-undo')!.hidden).toBe(false);
    });

    it('shows a plain toast without Undo when nothing was playing', async () => {
        const page = bootPlay(async (path) => {
            if (path === '/search') return response(200, { items: [{ id: 'result-vid', title: 'New Pick' }] });
            return response(200, playingStatus({ current: null }));
        });
        await settle();
        await openResultSheet(page);

        page.nodes.get('action-now')!.dispatch('click');
        await settle();

        expect(page.nodes.get('toast-text')!.textContent).toBe('Playing now.');
        expect(page.nodes.get('toast-undo')!.hidden).toBe(true);
    });

    it('re-queues the interrupted song at the front via /queue/next on Undo', async () => {
        const bodies: Array<{ path: string, body: unknown }> = [];
        const page = bootPlay(async (path, init) => {
            if (path !== '/status') bodies.push({ path, body: JSON.parse(String(init?.body)) });
            if (path === '/search') return response(200, { items: [{ id: 'result-vid', title: 'New Pick' }] });
            return response(200, playingStatus());
        });
        await settle();
        await openResultSheet(page);

        page.nodes.get('action-now')!.dispatch('click');
        await settle();
        expect(page.nodes.get('toast-undo')!.hidden).toBe(false);

        page.nodes.get('toast-undo')!.dispatch('click');
        await settle();

        const undoCall = bodies.find((entry) => entry.path === '/queue/next');
        expect(undoCall).toBeDefined();
        expect(undoCall!.body).toMatchObject({
            videoId: 'current-vid',
            title: 'Current Song',
            channel: 'Now Ch',
            duration: '2:00',
            thumbnail: 'http://img/now',
            requestedBy: 'Kim',
            pitchSemitones: -3,
            itemId: expect.any(String),
        });
        expect(page.nodes.get('toast-undo')!.hidden).toBe(true);

        // Undo has to work again for the next interruption.
        page.nodes.get('results')!.children[0]!.querySelector('.result-main')!.dispatch('click');
        page.nodes.get('action-now')!.dispatch('click');
        await settle();
        expect(page.nodes.get('toast-undo')!).toMatchObject({ hidden: false, disabled: false });
        page.nodes.get('toast-undo')!.dispatch('click');
        await settle();
        expect(bodies.filter((entry) => entry.path === '/queue/next')).toHaveLength(2);
    });

    it('keeps the Clear-queue confirm gate before destroying the queue', async () => {
        const bodies: Array<{ path: string, body: unknown }> = [];
        const page = bootPlay(async (path, init) => {
            if (path !== '/status') bodies.push({ path, body: JSON.parse(String(init?.body)) });
            return response(200, playingStatus());
        });
        await settle();

        page.nodes.get('clear-queue')!.dispatch('click');
        const confirm = page.nodes.get('clear-queue-confirm')!;
        expect(confirm.hidden).toBe(false);

        // Only the confirm button clears; cancel closes without a request.
        page.nodes.get('clear-queue-cancel')!.dispatch('click');
        expect(confirm.hidden).toBe(true);
        expect(bodies).toEqual([]);
    });
});

describe('guest profile flow', () => {
    function bootProfile(fetch: (path: string, init?: any) => Promise<any>) {
        return boot({
            stored: { 'karaoke-token-party-room': 'saved-token', 'karaoke-name-party-room': 'Ada' },
            fetch,
            worker: FakeWorker,
        });
    }

    it('opens the Profile dialog from the header button and shows the singer name', async () => {
        const page = bootProfile(async () => response(200, { current: null, queue: [], history: [], playback: {} }));
        await settle();

        page.nodes.get('change-token')!.dispatch('click');
        expect(page.nodes.get('profile-dialog')!.hidden).toBe(false);
        expect(page.nodes.get('profile-guest')!.textContent).toBe('Singing as Ada');
        expect(page.nodes.get('auto-kj-toggle')!.hidden).toBe(false);

        page.nodes.get('profile-cancel')!.dispatch('click');
        expect(page.nodes.get('profile-dialog')!.hidden).toBe(true);

        page.nodes.get('change-token')!.dispatch('click');
        page.nodes.get('profile-switch')!.dispatch('click');
        expect(page.nodes.get('auth-gate')!.hidden).toBe(false);
        expect(page.nodes.get('token-status')!.textContent).toMatch(/name or party token/i);
    });

    it('toggles auto-KJ from the Profile dialog and POSTs /control/auto-kj, reverting on failure', async () => {
        const bodies: Array<unknown> = [];
        let fail = true;
        const page = bootProfile(async (path, init) => {
            if (path === '/control/auto-kj') {
                bodies.push(JSON.parse(String(init?.body)));
                if (fail) return response(500);
                return response(200, { current: null, queue: [], history: [], playback: {}, autoKj: { enabled: JSON.parse(String(init?.body)).enabled } });
            }
            return response(200, { current: null, queue: [], history: [], playback: {} });
        });
        await settle();

        page.nodes.get('change-token')!.dispatch('click');
        const toggle = page.nodes.get('auto-kj-toggle')!;
        toggle.checked = true;
        toggle.dispatch('change');
        await settle();
        expect(bodies).toContainEqual({ enabled: true });
        // Reverted on failure.
        expect(toggle.checked).toBe(false);
        expect(toggle.disabled).toBe(false);

        fail = false;
        toggle.checked = true;
        toggle.dispatch('change');
        await settle();
        expect(bodies).toEqual([{ enabled: true }, { enabled: true }]);
        expect(toggle.checked).toBe(true);
    });
});

describe('guest status worker wiring', () => {
    const liveStatus = () => ({ current: { itemId: 'now', videoId: 'song', title: 'Current Song' }, queue: [], history: [], playback: { state: 'playing', error: null, connected: true, volume: .75 } });

    function bootWithWorker(fetch: (path: string, init?: any) => Promise<any>) {
        const workers: FakeWorker[] = [];
        const workerFactory = class extends FakeWorker {
            constructor(url: string) { super(url); workers.push(this); }
        };
        const page = boot({
            stored: { 'karaoke-token-party-room': 'saved-token', 'karaoke-name-party-room': 'Ada' },
            fetch,
            worker: workerFactory,
        });
        return { page, workers };
    }

    it('boots the status worker after a successful join and renders its pushed statuses', async () => {
        const { page, workers } = bootWithWorker(async () => response(200, liveStatus()));
        await settle();
        expect(workers).toHaveLength(1);
        expect(workers[0].url).toBe('/guest-worker.js');
        expect(workers[0].messages[0]).toEqual({ type: 'start', token: 'saved-token' });

        workers[0].receive({ type: 'status', status: { ...liveStatus(), queue: [{ itemId: 'q1', videoId: 'queued', title: 'Queued Song' }] } });
        expect(page.nodes.get('queue-list')!.innerHTML).toContain('Queued Song');
        expect(page.nodes.get('queue-count')!.textContent).toBe('1 song');
    });

    it('resyncs immediately when the phone becomes visible again', async () => {
        const calls: string[] = [];
        const { page, workers } = bootWithWorker(async (path) => { calls.push(path); return response(200, liveStatus()); });
        await settle();
        const visibility = page.documentListeners.get('visibilitychange') ?? [];
        expect(visibility.length).toBeGreaterThan(0);
        workers[0].messages.length = 0;
        calls.length = 0;

        visibility[0]!({ visibilityState: 'visible' });
        await settle();
        expect(workers[0].messages).toContainEqual({ type: 'resync' });
        expect(calls).toContain('/status');
    });

    it('terminates the worker and clears the token when the worker reports the session expired', async () => {
        const { page, workers } = bootWithWorker(async () => response(200, liveStatus()));
        await settle();
        workers[0].receive({ type: 'unauthorized' });
        await settle();
        expect(workers[0].terminated).toBe(true);
        expect(page.nodes.get('auth-gate')!.hidden).toBe(false);
        expect(page.storage.has('karaoke-token-party-room')).toBe(false);
    });

    it('shows the reconnecting notice when the worker detects a sleep gap', async () => {
        const { page, workers } = bootWithWorker(async () => response(200, liveStatus()));
        await settle();
        workers[0].receive({ type: 'resync' });
        expect(page.nodes.get('control-status')!.textContent).toMatch(/reconnecting|updating/i);
    });
});

describe('guest worker script', () => {
    afterEach(() => { vi.useRealTimers(); });

    function bootWorkerScript(fetchImpl: (path: string, init?: any) => Promise<any>) {
        const posted: any[] = [];
        const self: any = { postMessage: (message: any) => posted.push(message), onmessage: null };
        const run = new Function('self', 'fetch', 'setTimeout', 'clearTimeout', guestWorker());
        run(self, fetchImpl, setTimeout, clearTimeout);
        return { posted, receive: (data: any) => self.onmessage({ data }) };
    }

    it('polls /status with the bearer token on start and on each tick, forwarding the payload', async () => {
        vi.useFakeTimers();
        const requests: Array<{ path: string, authorization?: string }> = [];
        const worker = bootWorkerScript(async (path, init) => {
            requests.push({ path, authorization: init?.headers?.Authorization });
            return response(200, { current: null, queue: [], history: [], playback: {} });
        });
        worker.receive({ type: 'start', token: 'party' });
        await vi.advanceTimersByTimeAsync(0);
        expect(requests).toEqual([{ path: '/status', authorization: 'Bearer party' }]);
        expect(worker.posted[0]).toEqual(expect.objectContaining({ type: 'status' }));

        await vi.advanceTimersByTimeAsync(2500);
        expect(requests).toHaveLength(2);
    });

    it('announces a resync after the phone sleeps through a long timer gap', async () => {
        let now = 1_000_000;
        const realNow = Date.now;
        Date.now = () => now;
        try {
            const posted: any[] = [];
            const timers: Array<() => void> = [];
            const self: any = { postMessage: (message: any) => posted.push(message), onmessage: null };
            const run = new Function('self', 'fetch', 'setTimeout', 'clearTimeout', guestWorker());
            run(self, async () => response(200, { current: null, queue: [], history: [], playback: {} }),
                (callback: () => void) => { timers.push(callback); return timers.length; }, () => {});
            self.onmessage({ data: { type: 'start', token: 'party' } });
            for (let i = 0; i < 10; i += 1) await Promise.resolve();
            expect(posted.some((message) => message.type === 'resync')).toBe(false);

            // The phone slept: real time jumped far past the worker's tick cadence.
            now += 60_000;
            (timers[0] as unknown as () => void)();
            for (let i = 0; i < 10; i += 1) await Promise.resolve();
            expect(posted.some((message) => message.type === 'resync')).toBe(true);
            expect(posted.some((message) => message.type === 'status')).toBe(true);
        } finally {
            Date.now = realNow;
        }
    });

    it('reports offline on failures and keeps retrying', async () => {
        vi.useFakeTimers();
        let failures = 2;
        const worker = bootWorkerScript(async () => {
            if (failures-- > 0) throw new Error('network down');
            return response(200, { current: null, queue: [], history: [], playback: {} });
        });
        worker.receive({ type: 'start', token: 'party' });
        await vi.advanceTimersByTimeAsync(0);
        expect(worker.posted[0]).toEqual({ type: 'offline' });
        await vi.advanceTimersByTimeAsync(60_000);
        expect(worker.posted.some((message) => message.type === 'status')).toBe(true);
    });

    it('reports unauthorized instead of offline on a 401', async () => {
        vi.useFakeTimers();
        const worker = bootWorkerScript(async () => response(401, { error: 'unauthorized' }));
        worker.receive({ type: 'start', token: 'expired' });
        await vi.advanceTimersByTimeAsync(0);
        expect(worker.posted).toEqual([{ type: 'unauthorized' }]);
    });

    it('stops polling after a stop message', async () => {
        vi.useFakeTimers();
        let polls = 0;
        const worker = bootWorkerScript(async () => { polls += 1; return response(200, { current: null, queue: [], history: [], playback: {} }); });
        worker.receive({ type: 'start', token: 'party' });
        await vi.advanceTimersByTimeAsync(0);
        worker.receive({ type: 'stop' });
        await vi.advanceTimersByTimeAsync(60_000);
        expect(polls).toBe(1);
    });
});

describe('telling guests when they are up', () => {
    const item = (itemId: string, requestedBy: string) => ({ itemId, videoId: 'song', title: 'Song ' + itemId, requestedBy, pitchSemitones: 0 });
    const statusOf = (current: any, queue: any[], waits: number[]) => ({
        current, queue, upcoming: queue.map((entry, index) => ({ itemId: entry.itemId, startsInSeconds: waits[index] })), history: [],
        playback: { state: 'playing', error: null, lastSeen: 1, connected: true, volume: .75 },
    });
    function bootTurns(initial: any) {
        const state = { status: initial };
        const page = boot({ stored: { 'karaoke-token-party-room': 'saved-token', 'karaoke-name-party-room': 'Ada  Lovelace' }, fetch: async () => response(200, state.status) });
        const show = async (status: any) => { state.status = status; page.timers[0]!(); await settle(); };
        return { ...page, show };
    }

    it('counts down to the next own song, alerts once when next, then says it is their turn', async () => {
        const [bob, cat, ada] = [item('b', 'Bob'), item('c', 'Cat'), item('a', 'ada lovelace')];
        const page = bootTurns(statusOf(bob, [cat, ada], [100, 480]));
        await settle();
        const turn = page.nodes.get('turn')!;
        expect(turn.textContent).toBe('You’re up in 2 songs, about 8 min');
        expect(turn.classList.contains('soon')).toBe(false);
        expect(page.nodes.get('toast-text')!.textContent).toBe('');

        page.nodes.get('toast')!.hidden = true;
        await page.show(statusOf(cat, [ada], [200]));
        expect(turn.textContent).toBe('🎤 You’re next — about 3 min');
        expect(turn.classList.contains('soon')).toBe(true);
        expect(page.nodes.get('toast-text')!.textContent).toBe('You’re next! Get ready to sing.');

        page.nodes.get('toast')!.hidden = true;
        await page.show(statusOf(cat, [ada], [30]));
        expect(turn.textContent).toBe('🎤 You’re next — less than a minute');
        expect(page.nodes.get('toast')!.hidden).toBe(true);

        await page.show(statusOf(ada, [], []));
        expect(turn.textContent).toBe('🎤 You’re up — sing!');
        await page.show(statusOf(bob, [], []));
        expect(turn.hidden).toBe(true);
    });

    it('marks own songs in the queue', async () => {
        const page = bootTurns(statusOf(item('b', 'Bob'), [item('c', 'Cat'), item('a', 'Ada Lovelace')], [1, 2]));
        await settle();
        const html = page.nodes.get('queue-list')!.innerHTML;
        expect(html.match(/class="queued mine"/g)).toHaveLength(1);
        expect(html).toContain('Your song');
        expect(html).toContain('Requested by Cat');
    });
});

describe('adding songs from the action sheet', () => {
    it.each(['action-add', 'action-next'])('leaves %s usable for the next song', async (button) => {
        const page = boot({
            stored: { 'karaoke-token-party-room': 'saved-token', 'karaoke-name-party-room': 'Ada' },
            fetch: async (path) => response(200, path === '/search' ? { items: [{ id: 'song', title: 'Song' }] } : { current: null, queue: [], history: [], playback: {} }),
        });
        await settle();
        page.nodes.get('karaoke-search')!.value = 'song';
        page.nodes.get('search-form')!.dispatch('submit');
        await settle();
        page.nodes.get('results')!.children[0]!.querySelector('.result-main')!.dispatch('click');
        page.nodes.get(button)!.dispatch('click');
        await settle();
        await settle();
        expect(page.nodes.get(button)!.disabled).toBe(false);
    });
});

describe('songs that are already queued', () => {
    const queued = (videoId: string, requestedBy?: string) => ({ itemId: 'q-' + videoId, videoId, title: videoId, requestedBy, pitchSemitones: 0 });
    async function bootSearch(initial: any, results = ['playing', 'sarahs', 'mine', 'fresh'].map((id) => ({ id, title: id }))) {
        const state = { status: { history: [], playback: { state: 'playing', connected: true, volume: .75 }, ...initial } };
        const posts: Array<{ path: string, body: any }> = [];
        const page = boot({
            stored: { 'karaoke-token-party-room': 'saved-token', 'karaoke-name-party-room': 'Ada' },
            fetch: async (path, init) => {
                if (path === '/search') return response(200, { items: results });
                if (path !== '/status') posts.push({ path, body: JSON.parse(String(init?.body)) });
                return response(200, path === '/status' ? state.status : { position: 2 });
            },
        });
        await settle();
        page.nodes.get('karaoke-search')!.value = 'song';
        page.nodes.get('search-form')!.dispatch('submit');
        await settle();
        const rows = () => page.nodes.get('results')!.children;
        return { ...page, state, posts, rows, html: () => rows().map((row) => row.querySelector('.result-main')!.innerHTML) };
    }
    const initial = { current: queued('playing', 'Bob'), queue: [queued('sarahs', 'Sarah'), queued('mine', 'ada')] };

    it('marks them in search results and keeps the marks current', async () => {
        const page = await bootSearch(initial);
        expect(page.html()[0]).toContain('Playing now');
        expect(page.html()[1]).toContain('Already queued by Sarah');
        expect(page.html()[2]).toContain('Already queued by you');
        expect(page.html()[3]).not.toContain('already');

        page.state.status = { ...page.state.status, queue: [queued('fresh', '<b>Eve</b>')] };
        page.timers[0]!();
        await settle();
        expect(page.html()[1]).not.toContain('already');
        expect(page.html()[3]).toContain('Already queued by &lt;b&gt;Eve&lt;/b&gt;');
    });

    it('says so in the action sheet', async () => {
        const page = await bootSearch(initial);
        page.rows()[1]!.querySelector('.result-main')!.dispatch('click');
        expect(page.nodes.get('action-duplicate')!).toMatchObject({ hidden: false, textContent: 'Already queued by Sarah' });
        page.rows()[3]!.querySelector('.result-main')!.dispatch('click');
        expect(page.nodes.get('action-duplicate')!.hidden).toBe(true);
    });

    it('warns after adding a repeat, and Undo removes only the new copy', async () => {
        const page = await bootSearch(initial);
        const add = page.rows()[1]!.querySelector('.quick-add')!;
        add.dispatch('click');
        await settle();
        await settle();
        expect(page.nodes.get('toast-text')!.textContent).toBe('Added again — already queued by Sarah.');
        expect(page.nodes.get('toast-undo')!.hidden).toBe(false);
        page.nodes.get('toast-undo')!.dispatch('click');
        await settle();
        await settle();
        expect(page.posts.map(({ path }) => path)).toEqual(['/queue', '/queue/remove']);
        expect(page.posts[1]!.body.itemId).toBe(page.posts[0]!.body.itemId);
        expect(add).toMatchObject({ textContent: '＋', disabled: false });
    });

    it('warns about another version of a queued or playing song', async () => {
        const page = await bootSearch({
            current: { ...queued('v1', 'Bob'), title: 'Adele - Hello (Karaoke Version)' },
            queue: [{ ...queued('v2', 'Sarah'), title: 'ABBA - Dancing Queen (Karaoke Version)' }],
        }, [
            { id: 'v3', title: 'Hello - Adele | Karaoke Version | KaraFun' },
            { id: 'v4', title: 'DANCING QUEEN - ABBA (HD Karaoke)' },
            { id: 'v5', title: 'Lionel Richie - Hello (Karaoke Version)' },
        ]);
        expect(page.html()[0]).toContain('Another version is playing now');
        expect(page.html()[1]).toContain('Another version already queued by Sarah');
        expect(page.html()[2]).not.toContain('already');
        page.rows()[1]!.querySelector('.quick-add')!.dispatch('click');
        await settle();
        expect(page.nodes.get('toast-text')!.textContent).toBe('Added — another version already queued by Sarah.');
        expect(page.nodes.get('toast-undo')!.hidden).toBe(false);
    });

    it('adds other songs without a warning', async () => {
        const page = await bootSearch(initial);
        page.rows()[3]!.querySelector('.quick-add')!.dispatch('click');
        await settle();
        expect(page.nodes.get('toast-text')!.textContent).toBe('Added — currently #3 in queue.');
        expect(page.nodes.get('toast-undo')!.hidden).toBe(true);
    });
});
