import { load } from 'cheerio';
import pMap from 'p-map';

import type { Data, DataItem, Route } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { parseDate } from '@/utils/time';

export const route: Route = {
    path: '/edu/news',
    categories: ['university'],
    example: '/ynnu/edu/news',
    radar: [
        {
            source: ['jxjy.ynnu.edu.cn/index/:category.htm'],
            target: '/edu/news',
        },
    ],
    name: '继续教育学院 - 新闻',
    maintainers: ['SettingDust'],
    handler,
    url: 'jxjy.ynnu.edu.cn',
};

async function handler(): Promise<Data> {
    const baseUrl = 'https://jxjy.ynnu.edu.cn';

    const lists = await Promise.all(
        ['xwdt', 'tzgg', 'pxdt'].map(async (category) => {
            const link = `${baseUrl}/index/${category}.htm`;
            const response = await ofetch(link);
            const $ = load(response);

            return $('.text-list-item, .media-card, .gallery-item')
                .toArray()
                .map((item) => {
                    const $item = $(item);
                    return {
                        title: $item.find('.text-list-title, .media-title, .gallery-item-title').text().trim(),
                        link: new URL($item.find('a').attr('href')!, link).href,
                    };
                });
        })
    );

    const items = await pMap(
        lists.flat(),
        async (item: DataItem & { link: string }) => {
            const article = await cache.tryGet(`ynnu:article:v5:${item.link}`, async () => {
                const response = await ofetch(item.link);
                const $ = load(response);
                return {
                    title: $('.article-title').text(),
                    pubDate: parseDate($('.article-meta .meta-item').first().text().trim(), '发布日期：YYYY-MM-DD', 8),
                    description: $('.v_news_content').html(),
                    category: [$('.page-content-title').text().trim()],
                };
            });
            return { ...item, ...article };
        },
        { concurrency: 3, stopOnError: false }
    );

    return {
        title: '云南师范大学继续教育学院 #通知',
        link: baseUrl,
        language: 'zh-CN',
        item: items,
    };
}
