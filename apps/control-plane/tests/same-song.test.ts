import { describe, expect, it } from 'vitest';
import { isSameSong } from '../src/same-song.js';

// Real YouTube titles.
describe('isSameSong', () => {
    it.each([
        ['ABBA - Dancing Queen (Karaoke Version)', 'Dancing Queen - ABBA | Karaoke Version | KaraFun'],
        ['Neil Diamond  - Sweet Caroline (Karaoke Version)', 'SWEET CAROLINE - Neil Diamond (HD Karaoke)'],
        ["Journey - Don't Stop Believin' (Karaoke Version)", "Journey - Don't Stop Believing [CC] [Karaoke Instrumental]"],
        ['Édith Piaf - La Vie En Rose (Karaoke Version)', 'Edith Piaf - La Vie En Rose (Karaoke Version) with Lyrics On Screen'],
        ['Umbrella - Rihanna & Jay-Z | Karaoke Version | KaraFun', 'Rihanna - Umbrella (Karaoke)'],
        ['Carly Rae Jepsen - Call Me Maybe (Karaoke Version)', 'Call Me Maybe (Karaoke) (Originally Performed By Carly Rae Jepsen)'],
        ['Frozen - Let It Go (Idina Menzel) (Karaoke Version)', 'Let It Go - Frozen (2013 film) (Idina Menzel) | Karaoke Version | KaraFun'],
    ])('matches %s and %s', (a, b) => {
        expect(isSameSong(a, b)).toBe(true);
        expect(isSameSong(b, a)).toBe(true);
    });
    it.each([
        ['Adele - Hello (Karaoke Version)', 'Lionel Richie - Hello (Karaoke Version)'],
        ['Adele - Hello (Karaoke Version)', 'Adele - Someone Like You (Karaoke Version)'],
        ["Queen - Don't Stop Me Now (Karaoke Version)", "Journey - Don't Stop Believin' (Karaoke Version)"],
        ["Bon Jovi - Livin' On A Prayer (Karaoke Version)", 'Madonna - Like A Prayer (Karaoke Version)'],
        ['Radiohead - Creep (Karaoke Version)', 'TLC - Creep (Karaoke)'],
        ['Call Me - Blondie | Karaoke Version | KaraFun', 'Carly Rae Jepsen - Call Me Maybe (Karaoke Version)'],
        ['Karaoke Version', 'Karaoke Version'],
        ['', ''],
    ])('tells %s and %s apart', (a, b) => {
        expect(isSameSong(a, b)).toBe(false);
        expect(isSameSong(b, a)).toBe(false);
    });
});
