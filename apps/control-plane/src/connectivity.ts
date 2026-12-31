/** Whether this computer can reach YouTube. Any answer counts, even an error page. */
export async function canReachYouTube(fetcher: typeof fetch = fetch): Promise<boolean> {
    try {
        await fetcher('https://www.youtube.com/generate_204', { signal: AbortSignal.timeout(3000) });
        return true;
    } catch { return false; }
}
