import { load } from 'cheerio';
import pMap from 'p-map';

import InvalidParameterError from '@/errors/types/invalid-parameter';
import type { DataItem, Language, Route } from '@/types';
import cache from '@/utils/cache';
import logger from '@/utils/logger';
import type { Page } from '@/utils/playwright';
import { getPlaywrightPage } from '@/utils/playwright';
import { getCookies, setCookies } from '@/utils/playwright-utils';
import { parseDate } from '@/utils/time';
import { isOnSite } from '@/utils/valid-host';

import { publisherIssue } from './feed';

const baseUrl = 'https://www.journals.uchicago.edu';

const configurePage = async (page: Page) => {
    await page.route('**/*', async (route) => {
        const request = route.request();
        await (request.resourceType() === 'document' ? route.continue() : route.abort());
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
    description: 'If the issue page is unavailable, the publisher’s table of contents feed is used. It may also include ahead-of-print articles. Authors and abstracts are included when available.',
    handler,
};

async function handler(ctx) {
    const journal = ctx.req.param('journal');
    if (!/^[\w-]+$/.test(journal)) {
        throw new InvalidParameterError('Use a Chicago journal abbreviation such as jpe.');
    }

    const link = `${baseUrl}/toc/${journal}/current`;

    try {
        const issue = await browserIssue(link);
        if (issue.item.length && issue.item.every((item) => item.title)) {
            return issue;
        }
    } catch {
        logger.warn('Chicago issue page unavailable, using the publisher feed');
    }
    return publisherIssue(journal, link);
}

async function browserIssue(link: string) {
    logger.http(`Requesting ${link}`);
    const { context, page, destroy } = await getPlaywrightPage(link, {
        closeTimeout: 0,
        gotoConfig: { waitUntil: 'domcontentloaded' },
        onBeforeLoad: configurePage,
    });
    let tasks: Promise<DataItem[]> | undefined;
    try {
        const response = await page.evaluate(() => document.documentElement.getHTML());
        const cookies = await getCookies(page);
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
                return cache.tryGet(`uchicago:article:v2:${item.link}`, async () => {
                    const page = await context.newPage();
                    try {
                        await setCookies(page, cookies, 'journals.uchicago.edu');
                        await configurePage(page);
                        logger.http(`Requesting ${item.link}`);
                        await page.goto(item.link, {
                            waitUntil: 'domcontentloaded',
                            referer: link,
                        });
                        const response = await page.evaluate(() => document.documentElement.getHTML());
                        const $ = load(response);

                        item.title = $('head title').text();
                        item.pubDate = parseDate($('head meta[name="dc.Date"]').attr('content')!);
                        item.doi = $('head meta[scheme="doi"]').attr('content');
                        item.author = $('.author-name span')
                            .toArray()
                            .map((author) => ({ name: $(author).text().trim() }))
                            .filter((author) => author.name);

                        $('.figure__image').each((_, elem) => {
                            if (!elem.attribs['data-lg-src']) {
                                return;
                            }

                            $(elem).attr('src', `${baseUrl}${elem.attribs['data-lg-src']}`);
                            delete elem.attribs['data-lg-src'];
                        });

                        item.description = $('.article__body').html();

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
