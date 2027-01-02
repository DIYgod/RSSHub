import { load } from 'cheerio';

import type { Language, Route } from '@/types';
import { getPlaywrightPage } from '@/utils/playwright';

import { baseUrl, fetchDesc, getItem } from './utils';

const allowedTypes = new Set(['document', 'script', 'xhr', 'fetch']);

export const route: Route = {
    path: '/early/:journal?',
    categories: ['journal'],
    example: '/science/early',
    parameters: { journal: 'Short name for a journal' },
    features: {
        requireConfig: false,
        requirePuppeteer: true,
        antiCrawler: true,
        supportBT: false,
        supportPodcast: false,
        supportScihub: true,
    },
    radar: [
        {
            source: ['science.org/journal/:journal', 'science.org/toc/:journal/0/0'],
            target: '/early/:journal',
        },
    ],
    name: 'First Release',
    maintainers: ['y9c', 'TonyRL'],
    handler,
    description: '*only Science, Science Immunology and Science Translational Medicine have first release*',
};

async function handler(ctx) {
    const { journal = 'science' } = ctx.req.param();
    const pageUrl = `${baseUrl}/toc/${journal}/0/0`;

    const { page, destroy } = await getPlaywrightPage(pageUrl, {
        closeTimeout: 0,
        onBeforeLoad: async (page) => {
            await page.route('**/*', (route) => (allowedTypes.has(route.request().resourceType()) ? route.continue() : route.abort()));
        },
    });
    try {
        await page.turnstile();
        const response = await page.content();
        const $ = load(response);

        const list = $('.card-content .card-header')
            .toArray()
            .map((item) => getItem(item, $));

        return {
            title: $('head title').text(),
            description: $('.body02').text().trim(),
            image: `${baseUrl}/apple-touch-icon.png`,
            link: pageUrl,
            language: 'en-us' as const satisfies Language,
            item: await fetchDesc(list, page),
        };
    } finally {
        await destroy();
    }
}
