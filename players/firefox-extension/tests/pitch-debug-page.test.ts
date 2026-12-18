import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

it('makes the opt-in pitch experiment discoverable from the existing experimental section', () => {
 const popup=readFileSync(new URL('../popup.html',import.meta.url),'utf8');
 expect(popup).toMatch(/href="debug\.html"/);
 expect(popup).toContain('Pitch experiment');
 expect(popup).toContain('off until enabled');
});
