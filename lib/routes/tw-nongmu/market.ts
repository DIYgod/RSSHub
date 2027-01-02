import { load } from 'cheerio';
import pMap from 'p-map';

import type { DataItem, Language, Route } from '@/types';
import ofetch from '@/utils/ofetch';
import { parseDate, toInstant } from '@/utils/time';
import { finishArticleItem } from '@/utils/wechat-mp';

export const route: Route = {
    path: '/market',
    categories: ['other'],
    example: '/tw-nongmu/market',
    radar: [
        {
            source: ['www.tw-nongmu.com/market.html', 'www.tw-nongmu.com/'],
        },
    ],
    name: '鱼价行情',
    maintainers: ['TonyRL'],
    handler,
    url: 'www.tw-nongmu.com/market.html',
};
async function getArticleItem(item: { title: string; link: string; pubDate?: Temporal.Instant }): Promise<DataItem> {
    const article = await finishArticleItem({ title: item.title, link: item.link });
    delete article.mpName;
    article.description = article.description?.replace(/<p>📍发表于：[^<]*<\/p>(?=<p><a href="[^"]*">🔗️ 阅读原文<\/a><\/p>$|$)/, '').replace(/<p><a href="[^"]*">🔗️ 阅读原文<\/a><\/p>$/, '');
    return { ...article, pubDate: article.pubDate ? toInstant(article.pubDate) : item.pubDate };
}
async function handler() {
    const baseUrl = 'https://www.tw-nongmu.com';
    const link = `${baseUrl}/market.html`;

    const response = await ofetch(link);
    const $ = load(response);

    const list = $('.list-list li')
        .toArray()
        .map((item) => {
            const $item = $(item);
            const a = $item.find('a');
            return {
                title: a.text(),
                link: a.attr('href')!,
                pubDate: parseDate($item.find('.date').text(), ['YYYY-MM-DD', 'YYYY年M月D日']),
            };
        });

    const items = await pMap(list, getArticleItem, { concurrency: 3 });

    const language = $('html').attr('lang') as Language;

    return {
        title: $('head title').text(),
        link,
        language,
        image: `${baseUrl}/favicon.ico`,
        item: items,
    };
}
