import { load } from 'cheerio';

import type { Data, DataItem, Route } from '@/types';
import ofetch from '@/utils/ofetch';
import { parseDate } from '@/utils/time';

import { namespace } from '../namespace';

const baseUrl = 'https://zjumaa.zju.edu.cn';
const listUrl = `${baseUrl}/71798/list.htm`;

export const route: Route = {
    path: '/zjumaa/notice',
    categories: ['travel'],
    example: '/zju/zjumaa/notice',
    radar: [
        {
            source: ['zjumaa.zju.edu.cn/71798/list.htm', 'zjumaa.zju.edu.cn/71798'],
            target: '/zjumaa/notice',
        },
    ],
    name: '通知公告',
    maintainers: ['magazian'],
    handler: async (): Promise<Data> => {
        const museumName = `${namespace.zh?.name || namespace.name}艺术与考古博物馆`;
        const response = await ofetch(listUrl);
        const $ = load(response);

        const items: DataItem[] = $('#wp_news_w13 ul.right-list > li.right-list-item')
            .toArray()
            .map((el) => {
                const $a = $(el).find('a');
                const link = new URL($a.attr('href')!, baseUrl).href;

                const dateText = $a.find('span').text();
                return {
                    title: $a.find('p').text(),
                    link,
                    pubDate: parseDate(dateText, 8),
                };
            });

        return {
            title: `${museumName} - 通知公告`,
            link: listUrl,
            language: 'zh-CN',
            item: items,
        };
    },
};
