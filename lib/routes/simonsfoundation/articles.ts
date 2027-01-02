import { load } from 'cheerio';
import pMap from 'p-map';

import type { DataItem, Route } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { parseDate } from '@/utils/time';

export const route: Route = {
    path: '/articles',
    categories: ['new-media'],
    example: '/simonsfoundation/articles',
    name: 'Articles',
    maintainers: ['emdoe'],
    handler,
};

async function handler() {
    const url = 'https://www.simonsfoundation.org/all-news/';

    const response = await ofetch(url);
    const $ = load(response);

    const list = $('.search__hits-grid .news-tease')
        .toArray()
        .map((item): DataItem => {
            const $item = $(item);
            const a = $item.find('a.news-tease__link');
            const date = $item.find('.news-tease__date').text();
            const label = $item.find('.news-tease__label').text();
            return {
                title: a.text().trim(),
                link: a.attr('href'),
                pubDate: date ? parseDate(`${date} +0000`, 'MMMM D, YYYY ZZ') : undefined,
                category: label ? [label.trim()] : undefined,
            };
        });

    return {
        title: 'Simons Foundation | Articles',
        link: url,
        item: await pMap(
            list,
            async (item) => {
                const details = await cache.tryGet(`simonsfoundation:article:v5:${item.link}`, async () => {
                    const response = await ofetch(item.link!);
                    const capture = load(response);
                    const published = capture('meta[property="article:published_time"]').attr('content');

                    const author = capture('.news-topper-title__authors')
                        .first()
                        .text()
                        .trim()
                        .replace(/^Written by\s+/, '');
                    const tags = capture('.news-topper-meta__tags')
                        .first()
                        .find('li')
                        .toArray()
                        .map((tag) => capture(tag).text().trim());

                    capture('.block-layout--news .blocks button').remove();
                    const intro = capture('.news-topper-meta__introduction').first().prop('outerHTML') ?? '';
                    const banner = capture('.news-topper .figure').first().prop('outerHTML') ?? '';
                    const blocks = capture('.block-layout--news .blocks').html() ?? '';

                    return {
                        pubDate: published ? parseDate(published) : undefined,
                        author: author || undefined,
                        category: tags,
                        description: intro + banner + blocks || undefined,
                    };
                });
                return {
                    ...item,
                    ...details,
                    pubDate: details.pubDate ?? item.pubDate,
                    category: [item.category ?? [], details.category].flat(),
                };
            },
            { concurrency: 3 }
        ),
    };
}
