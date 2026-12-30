import { load } from 'cheerio';

import type { Data, DataItem, Route } from '@/types';
import ofetch from '@/utils/ofetch';
import { parseDate } from '@/utils/time';

import { namespace } from './namespace';

const pageUrl = 'https://www.fxbwg.cn/zx/';

export const route: Route = {
    path: '/zx',
    categories: ['travel'],
    example: '/fxbwg/zx',
    radar: [
        {
            source: ['www.fxbwg.cn/zx/', 'www.fxbwg.cn/zx/index.html'],
            target: '/zx',
        },
    ],
    name: '新闻公告',
    maintainers: ['magazian'],
    handler: async (): Promise<Data> => {
        const museumName = namespace.zh?.name || namespace.name;
        const response = await ofetch(pageUrl);
        const $ = load(response);

        const items: DataItem[] = $('#main ul.news-list-zx > li')
            .toArray()
            .map((el): DataItem => {
                const $a = $(el).find('a');
                const link = new URL($a.attr('href')!, pageUrl).href;
                const title = $a.attr('title') || $a.find('span').text();
                const dateText = $a.find('label').text();
                const pubDate = dateText ? parseDate(dateText, 'YYYY.MM.DD', 8) : undefined;

                return {
                    title,
                    link,
                    pubDate,
                };
            });

        return {
            title: `${museumName} - 新闻公告`,
            link: pageUrl,
            language: 'zh-CN',
            item: items,
        };
    },
};
