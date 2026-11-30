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

const rootUrl = 'https://daily.dev';
const blogUrl = `${rootUrl}/blog/`;

interface BlogPost {
    slug: string;
    name: string;
    metaDescription?: string;
    date: string;
    category?: {
        slug: string;
        name: string;
    };
    author?: {
        name: string;
    };
}

export const route: Route = {
    path: '/blog',
    name: 'Blog',
    url: 'daily.dev/blog',
    example: '/daily/blog',
    categories: ['programming'],
    maintainers: ['Rjnishant530'],
    view: ViewType.Articles,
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
            source: ['daily.dev/blog'],
            target: '/blog',
        },
    ],
    description: 'Latest posts from the daily.dev blog with full article content. Returns 20 items by default; use the `limit` parameter for more.',
    handler,
};

function getSummaryItem(post: BlogPost): DataItem {
    return {
        title: post.name,
        link: `${blogUrl}${post.slug}/`,
        description: post.metaDescription,
        pubDate: parseDate(post.date),
        author: post.author?.name,
        category: post.category ? [post.category.name] : undefined,
    };
}

async function fetchArticle(post: BlogPost): Promise<DataItem> {
    const item = getSummaryItem(post);

    try {
        return (await cache.tryGet(item.link!, async () => {
            const response = await ofetch(item.link!);
            const $ = load(response);
            const content = $('.blog-content').first();

            content.find('script, style').remove();
            content.find('a[href]').each((_, element) => {
                const anchor = $(element);
                anchor.attr('href', new URL(anchor.attr('href')!, item.link).href);
            });
            content.find('img[src]').each((_, element) => {
                const image = $(element);
                image.attr('src', new URL(image.attr('src')!, item.link).href);
            });

            const updated = $('meta[property="article:modified_time"]').attr('content');

            return {
                ...item,
                description: content.html()?.trim() || item.description,
                image: $('meta[property="og:image"]').attr('content'),
                updated: updated ? parseDate(updated) : undefined,
            };
        })) as DataItem;
    } catch (error) {
        // Keep the list summary when a single article page is unavailable
        logger.warn(`daily.dev blog: failed to fetch ${item.link}, using summary instead: ${error}`);
        return item;
    }
}

async function handler(ctx: Context): Promise<Data> {
    const limit = getRouteLimit(ctx, 20);
    const posts = await ofetch<BlogPost[]>(`${blogUrl}posts.json`);

    const seen = new Set<string>();
    const list = posts
        .filter((post) => {
            if (!post.slug || seen.has(post.slug)) {
                return false;
            }
            seen.add(post.slug);
            return true;
        })
        .toSorted((a, b) => b.date.localeCompare(a.date))
        .slice(0, limit);

    const items = await pMap(list, (post) => fetchArticle(post), { concurrency: 5 });

    return {
        title: 'daily.dev Blog',
        description: 'Developer news, tutorials, and insights from the daily.dev blog.',
        link: blogUrl,
        language: 'en',
        image: `${rootUrl}/og-image.png`,
        item: items,
    };
}
