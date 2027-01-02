import { load } from 'cheerio';

import type { Data, Route } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import parser from '@/utils/rss-parser';
import { parseDate } from '@/utils/time';

export const route: Route = {
    path: '/',
    categories: ['new-media'],
    example: '/mikiki',
    name: '最新記事',
    maintainers: ['ashi-koki'],
    handler,
};

async function handler(): Promise<Data> {
    const rootUrl = 'https://mikiki.tokyo.jp';

    const feedResponse = await ofetch(`${rootUrl}/list/feed/rss`);
    const feed = await parser.parseString(feedResponse);

    const titledItems = feed.items.filter((item): item is typeof item & { title: string } => item.title !== undefined);
    const items = await Promise.all(
        titledItems.map((item) =>
            cache.tryGet(item.link!, async () => {
                const response = await ofetch(item.link!);
                const $ = load(response);

                $('.article-index, .ranking-in-article').remove();
                $('.article-body img[data-src]').each((_, element) => {
                    const image = $(element);
                    image.attr('src', image.attr('data-src')).removeAttr('data-src');
                });

                return {
                    title: item.title,
                    link: item.link,
                    pubDate: item.isoDate ? parseDate(item.isoDate) : undefined,
                    author: $('.article-header-author-name').first().text(),
                    description: $('.article-body').html(),
                };
            })
        )
    );

    return {
        title: feed.title!,
        link: rootUrl,
        description: feed.description,
        language: 'ja',
        item: items,
    };
}
