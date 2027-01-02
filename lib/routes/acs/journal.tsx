import { load } from 'cheerio';

import { config } from '@/config';
import type { Route } from '@/types';
import cache from '@/utils/cache';
import { getPlaywrightPage } from '@/utils/playwright';
import { parseDate } from '@/utils/time';

export const route: Route = {
    path: '/journal/:id',
    categories: ['journal'],
    example: '/acs/journal/jacsat',
    parameters: { id: 'Journal id, can be found in URL' },
    features: {
        requirePuppeteer: true,
        supportScihub: true,
    },
    radar: [
        {
            source: ['pubs.acs.org/journal/:id', 'pubs.acs.org/'],
        },
    ],
    name: 'Journal',
    maintainers: ['nczitzk'],
    handler,
    description: `::: tip
See [Browse Content](https://pubs.acs.org)
:::`,
};

async function handler(ctx) {
    const id = ctx.req.param('id') ?? '';

    const rootUrl = 'https://pubs.acs.org';
    const currentUrl = `${rootUrl}/toc/${id}/0/0`;

    const { title, items } = await cache.tryGet(
        `${currentUrl}:feed`,
        async () => {
            const { page, destroy } = await getPlaywrightPage(currentUrl, {
                closeTimeout: 0,
                gotoConfig: { waitUntil: 'domcontentloaded', timeout: config.requestTimeout },
                onBeforeLoad: async (page) => {
                    await page.route('**/*', (route) => (['document', 'script', 'xhr', 'fetch'].includes(route.request().resourceType()) ? route.continue() : route.abort()));
                },
            });
            let html: string;
            try {
                await page.turnstile();
                await page.waitForSelector('.al-article-box', { timeout: config.requestTimeout });
                html = await page.content();
            } finally {
                await destroy();
            }

            const $ = load(html);

            const title = $('head title').text();

            const items = $('.al-article-box')
                .toArray()
                .map((item) => {
                    const $item = $(item);

                    const a = $item.find('.al-title a');
                    const doi = $item.find('.article-pdfLink').attr('data-doi');

                    return {
                        doi,
                        guid: doi,
                        title: a.text(),
                        link: `${rootUrl}${a.attr('href')}`,
                        pubDate: parseDate($item.find('.al-pub-date').text(), 'MMMM D, YYYY'),
                        author: $item
                            .find('.al-authors-list .wi-fullname')
                            .toArray()
                            .map((a) => $(a).text())
                            .join(', '),
                        description: $item.find('.featured-img-wrapper a').html(),
                    };
                });
            return { title, items };
        },
        config.cache.routeExpire,
        false
    );

    return {
        title,
        link: currentUrl,
        item: items,
    };
}
