import { load } from 'cheerio';
import pMap from 'p-map';

import type { Data, Route } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { parseDate } from '@/utils/time';

export const route: Route = {
    path: '/jwc',
    categories: ['university'],
    example: '/gzmtu/jwc',
    name: '教务处通知公告',
    maintainers: ['skyedai910'],
    handler,
};

async function handler(): Promise<Data> {
    const link = 'https://jwc.gzmtu.edu.cn/';
    const response = await ofetch(link);
    const $ = load(response);

    const list = $('.gon_dl a')
        .toArray()
        .map((item) => {
            const $item = $(item);
            return {
                title: $item.attr('title')!,
                link: new URL($item.attr('href')!, link).href,
                pubDate: parseDate($item.find('.dl_nian').text().slice(1, -1), 'YYYY-MM-DD', 8),
            };
        });

    const items = await pMap(
        list,
        (item) =>
            cache.tryGet(item.link, async () => {
                const response = await ofetch(item.link);
                const $ = load(response);

                $('img, div, span, p, table, td, tr').removeAttr('style');
                $('style, script').remove();

                return {
                    ...item,
                    author: '广州航海学院教务处',
                    description: $('#vsb_content').html(),
                    guid: item.link,
                };
            }),
        { concurrency: 3 }
    );

    return {
        title: '广州航海学院教务处通知公告',
        description: '广州航海学院教务处教务通知、教务动态、教务简报 RSS by SkYe231',
        link,
        item: items,
        language: 'zh-CN',
    };
}
