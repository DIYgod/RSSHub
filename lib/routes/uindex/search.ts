import { load } from 'cheerio';
import type { Context } from 'hono';

import type { Route } from '@/types';
import { getPlaywrightPage } from '@/utils/playwright';

import { baseUrl, categoryParameter, parseItems } from './utils';

export const route: Route = {
    path: '/search/:category?/:query?',
    categories: ['multimedia'],
    example: '/uindex/search/1',
    parameters: {
        category: categoryParameter,
        query: 'Search keyword, all torrents when empty',
    },
    features: {
        requirePuppeteer: true,
        antiCrawler: true,
        supportBT: true,
        nsfw: true,
    },
    radar: [
        {
            source: ['uindex.org/search.php'],
            target: (_, url) => {
                const { searchParams } = new URL(url);
                const query = searchParams.get('search');
                return `/uindex/search/${searchParams.get('c') ?? '0'}${query ? `/${encodeURIComponent(query)}` : ''}`;
            },
        },
    ],
    name: 'Latest Torrents',
    maintainers: ['TonyRL'],
    handler,
    url: 'uindex.org/search.php',
};

async function handler(ctx: Context) {
    const { category = '0', query = '' } = ctx.req.param();
    const link = `${baseUrl}/search.php?${new URLSearchParams({ search: query, c: category, sort: 'uploaded' })}`;

    const { page, destroy } = await getPlaywrightPage(link, {
        closeTimeout: 0,
        onBeforeLoad: async (page) => {
            await page.route('**/*', (route) => (['document', 'script', 'xhr', 'fetch'].includes(route.request().resourceType()) ? route.continue() : route.abort()));
        },
    });
    try {
        await page.turnstile();
        const response = await page.content();
        const $ = load(response);

        return {
            title: $('head title').text(),
            link,
            image: `${baseUrl}/images/apple-touch-icon.png`,
            item: parseItems($, category),
        };
    } finally {
        await destroy();
    }
}
