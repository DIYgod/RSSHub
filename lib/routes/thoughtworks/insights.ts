import type { CheerioAPI } from 'cheerio';
import { load } from 'cheerio';
import type { Context } from 'hono';
import pMap from 'p-map';

import InvalidParameterError from '@/errors/types/invalid-parameter';
import type { DataItem, Route } from '@/types';
import cache from '@/utils/cache';
import logger from '@/utils/logger';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate } from '@/utils/time';

import { baseUrl, cleanBody, searchInsights } from './utils';

const types = {
    blog: { name: 'Blog', kind: 'BLOG', path: '/insights/blog' },
    articles: { name: 'Articles', kind: 'ARTICLE', path: '/insights/articles' },
} as const;

type ListItem = Pick<DataItem, 'title' | 'link' | 'pubDate' | 'author' | 'category'> & { link: string };

export const route: Route = {
    path: '/insights/:type/:featured?',
    name: 'Insights',
    url: 'www.thoughtworks.com/insights',
    example: '/thoughtworks/insights/blog',
    parameters: {
        type: {
            description: 'Insights section',
            options: [
                { value: 'blog', label: 'Blog' },
                { value: 'articles', label: 'Articles' },
            ],
        },
        featured: {
            description: 'Set to `featured` for only the Featured block shown at the top of the section page',
            options: [{ value: 'featured', label: 'Featured' }],
        },
    },
    description: `English posts from the Thoughtworks blog or articles section, newest first, with full text.

| Section  | Latest                                                                               | Featured                                                                                               |
| -------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| Blog     | [/thoughtworks/insights/blog](https://rsshub.app/thoughtworks/insights/blog)         | [/thoughtworks/insights/blog/featured](https://rsshub.app/thoughtworks/insights/blog/featured)         |
| Articles | [/thoughtworks/insights/articles](https://rsshub.app/thoughtworks/insights/articles) | [/thoughtworks/insights/articles/featured](https://rsshub.app/thoughtworks/insights/articles/featured) |`,
    categories: ['programming'],
    maintainers: ['Rjnishant530'],
    features: {
        requireConfig: false,
        requirePuppeteer: false,
        antiCrawler: false,
        supportBT: false,
        supportPodcast: false,
        supportScihub: false,
    },
    radar: [
        {
            source: ['www.thoughtworks.com/insights/blog'],
            target: '/insights/blog',
        },
        {
            source: ['www.thoughtworks.com/insights/articles'],
            target: '/insights/articles',
        },
    ],
    handler,
};

// Search results and some og:title tags are the HTML <title>, which ends with the site name.
const stripSiteName = (title: string) => title.replace(/\s*\|\s*Thoughtworks$/, '');

const parseFeatured = ($: CheerioAPI): ListItem[] => {
    // Blog page: the search component's Featured section is a list of data attributes the page script renders.
    const blogCards = $('.cmp-search-container .featured-section li[data-cta-link]')
        .toArray()
        .map((element) => {
            const card = $(element);
            const authors = (card.attr('data-author-names') ?? '')
                .split(',')
                .map((name) => name.trim())
                .filter(Boolean);
            const topics = [card.attr('data-primary-topic'), card.attr('data-secondary-topic')].filter((topic): topic is string => Boolean(topic));
            return {
                title: card.attr('data-title') ?? '',
                link: new URL(card.attr('data-cta-link')!, baseUrl).href,
                author: authors.length > 0 ? authors.map((name) => ({ name })) : undefined,
                category: topics.length > 0 ? topics : undefined,
            };
        });

    // Articles page: a server-rendered "Featured content" card.
    const articleCards = $('.featured-card .featured-card__container')
        .toArray()
        .map((element) => {
            const card = $(element);
            const topic = card.find('.featured-card__container__link__tag').text().trim();
            return {
                title: card.find('.featured-card__container__link__heading').text().trim(),
                link: new URL(card.find('a[href]').first().attr('href')!, baseUrl).href,
                category: topic ? [topic] : undefined,
            };
        });

    return [...blogCards, ...articleCards];
};

const fetchArticle = (item: ListItem) =>
    cache.tryGet(`thoughtworks:insights:${item.link}`, async () => {
        const html = await ofetch(item.link);
        const $ = load(html);

        const published = $('.author-dates__published span').first().text().replace('Published:', '').trim();
        // Each author block holds the name (a profile link when there is one) plus an "and" separator span.
        const authors = $('.author-dates__authors__name')
            .toArray()
            .map((element) => $(element).contents().not('span').text().trim())
            .filter(Boolean);
        const tags = $('.cmp-tags__link')
            .toArray()
            .map((element) => $(element).text().trim())
            .filter(Boolean);
        const body = $('main .authorAndDate + .container').first();

        return {
            title: item.title || stripSiteName($('meta[property="og:title"]').attr('content')?.trim() ?? ''),
            link: item.link,
            description: body.length > 0 ? cleanBody($, body) : undefined,
            pubDate: item.pubDate ?? (published ? parseDate(published, 'MMMM DD, YYYY') : undefined),
            author: item.author ?? (authors.length > 0 ? authors.map((name) => ({ name })) : undefined),
            category: item.category ?? (tags.length > 0 ? tags : undefined),
            image: $('meta[property="og:image"]').attr('content'),
        };
    });

async function handler(ctx: Context) {
    const { type, featured } = ctx.req.param();
    const section = types[type as keyof typeof types];
    if (!section) {
        throw new InvalidParameterError(`Unknown section "${type}". Use one of: ${Object.keys(types).join(', ')}.`);
    }
    if (featured && featured !== 'featured') {
        throw new InvalidParameterError(`Unknown option "${featured}". Use "featured" or leave it out.`);
    }

    const limit = getRouteLimit(ctx, 20);
    const pageUrl = `${baseUrl}${section.path}`;

    let list: ListItem[];
    if (featured) {
        const pageHtml = await ofetch(pageUrl);
        list = parseFeatured(load(pageHtml));
    } else {
        // Same scope as the site's own listing: the section's search hub and pipeline, English (global) locale.
        const results = await searchInsights({ kind: section.kind, countryLocale: 'en-global', numberOfResults: limit, useHub: true });
        list = results.map((result) => ({
            title: stripSiteName(result.title),
            link: result.uri,
            pubDate: result.raw.tw_published_date ? parseDate(result.raw.tw_published_date) : undefined,
            author: result.raw.sysauthor?.length ? result.raw.sysauthor.map((name) => ({ name })) : undefined,
            category: result.raw.tw_topic?.length ? result.raw.tw_topic : undefined,
        }));
    }

    const unique = new Map(list.map((item) => [item.link, item])).values().toArray().slice(0, limit);

    const items = await pMap(
        unique,
        async (item): Promise<DataItem> => {
            try {
                return await fetchArticle(item);
            } catch (error) {
                // Keep the post in the feed if its page has gone missing.
                logger.error(`thoughtworks/insights: failed to fetch ${item.link}: ${error}`);
                return item;
            }
        },
        { concurrency: 5 }
    );

    return {
        title: `Thoughtworks ${featured ? `Featured ${section.name}` : section.name}`,
        link: pageUrl,
        language: 'en' as const,
        item: items,
    };
}
