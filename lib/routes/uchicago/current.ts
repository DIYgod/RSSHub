import { load } from 'cheerio';
import pMap from 'p-map';

import type { DataItem, Language, Route } from '@/types';
import cache from '@/utils/cache';
import logger from '@/utils/logger';
import type { Page } from '@/utils/playwright';
import { getPlaywrightPage } from '@/utils/playwright';
import { parseDate } from '@/utils/time';
import { isOnSite } from '@/utils/valid-host';

const allowedTypes = new Set(['document', 'script', 'xhr', 'fetch']);

const configurePage = async (page: Page) => {
    await page.route('**/*', async (route) => {
        const request = route.request();
        await (allowedTypes.has(request.resourceType()) ? route.continue() : route.abort());
    });
};

export const route: Route = {
    path: '/journals/current/:journal',
    categories: ['journal'],
    example: '/uchicago/journals/current/jpe',
    parameters: { journal: 'Journal id, can be found in URL. [Browse journals by title](https://www.journals.uchicago.edu/action/showPublications)' },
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
            source: ['journals.uchicago.edu/toc/:journal/current', 'journals.uchicago.edu/journal/:journal'],
        },
    ],
    name: 'Current Issue',
    maintainers: ['TonyRL'],
    handler,
};

async function handler(ctx) {
    const journal = ctx.req.param('journal');
    const baseUrl = 'https://www.journals.uchicago.edu';
    const link = `${baseUrl}/toc/${journal}/current`;

    logger.http(`Requesting ${link}`);
    const { context, page, destroy } = await getPlaywrightPage(link, {
        closeTimeout: 0,
        gotoConfig: { waitUntil: 'domcontentloaded' },
        onBeforeLoad: configurePage,
    });
    let tasks: Promise<DataItem[]> | undefined;
    try {
        await page.turnstile();
        const response = await page.content();
        await page.close();
        const $ = load(response);

        const list = $('.issue-item__title')
            .toArray()
            .map((item): DataItem & { link: string } => ({
                link: new URL($(item).find('a').attr('href')!, baseUrl).href,
                title: '',
            }));

        tasks = pMap(
            list,
            (item) => {
                // only follow links on the site itself
                if (!isOnSite(item.link, 'journals.uchicago.edu')) {
                    return item;
                }
                return cache.tryGet(item.link, async () => {
                    const page = await context.newPage();
                    try {
                        await configurePage(page);
                        logger.http(`Requesting ${item.link}`);
                        await page.goto(item.link, {
                            waitUntil: 'domcontentloaded',
                            referer: link,
                        });
                        await page.turnstile();
                        const response = await page.content();
                        const $ = load(response);

                        item.title = $('head title').text();
                        item.pubDate = parseDate($('head meta[name="dc.Date"]').attr('content')!);
                        item.doi = $('head meta[scheme="doi"]').attr('content');
                        item.author = $('.contributors [property="author"]')
                            .toArray()
                            .map((author) => ({ name: $(author).text() }));

                        $('.denial-block').remove();
                        item.description = $('#abstracts, #bodymatter')
                            .toArray()
                            .map((section) => $(section).html())
                            .join('');

                        return item;
                    } finally {
                        await page.close();
                    }
                });
            },
            { concurrency: 3, stopOnError: false }
        );
        const items = await tasks;
        return {
            title: $('head title').text(),
            description: $('.jumbotron-journal-info').text(),
            link,
            image: $('head meta[property="og:image"]').attr('content'),
            item: items,
            language: $('html').attr('lang') as Language,
        };
    } finally {
        await Promise.allSettled([tasks]);
        await destroy();
    }
}
