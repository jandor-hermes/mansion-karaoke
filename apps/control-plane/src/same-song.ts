/**
 * Whether two video titles look like the same song, whatever the karaoke label,
 * word order or punctuation: "ABBA - Dancing Queen (Karaoke Version)" and
 * "Dancing Queen - ABBA | Karaoke | KaraFun".
 *
 * The guest page embeds this function's source, so it must not use anything
 * defined outside its own body.
 */
export function isSameSong(first: string, second: string): boolean {
    // Words that describe the recording rather than the song.
    const labels = new Set((
        'karaoke karafun acoustikaraoke zoomkaraoke instrumental instrument version versions lyrics lyric letra official music video audio hd hq 4k cc '
        + 'original originally performed made famous popular style key lower higher female male piano acoustic backing track vocal vocals lead guide melody '
        + 'sing singalong along screen custom easy pro cover live remastered remaster song songs film movie musical part only '
        + 'ft feat featuring with without no on in from by of the a an and w'
    ).split(' '));
    const words = (title: string) => new Set(
        title.normalize('NFD').replace(/[\u0300-\u036f'’‘`]/g, '').toLowerCase()
            .replace(/@\S+/g, ' ')
            .replace(/\((19|20)\d\d\b/g, ' ')
            .split(/[^\p{L}\p{N}]+/u)
            .map((word) => word.replace(/(..)ing$/, '$1in'))
            .filter((word) => word && !labels.has(word) && !labels.has(word.replace(/in$/, 'ing'))),
    );
    const [smaller, larger] = [words(first), words(second)].sort((a, b) => a.size - b.size);
    if (smaller.size === 0) return false;
    const shared = [...smaller].filter((word) => larger.has(word)).length;
    // One title often leaves out a guest artist, so extra words on one side are
    // fine; at most one word in five may be missing from the longer title.
    return shared >= smaller.size * .8 && shared >= larger.size * .5;
}
