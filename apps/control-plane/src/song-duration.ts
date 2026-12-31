/** Used for songs whose length YouTube did not give. */
export const TYPICAL_SONG_SECONDS = 240;

/** Seconds in a YouTube length such as "3:45" or "1:02:03". */
export function songSeconds(duration: string | undefined): number {
    if (!duration || !/^\d+(:\d{1,2}){1,2}$/.test(duration.trim())) return TYPICAL_SONG_SECONDS;
    return duration.trim().split(':').reduce((total, part) => total * 60 + Number(part), 0);
}
