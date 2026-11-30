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

import type { Post, Section } from './templates/description';
import { renderDescription } from './templates/description';

const rootUrl = 'https://softwareleadweekly.com';
const listUrl = `${rootUrl}/issues/`;

const sectionTitles = new Map([
    ['favorite', "This Week's Favorite"],
    ['culture', 'Culture'],
    ['peopleware', 'Peopleware'],
    ['inspirational', 'Inspiring Tweets'],
]);

const reactiveWrappers = new Set(['Reactive', 'ShallowReactive', 'Ref', 'ShallowRef']);

type PayloadValue = string | number | boolean | null | undefined | PayloadValue[] | { [key: string]: PayloadValue };

// Nuxt payloads are serialized with devalue: every value is an index into the flat payload array
const hydrate = (payload: unknown[], index: number): PayloadValue => {
    if (index < 0) {
        return undefined;
    }
    const value = payload[index];
    if (Array.isArray(value)) {
        if (typeof value[0] === 'string' && reactiveWrappers.has(value[0])) {
            return hydrate(payload, value[1]);
        }
        return value.map((child: number) => hydrate(payload, child));
    }
    if (value && typeof value === 'object') {
        return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, hydrate(payload, child as number)]));
    }
    return value as PayloadValue;
};

const fetchSections = async (link: string): Promise<Section[]> => {
    const payload = await ofetch<unknown[]>(`${link}/_payload.json`, { responseType: 'json' });
    const data = hydrate(payload, 0) as { data?: Record<string, Record<string, Post[]>> };
    const issue = Object.values(data.data ?? {})[0] ?? {};

    return Object.entries(issue)
        .map(([key, posts]) => ({
            title: sectionTitles.get(key) ?? key.charAt(0).toUpperCase() + key.slice(1),
            posts: posts.map((post) => ({
                title: post.title,
                // Some older entries keep Markdown-escaped underscores in their URLs
                url: post.url.replaceAll(String.raw`\_`, '_'),
                summary: post.summary,
                timeToRead: post.timeToRead,
            })),
        }))
        .filter((section) => section.posts.length > 0);
};

const fetchItem = async (item: DataItem): Promise<DataItem> => {
    try {
        return await cache.tryGet(item.link!, async () => {
            const sections = await fetchSections(item.link!);
            return {
                ...item,
                description: renderDescription(sections),
            };
        });
    } catch (error) {
        // Keep the issue without its contents when the payload is unavailable, without caching the fallback
        logger.warn(`softwareleadweekly: failed to fetch ${item.link}: ${error}`);
        return item;
    }
};

export const route: Route = {
    path: '/issues',
    name: 'Issues',
    url: 'softwareleadweekly.com/issues/',
    example: '/softwareleadweekly/issues',
    description: "The latest newsletter issues. Each item contains the full issue: every recommended article, grouped by section, with its link, reading time and the editor's commentary.",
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
            source: ['softwareleadweekly.com/issues/', 'softwareleadweekly.com/issues/:id', 'softwareleadweekly.com/'],
            target: '/issues',
        },
    ],
    view: ViewType.Articles,
    handler,
};

async function handler(ctx: Context): Promise<Data> {
    const html = await ofetch(listUrl);
    const $ = load(html);

    const seen = new Set<string>();
    const list: DataItem[] = $('.table-issue')
        .toArray()
        .map((element) => {
            const card = $(element);
            const anchor = card.find('.title-table-issue a');
            const date = card.find('.text-table-issue').text().trim();
            return {
                title: anchor.text().trim(),
                link: new URL(anchor.attr('href') ?? '', rootUrl).href.replace(/\/$/, ''),
                pubDate: date ? parseDate(date.replace(/(\d+)(?:st|nd|rd|th)\b/, '$1')) : undefined,
                author: 'Oren Ellenbogen',
            };
        })
        .filter((item) => {
            if (!item.title || seen.has(item.link)) {
                return false;
            }
            seen.add(item.link);
            return true;
        })
        .slice(0, getRouteLimit(ctx, 20));

    const items = await pMap(list, fetchItem, { concurrency: 5 });

    return {
        title: 'Software Lead Weekly',
        description: $('meta[name="description"]').attr('content'),
        link: listUrl,
        language: 'en',
        item: items,
    };
}
