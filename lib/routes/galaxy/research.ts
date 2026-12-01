import { load } from 'cheerio';
import pMap from 'p-map';

import type { DataItem, Route } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate } from '@/utils/time';

const RESEARCH_URL = 'https://www.galaxy.com/insights/research';

type ArticleMetadata = {
    headline?: string;
    image?: string[];
    author?: Array<{ '@type': string; name: string }> | { '@type': string; name: string };
};

const getAuthors = (metadata: ArticleMetadata): string[] => {
    const authors = Array.isArray(metadata.author) ? metadata.author : metadata.author ? [metadata.author] : [];
    return authors.filter((author) => author?.name).map((author) => author.name);
};

const fetchArticleDetails = async (link: string): Promise<Pick<DataItem, 'description' | 'author' | 'image'>> => {
    const html = await ofetch<string>(link, { maxResponseSize: 3 * 1024 * 1024 });
    const $ = load(html);

    let metadata: ArticleMetadata = {};
    const rawMetadata = $('script[type="application/ld+json"]').first().text();
    try {
        metadata = JSON.parse(rawMetadata) as ArticleMetadata;
    } catch {
        // fall back to the page markup below
    }

    const fallbackAuthors = $('.article .authors a')
        .toArray()
        .map((element) => $(element).text().trim().split('\n', 1)[0]);
    const authors = getAuthors(metadata).length > 0 ? getAuthors(metadata) : fallbackAuthors;

    return {
        description: $('.article section.text').html(),
        author: authors.length > 0 ? authors.join(', ') : undefined,
        image: metadata.image?.[0],
    };
};

const handler: Route['handler'] = async (ctx) => {
    const limit = getRouteLimit(ctx, 20);

    const html = await ofetch<string>(RESEARCH_URL, { maxResponseSize: 3 * 1024 * 1024 });
    const $ = load(html);

    const cards = $('main a.card2__link[href^="/insights/research/"]').slice(0, limit).toArray();

    const items = await pMap(
        cards,
        (card) => {
            const $card = $(card);
            const link = new URL($card.attr('href')!, RESEARCH_URL).href;
            const title = $card.find('.card2__title').text().trim();
            const eyebrow = $card.find('.card2__eyebrow').text();
            const date = eyebrow.match(/[A-Z][a-z]+ \d{1,2}, \d{4}/)?.[0];
            const topics = ($card.attr('class') ?? '').match(/card2--topic-[a-z0-9-]+/g)?.map((topic) => topic.replace('card2--topic-', '')) ?? [];

            const dataItem: DataItem = {
                title,
                link,
                guid: link,
                pubDate: date ? parseDate(date, 'MMMM D, YYYY') : undefined,
                category: topics,
            };

            return cache.tryGet(link, async () => ({ ...dataItem, ...(await fetchArticleDetails(link)) }));
        },
        { concurrency: 3, stopOnError: false }
    );

    return {
        title: 'Research - Galaxy',
        link: RESEARCH_URL,
        item: items,
    };
};

export const route: Route = {
    path: '/research',
    name: 'Research',
    url: 'www.galaxy.com/insights/research',
    maintainers: ['an-lee'],
    handler,
    example: '/galaxy/research',
    categories: ['finance'],
    radar: [
        {
            source: ['www.galaxy.com/insights/research'],
        },
    ],
    features: {
        requireConfig: false,
        requirePuppeteer: false,
        antiCrawler: false,
        supportBT: false,
        supportPodcast: false,
        supportScihub: false,
    },
};
