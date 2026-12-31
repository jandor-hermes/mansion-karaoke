let lock: WakeLockSentinel | null = null;
let requesting = false;
let listening = false;

async function request(wakeLock: WakeLock): Promise<void> {
    if (requesting || document.visibilityState !== 'visible' || (lock && !lock.released)) return;
    requesting = true;
    try { lock = await wakeLock.request('screen'); }
    catch (error) { console.warn('[karaoke-player] the screen may turn off', error); }
    finally { requesting = false; }
}

/** Keep the screen on and the computer awake for as long as this page is showing.
 * Firefox drops the lock when the page is hidden, closed or left, so ask again
 * whenever it comes back. Safe to call repeatedly. */
export function keepAwake(): void {
    // Added in Firefox 126.
    const wakeLock = navigator.wakeLock as WakeLock | undefined;
    if (!wakeLock) return;
    if (!listening) {
        listening = true;
        document.addEventListener('visibilitychange', () => void request(wakeLock));
    }
    void request(wakeLock);
}
