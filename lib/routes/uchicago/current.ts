import { load } from 'cheerio';
import { escapeText } from 'entities';
import pMap from 'p-map';

import InvalidParameterError from '@/errors/types/invalid-parameter';
import type { DataItem, Language, Route } from '@/types';
import cache from '@/utils/cache';
import { journalFeed } from '@/utils/journal-feed';
import logger from '@/utils/logger';
import ofetch from '@/utils/ofetch';
import type { Page } from '@/utils/playwright';
import { getPlaywrightPage } from '@/utils/playwright';
import { getCookies, setCookies } from '@/utils/playwright-utils';
import { parseDate } from '@/utils/time';
import { isOnSite } from '@/utils/valid-host';

const titleKey = (title: string) =>
    title
        .normalize('NFKD')
        .toLowerCase()
        .replaceAll(/[^\p{L}\p{N}]/gu, '');

type AbstractRecord = {
    doi?: string;
    title?: string;
    abstract_inverted_index?: Record<string, number[]>;
};

async function abstractBatch(dois: string[]) {
    try {
        return await cache.tryGet(`journal:openalex:${dois.join(',')}`, async () => {
            const response = await ofetch<{ results: AbstractRecord[] }>('https://api.openalex.org/works', {
                query: { filter: `doi:${dois.join('|')}`, select: 'doi,title,abstract_inverted_index', per_page: dois.length },
                timeout: 9000,
                retry: 0,
            });
            return response.results;
        });
    } catch {
        logger.warn('OpenAlex abstracts unavailable, retaining the issue metadata');
        return [];
    }
}

async function addMissingAbstracts(items: DataItem[]) {
    const dois = items.flatMap((item) => (!item.description && item.doi && item.author?.length ? [item.doi.toLowerCase()] : [])).toSorted();
    const batches = Array.from({ length: Math.ceil(dois.length / 25) }, (_, i) => dois.slice(i * 25, i * 25 + 25));
    const works = (await pMap(batches, abstractBatch, { concurrency: 1 })).flat();
    const records = new Map(works.map((work) => [work.doi?.toLowerCase().replace(/^https:\/\/doi\.org\//, ''), work]));
    return items.map((item) => {
        const work = item.doi && records.get(item.doi.toLowerCase());
        if (item.description || !work || !work.title || !work.abstract_inverted_index || titleKey(work.title) !== titleKey(item.title)) {
            return item;
        }
        const text = Object.entries(work.abstract_inverted_index)
            .flatMap(([word, positions]) => positions.map((position) => ({ word, position })))
            .toSorted((a, b) => a.position - b.position)
            .map(({ word }) => word)
            .join(' ')
            .replace(/^abstract\b[:.\s]*/i, '');
        return text && !/(?:\.{3}|…)$/.test(text) ? { ...item, description: escapeText(text) } : item;
    });
}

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
    description: 'When the browser cannot load the current issue, the publisher’s RSS catalogue and DOI metadata are used instead.',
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
    const feed = await journalFeed(`${baseUrl}/action/showFeed?type=etoc&feed=rss&jc=${journal}`, link, 'The University of Chicago Press: ');
    return { ...feed, item: await addMissingAbstracts(feed.item) };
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
