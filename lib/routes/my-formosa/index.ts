import { load } from 'cheerio';
import pMap from 'p-map';

import type { Route } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { parseDate } from '@/utils/time';

export const route: Route = {
    path: '/',
    categories: ['new-media'],
    example: '/my-formosa',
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
            source: ['my-formosa.com.tw/'],
        },
    ],
    name: '首頁',
    maintainers: ['dzx-dzx'],
    handler,
    url: 'my-formosa.com.tw',
};

async function handler() {
    const rootUrl = 'https://my-formosa.com.tw';

    // Other languages are redirected to /en, which labels the sections in English
    const res = await ofetch(rootUrl, { headers: { 'Accept-Language': 'zh-TW' } });
    const $ = load(res);

    const links = new Set(
        $('a[href^="/article/"]')
            .toArray()
            .map((item) => new URL($(item).attr('href')!, rootUrl).href)
    );

    const items = await pMap(
        links,
        (link) =>
            cache.tryGet(link, async () => {
                const res = await ofetch(link);
                const $ = load(res);

                const article = $('article').first();
                const pubDate = article.find('time').first().attr('datetime');
                const media = $.html(article.find('h1 ~ div > img'));
                const summary = $.html(article.find('h1 ~ blockquote'));
                const content = article
                    .find('.prose')
                    .toArray()
                    .map((element) => $(element).html())
                    .join('');

                return {
                    title: article.find('h1').text(),
                    link,
                    author: article.find('a[href^="/author/"]').first().text(),
                    category: article
                        .find('a[href^="/category/"]')
                        .toArray()
                        .map((element) => $(element).text()),
                    pubDate: pubDate ? parseDate(pubDate) : undefined,
                    description: media + summary + content,
                };
            }),
        { concurrency: 6 }
    );

    return {
        title: $('title').text(),
        link: rootUrl,
        item: items,
    };
}
