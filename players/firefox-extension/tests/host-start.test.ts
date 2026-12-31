import { describe, expect, it, vi } from 'vitest';
import { showPlayerTab } from '../src/background';

describe('showPlayerTab', () => {
    it('keeps trying while the terms screen blocks tab switching, then removes only the blank tab', async () => {
        let attempts = 0;
        const tabs = {
            get: vi.fn(async () => ({ id: 2, active: attempts >= 3 })),
            update: vi.fn(async () => { attempts += 1; }),
            query: vi.fn(async () => [{ id: 1, url: 'about:blank' }, { id: 2, url: 'moz-extension://x/display.html' }, { id: 3, url: 'https://example.com/' }]),
            remove: vi.fn(async () => {}),
        };
        await showPlayerTab({ tabs } as never, () => 2, 1);
        expect(tabs.update).toHaveBeenCalledTimes(3);
        expect(tabs.remove.mock.calls).toEqual([[1]]);
    });
});
