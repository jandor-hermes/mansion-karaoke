import { afterEach, describe, expect, it } from 'vitest';
import { createControlPlane, type ControlPlane, isAllowedOrigin, resolveBindAddress } from '../src/index.js';

const planes: ControlPlane[] = [];
afterEach(async () => { await Promise.all(planes.splice(0).map((plane) => plane.close())); });

async function start(bind?: string) {
    const plane = createControlPlane({ token: 'test-token', roomId: 'party-room', ...(bind ? { bind } : {}) });
    await plane.listen(0);
    planes.push(plane);
    return plane;
}

describe('guest UI CORS policy', () => {
    it('accepts same-LAN http origins and loopback origins', () => {
        expect(isAllowedOrigin('http://192.168.4.31:3010')).toBe(true);
        expect(isAllowedOrigin('http://192.168.0.1')).toBe(true);
        expect(isAllowedOrigin('http://10.0.0.5:3010')).toBe(true);
        expect(isAllowedOrigin('http://172.16.0.9:3010')).toBe(true);
        expect(isAllowedOrigin('http://172.31.255.255:3010')).toBe(true);
        expect(isAllowedOrigin('http://localhost:3010')).toBe(true);
        expect(isAllowedOrigin('http://127.0.0.1:3010')).toBe(true);
        expect(isAllowedOrigin('moz-extension://local-karaoke-player')).toBe(true);
    });

    it('rejects non-LAN, private-range edge, and https origins', () => {
        expect(isAllowedOrigin('https://192.168.4.31:3010')).toBe(false);
        expect(isAllowedOrigin('https://evil.example.com')).toBe(false);
        expect(isAllowedOrigin('http://example.com')).toBe(false);
        expect(isAllowedOrigin('http://172.32.0.1:3010')).toBe(false);
        expect(isAllowedOrigin('http://172.15.0.1:3010')).toBe(false);
        expect(isAllowedOrigin('http://193.168.4.31:3010')).toBe(false);
        expect(isAllowedOrigin('http://1025.168.4.31:3010')).toBe(false);
        expect(isAllowedOrigin(undefined)).toBe(false);
        expect(isAllowedOrigin('not a url')).toBe(false);
    });

    it('applies the CORS policy to real responses', async () => {
        const plane = await start();
        const allowed = await fetch(`${plane.url}/status`, {
            method: 'OPTIONS',
            headers: { Origin: 'http://192.168.4.99:8080', 'Access-Control-Request-Method': 'GET' },
        });
        expect(allowed.headers.get('access-control-allow-origin')).toBe('http://192.168.4.99:8080');
        const denied = await fetch(`${plane.url}/status`, {
            method: 'OPTIONS',
            headers: { Origin: 'https://evil.example.com', 'Access-Control-Request-Method': 'GET' },
        });
        expect(denied.headers.get('access-control-allow-origin')).toBeNull();
    });
});

/** Ignores wrapping and indentation, so fragments match however the page files are formatted. */
const flat = (text: string) => text.replace(/\s+/g, '');

describe('guest UI page', () => {
    it('serves the phone guest UI at GET / without a token', async () => {
        const plane = await start();
        const response = await fetch(`${plane.url}/`);
        expect(response.status).toBe(200);
        expect(response.headers.get('content-type')).toContain(flat('text/html'));
        const html = flat(await response.text());
        expect(html).toContain(flat('karaoke-search'));          // search input
        expect(html).toContain(flat('id="token-input" type="text"'));
        expect(html).toContain(flat('name-input'));
        expect(html).toContain(flat('karaoke-name-party-room'));
        expect(html).toContain(flat('requestedBy'));
        expect(html).toContain(flat("new URLSearchParams(location.hash.slice(1)).get('token')"));
        expect(html).toContain(flat('history.replaceState'));
        expect(html).toContain(flat('now-playing'));            // now playing section
        expect(html).toContain(flat('queue-list'));              // queue list
        expect(html).toContain(flat('/search'));                 // API wiring
        expect(html).toContain(flat('/control/skip'));           // control buttons
        expect(html).toContain(flat('/control/volume'));
        expect(html).toContain(flat('/control/fullscreen'));
        expect(html).toContain(flat('/queue/remove'));          // queue remove button
        expect(html).toContain(flat('/queue/move'));            // queue move up/down buttons
        expect(html).toContain(flat('queue-item-remove'));      // sheet action markers
        expect(html).toContain(flat('queue-item-up'));
        expect(html).toContain(flat('queue-item-down'));
        expect(html).toContain(flat('song-actions'));
        expect(html).toContain(flat('action-add'));
        expect(html).toContain(flat('action-next'));
        expect(html).toContain(flat('action-now'));
        expect(html).not.toContain(flat('play-now-confirm'));   // interrupt confirm replaced by direct-apply + undo
        expect(html).not.toContain(flat('queue-play-confirm'));
        expect(html).toContain(flat('toast-undo'));              // undo affordance in the toast
        expect(html).toMatch(/<divclass="toast"id="toast"[^>]*><span[^>]*><\/span><buttonclass="toast-undo"/); // inside the toast, or it renders under the nav
        expect(html).toContain(flat('showUndoToast'));
        expect(html).toContain(flat('/queue/next'));
        expect(html).toContain(flat('/queue/play-now'));
        expect(html).toContain(flat('/suggest?q='));
        expect(html).toContain(flat('search-suggestions'));
        // QA fix: suggestions panel sits inset and below the input so the
        // panel's rounded corners never collide with the field's focus outline.
        expect(html).toContain(flat('.search-suggestions { position:absolute; left:0.5rem; right:0.5rem; top:3.65rem;'));
        expect(html).toContain(flat('border:1px solid #3f3f3f; border-radius:0.75rem; box-shadow:0 12px 30px #000b; overflow:hidden; }'));
        expect(html).toContain(flat('karaoke-recent-searches'));
        expect(html).toContain(flat('bottom-nav'));
        expect(html).toContain(flat('nav-search'));
        expect(html).toContain(flat('nav-queue'));
        expect(html).toContain(flat('nav-controls'));
        expect(html).toContain(flat('controller-shell'));
        expect(html).toContain(flat('change-token'));
        expect(html).toContain(flat('quick-add'));
        expect(html).toContain(flat('load-more'));
        expect(html).toContain(flat("$('results').textContent='';resultRows=[];visibleResults=0;renderMore()"));
        expect(html).toContain(flat('const generation=++searchSequence'));
        expect(html).toContain(flat('Search timed out — keeping prior results.'));
        expect(html).toContain(flat('toast'));
        expect(html).toContain(flat('aria-live="polite"'));
        expect(html).toContain(flat('aria-label="Pause playback"'));
        expect(html).toContain(flat('history-list'));
        expect(html).toContain(flat('queue-item-play'));
        expect(html).toContain(flat('/queue/play'));
        expect(html).toContain(flat('clear-queue'));
        expect(html).toContain(flat('clear-queue-confirm'));     // bulk destruction keeps its confirm gate
        expect(html).toContain(flat('Yes, clear queue'));
        expect(html).toContain(flat('/queue/clear'));
        expect(html).toContain(flat('localStorage'));            // token storage
        expect(html).toContain(flat('party-room'));              // room name in header
        expect(html).toContain(flat('viewport'));                // phone-friendly
        expect(html).toContain(flat('new Worker(\'/guest-worker.js\')')); // status worker
        expect(html).toContain(flat("addEventListener('visibilitychange'")); // wake resync
        expect(html).toContain(flat("addEventListener('online'"));
        expect(html).toContain(flat("addEventListener('pageshow'")); // wake resync
    });

    it('renders the pitch key controls and per-entry editor hooks', async () => {
        const plane = await start();
        const html = flat(await (await fetch(`${plane.url}/`)).text());
        expect(html).toContain(flat('id="pitch-down"'));
        expect(html).toContain(flat('id="pitch-up"'));
        expect(html).toContain(flat('id="pitch-value"'));
        expect(html).not.toContain(flat('id="pitch-reset"'));
        expect(html).not.toContain(flat('pitch-hint'));
        expect(html).not.toContain(flat('control-labels'));
        expect(html).toContain(flat('/control/pitch'));
        expect(html).toContain(flat('Key: '));
        expect(html).toContain(flat('tap to reset to 0'));
        // QA fix: short signed display value ("Key: 0") so the label never wraps;
        // the fuller "semitones" wording lives only in the aria-labels.
        expect(html).toContain(flat('>Key: 0</button>'));
        expect(html).not.toContain(flat('Key: 0 semitones'));
        expect(html).toContain(flat('queue-item-pitch-down'));
        expect(html).toContain(flat('queue-item-pitch-up'));
        expect(html).toContain(flat('pitchSemitones')); // status dedup includes canonical field
    });

    it('renders the controls panel as a hero with two action rows', async () => {
        const plane = await start();
        const html = flat(await (await fetch(`${plane.url}/`)).text());

        expect(html).toContain(flat('class="now-hero"'));
        expect(html).toContain(flat('id="hero-title"'));
        expect(html).toContain(flat('id="hero-state"'));
        expect(html).toContain(flat('class="controls-primary"'));
        expect(html).toContain(flat('class="controls-secondary"'));
        expect(html).toContain(flat('id="control-toggle"'));
        expect(html).toContain(flat('id="control-skip"'));
        expect(html).toContain(flat('id="volume-down"'));
        expect(html).toContain(flat('id="volume-up"'));
        expect(html).toContain(flat('id="control-fullscreen"'));
        expect(html).not.toContain(flat('class="controls"'));
        expect(html).not.toContain(flat('control-labels'));
        expect(html).toContain(flat('.controls-primary button { font-size:1.15rem; padding:0.8rem 0;'));
        expect(html).toContain(flat('.controls-secondary button { font-size:1rem;'));
        // QA fix: the key stepper renders as one clustered control with a
        // raised background; the hero keeps title + state only (the header
        // now-strip stays the canonical glance source for title + meta).
        expect(html).toContain(flat('class="pitch-cluster" role="group" aria-label="Key shift"'));
        expect(html).toContain(flat('.pitch-cluster { display:flex; align-items:center; gap:0.25rem; padding:0.15rem; background:var(--surface); border:1px solid #3f3f3f; border-radius:0.6rem; }'));
        expect(html).toContain(flat('.pitch-cluster .pitch-step { min-width:44px; min-height:44px;'));
        expect(html).toContain(flat('.pitch-cluster .pitch-value { flex:1; min-width:0; text-align:center; color:var(--muted); font-size:0.78rem; font-weight:700; padding:0; white-space:nowrap; }'));
    });

    it('keeps the hero duplication-free against the header now-strip (mobile QA fix)', async () => {
        const plane = await start();
        const html = flat(await (await fetch(`${plane.url}/`)).text());
        const hero = html.split(flat('class="now-hero"'))[1]!.split(flat('</div>'))[0]!;
        expect(hero).toContain(flat('id="hero-title"'));
        expect(hero).toContain(flat('id="hero-state"'));
        // Hero state copy is a short state word, never the duplicated meta line.
        expect(html).toContain(flat("$('hero-state').textContent=nowState;"));
        expect(html).toContain(flat("nowState='Playing';"));
        expect(html).toContain(flat("nowState='Paused';"));
        expect(html).toContain(flat("nowState='Loading…';"));
        // The header now-strip keeps the full detail line (meta lives there).
        expect(html).toContain(flat("'Now playing · '+itemDetails(current)"));
        expect(html).toContain(flat("'Paused · '+itemDetails(current)"));
    });

    it('moves the auto-KJ host setting into the Profile dialog', async () => {
        const plane = await start();
        const html = flat(await (await fetch(`${plane.url}/`)).text());

        expect(html).toContain(flat('id="profile-dialog"'));
        expect(html).toContain(flat('id="profile-switch"'));
        expect(html).toContain(flat('id="auto-kj-toggle"'));
        expect(html).toContain(flat('/control/auto-kj'));
        expect(html).toContain(flat('Automatically rotate singers'));
        expect(html).toContain(flat('orders new songs so everyone gets a turn before repeats'));
        expect(html).toContain(flat("$('profile-dialog').showModal()"));
        const controlsPanel = html.split(flat('id="controls-panel"'))[1]!.split(flat('</section>'))[0]!;
        expect(controlsPanel).not.toContain(flat('auto-kj'));
    });

    it('renders the simplified one-button queue card with a conditional key chip', async () => {
        const plane = await start();
        const html = flat(await (await fetch(`${plane.url}/`)).text());

        expect(html).not.toContain(flat('.queue-actions'));
        expect(html).not.toContain(flat('queue-pitch-down'));
        expect(html).toContain(flat('class="secondary queue-more"'));
        expect(html).toContain(flat('class="queue-main"'));
        expect(html).toContain(flat('queue-key'));
        expect(html).toContain(flat("queue-key\">Key '+signedPitch(item.pitchSemitones)"));
        expect(html).toContain(flat("Number(item.pitchSemitones||0)===0?'':'"));
        expect(html).toContain(flat('aria-label="More actions for '+ "'" + '+esc(item.title||item.videoId)+'));
        expect(html).toContain(flat('.queue-more { width:44px; min-width:44px;'));
    });

    it('wires queue item actions into the song-actions sheet', async () => {
        const plane = await start();
        const html = flat(await (await fetch(`${plane.url}/`)).text());

        expect(html).toContain(flat('id="queue-item-play"'));
        expect(html).toContain(flat('id="queue-item-up"'));
        expect(html).toContain(flat('id="queue-item-down"'));
        expect(html).toContain(flat('id="queue-item-remove"'));
        expect(html).toContain(flat('id="queue-item-pitch"'));
        expect(html).toContain(flat('Already at the top of the queue'));
        expect(html).toContain(flat('Already at the lowest key (−6)'));
        expect(html).toContain(flat("queueItemAction('/queue/move',{itemId:item.itemId,position:index-1}"));
        expect(html).toContain(flat("queueItemAction('/queue/remove',{itemId:item.itemId}"));
        expect(html).toContain(flat("pitchWrite(item.itemId,pending,epoch)"));
    });

    it('styles the song-actions sheet with a clear hierarchy (mobile QA fix)', async () => {
        const plane = await start();
        const html = flat(await (await fetch(`${plane.url}/`)).text());
        const sheet = html.split(flat('id="song-actions"'))[1]!.split(flat('</dialog>'))[0]!;

        // Add to queue stays the one bright primary action.
        expect(sheet).toContain(flat('id="action-add" class="primary"'));
        // Play next / Play now are bright enabled accents, not muted danger red.
        expect(sheet).toContain(flat('id="action-next" class="accent"'));
        expect(sheet).toContain(flat('id="action-now" class="accent"'));
        expect(sheet).toContain(flat('id="queue-item-play" class="accent"'));
        // Destructive Remove keeps its danger styling.
        expect(sheet).toContain(flat('id="queue-item-remove" class="danger"'));
        // Preview link and Cancel are lighter text-weight ghost buttons.
        expect(sheet).toContain(flat('id="action-preview" class="ghost"'));
        expect(sheet).toContain(flat('id="action-cancel" class="ghost"'));
        expect(html).toContain(flat('.sheet-actions .accent { background:var(--raised); color:var(--accent);'));
        expect(html).toContain(flat('.sheet-actions .ghost { background:transparent; color:var(--muted);'));
        // 44px touch target preserved on the ghost buttons.
        expect(html).toContain(flat('.sheet-actions .ghost { background:transparent; color:var(--muted); border-radius:999px; padding:0.6rem 0.9rem; font-weight:600; min-height:44px; }'));
    });

    it('serves the status worker at GET /guest-worker.js without a token', async () => {
        const plane = await start();
        const response = await fetch(`${plane.url}/guest-worker.js`);
        expect(response.status).toBe(200);
        expect(response.headers.get('content-type')).toContain('javascript');
        const script = await response.text();
        expect(script).toContain("self.postMessage");
        expect(script).toContain("'/status'");
        expect(script).toContain("Authorization: 'Bearer ' + token");
        expect(script).toContain("{ type: 'resync' }");
        expect(script).toContain("{ type: 'unauthorized' }");
        expect(script).not.toContain('test-token');        // no token baked into the script
    });

    it('gives mobile queue metadata a full-width row beside the sheet button', async () => {
        const plane = await start();
        const html = flat(await (await fetch(`${plane.url}/`)).text());

        expect(html).toContain(flat('.queued { display:grid; grid-template-columns:2rem minmax(0,1fr) 44px;'));
        expect(html).toContain(flat('.queued .title { white-space:normal; overflow:visible; text-overflow:clip; overflow-wrap:anywhere; }'));
        expect(html).toContain(flat('class="sub queue-source"'));
        expect(html).toContain(flat('class="sub queue-requester"'));
        expect(html).toContain(flat("item.channel,item.duration].filter(Boolean).map(esc).join(' · ')"));
        expect(html).toContain(flat("item.requestedBy?'Requested by '+item.requestedBy:''"));
        expect(html).toContain(flat('aria-label="More actions for '+ "'" + '+esc(item.title||item.videoId)+'));
    });

    it('exposes the YouTube preview link, wrapping result rows, and search affordances', async () => {
        const plane = await start();
        const html = flat(await (await fetch(`${plane.url}/`)).text());

        expect(html).toContain(flat('id="action-preview"'));
        expect(html).toContain(flat('https://youtu.be/'));
        expect(html).toContain(flat('target="_blank" rel="noopener"'));
        expect(html).toContain(flat('.result .title { white-space:normal; overflow:visible; text-overflow:clip; overflow-wrap:anywhere; }'));
        expect(html).toContain(flat('.result .sub { white-space:normal; overflow:visible; text-overflow:clip; overflow-wrap:anywhere; line-height:1.35; }'));
        expect(html).toContain(flat('results — ordered by YouTube relevance'));
        expect(html).toContain(flat('id="search-spinner"'));
        expect(html).toContain(flat('.results.searching .quick-add'));
        expect(html).toContain(flat('suggest-label'));
        expect(html).toContain(flat('queue-more'));
    });

    it('still protects the API behind the token', async () => {
        const plane = await start();
        expect((await fetch(`${plane.url}/status`)).status).toBe(401);
    });
});

describe('bind address behavior', () => {
    it('defaults to binding all interfaces and stays reachable via loopback', async () => {
        const plane = await start();
        expect(plane.bind).toBe('0.0.0.0');
        const response = await fetch(`${plane.url}/status`, { headers: { Authorization: 'Bearer test-token' } });
        expect(response.status).toBe(200);
    });

    it('keeps 127.0.0.1 selectable', async () => {
        const plane = await start('127.0.0.1');
        expect(plane.bind).toBe('127.0.0.1');
        const response = await fetch(`${plane.url}/status`, { headers: { Authorization: 'Bearer test-token' } });
        expect(response.status).toBe(200);
    });

    it('resolves the bind address from the environment', () => {
        expect(resolveBindAddress({})).toBe('0.0.0.0');
        expect(resolveBindAddress({ KARAOKE_BIND: '127.0.0.1' })).toBe('127.0.0.1');
    });
});
