import { load } from 'cheerio';
import pMap from 'p-map';

import CaptchaError from '@/errors/types/captcha';
import type { DataItem, Language, Route } from '@/types';
import cache from '@/utils/cache';
import { createHostRateLimiter } from '@/utils/host-rate-limit';
import logger from '@/utils/logger';
import { getPlaywrightPage } from '@/utils/playwright';
import { fetchWithPage } from '@/utils/playwright/request';
import { parseDate } from '@/utils/time';

const rootUrl = 'https://academic.oup.com';
const limit = createHostRateLimiter();
const allowedTypes = new Set(['document', 'script', 'xhr', 'fetch']);

export const route: Route = {
    path: '/journals/:name',
    categories: ['journal'],
    example: '/oup/journals/adaptation',
    parameters: { name: 'short name for a journal, can be found in URL' },
    features: {
        requireConfig: false,
        requirePuppeteer: true,
        antiCrawler: true,
        supportBT: false,
        supportPodcast: false,
        supportScihub: false,
    },
    radar: [
        {
            source: ['academic.oup.com/', 'academic.oup.com/:name/issue'],
        },
    ],
    name: 'Oxford Academic - Journal',
    maintainers: ['Fatpandac'],
    handler,
    url: 'academic.oup.com/',
};

async function handler(ctx) {
    const name = ctx.req.param('name');
    const url = `${rootUrl}/${name}/issue`;

    logger.http(`Requesting ${url}`);
    const { page, destroy } = await getPlaywrightPage(url, {
        closeTimeout: 0,
        onBeforeLoad: async (page) => {
            await page.route('**/*', (route) => (allowedTypes.has(route.request().resourceType()) ? route.continue() : route.abort()));
        },
    });
    try {
        await page.turnstile();
        if (page.url().startsWith(`${rootUrl}/crawlprevention/`)) {
            throw new CaptchaError('Oxford Academic asks for a reCAPTCHA because of too many requests. Try again later.');
        }
        const response = await page.content();
        const $ = load(response);
        const list = $('div.al-article-items')
            .toArray()
            .map((item): DataItem => ({
                title: $(item).find('a.at-articleLink').text(),
                link: new URL($(item).find('a.at-articleLink').attr('href')!, rootUrl).href,
                author: $(item)
                    .find('.al-author-name')
                    .toArray()
                    .map((author) => ({ name: $(author).text() })),
            }));

        let blocked: CaptchaError | undefined;
        const items = await pMap(
            list,
            async (item) => {
                try {
                    return await cache.tryGet(item.link!, async () => {
                        if (blocked) {
                            throw blocked;
                        }
                        await limit(item.link!, { 'academic.oup.com': { points: 1, duration: 1 } });
                        const { status, text } = await fetchWithPage(page, item.link!);
                        const $ = load(text);
                        if (!$('div.citation-date').length) {
                            blocked = new CaptchaError(`${item.link} returned no article (status ${status})`);
                            throw blocked;
                        }

                        return {
                            ...item,
                            description: $('section.abstract').html(),
                            pubDate: parseDate($('div.citation-date').text()),
                            category: $('div.kwd-group > a')
                                .toArray()
                                .map((item) => $(item).text()),
                        };
                    });
                } catch (error) {
                    if (error !== blocked) {
                        throw error;
                    }
                    return item;
                }
            },
            { concurrency: 1 }
        );
        if (blocked) {
            logger.warn(`${blocked.message}, the remaining items have no details`);
        }

        return {
            title: `OUP - ${name}`,
            link: url,
            item: items,
            language: $('html').attr('lang') as Language,
        };
    } finally {
        await destroy();
    }
}
