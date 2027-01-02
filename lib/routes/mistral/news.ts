import { load } from 'cheerio';
import pMap from 'p-map';

import type { DataItem, Route } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate } from '@/utils/time';

const rootUrl = 'https://mistral.ai';

export const route: Route = {
    path: '/news',
    categories: ['programming'],
    example: '/mistral/news',
    parameters: {},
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
            source: ['mistral.ai/news', 'mistral.ai/news/rss'],
            target: '/news',
        },
    ],
    name: 'News',
    maintainers: ['ljh12138164'],
    handler,
    url: 'mistral.ai/news',
};

async function handler(ctx) {
    const limit = getRouteLimit(ctx, 20);
    const response = await ofetch(`${rootUrl}/news/rss`, { parseResponse: (txt) => txt });
    const $ = load(response, { xmlMode: true });

    const list: DataItem[] = $('item')
        .toArray()
        .slice(0, limit)
        .map((el) => {
            const $el = $(el);
            return {
                title: $el.find('title').text(),
                link: $el.find('link').text(),
                description: $el.find('description').text(),
                pubDate: parseDate($el.find('pubDate').text()),
            };
        });

    const items = await pMap(
        list,
        (item) =>
            cache.tryGet(item.link!, async () => {
                const detail = await ofetch(item.link!);
                const $ = load(detail);
                const article = $('article#blogpost');

                const category = article.find('h1').first().siblings('p').first().text();

                // The byline is a paragraph like "By Mistral" in the hero section
                const byline = article
                    .find('p')
                    .toArray()
                    .map((el) => $(el).text())
                    .find((text) => text.startsWith('By '));
                const author = byline?.slice('By '.length);

                // The post body container inside <article id="blogpost">
                const content = article.children('div[class*="border-border-primary"]');
                content.find('svg, mistral-atom-text-vibe').remove();
                content.find('img').removeAttr('srcset sizes class');

                return {
                    ...item,
                    description: content.html()!,
                    category: category ? [category] : undefined,
                    author,
                };
            }),
        { concurrency: 5 }
    );

    return {
        title: 'Mistral AI News',
        link: `${rootUrl}/news`,
        description: 'Latest news and updates from Mistral',
        item: items,
    };
}
