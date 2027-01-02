import { load } from 'cheerio';

import type { DataItem, Route } from '@/types';
import cache from '@/utils/cache';
import got from '@/utils/got';
import { getRouteLimit } from '@/utils/route-limit';
import parser from '@/utils/rss-parser';
import { parseDate } from '@/utils/time';

export const route: Route = {
    path: '/:category?',
    categories: ['new-media'],
    example: '/appleinsider',
    parameters: { category: 'Category, see below, News by default' },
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
            source: ['appleinsider.com/:category', 'appleinsider.com/'],
            target: '/:category',
        },
    ],
    name: 'Category',
    maintainers: ['nczitzk'],
    handler,
    description: `| News | Reviews | How-tos |
| ---- | ------- | ------- |
|      | reviews | how-to  |`,
};

async function handler(ctx) {
    const category = ctx.req.param('category') ?? '';

    const rootUrl = 'https://appleinsider.com';
    const currentUrl = `${rootUrl}${category ? `/${category}` : ''}`;
    const limit = getRouteLimit(ctx, 30);

    if (!category) {
        const response = await got(`${rootUrl}/rss/news/`);
        const feed = await parser.parseString(response.data);
        return {
            title: feed.title ?? 'AppleInsider News',
            link: currentUrl,
            item: feed.items.slice(0, limit).map((item) => {
                const link = new URL(item.link!);
                link.searchParams.delete('utm_source');
                return {
                    title: item.title ?? '',
                    link: link.href,
                    description: item.content,
                    author: item.creator,
                    pubDate: item.isoDate,
                };
            }),
        };
    }

    const response = await got({
        method: 'get',
        url: currentUrl,
    });

    const $ = load(response.data);

    let items = $('.river .river-article h2 a')
        .slice(0, limit)
        .toArray()
        .map((item): DataItem => {
            const $item = $(item);

            return {
                title: $item.text(),
                link: $item.attr('href'),
            };
        });

    items = await Promise.all(
        items.map((item) =>
            cache.tryGet(item.link!, async () => {
                const detailResponse = await got({
                    method: 'get',
                    url: item.link,
                });

                const content = load(detailResponse.data);

                item.author = content('#post .byline').text();
                // the time element has an empty or wrong datetime, reviews nest theirs in a Product
                const ldjson = JSON.parse(content('script[type="application/ld+json"]').first().text());
                item.pubDate = parseDate((ldjson.review ?? ldjson).datePublished);
                item.description = content('#post .article-body').html();

                return item;
            })
        )
    );

    return {
        title: $('title').text(),
        link: currentUrl,
        item: items,
    };
}
