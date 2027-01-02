import { load } from 'cheerio';
import pMap from 'p-map';

import type { Route } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import parser from '@/utils/rss-parser';
import { parseDate } from '@/utils/time';

export const route: Route = {
    path: '/',
    categories: ['new-media'],
    example: '/pitchfork',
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
            source: ['pitchfork.com'],
            target: '/',
        },
    ],
    name: 'Latest',
    maintainers: ['ashi-koki'],
    handler,
    url: 'pitchfork.com',
    description: 'The latest Pitchfork articles, including news, album reviews, features, and lists, with the full article text and images.',
};

async function handler(ctx) {
    const rootUrl = 'https://pitchfork.com';

    const feedText = await ofetch(`${rootUrl}/feed/rss`);
    const feed = await parser.parseString(feedText);

    const items = await pMap(
        feed.items.slice(0, getRouteLimit(ctx, 10)),
        (item) =>
            cache.tryGet(item.link!, async () => {
                const articleText = await ofetch(item.link!);
                const $ = load(articleText);
                const image = $('meta[property="og:image"]').attr('content');
                const $content = $('[data-testid="BodyWrapper"] .body__inner-container');

                $content.find('native-ad, [data-testid="ProductEmbedWrapper"], [data-testid="ContentCardEmbedWrapper"], [data-testid="IframeEmbed"], [data-testid="ListenerScore"], [class*="consumer-marketing-unit"], .ad').remove();

                $content.find('picture').each((_, el) => {
                    $(el).replaceWith($(el).find('img'));
                });

                $content.find('*').each((_, el) => {
                    for (const attr of Object.keys(el.attribs)) {
                        if (!['href', 'src', 'alt', 'loading'].includes(attr)) {
                            $(el).removeAttr(attr);
                        }
                    }
                });

                $content.find('div, p').each((_, el) => {
                    const $el = $(el);
                    if ($el.children().length === 0 && !$el.text()) {
                        $el.remove();
                    }
                });

                return {
                    title: item.title!,
                    link: item.link,
                    pubDate: parseDate(item.isoDate!),
                    author: item.creator,
                    category: item.categories,
                    image,
                    description:
                        `<img src="${image}">` +
                        $content
                            .toArray()
                            .map((el) => $(el).html())
                            .join(''),
                };
            }),
        { concurrency: 3 }
    );

    return {
        title: feed.title!,
        link: rootUrl,
        description: feed.description,
        item: items,
    };
}
