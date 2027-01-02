import type { Page } from 'patchright';

import CaptchaError from '@/errors/types/captcha';
import wait from '@/utils/wait';

declare module 'patchright' {
    interface Page {
        /**
         * Click the Cloudflare Turnstile checkbox until the page is cleared. The page should allow `document`, `script`, `xhr` and `fetch` `resourceType`. `closeTimeout` should leave time to solve it.
         */
        turnstile: (options?: { timeout?: number }) => Promise<void>;
    }
}

const isChallenged = async (page: Page) => {
    try {
        return await page.evaluate(() => {
            const responses = [...document.querySelectorAll<HTMLInputElement>('input[name="cf-turnstile-response"]')];
            return document.readyState === 'loading' || document.documentElement.getHTML().includes('_cf_chl_opt') || (responses.length > 0 && responses.every((response) => !response.value));
        });
    } catch (error) {
        if (page.isClosed()) {
            throw error;
        }
        return true;
    }
};

/**
 * @param page Browser Page object
 * @return {void}
 */
export const _turnstile = (page: Page) => {
    page.turnstile = async ({ timeout = 30000 } = {}) => {
        const signal = AbortSignal.timeout(timeout);
        /* oxlint-disable no-await-in-loop -- each check depends on the click before it */
        while (await isChallenged(page)) {
            if (signal.aborted) {
                throw new CaptchaError(`Cloudflare Turnstile on ${page.url()} was not solved in ${timeout} ms`);
            }
            const frame = page.frames().find((frame) => frame.url().startsWith('https://challenges.cloudflare.com/'));
            try {
                await frame?.locator('input[type="checkbox"]').click({ timeout: 3000 });
            } catch {
                // checkbox is not shown yet, or the widget was solved or replaced
            }
            await wait(500);
        }
        /* oxlint-enable no-await-in-loop */
    };
};
