/** Search boundary for the local control plane. The adapter is
 * supplied by the caller. */
export type SearchVideo = {
    id: string;
    title: string;
    channel?: string;
    duration?: string;
    thumbnail?: string;
};

export type SearchPage = { items: SearchVideo[]; continuation: string | null };
export type SearchAdapter = { search(query: string, continuation?: string): Promise<SearchPage> };

export function createUnavailableSearchAdapter(): SearchAdapter {
    return {
        async search() {
            throw new Error('search_not_configured');
        },
    };
}
