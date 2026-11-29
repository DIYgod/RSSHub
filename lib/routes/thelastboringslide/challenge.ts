import type { CheerioAPI } from 'cheerio';
import { load } from 'cheerio';
import type { Context } from 'hono';
import pMap from 'p-map';

import type { Data, DataItem, Route } from '@/types';
import { ViewType } from '@/types';
import cache from '@/utils/cache';
import logger from '@/utils/logger';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate } from '@/utils/time';

import { renderDescription } from './templates/description';

const rootUrl = 'https://thelastboringslide.com';
const listUrl = `${rootUrl}/challenge`;

interface ListItem {
    title: string;
    link: string;
    image?: string;
    imageAlt?: string;
    tagline: string;
    category: string[];
}

interface JsonLdNode {
    '@type'?: string;
    datePublished?: string;
    dateModified?: string;
    author?: { name?: string; alternateName?: string };
}

const getJsonLdApp = ($: CheerioAPI): JsonLdNode | undefined => {
    for (const element of $('script[type="application/ld+json"]').toArray()) {
        try {
            const data = JSON.parse($(element).text());
            const nodes: JsonLdNode[] = data['@graph'] ?? [data];
            const app = nodes.find((node) => node['@type'] === 'WebApplication');
            if (app) {
                return app;
            }
        } catch {
            // Ignore malformed structured data and fall back to the page markup
        }
    }
    return undefined;
};

const absolutize = ($: CheerioAPI, base: string) => {
    $('a[href]').each((_, element) => {
        const anchor = $(element);
        anchor.attr('href', new URL(anchor.attr('href')!, base).href);
    });
    $('img[src]').each((_, element) => {
        const img = $(element);
        img.attr('src', new URL(img.attr('src')!, base).href);
    });
};

const parseList = ($: CheerioAPI): ListItem[] => {
    absolutize($, listUrl);

    return $('#gallery-grid article.card')
        .toArray()
        .map((element) => {
            const card = $(element);
            const anchor = card.find('h2 a');
            const img = card.find('.card-thumb-link img');
            return {
                title: anchor.text().trim(),
                link: anchor.attr('href') ?? '',
                image: img.attr('src'),
                imageAlt: img.attr('alt'),
                tagline: card.find('.card-tagline').text().trim(),
                category: [card.find('.badge-cat').text().trim(), card.find('.badge-model').text().trim()].filter(Boolean),
            };
        });
};

const fetchItem = async (item: ListItem): Promise<DataItem> => {
    try {
        return await cache.tryGet(item.link, async () => {
            const html = await ofetch(item.link);
            const $ = load(html);
            absolutize($, item.link);
            const app = getJsonLdApp($);

            const body = $('.detail-grid > div').first();
            body.find('button, script, style').remove();
            body.find('.prompt-head').each((_, element) => {
                const head = $(element);
                const label = $('<strong>').text(head.text().trim());
                head.replaceWith($('<p>').append(label));
            });

            const links = $('.stage-bar a.stage-btn')
                .toArray()
                .map((element) => {
                    const anchor = $(element);
                    return { text: anchor.text().replace('↗', '').trim(), href: anchor.attr('href') ?? '' };
                })
                .filter((link) => link.href);

            const cover = $('.stage-cover img');
            const image = cover.attr('src') ?? item.image;
            const badges = $('.detail-meta .badge-cat, .detail-meta .badge-model')
                .toArray()
                .map((element) => $(element).text().trim());

            return {
                title: $('.detail-head h1').text().trim() || item.title,
                link: item.link,
                description: renderDescription({
                    image,
                    imageAlt: cover.attr('alt') ?? item.imageAlt,
                    tagline: $('.detail-head .tagline').text().trim() || item.tagline,
                    body: body.html() ?? undefined,
                    links,
                }),
                pubDate: app?.datePublished ? parseDate(app.datePublished) : undefined,
                updated: app?.dateModified ? parseDate(app.dateModified) : undefined,
                author: app?.author?.name ?? app?.author?.alternateName,
                category: badges.length ? badges : item.category,
                image,
            };
        });
    } catch (error) {
        // Keep the entry with its leaderboard summary when the showcase page is unavailable, without caching the fallback
        logger.warn(`thelastboringslide: failed to fetch ${item.link}: ${error}`);
        return {
            title: item.title,
            link: item.link,
            description: renderDescription({ image: item.image, imageAlt: item.imageAlt, tagline: item.tagline, links: [] }),
            category: item.category,
            image: item.image,
        };
    }
};

export const route: Route = {
    path: '/challenge',
    name: 'Challenge Showcase',
    url: 'thelastboringslide.com/challenge',
    example: '/thelastboringslide/challenge',
    description:
        'Entries from The Last Boring Slide Challenge leaderboard, in curated rank order. Each item includes the cover image, the full showcase write-up (highlights, technical breakdown and prompt) and links to the playable demo, the original site, the source code and the X thread.',
    categories: ['design'],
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
            source: ['thelastboringslide.com/challenge', 'thelastboringslide.com/showcase/:slug'],
            target: '/challenge',
        },
    ],
    view: ViewType.Articles,
    handler,
};

async function handler(ctx: Context): Promise<Data> {
    const html = await ofetch(listUrl);
    const $ = load(html);

    const seen = new Set<string>();
    const list = parseList($)
        .filter((item) => {
            if (!item.link || seen.has(item.link)) {
                return false;
            }
            seen.add(item.link);
            return true;
        })
        .slice(0, getRouteLimit(ctx, 20));

    const items = await pMap(list, fetchItem, { concurrency: 5 });

    return {
        title: 'The Last Boring Slide Challenge',
        description: $('meta[name="description"]').attr('content'),
        link: listUrl,
        image: `${rootUrl}/apple-touch-icon.png`,
        language: 'en',
        item: items,
    };
}
