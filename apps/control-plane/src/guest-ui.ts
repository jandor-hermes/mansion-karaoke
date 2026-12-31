/** Static, no-build phone controller served by the control plane. The files in
 * guest/ are imported as text and inlined into one self-contained page. */
import page from './guest/page.html' with { type: 'text' };
import style from './guest/style.css' with { type: 'text' };
import app from './guest/app.js' with { type: 'text' };
import worker from './guest/worker.js' with { type: 'text' };
import { isSameSong } from './same-song.js';

/** Source of the shared title matching, defined ahead of the page's own script. */
const sameSong = `const isSameSong = ${isSameSong.toString()};\n`;

function escapeHtml(value: string): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

export function guestPage(roomId: string): string {
    const room = escapeHtml(roomId);
    // Replacer functions keep `$` sequences in the inlined files literal.
    return page
        .replace('<link rel="stylesheet" href="style.css" />', () => `<style>\n${style}</style>`)
        .replace('<script src="app.js"></script>', () => `<script>\n${sameSong}${app}</script>`)
        .replaceAll('{{room}}', () => room);
}

/**
 * Dedicated Web Worker for the guest page. Phones throttle page timers to
 * roughly once a minute while backgrounded, but worker timers keep running,
 * so this worker keeps polling /status and pushes fresh queue and connection
 * state to the page. It also detects long timer gaps (phone slept) and tells
 * the page to show a reconnecting notice before the next poll lands.
 * Service Workers are not an option here: guests join over plain LAN HTTP,
 * which browsers refuse to register service workers on.
 */
export function guestWorker(): string {
    return worker;
}
