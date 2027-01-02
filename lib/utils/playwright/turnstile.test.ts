import type { Page } from 'patchright';
import { afterEach, describe, expect, it } from 'vitest';

import { getPlaywrightPage } from '@/utils/playwright';

const widget = /* HTML */ `<div id="host"></div>
    <script>
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.addEventListener('click', (event) => event.isTrusted && parent.postMessage('token', '*'));
        document.querySelector('#host').attachShadow({ mode: 'closed' }).append(box);
    </script>`;
const frame = '<iframe src="https://challenges.cloudflare.com/turnstile"></iframe>';
const embedded = `<input type="hidden" name="cf-turnstile-response">${frame}
    <script>addEventListener('message', ({ data }) => { document.querySelector('input').value = data; });</script>`;
const interstitial = `${frame}<script>window._cf_chl_opt = {}; addEventListener('message', () => { location.href = '/cleared'; });</script>`;
const unsolvable = '<script>window._cf_chl_opt = {};</script>';

const pages = { '/embedded': embedded, '/interstitial': interstitial, '/unsolvable': unsolvable, '/cleared': '<h1>Cleared</h1>' };

let destroy: (() => Promise<void>) | undefined;
const open = async (path: keyof typeof pages): Promise<Page> => {
    const result = await getPlaywrightPage(`https://rsshub.test${path}`, {
        onBeforeLoad: async (page) => {
            await page.route('**/*', (route) => {
                const { hostname, pathname } = new URL(route.request().url());
                return route.fulfill({ contentType: 'text/html', body: hostname === 'challenges.cloudflare.com' ? widget : pages[pathname] });
            });
        },
    });
    destroy = result.destroy;
    return result.page;
};

afterEach(async () => {
    await destroy?.();
    destroy = undefined;
});

describe('page.turnstile', () => {
    it('clicks an embedded widget until it has a token', async () => {
        const page = await open('/embedded');
        await page.turnstile();
        expect(await page.locator('input[name="cf-turnstile-response"]').inputValue()).toBe('token');
    }, 45000);

    it('clicks an interstitial and waits for the real page', async () => {
        const page = await open('/interstitial');
        await page.turnstile();
        expect(await page.locator('h1').textContent()).toBe('Cleared');
    }, 45000);

    it('returns at once without a challenge', async () => {
        const page = await open('/cleared');
        await page.turnstile({ timeout: 0 });
        expect(page.url()).toBe('https://rsshub.test/cleared');
    }, 45000);

    it('rejects when the challenge is not solved in time', async () => {
        const page = await open('/unsolvable');
        await expect(page.turnstile({ timeout: 600 })).rejects.toThrow('was not solved in 600 ms');
    }, 45000);
});
